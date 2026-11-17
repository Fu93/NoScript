import { app } from 'electron'
import { stripBom } from '@shared/stripBom'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { AppSettings, DEFAULT_SETTINGS, HOTKEY_REV, type StartupNotice } from '@shared/types'
import { migrateLegacyHotkeys } from '@shared/hotkeyMigration'
import { snapPace } from '@shared/scrollPace'
import { sanitizeOverlayNumbers } from '@shared/overlayBounds'
import { sanitizeSettingsEnums } from '@shared/settingsEnums'
import { validateSettingsPatch } from '@shared/settingsPatch'
export { validateSettingsPatch } from '@shared/settingsPatch'
export { sanitizeSettingsPatch } from '@shared/settingsPatch'
import { MAC_HOTKEY_DEFAULTS } from '@shared/platform'
import { logMain } from './logging'

type Plain = Record<string, unknown>

function isPlainObject(v: unknown): v is Plain {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export type SettingsPatchResult =
  | { ok: true; settings: AppSettings }
  | { ok: false; reason: string }

/**
 * 設定寫入的**唯一入口**:驗形狀 → 合併 → 把語速吸附到滑桿格線。
 *
 * 為什麼要把三件事綁在一起(而不是留給呼叫端依序做):
 *   1. 「先驗再動」是這個缺陷的核心。舊的 handler 只擋頂層,合併後才讀
 *      `overlay.paceCpm` —— 一筆 `{ overlay: null }` 就讓它先賦值再丟例外,
 *      留下半毀的記憶體狀態。只要驗證與賦值分居兩個地方,下一個呼叫端就有機會
 *      只做後半段。
 *   2. 吸附也是同一張桌子的事:任何寫入都必須產生格點值,否則設定頁會出現
 *      「讀數 470、拇指 480」的滑桿(見 shared/scrollPace.ts 的 snapPace)。
 *   3. 回傳 discriminated union 而不是「失敗回 null」:呼叫端必須在型別上
 *      處理失敗,不會把 `null` 誤當成合法設定繼續用。
 *
 * 失敗時**不碰 base**:`deepMerge` 本身會建新物件,而驗證發生在它之前,所以
 * 拒絕路徑連一個參照都不會換(呼叫端把原值原樣回給 renderer 就是位元相同的狀態)。
 */
export function mergeSettingsPatch(base: AppSettings, patch: unknown): SettingsPatchResult {
  const reason = validateSettingsPatch(patch)
  if (reason !== null) return { ok: false, reason }
  const merged = deepMerge(base, patch)
  // 驗證保證 overlay 是物件;這裡仍是唯一的吸附點(寫入端不分來源)。
  merged.overlay.paceCpm = snapPace(merged.overlay.paceCpm)
  // 寫入端也夾限(有限但荒謬的數值:備份還原與 IPC 都經過這裡,見 shared/overlayBounds.ts)
  sanitizeOverlayNumbers(merged.overlay, DEFAULT_SETTINGS.overlay)
  sanitizeSettingsEnums(merged, base)
  return { ok: true, settings: merged }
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
 * 「收合成精簡列」。形態是使用者刻意選的顯示方式,不是暫態 —— 現在會跨啟動保留,
 * 測試(settings.test.ts)就是防止它被「清理」回來。
 *
 * 連動:形態決定浮層視窗尺寸。視窗在 renderer 掛載前就建好了(用 width/height,
 * 那存的是展開尺寸),所以浮層啟動時會自己把視窗對齊還原的形態
 * (見 overlay/OverlayApp.tsx 的 restoredShapeRef),否則會出現「藥丸的內容、
 * 展開的視窗」。
 */
export function mergeLoadedSettings(raw: string): AppSettings {
  const parsed: unknown = JSON.parse(stripBom(raw))
  // settings.json 的內容不是 JSON 物件(例如曾被寫進 'null')時丟錯,讓
  // loadSettings 走預設值:deepMerge 對非物件的 patch 是原樣回傳,若把 null
  // 帶進去,啟動載入經同一條 deepMerge 又是 null —— 每一次啟動都是 null,
  // 使用者只能手動刪檔救援。容錯之後,最壞情況是「設定回到預設」,不是「全 app 壞掉」。
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings.json 的內容不是 JSON 物件')
  }
  // 與寫入端同一份形狀判斷:手改的 settings.json 若把子區塊寫成 null/陣列,
  // 這裡就回退成預設值並留下可讀的理由 —— 而不是讓一個 `overlay: null` 的
  // 啟動狀態活到別的模組才炸(TypeError 的訊息完全指不到設定檔)。
  const invalid = validateSettingsPatch(parsed)
  if (invalid !== null) throw new Error(invalid)
  // 舊預設熱鍵遷移要看**落盤的原值**（merge 之後 hotkeyRev 一定是目前版本，分不出新舊檔）
  const migrated = migrateLegacyHotkeys(parsed)
  if (migrated.length) lastHotkeyMigration = migrated
  const merged = deepMerge(structuredClone(DEFAULT_SETTINGS), parsed)
  merged.hotkeyRev = HOTKEY_REV
  // 已移除的舊欄位(玻璃折射):舊設定檔還帶著它,載入時丟掉,不報錯也不再寫回
  delete (merged.overlay as unknown as Record<string, unknown>)['glass']
  // 語速只存在滑桿到得了的格線上(見 shared/scrollPace.ts 的 snapPace)。
  //
  // 舊版把校準量到的任意整數直接寫進 overlay.paceCpm;那種落盤值讀回來之後,
  // 設定頁會出現「讀數 470、拇指停在 480」的滑桿(Chromium 會把非格點的 DOM
  // value 吸附到最近格點),按一次「←」讀數還變大。在載入時修一次,
  // 之後寫入端(IPC/SettingsSet、校準、滑桿)都只會產生格點值。
  merged.overlay.paceCpm = snapPace(merged.overlay.paceCpm)
  // 新欄位與 snapPace 同一張桌子:settings.json 可能被手改,帶外值會讓
  // 滑桿 thumb 與讀數各說各話(letterSpacing 負數甚至讓正文疊字不可讀)。
  merged.overlay.letterSpacing = Math.max(0, Math.min(0.2, Number(merged.overlay.letterSpacing) || 0))
  merged.overlay.timedScrollMin = Math.max(0, Math.min(30, Math.round(Number(merged.overlay.timedScrollMin) || 0)))
  // 「有限但荒謬」的數值(例如先前被 IPC 寫進去的 width=1e9):夾回合理範圍。
  // 沒有這一步,已被汙染的 settings.json 會讓每次啟動都建立不了視窗(第十二輪實測)。
  sanitizeOverlayNumbers(merged.overlay, DEFAULT_SETTINGS.overlay)
  // 列舉型字串（engine/localModel/language/displayMode）不是選項之一 → 預設值（第十二輪 P3-5）
  sanitizeSettingsEnums(merged, DEFAULT_SETTINGS)
  return merged
}

/**
 * 啟動載入失敗的說明。回退本身照舊(最壞情況是設定回到預設,不是全 app 壞掉),
 * 但**零痕跡的回退**讓「我的設定沒了」的每次回報都變成猜謎 —— 記在這裡,
 * 由 index.ts 在 initLogging 之後送進主日誌(這時日誌目錄還沒建立)。
 */
let loadFallback: string | null = null
/** 給使用者看的啟動提示：「檔案在但壞了」是 error；舊預設熱鍵被遷移是 info。首次啟動沒有。 */
let startupNotice: StartupNotice | null = null
/** 最近一次 mergeLoadedSettings 遷移掉的熱鍵欄位（loadSettings 讀完就清） */
let lastHotkeyMigration: string[] = []

/** 其他模組（例如 keys.enc 檢查）要補一則啟動提示：已有更重要的就不蓋掉。 */
export function offerStartupNotice(notice: StartupNotice): void {
  if (!startupNotice || (startupNotice.level === 'info' && notice.level === 'error')) startupNotice = notice
}

/** 單次取出啟動提示(renderer 掛載後經 IPC.StartupNotice 拿) */
export function consumeStartupNotice(): StartupNotice | null {
  const v = startupNotice
  startupNotice = null
  return v
}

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
  // 第十四輪:檔案根本不存在 = 首次啟動,不是「讀取失敗」。以前每個全新安裝的主日誌第一行就是
  // 一條 WARN「settings.json 讀取失敗…ENOENT」,診斷報告看起來像一開始就壞了。
  if (r.fallback !== null && existsSync(settingsFile())) {
    loadFallback = `settings.json 讀取失敗，已回退預設值：${r.fallback}`
    // 檔案在、只是壞了(半截 JSON、非 UTF-8、被手改壞):先留一份原檔再說。
    // 2026-10-20 審計:回退後第一次存設定就會用預設值蓋掉它 —— 使用者連手動救回
    // 舊設定的機會都沒有。檔案不存在(首次啟動)不備份。
    const file = settingsFile()
    if (existsSync(file)) {
      const backup = join(dirname(file), `settings.corrupt-${Date.now()}.json`)
      try {
        copyFileSync(file, backup)
        loadFallback += `（原檔已備份為 ${backup}）`
        startupNotice = { level: 'error', message: `設定檔損毀，已改用預設設定。原檔已備份為 ${backup}。` }
      } catch (err) {
        loadFallback += `（原檔備份失敗：${err instanceof Error ? err.message : String(err)}）`
      }
    }
  }
  // 舊預設熱鍵遷移(見 shared/hotkeyMigration.ts):立刻落盤一次,讓它真的只發生一次 ——
  // 不寫的話,使用者沒改任何設定就關掉,下次啟動又會再遷移、再提示一次。
  if (r.fallback === null && lastHotkeyMigration.length) {
    lastHotkeyMigration = []
    try {
      saveSettings(r.settings)
    } catch (err) {
      logMain('WARN', `熱鍵遷移後落盤失敗（下次啟動會再遷移一次）：${err instanceof Error ? err.message : String(err)}`)
    }
    startupNotice ??= { level: 'info', message: HOTKEY_MIGRATION_NOTICE }
  }
  // macOS 首次啟動(尚無 settings.json):Windows 的 Alt+字母/方向在 Mac 是 Option+…,
  // 全域註冊會吃掉打字與游標詞跳,改用 Control+Option 組合。已有檔案者一律尊重其內容。
  if (process.platform === 'darwin' && !existsSync(settingsFile())) {
    return { ...r.settings, hotkeys: { ...r.settings.hotkeys, ...MAC_HOTKEY_DEFAULTS } }
  }
  return r.settings
}

