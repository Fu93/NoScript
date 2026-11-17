import type {
  StartupNotice,
  AppInfo,
  AppSettings,
  DebugOverlayAction,
  DomFinding,
  GazeInfo,
  UpdateDownloadedInfo
} from './types'
import type { DiagnosticsReport, EventPayload } from './observability'
import type { LocalDataItemId } from './localData'

export interface OverlayShowPayload {
  title?: string
  content?: string
  /**
   * 這份內容出自哪一份講稿(2026-10-03)。
   *
   * 為什麼要帶:浮層只拿到 title/content 時,main 無法判斷「浮層正在講的是哪一份」,
   * 於是使用者改完稿存檔之後沒辦法把浮層一起更新 —— 站在台上講的還是舊版。
   * 有了身分,「同一份稿才同步」才有判斷依據(見 shared/overlayScript.ts)。
   */
  scriptId?: number
  /**
   * main 在「同一份稿改版同步」(OverlaySync)時才帶 true(2026-10-20)。
   * 浮層據此接手播放位置與狀態,而不是當成「開始提詞」從頭自動播放。
   */
  sync?: boolean
  /**
   * 只出現在浮層啟動時「取最後一份稿」的回覆(2026-11-16):OverlayShow 比浮層就緒還早送達、
   * 事件被丟掉時,告訴浮層這是一次還沒播放的「開始提詞」。見 shared/pendingShow.ts。
   */
  autoplay?: boolean
}

export interface CloudTranscribeArgs {
  baseUrl: string
  apiKey: string
  model: string
  /** WAV 編碼的 16kHz 單聲道音訊 */
  audio: Uint8Array
  language?: string
}

export type Unsubscribe = () => void

/** 錄影前自檢要的視窗/螢幕幾何(非除錯用,正式版也可用) */
export interface PrecheckGeometry {
  platform: string
  exists: boolean
  visible: boolean
  bounds: { x: number; y: number; width: number; height: number } | null
  displays: Array<{
    id: number
    primary: boolean
    scaleFactor: number
    bounds: { x: number; y: number; width: number; height: number }
    workArea: { x: number; y: number; width: number; height: number }
  }>
}

/** 浮層視窗層級的除錯資訊(main 端可取得的幾何/可見性/DPI) */
export interface DebugOverlayInfo {
  x: number
  y: number
  width: number
  height: number
  visible: boolean
  scaleFactor: number
  /** 浮層目前所在螢幕的工作區(判斷是否被工作列或其他螢幕切掉) */
  workArea: { x: number; y: number; width: number; height: number }
  displayBounds: { x: number; y: number; width: number; height: number }
}

export interface Api {
  // 設定
  getSettings(): Promise<AppSettings>
  /** opts.morph：浮層形態動畫期間的旗標寫入，main 不預先改視窗尺寸（尺寸由動畫每幀接手） */
  setSettings(patch: Record<string, unknown>, opts?: { morph?: boolean }): Promise<AppSettings>
  onSettingsChanged(cb: (s: AppSettings) => void): Unsubscribe
  /** 設定落盤失敗(2026-10-20):訊息為人看得懂的說明 */
  onPersistFailed(cb: (message: string) => void): Unsubscribe
  /** 啟動時設定檔損毀 → 已回退預設值並備份原檔的說明;單次取出 */
  startupNotice(): Promise<StartupNotice | null>

  // 浮層
  overlayShow(payload: OverlayShowPayload): Promise<void>
  /**
   * 主視窗改了講稿之後呼叫。只在浮層正在講同一份稿時才會推送(回傳是否同步)。
   * 與 overlayShow 的差別:同步**不會**把浮層叫出來 —— 使用者只是存了檔,
   * 他沒有要求開浮層,而突然冒出視窗是另一種干擾。
   */
  overlaySync(payload: OverlayShowPayload): Promise<boolean>
  overlayGetLastPayload(): Promise<OverlayShowPayload>
  overlayHide(): Promise<void>
  overlayToggle(): Promise<void>
  overlayIsVisible(): Promise<boolean>
  overlaySetClickThrough(v: boolean): Promise<void>
  overlaySetCaptureProtection(v: boolean): Promise<void>
  /** Mac Beta 進階擷取排除:設定並回報結果(永不拒絕;非 Mac/MAS 回 unsupported) */
  macCaptureSetBeta(v: boolean): Promise<import('./macCapture').MacCaptureStatus>
  macCaptureStatus(): Promise<import('./macCapture').MacCaptureStatus>
  overlaySetSize(w: number, h: number): Promise<void>
  /** 動畫用即時尺寸:每幀呼叫,只改視窗不落盤(結束時用 overlaySetSize 定案) */
  overlaySetSizeLive(w: number, h: number): Promise<void>
  onOverlayVisibility(cb: (visible: boolean) => void): Unsubscribe
  onOverlayLoadScript(cb: (payload: OverlayShowPayload) => void): Unsubscribe
  /** 全域熱鍵:浮層播放/暫停(main → overlay) */
  onOverlayPlayPause(cb: () => void): Unsubscribe
  /** 全域熱鍵:語速步進 ±0.1×(main → overlay) */
  onOverlaySpeedStep(cb: (dir: 1 | -1) => void): Unsubscribe
  onOverlayChapterStep(cb: (dir: 1 | -1) => void): Unsubscribe

