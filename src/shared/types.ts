// ===== 共用型別與 IPC 通道定義（main / renderer 共用）=====

import type { E2EEnv } from './e2eEnv'
import { DEFAULT_PACE_CPM } from './scrollPace'

/** 浮層顯示模式:scroll=連續捲動 / phrase=逐句短語 / karaoke=逐詞高亮 / bullet=要點 */
export type OverlayDisplayMode = 'scroll' | 'phrase' | 'karaoke' | 'bullet'

export interface OverlaySettings {
  clickThrough: boolean
  captureProtected: boolean
  /** Mac 專用 Beta「進階擷取排除(私有 API)」。預設關;僅 darwin 直發版有效,MAS 建置不含。未實機驗證。 */
  macPrivateCapture: boolean
  displayMode: OverlayDisplayMode
  /** 緊緻藥丸模式(Dynamic Island 式;折疊成小條,展開恢復) */
  compact: boolean
  /** 貼鏡模式:窄條浮層貼近攝影機(<5cm),當前行鎖定鏡頭下方 ~2° 視角,眼神自然 */
  lensMode: boolean
  /**
   * 藥丸倍率(0.8×–1.3×,1.00× = 320×48)。
   *
   * 為什麼是設定而不是常數:島的大小是「螢幕大小 / DPI / 視力 / 桌面留白」的問題，
   * 不是美感偏好。只縮放膠囊本體，字級與 28px 觸控目標不變(縮小觸控目標是無障礙問題)。
   * 合法性由 @shared/overlayShapes 的 clampPillScale 把關(設定檔可能被手改)。
   */
  pillScale: number
  fontSize: number
  lineHeight: number
  /**
   * 字間距(em,0–0.2;0 = 不加)。中文提詞常見的疏排需求 —— 行高管「行與行」,
   * 這個管「字與字」。只作用在正文(.tp-text),不影響工具列與徽章。
   * CSS letter-spacing 會改變 scrollHeight,引擎的 ResizeObserver 會自動重量測。
   */
  letterSpacing: number
  /**
   * 定時捲動的目標時長(分鐘,0 = 關閉):給了就以「可捲動距離 ÷ 時長」反推
   * 速度,蓋過語速推導 —— 「十分鐘報告就是十分鐘」。中途改稿會自然重算
   * (速度每 tick 讀一次)。未量測(藥丸/貼鏡)時退回一般速度。
   */
  timedScrollMin: number
  /** 閱讀線(焦點線):只在「連續捲動」顯示;逐句/逐詞/要點本身就把焦點放在畫面中央,不需要。 */
  guideLine: boolean
  /** 閱讀線位置,佔浮層文字區高度的比例(0.15–0.6;業界建議在上三分之一) */
  guideLinePos: number
  /** 閱讀線粗細 px(1–6) */
  guideLineWidth: number
  /** 連續捲動的欄寬(每行最多幾個中文字);0 = 跟著浮層寬度 */
  columnChars: number
  /** 浮層按下播放後的倒數秒數(0 = 不倒數,最多 5);錄影前已倒數過則略過,不重複 */
  playCountdown: number
  /**
   * 連續捲動的**目標語速**(中文字/分)。這是使用者調的那個旋鈕。
   *
   * 為什麼不存 px/s:同一個 px/s 在不同字級下的字速差 3.5 倍(9 px/s 在 30px
   * 字級是 233 字/分,在 16px 字級是 820 字/分),所以用 px/s 存的「你的語速」
   * 只要使用者動了字級就不再是他的語速。換算、預設值與文獻出處見
   * shared/scrollPace.ts;`speed` 在 settings 裡已不再存在(欄位整條移除,
   * 舊設定檔的值被忽略)。
   */
  paceCpm: number
  /** phrase/karaoke 模式速度倍率,1 = 120 WPM 基準 */
  rate: number
  mirror: boolean
  opacity: number // 0.1 - 1.0 (整體視窗內容不透明度)
  width: number
  height: number
  /** 最後位置;null = 從未移動過,用系統預設。用 x|null 而非 0 免得 (0,0) 誤判 */
  x: number | null
  y: number | null
  alwaysOnTop: boolean
  /**
   * 貼鏡凝視錨點(DESIGN_RESEARCH P0-1):一次性拖放校正出的「鏡頭正下方」停靠位置。
   *
   * 流程:進貼鏡 → 把浮層拖到攝影機正下方 → 按工具列「◎ 鎖定」→ 之後每次進貼鏡
   * 自動 moveTo 停靠到這裡(磁吸)。null = 從未校正,此時貼鏡的吸附退回「上中」角落,
   * 而且**完全不自動移動**(沒有錨點的自動位移只會把使用者剛拖好的位置拽走)。
   *
   * x/y 是 DIP 絕對座標(與 overlay.x/y 同一套);displayId 用來偵測「校正後拔了螢幕」
   * (stale → 退回角落吸附並提示重新校正,而不是把浮層停到錯的螢幕上)。
   * cameraLabel 是鎖定當下的攝影機名稱,只做顯示 —— 它讓「這個錨點是校給哪台相機的」
   * 在設定頁可讀,而不是一個沒有出處的座標。
   */
  gazeAnchor: GazeAnchor | null
}

