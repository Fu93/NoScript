/**
 * events.ts — 結構化事件紀錄(純本機)。
 *
 * 與 logging.ts 的分工:
 *   logging.ts 是**檔案**:崩潰與未捕捉例外的落盤,輪替保留 3 檔。
 *   這裡是**結構**:把事件寫成單行 JSON,並在記憶體裡保留最近 N 筆,
 *   讓「複製診斷報告」不必去解析自由文字。
 *
 * 為什麼要在記憶體裡留一份而不是每次去讀檔:
 *   診斷報告要在**沒有權限讀 userData 的情況下**也能產出(例如 renderer
 *   發起、主進程直接組裝後回傳)。讀檔需要在 main 端做一次 sync I/O,
 *   那在啟動早期(視窗還沒起來)是可行的,但會讓一個純查詢的操作有 I/O 失敗
 *   的可能 —— 而診斷報告失敗時使用者手上正好是壞的狀態,那是最不該再失敗的
 *   時刻。記憶體裡的一份是有界的(N 筆),不會變成無上限的記憶體成長。
 *
 * 有界是硬性的:appendFileSync 寫不動時(磁碟滿)整個流程都會被 IO 包住,
 * 而 3 個 rotation 檔加起來撐死 3MB,事件本身是細的,真正會撐爆的是
 * 「每幀記一筆」的那種呼叫端 —— 所以這裡的介面刻意不接受批次以外的東西,
 * 而且下面有 rateLimit。
 */
import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import {
  redactEventFields,
  redactMessageSecrets,
  type EventName,
  type EventPayload
} from '@shared/observability'
import { logFile, rotateIfLarge } from './logging'

/** 記憶體裡保留的事件筆數上限。 */
const MEMORY_CAP = 200

interface StoredEvent {
  at: string
  name: EventName
  code?: string
  message?: string
  /** 已遮蔽的欄位 */
  fields?: Record<string, string | number | boolean | null>
  /**
   * 數值指標。**只留有限數字**,非數字一律丟棄。
   *
   * 為什麼要過濾:`metrics` 在型別上是 `Record<string, number>`,而型別在執行期
   * 不存在。沒有這道過濾,未來有人寫 `metrics: { text: '辨識出來的那句話' }`
   * (或把使用者輸入字串化塞進來)時,它會**跳過 redactEventFields** 直接進到報告裡 ——
   * 而報告預設會離開這台電腦。
   *
   * 數字不可能是秘密:這與 observability.test.ts 釘住的那條契約
   * (「敏感命名的欄位只准放布林或數字」)是同一個推理。
   */
  metrics?: Record<string, number>
}

const recent: StoredEvent[] = []

/**
 * 相同 (name, code) 的事件在這段時間內只寫一次。
 *
 * 為什麼需要:辨識失敗在「麥克風被占用」的情況下會**每一段都失敗**,
 * 一場跟讀下來可能是幾十筆完全相同的錯誤。全部寫進去,診斷報告會被
 * 同一件事洗掉 —— 而「重複了 40 次」這個事實本身才是診斷重點。
 * 抑制成第一筆 + 計數,資訊沒有損失,檔案小了一個數量級。
 */
const RATE_LIMIT_MS = 5_000
const lastSeen = new Map<string, { at: number; suppressed: number }>()

/** 錯誤碼統計(診斷報告用)。只統計 E_* 開頭的碼。 */
const errorCounts = new Map<string, { count: number; lastAt: string }>()

/**
 * IPC 邊界的形狀與大小驗證。
 *
 * 「有界是硬性的」只在 code 來自固定清單的假設下成立;LogEvent 來自 renderer
 * (可被 XSS 的那一側),不能信它的形狀:獨特的 code 每個都能繞過鍵級 rate-limit,
 * 兩張 Map 就會無界成長(正在錄影時 OOM = 整場沒收),任意長的 name 原樣進
 * 日誌與診斷報告。所以:name 只收 EventName 的 snake_case 形狀(不符整筆丟棄)、
 * code 只收 E_* 形狀、兩張 Map 有鍵數上限。
 */