  // 雲端語音辨識(經 main 代理)。金鑰:keysGet() 只對**主視窗**(設定頁要顯示／編輯)回明文,
  // 浮層等其他視窗只拿到遮罩值(只知道「有沒有」);cloudTranscribe 以 main 端 getUserKeys() 為準,
  // renderer 傳入的 apiKey 只是遷移期 fallback。
  cloudTranscribe(args: CloudTranscribeArgs): Promise<{ ok: boolean; text?: string; error?: string; fatal?: boolean }>
  /** 安全儲存裡的雲端金鑰(keys.enc;現在只剩語音辨識那一顆)。明文往返,見上。 */
  keysGet(): Promise<Record<string, unknown> | null>
  keysSet(keys: Record<string, unknown>): Promise<boolean>
  // 工具
  appInfo(): Promise<AppInfo>
  exportFile(args: { defaultName: string; content: string }): Promise<{ ok: boolean; filePath?: string; error?: string }>
  /**
   * 彈檔案選擇框讀入一個 JSON(資料備份的還原路徑)。
   * 走選擇框而不是由 renderer 傳路徑:後者等於把「讀整台電腦」交給 web 內容。
   */
  importJsonFile(args?: { defaultName?: string; maxBytes?: number }): Promise<{
    ok: boolean
    filePath?: string
    text?: string
    error?: string
  }>
  /** 錄影存檔:彈出儲存對話框寫入位元組 */
  saveRecording(args: { bytes: Uint8Array; defaultName: string }): Promise<{ ok: boolean; filePath?: string; error?: string }>
  /** 錄影分片落盤:開始一段(建立暫存檔) */
  videoRecordingBegin(): Promise<{ ok: boolean; error?: string }>
  /** 錄影分片落盤:送一片(500ms)。呼叫端必須自己排隊保序,見 Scripts.tsx */
  videoRecordingChunk(bytes: Uint8Array): Promise<{ ok: boolean; error?: string }>
  /** 收尾:關檔但不刪,等 save/abort 決定 */
  videoRecordingFinish(): Promise<{ ok: boolean; bytes: number; error?: string }>
  /**
   * 彈存檔對話框並把暫存檔移過去。
   * 取消對話框**不會**直接丟棄:main 會再問一次,且預設選項是「存到預設資料夾」。
   */
  videoRecordingSave(args: { defaultName: string }): Promise<{
    ok: boolean
    filePath?: string
    /** true = 使用者取消另存,改存到預設資料夾 */
    autoSaved?: boolean
    /** 可用 app://rec/<previewName> 在 App 內預覽;false 時降級為只給路徑 */
    previewName?: string
    previewable?: boolean
    /** 'discarded' = 使用者明確選擇放棄(不是錯誤) */
    error?: string
  }>
  /** 放棄這段錄影(刪暫存檔) */
  videoRecordingAbort(): Promise<void>
  /** 上次錄影中斷留下的未完成檔 */
  videoRecordingOrphans(): Promise<Array<{ path: string; bytes: number }>>
  /** 保留(移到影片資料夾)或清除未完成錄影 */
  videoRecordingResolveOrphans(args: { mode: 'keep' | 'discard' }): Promise<{ ok: boolean; moved?: number; error?: string }>
  /** 跟讀或錄影開始時呼叫:阻止系統睡眠('prevent-app-suspension') */
  powerSaveStart(): Promise<boolean>
  /** 跟讀或錄影結束時呼叫:解除電源阻擋 */
  powerSaveStop(): Promise<boolean>
  /**
   * 這台電腦還剩多少空間(位元組);見 IPC.SystemDiskSpace。
   *
   * `ok: false` = **問不到**(不是「沒有空間」)。兩者的處置完全不同:
   * 「問不到」時要回到原本的行為(照常下載),而不是告訴使用者磁碟滿了。
   */
  diskSpace(): Promise<{ ok: boolean; freeBytes?: number }>
  /** 錄影前自檢:浮層與各螢幕的幾何 */
  precheckGeometry(): Promise<PrecheckGeometry>
  /**
   * 跟讀/錄影進行中的環境指示(見 IPC.WindowCaptureIndicator)。
   * 最小化後「還在進行」原本完全不可見 —— 指示燈在機殼、畫面在工作列底下。
   */
  windowCaptureIndicator(state: { active: boolean; label?: string }): Promise<void>
  /** 設定頁「重新啟動以套用更新」:relaunch 後走正常 quit(electron-updater 在 quit 時安裝) */
  relaunchApp(): Promise<void>
  /**
   * 把主視窗叫回來(顯示 + 聚焦;主視窗不在時重建)。
   * 見 IPC.AppShowMain —— 主視窗關閉後 App 可能只剩浮層,沒有這條路
   * 使用者就再也回不到主視窗(只能重新啟動 App)。
   */
  showMain(): Promise<void>
  /** 更新已下載完成(等使用者重啟安裝);見 APP_UPDATE_DOWNLOADED */
  onUpdateDownloaded(cb: (info: UpdateDownloadedInfo) => void): Unsubscribe
  /** 分享前模擬測試:回傳主螢幕擷取縮圖(浮層應為隱形) */
  /** 目前主螢幕的實體尺寸(EDID,Windows)。ok:false 時呼叫端退回手動/假設 */
  displaySize(): Promise<{ ok: boolean; widthMm?: number; heightMm?: number; nativePxW?: number; nativePxH?: number; scaleFactor?: number; code?: string; reason?: string }>
  shareSimulation(): Promise<{
    ok: boolean
    /** 浮層所在螢幕的縮圖(相容舊欄位) */
    dataUrl?: string
    /** 全部螢幕,浮層所在的排第一 */
    shots?: Array<{ label: string; dataUrl: string; primary: boolean; hasOverlay: boolean }>
    error?: string
  }>
  /** 貼鏡模式吸附:把浮層移到螢幕上緣指定角落 */
  snapOverlayCorner(corner: 'tl' | 'tc' | 'tr'): Promise<void>
  /** 浮層置中:掉出畫面(拔螢幕/改解析度)時的保險 */
  recenterOverlay(): Promise<void>
  /**
   * 貼鏡「◎ 鎖定」:把浮層**目前位置**存成凝視錨點(一次性拖放校正)。
   * cameraLabel 來自 enumerateDevices,只做設定頁顯示用。
   */
  setGazeAnchor(cameraLabel: string): Promise<boolean>
  /**
   * 貼鏡「◉ 鏡頭」/ 進貼鏡自動停靠:moveTo 錨點。
   * 未鎖定 → 退回「上中」角落且 docked:false(stale:false);
   * 錨點所在螢幕已拔 → 同樣退回角落但 stale:true(設定頁提示重新校正)。
   */
  snapOverlayGaze(): Promise<{ docked: boolean; stale: boolean }>
  /** 設定頁凝視錨點狀態列(偏移角在 renderer 端用 calibration.ts 換算) */
  overlayGazeInfo(): Promise<GazeInfo | null>