/** 貼鏡凝視錨點(見 OverlaySettings.gazeAnchor) */
export interface GazeAnchor {
  x: number
  y: number
  displayId: number
  cameraLabel: string
}

/**
 * 凝視錨點的量化狀態(OverlayGazeInfo 的回傳;角度在 renderer 端算 ——
 * px→cm 的 96dpi 假設住在 renderer/lib/calibration.ts,main 不 import renderer)。
 *
 * offsetPx = 錨點座標距螢幕物理上緣的距離 + 文字帶頂緣在貼鏡視窗內的偏移
 * (LENS_BAND_TOP_PX)。角度 = atan(實體偏移 ÷ 臉距),「眼神自然」因此是個數字。
 */
export interface GazeInfo {
  /** false = 從未鎖定(其餘欄位為 null) */
  anchored: boolean
  /** true = 錨點所在螢幕已不在(拔螢幕/換桌機),需要重新校正 */
  stale: boolean
  /** 螢幕物理上緣 → 文字帶頂緣的垂直距離(px,未校正或 stale 時 null) */
  offsetPx: number | null
  /** 鎖定當下的攝影機名稱 */
  cameraLabel: string | null
}

export interface SttSettings {
  engine: 'local' | 'cloud'
  localModel: 'tiny' | 'base' | 'small'
  language: string // 'zh' | 'en' | 'auto'
  cloud: {
    baseUrl: string // OpenAI 相容，例如 https://api.groq.com/openai/v1
    apiKey: string
    model: string // 例如 whisper-large-v3
  }
}

export interface HotkeySettings {
  toggleOverlay: string // e.g. Ctrl+Alt+T
  hideOverlay: string
  /** 浮層播放/暫停(全域) */
  playPause: string
  /** 語速倍率 +0.1×(全域) */
  speedUp: string
  /** 語速倍率 −0.1×(全域) */
  speedDown: string
  /** 浮層跳到下一章(全域) */
  nextChapter: string
  /** 浮層跳到上一章(全域) */
  prevChapter: string
}

/** 個人化校準檔案（IPD 眼距 + 語速量測產出） */
export interface PersonalProfile {
  calibratedAt: number
  ipdMm: number // 使用者瞳距（mm）。來源見 ipdSource;舊檔沒有 ipdSource = 手填/預設假設,不是量測值
  /** ipdMm 的來源:measured = 虹膜尺度相機估計;manual = 使用者手填(覆蓋量測);default = 預設 63 未量測。舊檔 undefined = 視為未量測 */
  ipdSource?: 'measured' | 'manual' | 'default'
  /** 相機估計的誤差範圍(±mm);只有 ipdSource==='measured' 才有 */
  ipdErrorMm?: number
  viewingDistanceCm: number // 攝影機推估的觀看距離（cm）
  hfovDeg: number // 推估時採用的攝影機水平視場角假設
  charsPerMin: number // 個人語速（中文字/分）
  sampleSeconds: number // 語速樣本時長（秒）
  sampleChars: number // 語速樣本有效字數
  derivedFontSize: number // 由視距推導的字級（px）
  derivedSpeed: number // 由語速推導的滾動速度（px/s）
  /**
   * 一次性鏡頭校正（見 docs/plan-calibration-accuracy.md 的 W4）。
   *
   * 在一個**已知距離** scaleRefDistanceCm 上量到瞳孔像素距離 scaleRefPixelIpd
   * 之後，後續距離用 Z = scaleRefDistanceCm × scaleRefPixelIpd ÷ pixelIpd 推。
   * 這個乘積（f_x × IPD）在同一台相機、同一個人上是常數，所以兩個系統性誤差
   * （硬編 65° HFOV 與族群均值瞳距）一起被吸收掉。
   *
   * 為什麼存一對而不是一個「校正係數」：兩者單位不同（cm 與 px），存成一對
   * 在設定頁讀得出來，也對得上「你在 60cm 量到 82px」這句話。
   * 舊設定檔沒有這兩個欄位 → undefined → 走原本的 65° 假設。
   */
  scaleRefDistanceCm?: number
  scaleRefPixelIpd?: number
  /**
   * 語速量測的**每一段**樣本（見 W6）。charsPerMin 存的是時間加權的 pooled 值，
   * 而 sampleSeconds / sampleChars 記各段的總和。舊設定檔沒有這個欄位
   * → undefined → 只有單段（用總和即可還原）。
   */
  rateSamples?: Array<{ chars: number; secs: number }>
}