const EVENT_NAME_RE = /^[a-z0-9_]{1,64}$/
const EVENT_CODE_RE = /^E_[A-Z0-9_]{1,64}$/
const MAX_EVENT_KEYS = 200

function dir(): string {
  return join(app.getPath('userData'), 'logs')
}

/**
 * 寫一筆事件。
 *
 * 整支函式包在 try/catch 裡,理由與 logging.ts 相同:**觀測不該成為故障源**。
 * 一次磁碟寫入失敗若拋出去,會讓「摘要失敗」變成「摘要失敗之後整個頁面也壞了」
 * —— 而後者嚴重得多,也難查得多。
 */
export function recordEvent(payload: EventPayload): void {
  try {
    const at = new Date().toISOString()
    // EventName 是編譯期聯集、執行期不存在,而 LogEvent 來自 renderer —— 在這裡驗形狀。
    // 合法呼叫端都有型別保證(typecheck 擋住拼錯的成員),所以形狀不符的整筆丟棄
    // 不會誤殺任何真事件;放行的 name 至多 64 字、 snake_case,與全體成員同形。
    if (typeof payload.name !== 'string' || !EVENT_NAME_RE.test(payload.name)) return
    const name = payload.name as EventName
    const code = typeof payload.code === 'string' && EVENT_CODE_RE.test(payload.code) ? payload.code : undefined
    const key = `${name}|${code ?? ''}`

    // 計數**先做**,再做抑制:被抑制的事件也要計數,否則「重複 40 次」
    // 這個診斷重點會隨著抑制一起消失。
    if (code) {
      const cur = errorCounts.get(code)
      if (cur) {
        cur.count += 1
        cur.lastAt = at
      } else if (errorCounts.size < MAX_EVENT_KEYS) {
        errorCounts.set(code, { count: 1, lastAt: at })
      }
      // 超過上限就丟棄**新**鍵:既有鍵的計數照常累加,統計不會歸零,
      // 但被灌出來的雜訊鍵進不了記憶體。
    }

    const prev = lastSeen.get(key)
    if (prev && Date.now() - prev.at < RATE_LIMIT_MS) {
      prev.suppressed += 1
      return
    }
    if (!lastSeen.has(key) && lastSeen.size >= MAX_EVENT_KEYS) {
      // Map 依插入序迭代;砍最舊的一把讓新的進得來,避免 lastSeen 無界成長。
      const oldest = lastSeen.keys().next().value
      if (oldest !== undefined) lastSeen.delete(oldest)
    }
    lastSeen.set(key, { at: Date.now(), suppressed: 0 })
    const suppressed = prev?.suppressed ?? 0

    // 遮蔽在**這裡**,不是寫入之後:唯一保證敏感欄位不落盤的地方。
    // 形狀驗證先於遮蔽:型別上的 string|number|boolean|null 在執行期不存在,
    // 巢狀物件會**整棵跳過** redactEventFields(它只看頂層鍵名)落進公開日誌;
    // 鍵數/鍵長/字串長度與 metrics 同形封頂(無界成長點)。
    const fields = payload.fields
      ? redactEventFields(
          Object.fromEntries(
            Object.entries(payload.fields as Record<string, unknown>)
              .filter(
                ([k, v]) =>
                  k.length <= 64 &&
                  (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null)
              )
              .slice(0, 16)
              .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 300) : v])
          ) as Record<string, string | number | boolean | null>
        )
      : undefined
    // message 也要過一次形狀遮蔽 —— 它與 fields 是兩條不同的通道:
    // fields 靠欄位名(可窮舉),message 只能靠值的形狀。而 message 的內容
    // 有一部分是供應商的原文(見 shared/observability.ts 的 redactMessageSecrets),
    // 而報告的預設去向是公開的 issue。這裡**一次**算好,記憶體與檔案共用
    // 同一個值 —— 兩條路徑各算一次的話就會出現「報告乾淨但日誌檔沒有」
    // 這種最難發現的漏。
    const message = payload.message ? redactMessageSecrets(payload.message) : undefined
    // 只留有限數字。見 StoredEvent.metrics 的註解:型別在執行期不存在,
    // 而 metrics 這條路徑**不會**經過 redactEventFields。
    const metrics = payload.metrics
      ? Object.fromEntries(
          Object.entries(payload.metrics)
            // 鍵名長度與筆數都封頂:metrics 這條路徑不會經過 redactEventFields,
            // 也不該成為另一個無界成長點(理由同 MAX_EVENT_KEYS)。
            .filter(([k, v]) => k.length <= 64 && typeof v === 'number' && Number.isFinite(v))
            .slice(0, 16)
        )
      : undefined
    const stored: StoredEvent = { at, name }
    if (code) stored.code = code
    if (message) stored.message = message.slice(0, 500)
    if (fields) stored.fields = fields
    // 之前 metrics 只寫進檔案、不進記憶體 —— 而診斷報告是**從記憶體組的**。
    // 後果:「啟動花了 4.2 秒」這種資訊寫進了日誌檔,使用者複製診斷報告時卻看不到,
    // 而那份報告才是他會貼給我們的東西。
    if (metrics && Object.keys(metrics).length > 0) stored.metrics = metrics

    recent.unshift(stored)
    // 記憶體有界。slice(0, N) 產生新陣列,舊的讓 GC 收走。
    if (recent.length > MEMORY_CAP) recent.length = MEMORY_CAP

    // 落盤:與一般日誌同一個檔案,單行 JSON。寫在 renderer 訊息之後,
    // 讓時間順序與閱讀順序一致(先看到崩潰、再看到後續的事件)。
    // 輪替直接呼叫 logging.ts 那一份 —— 門檻與保留檔數不該在兩個地方各寫一次。
    mkdirSync(dir(), { recursive: true })
    rotateIfLarge()
    const parts: string[] = [`[${at}] [EVENT] ${name}`]
    if (code) parts.push(`code=${code}`)
    if (message) parts.push(`msg=${JSON.stringify(message.slice(0, 300))}`)
    if (metrics) {
      for (const [k, v] of Object.entries(metrics)) parts.push(`${k}=${v}`)
    }
    if (fields && Object.keys(fields).length > 0) {
      parts.push(`fields=${JSON.stringify(fields)}`)
    }
    if (suppressed > 0) parts.push(`(suppressed ${suppressed} similar)`)
    appendFileSync(logFile(), parts.join(' ') + '\n', 'utf-8')
  } catch {
    /* 觀測不該成為故障源:見函式註解 */
  }
}

/** 最近的錯誤碼統計(給診斷報告)。 */
export function recentErrorCounts(): Array<{ code: string; count: number; lastAt: string }> {
  return [...errorCounts.entries()]
    .map(([code, v]) => ({ code, count: v.count, lastAt: v.lastAt }))
    .sort((a, b) => b.count - a.count)
}

/** 最近的事件(給診斷報告)。 */
export function recentEvents(limit = 40): StoredEvent[] {
  return recent.slice(0, limit)
}

/**
 * 供測試用:清空記憶體狀態。
 *
 * 為什麼需要:這是模組層級的單例,而單元測試跑在**同一個 Node 程序**裡 ——
 * 沒有這支,第一個測試記的事件會出現在第二個測試的報告裡,而測試仍然全綠。
 * 那正是「量測層在說謊」的其中一種:報告看起來對,但內容是上一輪的殘留。
 */
export function __resetEventState(): void {
  recent.length = 0
  errorCounts.clear()
  lastSeen.clear()
}