  // ===== 開發者除錯(僅 appInfo().debug 為 true 時有效;否則 main 端一律回 null/false)=====
  /** 開啟指定視窗的 DevTools(浮層是無邊框且常開防擷取,無法右鍵檢查) */
  debugOpenDevTools(target: 'main' | 'overlay'): Promise<boolean>
  /** 讀取浮層 renderer 的狀態快照(引擎/跟讀/玻璃/視窗),未啟用或無浮層時為 null */
  debugOverlaySnapshot(): Promise<Record<string, unknown> | null>
  /** 對浮層下除錯控制(藥丸/展開/貼鏡/播放/跟讀/置中),走浮層自己的控制項 */
  debugOverlayCall(action: DebugOverlayAction): Promise<boolean>
  /** 浮層視窗層級資訊(main 端直接量,不依賴 renderer) */
  debugOverlayInfo(): Promise<DebugOverlayInfo | null>
  /** 在浮層裡跑同一套 DOM 稽核規則(見 src/renderer/src/lib/domAudit.ts) */
  debugOverlayAudit(): Promise<DomFinding[] | null>
  /**
   * 關閉視窗守衛:上報「現在關掉會丢東西」的訊息,傳 null 表示解除。
   * main 在 close 事件裡讀這個值決定要不要擋下來。
   */
  setCloseBlocker(text: string | null): Promise<boolean>
  /**
   * 通知 main「現在正在錄影」。退出前的沖刷(quitGuard)靠這個決定要不要擋下退出。
   *
   * 刻意與 setCloseBlocker 分開:那個是給人看的訊息,這個是給機器讀的事實。
   */
  setRecording(recording: boolean): Promise<boolean>
  /** 使用者確認放棄變更並關閉 */
  confirmClose(): Promise<boolean>
  /** 使用者在關閉確認對話框按了取消 */
  cancelClose(): Promise<boolean>
  /**
   * main 通知 renderer:系統剛從睡眠/待機回來(見 IPC.SystemResumed)。
   * 回傳解除訂閱的函式。沒有擷取在跑時,renderer 端會直接忽略它。
   */
  onSystemResumed(cb: () => void): () => void
  /** main 通知 renderer「有人想關視窗,請顯示確認對話框」 */
  onCloseRequested(cb: (blocker: string) => void): () => void
  /** 在檔案總管中顯示檔案 */
  revealPath(path: string): Promise<void>
  /** 用系統瀏覽器開外部連結(只准 http/https,見 IPC.OpenExternal 的註解) */
  openExternal(url: string): Promise<boolean>
  /** renderer 錯誤落盤到 main 日誌(產品化:崩潰回報的最低可行形式) */
  logFromRenderer(level: 'ERROR' | 'WARN' | 'INFO', message: string): Promise<void>
  /**
   * 記一筆結構化事件(純本機)。
   *
   * 與 logFromRenderer 的差別:那個是自由文字,這個帶錯誤碼與已遮蔽的欄位,
   * 診斷報告靠它統計。**不要**用 logFromRenderer 記會需要被統計的事。
   */
  logEvent(payload: EventPayload): Promise<void>
  /**
   * 產生診斷報告(設定頁「複製診斷報告」)。
   *
   * 回傳的是**已遮蔽**的內容:不含講稿內容與 API 金鑰。
   * 遮蔽在 main 端做(shared/observability.ts 的 redactEventFields)——
   * 放在 renderer 做的話,任何一條未來新增的取值路徑都會漏掉它。
   */
  diagnosticsReport(): Promise<DiagnosticsReport>
  /**
   * 匯出診斷包（zip）：報告＋系統／顯示器資訊＋日誌，已遮蔽金鑰與使用者路徑，不含講稿內容。
   * 彈儲存對話框；取消回 { ok:false, error:'canceled' }。
   */
  diagnosticsExportBundle(): Promise<{ ok: boolean; filePath?: string; error?: string }>
  /** 開啟記錄資料夾(設定頁用) */
  openLogDir(): Promise<void>
  /**
   * 刪除**全部**本機資料(設定頁 → 疑難排解)。清單見 shared/localData.ts。
   *
   * 呼叫前 renderer 要**先**清掉自己那一側(wipeRendererLocalData,見
   * lib/wipeLocalData.ts):那一步會逐項讀回驗證,而它失敗時不該動到 main
   * 的檔案 —— 部分刪除之後又失敗,使用者面對的是「一半的資料沒了,
   * 但他不知道是哪一半」。
   *
   * 成功時這個 Promise **不會** resolve:main 刪完檔案會 `app.relaunch()` +
   * `app.exit(0)`,讓記憶體裡那一份也消失(見 IPC.DataDeleteAll 的說明 ——
   * 走一般 quit 會讓退出沖刷把剛刪掉的東西寫回來)。
   *
   * 回傳 `ok:false` 時 App **不會**重啟:有一項刪不掉時,使用者需要看到
   * 訊息並且能再按一次(重啟之後那顆按鈕還在,但他不知道還剩什麼要刪)。
   */
  deleteAllLocalData(): Promise<{
    ok: boolean
    failed: Array<{ id: LocalDataItemId; detail: string }>
  }>
}