export interface AppSettings {
  overlay: OverlaySettings
  stt: SttSettings
  hotkeys: HotkeySettings
  personal: {
    profile: PersonalProfile | null
  }
  /**
   * 熱鍵預設的版本（見 shared/hotkeyMigration.ts）。舊設定檔沒有這個欄位 →
   * 載入時把仍是舊預設的 Alt+←/→ 換成新預設，並寫入目前版本，之後不再動。
   */
  hotkeyRev?: number
}

/** 啟動提示：設定檔損毀回退是 error；舊預設熱鍵被遷移是 info（見 main/settings.ts） */
export interface StartupNotice {
  level: 'error' | 'info'
  message: string
}

/** 目前的熱鍵預設版本：2 = 章節跳轉改為 Alt+, / Alt+.（原 Alt+←/→ 與瀏覽器上一頁衝突） */
export const HOTKEY_REV = 2

export const DEFAULT_SETTINGS: AppSettings = {
  overlay: {
    clickThrough: false,
    captureProtected: true,
  macPrivateCapture: false,
    displayMode: 'scroll',
    compact: false,
    lensMode: false,
    pillScale: 1,
    fontSize: 30,
    lineHeight: 1.7,
    letterSpacing: 0,
    timedScrollMin: 0,
    guideLine: false,
    guideLinePos: 0.33,
    guideLineWidth: 2,
    columnChars: 0,
    playCountdown: 0,
    paceCpm: DEFAULT_PACE_CPM,
    rate: 1,
    mirror: false,
    opacity: 0.92,
    width: 720,
    height: 260,
    x: null,
    y: null,
    alwaysOnTop: true,
    gazeAnchor: null
  },
  stt: {
    engine: 'local',
    localModel: 'base',
    language: 'zh',
    cloud: {
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: '',
      model: 'whisper-large-v3'
    }
  },
  hotkeys: {
    toggleOverlay: 'Control+Alt+T',
    hideOverlay: 'Control+Alt+H',
    playPause: 'Alt+K',
    speedUp: 'Alt+Up',
    speedDown: 'Alt+Down',
    // Alt+, / Alt+.（鍵帽上的 ‹ ›）。不用 Alt+←/→：那是瀏覽器與檔案總管的上一頁／下一頁；
    // 也不用 Ctrl+Alt+方向：部分 Intel 顯示驅動拿它旋轉螢幕。理由與遷移見 shared/hotkeyMigration.ts
    nextChapter: 'Alt+.',
    prevChapter: 'Alt+,'
  },
  personal: {
    profile: null
  },
  hotkeyRev: HOTKEY_REV
}

