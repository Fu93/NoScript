import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { AppSettings, DEFAULT_SETTINGS } from '@shared/types'
import { logMain } from './logging'

type Plain = Record<string, unknown>

function isPlainObject(v: unknown): v is Plain {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch) || !isPlainObject(base)) {
    return (patch === undefined ? base : (patch as T))
  }
  const out: Plain = { ...(base as Plain) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v
  }
  return out as T
}

const settingsFile = () => join(app.getPath('userData'), 'settings.json')

/**
 * 把落盤的 JSON 疊到預設值上。
 *
 * 抽成純函式是為了可以在 node 環境單元測試「哪些欄位必須存活」:
 * 原本這裡有一個 stripVolatileOverlay(),會把 `compact` / `lensMode` 刪掉
 * (理由是「那只是上次關閉前的暫態 UI 狀態」),結果是使用者每天都要重按一次
 * 「收合成藥丸」。形態是使用者刻意選的顯示方式,不是暫態 —— 現在會跨啟動保留,
 * 測試(settings.test.ts)就是防止它被「清理」回來。
 *
 * 連動:形態決定浮層視窗尺寸。視窗在 renderer 掛載前就建好了(用 width/height,
 * 那存的是展開尺寸),所以浮層啟動時會自己把視窗對齊還原的形態
 * (見 overlay/OverlayApp.tsx 的 restoredShapeRef),否則會出現「藥丸的內容、
 * 展開的視窗」。
 */
export function mergeLoadedSettings(raw: string): AppSettings {
  const parsed: unknown = JSON.parse(raw)
  // settings.json 的內容不是 JSON 物件(例如曾被寫進 'null')時丟錯,讓
  // loadSettings 走預設值:deepMerge 對非物件的 patch 是原樣回傳,若把 null
  // 帶進去,啟動載入經同一條 deepMerge 又是 null —— 每一次啟動都是 null,
  // 使用者只能手動刪檔救援。容錯之後,最壞情況是「設定回到預設」,不是「全 app 壞掉」。
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings.json 的內容不是 JSON 物件')
  }
  return deepMerge(structuredClone(DEFAULT_SETTINGS), parsed)
}

/**
 * 啟動載入失敗的說明。回退本身照舊(最壞情況是設定回到預設,不是全 app 壞掉),
 * 但**零痕跡的回退**讓「我的設定沒了」的每次回報都變成猜謎 —— 記在這裡,
 * 由 index.ts 在 initLogging 之後送進主日誌(這時日誌目錄還沒建立)。
 */
let loadFallback: string | null = null

export interface SettingsLoad {
  settings: AppSettings
  /** 讀取/解析失敗的說明;成功時 null */
  fallback: string | null
}

/**
 * 純分支(node 單測可進):給一個 reader,決定「成功合併」或「預設值 + 失敗原因」。
 * 抽出來是因為 loadSettings 走 electron 的 app.getPath,單測進不去 ——
 * 而「壞檔時發生什麼」正是要釘住的行為。
 */
export function loadSettingsFrom(read: () => string): SettingsLoad {
  try {
    return { settings: mergeLoadedSettings(read()), fallback: null }
  } catch (err) {
    return {
      settings: structuredClone(DEFAULT_SETTINGS),
      fallback: err instanceof Error ? err.message : String(err)
    }
  }
}

export function loadSettings(): AppSettings {
  const r = loadSettingsFrom(() => readFileSync(settingsFile(), 'utf-8'))
  if (r.fallback !== null) {
    loadFallback = `settings.json 讀取失敗,已回退預設值:${r.fallback}`
  }
  return r.settings
}

/** 單次取出啟動時的回退說明(沒有則 null;消費過就清空,避免重複報導)。 */
export function consumeSettingsLoadFallback(): string | null {
  const v = loadFallback
  loadFallback = null
  return v
}

/**
 * 原子落盤:先寫同卷暫存檔,再一次 rename 蓋上去。
 *
 * 為什麼不能直接 writeFileSync:那是「先截斷、再寫入」——磁碟滿(ENOSPC)或寫入中
 * 當機時,settings.json 已被截斷、新內容沒寫完 → 下次啟動讀到半截 JSON → 全部設定
 * (含 API key、跨場次救援樣本)靜默歸零。rename 在同卷上是原子的:任何一步失敗,
 * 舊檔從頭到尾完好,只會多一個 .tmp(隨後清掉)。
 */