/** 舊預設熱鍵被換掉時給使用者的一次性說明(info,不是錯誤) */
export const HOTKEY_MIGRATION_NOTICE =
  '章節跳轉的快捷鍵改成 Alt+,／Alt+.（原本的 Alt+←／Alt+→ 會攔走瀏覽器的上一頁、下一頁）。想改回來可以到「設定 → 快速鍵」。'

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
/** 寫入失敗後最多重試三次；連續調整滑桿仍由上面的 trailing debounce 合併。 */
export const SETTINGS_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const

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
  persist: (settings: AppSettings) => boolean | void,
  delayMs: number = SETTINGS_SAVE_DELAY_MS
): SettingsThrottle {
  let timer: ReturnType<typeof setTimeout> | null = null
  let queued: AppSettings | null = null
  let retriesUsed = 0
  const attempt = (allowRetry: boolean): void => {
    const snapshot = queued
    if (snapshot === null) return
    let saved = false
    try {
      saved = persist(snapshot) !== false
    } catch {
      // 計時器中的例外不能炸掉 main；保留 queued 供重試或退出時最後一次嘗試。
    }
    if (saved) {
      if (queued === snapshot) queued = null
      retriesUsed = 0
      return
    }
    if (allowRetry && retriesUsed < SETTINGS_RETRY_DELAYS_MS.length) {
      const waitMs = SETTINGS_RETRY_DELAYS_MS[retriesUsed++]
      timer = setTimeout(() => {
        timer = null
        attempt(true)
      }, waitMs)
    }
  }
  return {
    schedule(settings: AppSettings): void {
      queued = settings
      retriesUsed = 0
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        attempt(true)
      }, delayMs)
    },
    flush(): void {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      attempt(false)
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
let persistFailureNotifier: ((message: string) => void) | null = null
let persistFailing = false
/**
 * 落盤失敗要讓使用者知道(2026-10-20 審計:userData 不可寫時只寫日誌,畫面上一切正常,
 * 重開之後設定全沒了)。一連串失敗只通知第一次,成功一次就重置。
 */
export function setPersistFailureNotifier(fn: ((message: string) => void) | null): void {
  persistFailureNotifier = fn
}

function persistCaught(settings: AppSettings): boolean {
  try {
    saveSettings(settings)
    persistFailing = false
    return true
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    logMain('WARN', `設定落盤失敗：${detail}`)
    if (!persistFailing) {
      persistFailing = true
      persistFailureNotifier?.(`設定暫時無法存檔（${detail}），正在重試。若問題持續，關閉 App 後變更會遺失；請確認磁碟空間與資料夾權限。`)
    }
    return false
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