// ===== IPC 通道 =====
export const IPC = {
  SettingsGet: 'settings:get',
  SettingsSet: 'settings:set',
  OverlayShow: 'overlay:show',
  OverlayGetLastPayload: 'overlay:get-last-payload',
  /**
   * renderer → main:主視窗改了正在提詞的那一份稿,請浮層換稿。
   * 與 OverlayShow 的差別是不會把浮層叫出來(規則見 shared/overlayScript.ts)。
   */
  OverlaySync: 'overlay:sync',
  OverlayHide: 'overlay:hide',
  OverlayToggle: 'overlay:toggle',
  OverlayIsVisible: 'overlay:is-visible',
  OverlaySetClickThrough: 'overlay:set-click-through',
  OverlaySetCaptureProtection: 'overlay:set-capture-protection',
  MacCaptureSetBeta: 'mac-capture:set-beta',
  MacCaptureStatus: 'mac-capture:status',
  OverlaySetSize: 'overlay:set-size',
  /** 動畫用即時尺寸(每幀呼叫):只改視窗與記憶體設定,不落盤 */
  OverlaySetSizeLive: 'overlay:set-size-live',
  AppInfo: 'app:info',
  /**
   * 安全儲存裡的雲端金鑰(keys.enc)。
   *
   * 通道字首原本是 `ai:`—— 那時候它還服務 LLM 供應商。現在全 App 只剩雲端
   * 語音辨識一顆金鑰,舊字首會讓下一個人以為還有一條 AI 路徑。
   */
  KeysGet: 'keys:get',
  KeysSet: 'keys:set',
  CloudTranscribe: 'stt:cloud-transcribe',
  SaveRecording: 'util:save-recording',
  /**
   * 錄影分片落盤(見 src/main/videoRecording.ts)。
   *
   * 為什麼不是沿用 SaveRecording 一次把整段丟過來:那條路要把整段錄影
   * 攢在 renderer 記憶體、一次性過 IPC。任何一環失敗就是整段沒了,而且
   * 視窗被銷毀時 onstop 根本不會跑 —— 分片先寫到磁碟才是 OS 關機 / crash
   * 之後還找得回來的唯一原因。
   */
  VideoRecordingBegin: 'util:video-recording-begin',
  VideoRecordingChunk: 'util:video-recording-chunk',
  VideoRecordingFinish: 'util:video-recording-finish',
  VideoRecordingSave: 'util:video-recording-save',
  VideoRecordingAbort: 'util:video-recording-abort',
  /** 啟動時找回上次錄影中斷留下的暫存檔 */
  VideoRecordingOrphans: 'util:video-recording-orphans',
  VideoRecordingResolveOrphans: 'util:video-recording-resolve-orphans',
  ShareSimulation: 'system:share-simulation',
  DisplaySize: 'system:display-size',
  OverlaySnapCorner: 'overlay:snap-corner',
  OverlayRecenter: 'overlay:recenter',
  /** 貼鏡「◎ 鎖定」:把浮層目前位置存成凝視錨點 */
  OverlaySetGazeAnchor: 'overlay:set-gaze-anchor',
  /** 貼鏡「◉ 鏡頭」/ 進貼鏡自動停靠:moveTo 錨點(無錨點或 stale 退回上中角落) */
  OverlaySnapGaze: 'overlay:snap-gaze',
  /** 設定頁凝視錨點狀態列(偏移角量化) */
  OverlayGazeInfo: 'overlay:gaze-info',
  RevealPath: 'util:reveal-path',
  /**
   * 用系統瀏覽器開一個外部連結。
   *
   * 為什麼需要:setWindowOpenHandler 一律 deny(見 windows.ts 的 hardenWebContents),
   * 所以 renderer 沒有任何方式讓使用者點開一個連結。而「查看教學」「回報問題」
   * 這種下一步一定得給連結 —— 否則使用者只能自己把網址抄到瀏覽器,而那一抄
   * 通常就等於放棄。
   *
   * 只准 http/https:renderer 傳 file:// 或 javascript: 進來時,
   * 等於讓 web 內容開啟本機檔案或注入腳本,那不是「開連結」。
   */
  OpenExternal: 'util:open-external',
  ExportFile: 'util:export-file',
  /**
   * 讀入一個 JSON 檔(資料備份的還原路徑)。
   *
   * 為什麼需要一個新通道:`util:export-file` 有了,但沒有任何一條能讀檔。
   * 沒有它,使用者只能匯出、不能帶著資料換機 —— 而「能產出資料、卻不給人
   * 帶走」的工具會定期吃掉自己的產品(見 renderer/src/lib/backup.ts 檔頭)。
   *
   * 主動彈檔案選擇框,不接受任意路徑:renderer 傳字串過來讓 main 讀檔,
   * 等於把「讀整台電腦」的能力交給 web 內容。選擇框讓使用者自己指定檔案,
   * 這是 Electron 在這種情境下的標準做法。
   */
  ImportJsonFile: 'util:import-json-file',
  LogFromRenderer: 'util:log-from-renderer',
  /**
   * 記一筆結構化事件(純本機,見 shared/observability.ts 檔頭的邊界說明)。
   *
   * 為什麼不直接沿用 LogFromRenderer:那條通道的 message 是自由文字,而診斷
   * 報告要統計的是**錯誤碼**。讓事件帶自己的代碼,「使用者貼上報告」才連得
   * 上「這台機器上發生過什麼」。同一件事寫兩次(一次自由文字、一次事件)
   * 會產生兩套沒有共同識別碼的紀錄,而那正是這一層要消滅的問題。
   */
  LogEvent: 'util:log-event',
  /** 產生診斷報告(設定頁「複製診斷報告」) */
  DiagnosticsReport: 'util:diagnostics-report',
  /** 匯出診斷包（zip：報告＋系統資訊＋日誌），彈儲存對話框 */
  DiagnosticsExportBundle: 'util:diagnostics-export-bundle',
  OpenLogDir: 'util:open-log-dir',
  /**
   * 刪除**全部**本機資料(見 shared/localData.ts 的清單)。
   *
   * 為什麼要有這一條:這個 App 對使用者的承諾是「資料只在你的電腦」,
   * 而承諾的另一半是「那你也要能讓我把它從我的電腦刪掉」。在這之前,
   * 使用者唯一的辦法是自己找到 `%APPDATA%` 底下的資料夾手動砍。
   *
   * 成功時 main 會 `app.relaunch()` + `app.exit(0)`,所以呼叫端的 Promise
   * **不會** resolve。**刻意不走一般的 quit**:那條路會經過 quitGuard 的
   * 退出前沖刷與 will-quit 的設定節流落盤,兩者都會把剛剛刪掉的東西
   * 重新寫回磁碟(pending 的講稿寫回 IndexedDB、settings.json 重新產生)。
   */
  DataDeleteAll: 'data:delete-all-local',
  // events (main -> renderer)
  OverlayVisibilityChanged: 'overlay:visibility-changed',
  /**
   * main → renderer:系統剛從睡眠/待機回來(見 main/index.ts 的 powerMonitor)。
   *
   * 為什麼需要:睡眠會讓既有的麥克風軌(以及它的錄影 MediaRecorder)失效,
   * 而那是**靜默**的 —— 畫面還在寫「跟讀中」,浮層卻一個字都不會再前進。
   * renderer 沒有辦法可靠地分辨「這是 resume」還是「一次普通的視窗 focus」,
   * 所以由 main 送過來。
   */
  SystemResumed: 'system:resumed',
  OverlaySettingsChanged: 'overlay:settings-changed',
  /** main → 所有視窗:設定落盤失敗(userData 不可寫/磁碟滿);一連串失敗只報第一次 */
  PersistFailed: 'app:persist-failed',
  /** renderer → main:啟動時設定檔損毀已回退預設值的說明(單次取出;沒有則 null) */
  StartupNotice: 'app:startup-notice',
  /** main → overlay:帶著講稿內容顯示浮層(與 OverlayShow 同 payload,見 preload 的 onOverlayLoadScript) */
  OverlayLoadScript: 'overlay:load-script',
  /** 全域熱鍵:浮層播放/暫停(main → overlay) */
  OverlayPlayPause: 'overlay:play-pause',
  /** 全域熱鍵:語速步進 ±0.1×(main → overlay) */
  OverlaySpeedStep: 'overlay:speed-step',
  OverlayChapterStep: 'overlay:chapter-step',
  // ===== 開發者除錯(UI/UX debug 支援;僅 src/main/debug.ts 的 gate 成立時才有作用)=====
  /** 開啟指定視窗的 DevTools(浮層是無邊框視窗,無法右鍵檢查) */
  DebugOpenDevTools: 'debug:open-devtools',
  /** 讀取浮層 renderer 的狀態快照(window.__debugSnapshot) */
  DebugOverlaySnapshot: 'debug:overlay-snapshot',
  /** 對浮層下除錯控制(藥丸/展開/貼鏡/播放),走浮層自己的控制項 */
  DebugOverlayCall: 'debug:overlay-call',
  DebugOverlayAudit: 'debug:overlay-audit',
  /** 浮層視窗層級資訊(幾何/可見/DPI/螢幕) */
  DebugOverlayInfo: 'debug:overlay-info',

  // 關閉視窗守衛:renderer 主動宣告「現在關掉會丢東西」,main 在 close 事件裡擋下來
  AppSetCloseBlocker: 'app:set-close-blocker',
  /**
   * 「現在正在錄影」的事實通知。
   *
   * 為什麼需要獨立的一個 channel 而不是去讀 closeBlocker 的字串:closeBlocker
   * 是給人看的訊息,而且同時涵蓋「講稿沒存」與「正在錄影」兩種情況。退出前的
   * 沖刷只該在後者發生 —— 拿字串去做 substring 比對,等於把安全行為綁在一句
   * 可能被改寫的文案上。
   */
  AppSetRecording: 'app:set-recording',
  AppCloseRequested: 'app:close-requested',
  AppConfirmClose: 'app:confirm-close',
  AppCancelClose: 'app:cancel-close',
  /** 跟讀/錄影期間阻止系統睡眠(見 ipc.ts 的 powerSaveBlocker 說明) */
  PowerSaveStart: 'app:powersave-start',
  PowerSaveStop: 'app:powersave-stop',
  /**
   * 這台電腦還有多少空間(見 main/diskSpace.ts)。
   *
   * 為什麼需要一條自己的 IPC:語音模型是 75–500MB 的下載,而 renderer **沒有**
   * 任何辦法知道磁碟剩多少(Web 平台刻意不給)。少了這個數字,「磁碟滿了」
   * 只能表現成「下載失敗」—— 而我們對下載失敗說的是「確認網路/代理」。
   * 那是一個自信但錯誤的診斷,而它會把使用者導去查他的網路。
   */
  SystemDiskSpace: 'system:disk-space',
  PrecheckOverlayGeometry: 'precheck:overlay-geometry',
  /** 設定頁「重新啟動以套用更新」:relaunch 後以 exit 結束目前實例 */
  AppRelaunch: 'app:relaunch',
  /**
   * 叫回主視窗(浮層工具列 / 浮層空狀態)。
   *
   * 為什麼需要一條自己的 IPC:主視窗關閉之後,浮層可能就是 App 的全部(浮層是
   * skipTaskbar,沒有工作列按鈕),
   * 而浮層的空狀態還在指示「到主視窗按開始提詞」—— 那扇窗唯一的重建路徑
   * 本來是「再啟動一次 App」(second-instance)。沒有這條路,那句指示就是死路,
   * 而「關閉主視窗」正是簡報中常見的操作。
   */
  AppShowMain: 'app:show-main',
  /**
   * 跟讀/錄影進行中的環境指示:主視窗標題 + 工作列閃爍 + 系統匣圖示(P2 附錄 #1)。
   * renderer 上報 active/label,main 負責 setTitle / flashFrame / 換匣圖示(平台降級自然:
   * macOS 的 flashFrame 是 dock 退避一次)。
   *
   * **匣那一項不受主視窗存在與否影響**(它寫在視窗守衛之外):錄影中把主視窗關掉時,
   * 它是唯一還說得出「還在錄」的表面。見 main/ipc.ts 的順序註解與
   * `__tests__/captureIndicatorTray.test.ts`。
   */
  WindowCaptureIndicator: 'app:capture-indicator'
} as const