export function writeSettingsFileAtomic(filePath: string, data: string): void {
  const tmp = `${filePath}.tmp`
  try {
    writeFileSync(tmp, data, 'utf-8')
    renameSync(tmp, filePath)
  } catch (err) {
    // 清掉半截 tmp 再拋:留著會讓殘留檢查失真,也妨礙下次寫入
    try {
      unlinkSync(tmp)
    } catch {
      /* tmp 不存在或清不掉(目錄/權限)都不改變「舊檔完好」這件事 */
    }
    throw err
  }
}

export function saveSettings(settings: AppSettings): void {
  const p = settingsFile()
  mkdirSync(dirname(p), { recursive: true })
  writeSettingsFileAtomic(p, JSON.stringify(settings, null, 2))
}

/** 節流視窗:排程後 500ms 沒有新寫入就落盤;退出時由 flushSettingsSave 立刻沖刷。 */
export const SETTINGS_SAVE_DELAY_MS = 500

export interface SettingsThrottle {
  /** 排程一次落盤(重設 timer,永遠以最新的一份為準) */
  schedule: (settings: AppSettings) => void
  /** 立刻落盤 pending 的那一筆並取消 timer;沒有 pending 就是 no-op */
  flush: () => void
  /** 有沒有 pending(診斷與單測用) */
  pending: () => boolean
}

/**
 * 節流落盤:合併連續的設定寫入。
 *
 * 為什麼需要:設定頁的字體/速度滑桿拖一格就是一次 SettingsSet,每格都落盤的話
 * 一次拖動就是幾十次磁碟寫入(與同頁 API Key 輸入享受的 debounce 待遇不一致)。
 * 廣播與視窗套用仍由呼叫端即時做 —— 那是拖動的回饋,被合併的只有磁碟寫入;
 * trailing 保證最後一格一定會排到。
 *
 * 抽成工廠是為了能在 node 單測直接驗 flush:它決定「退出前最後一筆設定會不會
 * 活下來」,那條路徑不能只靠 e2e 才驗得到(quitGuard 抽成 deps 工廠是同一個理由)。
 */
export function createSettingsThrottle(
  persist: (settings: AppSettings) => void,
  delayMs: number = SETTINGS_SAVE_DELAY_MS
): SettingsThrottle {
  let timer: ReturnType<typeof setTimeout> | null = null
  let queued: AppSettings | null = null
  return {
    schedule(settings: AppSettings): void {
      queued = settings
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        const s = queued
        queued = null
        if (s !== null) persist(s)
      }, delayMs)
    },
    flush(): void {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      const s = queued
      queued = null
      if (s !== null) persist(s)
    },
    pending(): boolean {
      return queued !== null
    }
  }
}

/**
 * persist 的安全包裝:落盤失敗(磁碟滿等)不該炸掉 main —— 設定還在記憶體,下次
 * 變更會再試,而失敗必須留痕(WARN 進主日誌;原本的 console.error 進不了 main.log,
 * 等於沒有記錄)。**不能**讓 timer callback 同步 throw:那會走 uncaughtException →
 * 「無法復原的錯誤」對話框 + 整個 app 退出(原本 windows.ts 的拖曳 timer 就是這樣)。
 */
function persistCaught(settings: AppSettings): void {
  try {
    saveSettings(settings)
  } catch (err) {
    logMain('WARN', `設定落盤失敗:${err instanceof Error ? err.message : String(err)}`)
  }
}

const throttle = createSettingsThrottle(persistCaught)

export function saveSettingsThrottled(settings: AppSettings): void {
  throttle.schedule(settings)
}

/**
 * 立刻落盤 pending 的設定寫入。掛在 will-quit:那之後 JS 事件循環就停了,pending
 * 的 timer 會連同進程一起消失 —— 第十輪探針 P1 實測:改一筆設定立刻退出,重開後
 * 那筆就是不見的(logging.ts 的註解早就聲稱退出會「存設定」,在這行之前是假的)。
 */
export function flushSettingsSave(): void {
  throttle.flush()
}