// ===== main → renderer 事件(不走 ipcMain.handle 的一類)=====
/**
 * 更新已下載完成,等使用者重啟安裝。
 *
 * 為什麼要是具名常數而不是兩端各寫一次魔法字串:updater.ts 送、preload 收,
 * 字串各寫一次的話改一邊就靜默斷線(與 'overlay:load-script' 同一個教訓)。
 */
export const APP_UPDATE_DOWNLOADED = 'app:update-downloaded'

export interface UpdateDownloadedInfo {
  version: string
  /** release notes(已截斷,見 updater.ts) */
  releaseNotes: string
}

// ===== 資料模型 =====
export interface Script {
  id?: number
  title: string
  content: string
  tags?: string[]
  createdAt: number
  updatedAt: number
  lastUsedAt?: number
}

/** 浮層除錯控制的動作(實作為點擊浮層自己的控制項,走真實路徑) */
export type DebugOverlayAction =
  | 'compact'
  | 'expand'
  | 'lens'
  | 'exit-lens'
  | 'play'
  | 'pause'
  | 'follow'
  | 'recenter'

/**
 * 單筆 DOM 稽核結果的形狀。
 *
 * 定義在這裡而不是 src/renderer/src/lib/domAudit.ts 的原因:同一個形狀要跨越
 * 三個地方 —— renderer 的規則實作、除錯面板的顯示、以及 main 端轉手
 * executeJavaScript 回傳值時的型別。規則實作以 `import type` 取用,
 * 型別匯入會被完全抹除,所以不會破壞「DOM 稽核函式必須能序列化」的契約。
 */
export interface DomFinding {
  kind: string
  text: string
  /**
   * 這一筆是「問題」。同一份回傳陣列的最後一項會是 kind = '__tally',
   * text 放著每條規則的**評估次數**(JSON)。
   *
   * 為什麼需要它:`thin-slider` 曾經存在三輪、註解寫得很完整、看起來在工作,
   * 但它**一次都沒有觸發過** —— 因為它量的東西根本量不到。沒有計數,
   * 「從不觸發的規則」與「很有用的規則」在報告裡長得一模一樣(都是 0 筆問題)。
   *
   * 為什麼塞在陣列裡而不是另開一個回傳值:`page.evaluate(fn)` 只能序列化
   * 回傳值,而改變回傳型別會讓所有既有呼叫端(包括 e2e spec 與稽核腳本)
   * 一起壞掉。附加最後一項是唯一不破壞既有契約的做法。
   */
}

export interface AppInfo {
  version: string
  /** 建置編號（git 短雜湊；非 git 建置為 'dev'）。回報問題時用來對應到確切的原始碼 */
  buildId: string
  platform: string
  userDataPath: string
  /** 除錯能力是否啟用(判斷邏輯見 src/main/debug.ts —— 刻意排除 e2e,避免污染稽核量測) */
  debug: boolean
  /**
   * 稽核能力是否啟用(AI_TP_AUDIT=1 且未打包)。
   * 只拿來決定要不要掛「狀態強制橋」window.__auditForce,不影響任何可見 UI。
   */
  audit: boolean
  /** 以 AI_TP_E2E=1 啟動(僅未打包時成立);引導等自動彈出的 UI 在此模式下預設不出現 */
  e2e: boolean
  /**
   * 註冊失敗的全域熱鍵(已被其他程式佔用或無效)。
   *
   * 為什麼走 AppInfo 而不是只在 main 端留著:這份清單是「熱鍵沒反應」唯一的
   * 可查答案,而 e2e 需要在**測試失敗當下**讀到它 —— 否則每次只能猜。
   * DebugPanel 的診斷快照與 e2e 的失敗訊息共用同一個來源。
   */
  hotkeyConflicts: string[]
  /**
   * 已下載、待重啟安裝的更新。null = 沒有待安裝的更新。
   *
   * 為什麼要掛在 AppInfo 上而不只靠 APP_UPDATE_DOWNLOADED 廣播:那個事件是
   * **一次性**的 —— 送到時沒人在訂(更新通常在啟動 30 秒後下載完,那時
   * 使用者多半在總覽頁,而訂閱原本長在設定頁 mount 時),晚一點進設定頁
   * 就永遠看不到了。有了這個欄位,任何時候掛載的畫面都能補問回來。
   */
  updateInfo: { version: string; releaseNotes: string } | null
  /**
   * e2e 的環境情境(麥克風),由 main 讀環境變數決定。
   *
   * 存在的理由:「麥克風權限被拒」是使用者最常撞到的第一面牆,而它在 CI 上
   * 測不到(沒有麥克風,就算有也拿不到授權狀態)。renderer 靠這個值在
   * getUserMedia 的邊界注入故障,產品程式碼不需要知道有這件事。
   *
   * 打包版裡它一定是 'ok'(見 src/main/debug.ts 的 E2E_ENV)。
   */
  e2eEnv: E2EEnv
}
