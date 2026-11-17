import { app, BrowserWindow, dialog, screen } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { IPC } from '@shared/types'
import { isAppUrl, type AppUrlContext } from './appUrl'
import { EXPANDED_MIN, overlayShapeDesignSize, overlayShapeMin, overlayShapeOf } from '@shared/overlayShapes'
import { saveSettingsThrottled } from './settings'
import { pickTestDisplay, placeOnDisplay } from './testDisplay'
import { logMain } from './logging'
import { trayIconPath } from './tray'
import { DEBUG } from './debug'
import { fitSizeToDisplays } from '@shared/overlayBounds'
import { isBlockedBrowserShortcut } from './appMenu'
import { applyMacPrivateCapture } from './macCaptureHost'
import { broadcastSettings, state } from './state'
import { finalizeInterruptedVideoRecording } from './videoRecording'

const isDev = !app.isPackaged

/**
 * 測試視窗放哪個螢幕(AI_TP_E2E_DISPLAY=external | "x,y")。**沒設這個環境變數就恆為 null**
 * —— 一般使用者的啟動行為完全不變。
 * 刻意不以 E2E / isPackaged 為閘門:settings-persistence 刻意不設 AI_TP_E2E,
 * 而安裝版/Portable 的冒煙與量測(scripts/measure-installed.mjs)跑的是打包版;
 * 兩者的視窗都必須一開始就在外接螢幕上(視窗 show:false 建立,位置在顯示前就定好,
 * 不會先在主螢幕閃一下)。2026-10-20:打包版曾因此開在使用者的主螢幕上。
 */
function e2eTestDisplay(): Electron.Display | null {
  const want = process.env['AI_TP_E2E_DISPLAY']
  if (!want) return null
  try {
    return pickTestDisplay(want, screen.getAllDisplays(), screen.getPrimaryDisplay().id)
  } catch {
    // 單元測試的 electron mock 沒有 screen API(開發者 shell 裡留著這個變數時會撞到)
    return null
  }
}

/**
 * 打包版頁面的 file:// URL(will-navigate 白名單用)。
 * 白名單收斂到「本 app 的 index.html」而不是任意 file:// URL:後者等於允許把
 * 本機任何 HTML(例如使用者剛下載的檔案)導進帶著 preload API 的視窗。
 */
const PROD_INDEX_URL = pathToFileURL(join(__dirname, '../renderer/index.html')).href

/**
 * 「這個 URL 是不是本 app 自己的頁面」的判斷物件。
 * 規則本體在 appUrl.ts(純函式,有單測):導航白名單與權限白名單共用**同一份**,
 * 分開寫就會有一天只改了一邊 —— 而那種不一致在測試裡看不出來。
 */
const APP_URL_CTX: AppUrlContext = {
  isDev,
  devBase: process.env['ELECTRON_RENDERER_URL'],
  prodIndexUrl: PROD_INDEX_URL
}

export function isAppOwnedUrl(url: string): boolean {
  return isAppUrl(url, APP_URL_CTX)
}

/** 視窗安全:禁新視窗;僅允許 dev server 或本 app 的 index.html 內部導航 */
export function hardenWebContents(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // 正式版：Ctrl+R／F5／Ctrl+Shift+I／F12／縮放鍵不准動到視窗（見 appMenu.ts）。
  // 選單本身已移除；這是第二層，DEBUG 時不擋（開發者要 Reload 與 DevTools）。
  if (!DEBUG) {
    win.webContents.on('before-input-event', (e, input) => {
      if (isBlockedBrowserShortcut(input)) e.preventDefault()
    })
    if (process.platform !== 'darwin') win.removeMenu()
  }
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppOwnedUrl(url)) e.preventDefault()
  })
}

/**
 * renderer 進程死掉時的處理。**先前完全沒有這個監聽。**
 *
 * 為什麼這件事對「明天要給人用」是關鍵的:
 *   `window.onerror` 與 ErrorBoundary 都只管得到「renderer 活著但畫面壞了」。
 *   真正會讓整個介面變成一片空白、而且不會自我恢復的,是進程本身死掉:
 *   GPU 崩潰(reason 'crashed')、被 OOM killer 殺掉('oom')、'killed'。
 *   在那之前,使用者的體驗是「視窗還在,但畫面卡住/全白,而且按什麼都沒反應」,
 *   開發者這邊連一行日誌都收不到。
 *
 * 處置:一律落盤 reason,然後讓主視窗重新載入。重新載入是對的選擇而不是權宜,
 *   因為 renderer 的記憶體狀態在這種情況下本來就不可能重用,而已存進
 *   IndexedDB 的內容不受影響 —— 這是這個 App 的資料模型給的紅利。
 *
 * 'clean-exit' 與 'application-exit' 不重載:那是 App 自己在正常關閉。
 *
 * 為什麼用 Set 而不是直接比對 reason:Electron 的 RenderProcessGoneReason 聯集
 * 會隨版本增刪(這個版本就沒有 'application-exit'),寫死比較會在升級後變成
 * TS2367 而編譯不過。用 Set<string> 則兩邊都在,但「哪些 reason 算正常關閉」
 * 這件事仍然寫在程式裡、而不是散在型別定義中。
 */
const BENIGN_GONE_REASONS = new Set<string>(['clean-exit', 'application-exit'])

function watchRendererHealth(win: BrowserWindow, label: string): void {
  // 視窗卡住（無回應）：實機上最難回報的一種問題。留下一行，診斷包裡才看得到「幾點幾分卡過」。
  win.on('unresponsive', () => logMain('WARN', `${label} 視窗沒有回應（unresponsive）`))
  win.on('responsive', () => logMain('INFO', `${label} 視窗恢復回應`))
  win.webContents.on('render-process-gone', (_e, details) => {
    if (BENIGN_GONE_REASONS.has(details.reason)) return
    logMain('ERROR', `${label} renderer 進程消失：reason=${details.reason} exitCode=${details.exitCode}`)
    if (win.isDestroyed()) return
    // 主視窗與浮層用同一個處置。兩者差別只在於誰需要被使用者看見:
    // 浮層掛掉時主視窗還活著,重載是無感的;主視窗掛掉時使用者只會看到一片空白,
    // 而 state.closeBlocker 還留在記憶體裡 —— 重新載入後的錯誤邊界讀得到它,
    // 於是復原畫面能說出「你剛剛正在錄音」而不是一句通用話。
    if (label !== 'main' || state.mainWindow !== win) {
      win.reload()
      return
    }
    // 錄影 stream 在 main 裡，renderer 死掉後不會再送 finish。先關檔再重載，
    // 否則新頁面首次查詢 orphan 時會錯過這一段，使用者當次工作階段看不到救援入口。
    void finalizeInterruptedVideoRecording()
      .catch((err: unknown) => {
        logMain('ERROR', `renderer 中斷後錄影關檔失敗：${err instanceof Error ? err.message : String(err)}`)
      })
      .finally(() => {
        if (state.mainWindow !== win) return
        state.isRecording = false
        if (!win.isDestroyed()) win.reload()
      })
  })
}

/**
 * @param opts.keepSize morph 動畫途中的形態旗標寫入（第十四輪）：視窗尺寸由 renderer 的彈簧
 *   每幀接手，這裡**不要**先一步把視窗瞬間跳到新形態的設計尺寸。
 *   以前 `compact: true` 一寫入就立刻 setSize(320×48)，彈簧卻還從 720×260 出發，
 *   於是視窗先縮成藥丸、再被拉回 ~650 寬、最後才收合（約 0.7 秒的閃跳）。
 *   動畫收斂時的 overlaySetSize 會走完整路徑把尺寸定案，所以這裡跳過是安全的。
 */
export function applyOverlayWindowSettings(opts: { keepSize?: boolean } = {}): void {
  if (!state.overlayWindow) return
  const o = state.settings.overlay
  state.overlayWindow.setContentProtection(o.captureProtected)
  // Mac Beta 私有擷取排除:與上面並存;非 darwin / MAS / 旗標關閉時內部直接 no-op,永不拋出
  void applyMacPrivateCapture(state.overlayWindow, o.macPrivateCapture === true)
  // 穿透時**不要求轉發滑鼠移動事件**(沒有 `{ forward: true }`)。
  //
  // 為什麼刻意不用它(而不是忘了寫):
  //   1. 官方文件說 forward 會把 mouse **move** 訊息繼續送給頁面(「讓 mouseleave
  //      之類的事件仍然產生」,見 Electron 的 Custom Window Interactions)。
  //      而這個 App 的設計是「穿透中浮層收不到任何滑鼠事件」—— 開了轉發,那句
  //      話就是假的:工具列的 hover 說明列會在穿透期間繼續被觸發。
  //   2. 更重要:轉發只有 Windows 實作,而那條路徑有一串已知缺陷
  //      (游標閃爍 electron/electron#35414、hover/enter/leave 不穩 #30808、
  //       崩潰重載後穿透卡住 #49982)。修正系列 #52633 的 44 分支回補
  //      (#54802)是在 44.7.1 才進的,比這個 repo 指定的版本晚。
  //      我們的用途完全不需要它,不用就不會踩。
  state.overlayWindow.setIgnoreMouseEvents(o.clickThrough)
  state.overlayWindow.setAlwaysOnTop(o.alwaysOnTop, 'screen-saver')
  if (!state.overlayWindow.isDestroyed()) {
    if (opts.keepSize) {
      const wantResizableNow = overlayShapeOf(o) === 'expanded'
      if (state.overlayWindow.isResizable() !== wantResizableNow) state.overlayWindow.setResizable(wantResizableNow)
      return
    }
    // 順序有意義:setSize 會被最小尺寸夾住,所以下限必須先對齊形態
    applyOverlayMinSize()
    const min = overlayShapeMin(o)
    const [w, h] = state.overlayWindow.getSize()
    // 兩道防線:setMinimumSize(擋使用者拖曳)以及這裡對「目標尺寸」本身的夾取。
    // 只有前者的話,正確性就依賴「Windows 一定會對程式化 setSize 套用最小尺寸」
    // 這個假設 —— 沒成立的話就變成「介面說最小 340、實際被允許 300」的落差,
    // 而那種落差正是這輪修掉的 bug 的形狀。
    //
    // 尺寸的來源是**形態**,不是 o.width/o.height:
    //   o.width/o.height 的語意是「使用者選的展開尺寸」(拖曳/展開時寫入)。
    //   先前這裡對三種形態都用它來 setSize,於是任何設定寫入都會把正在顯示的
    //   藥丸/貼鏡撐回展開大小 —— morph 定案時寫回的展開尺寸就是最明顯的一擊
    //   (實測:貼鏡在 250ms 到 421×170,500ms 被撐回 720×260)。
    //   藥丸要多大由 pillScale 決定、貼鏡有固定設計尺寸,只有展開形態才聽使用者的。
    const design = overlayShapeDesignSize(o)
    const targetW = Math.max(min.w, design ? design.w : o.width)
    const targetH = Math.max(min.h, design ? design.h : o.height)
    if (w !== targetW || h !== targetH) state.overlayWindow.setSize(targetW, targetH)
    // 只有展開形態的尺寸是使用者的。藥丸/貼鏡拖邊只會被下一次尺寸同步拉回 ——
    // 那是「介面允許你做一件不會成功的事」(使用者視角試用發現),所以在這兩種
    // 形態把視窗設成不可拖,讓滑鼠指標本身就不要提供那個暗示。
    // 用 isResizable() 先比對再改:這個函式會因每一次設定寫入而被叫到
    // (含 morph 期間的每一帧),無條件 setResizable 會在那裡做不必要的視窗操作。
    const wantResizable = overlayShapeOf(o) === 'expanded'
    if (state.overlayWindow.isResizable() !== wantResizable) {
      state.overlayWindow.setResizable(wantResizable)
    }
  }
}

let quitTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 關閉視窗守衛。
 *
 * 為什麼需要:在這之前關閉視窗完全沒有保護 —— 講稿編輯到一半、或正在錄影
 * 時直接關掉,內容靜默消失(renderer 一被卸載,錄影就沒有東西替它收尾了)。
 * 側欄切頁有確認,關視窗沒有,而後者損失更徹底。
 *
 * 為什麼不是 beforeunload:
 *   Electron 的 `will-prevent-unload` 預設會忽略 renderer 的 beforeunload 直接
 *   關閉,要讓它生效得另外處理;而且我們要的是「App 自己畫的對話框」,
 *   不是瀏覽器預設的「要離開此頁面嗎」。所以流程是:
 *     renderer 主動上報 blocker → close 事件 preventDefault → 通知 renderer
 *     → renderer 顯示 ConfirmDialog → 使用者回答 → confirm/cancel IPC
 *
 * 為什麼要有超時兜底:
 *   renderer 卡住或崩潰時,上面那條往返永遠不會有回應,視窗就再也關不掉了。
 *   真的不回應時改用原生對話框詢問,寧可醜一點也不要讓使用者關不掉程式。
 *
 * 為什麼不是 4 秒就彈原生框:
 *   原生 `showMessageBox` 回傳 Promise,沒有可程式化關掉的 handle。一旦它開了,
 *   使用者若接著在 App 內的 ConfirmDialog 選「取消」,那個灰白小視窗會孤零零
 *   留在畫面上關不掉 —— 而拿掉那個視窗正是這整輪重構的目的。所以 renderer
 *   還活著就多等(見 MAX_FALLBACK_ROUNDS),只有真的不回應才退回原生框。
 */
const CLOSE_PROMPT_FALLBACK_MS = 4_000
/** renderer 看起來活著卻一直不回答時,最多再等這麼多輪才退回原生對話框 */
const MAX_FALLBACK_ROUNDS = 2
let closeConfirmed = false
let closePromptTimer: ReturnType<typeof setTimeout> | null = null
/**
 * 已送出 AppCloseRequested 且還沒有人回答。
 * 刻意與計時器分開:計時器在每次重排時都會先把自己清空,而「還在問」
 * 這件事要維持到使用者真的回答為止 —— 否則連按兩次 X 就會送出兩次請求,
 * 畫面上疊兩個 ConfirmDialog,而 confirm.ts 只會保留最後一個。
 */
let closePromptPending = false
/** 已經等過幾輪沒回應(只影響是否退回原生框) */
let closePromptRounds = 0
/** app.before-quit 之後為 true:真正的退出必須繞過守衛(見 index.ts 的說明) */
let quitting = false

/** 由 index.ts 的 before-quit 呼叫 */
export function markQuitting(): void {
  quitting = true
}

function clearClosePrompt(): void {
  if (closePromptTimer) {
    clearTimeout(closePromptTimer)
    closePromptTimer = null
  }
  closePromptPending = false
  closePromptRounds = 0
}

/** renderer 按了「放棄並關閉」 */
export function forceCloseMainWindow(): void {
  clearClosePrompt()
  closeConfirmed = true
  const win = state.mainWindow
  if (win && !win.isDestroyed()) win.close()
}

/** renderer 按了「取消」 */
export function cancelCloseRequest(): void {
  clearClosePrompt()
}

/**
 * 把主視窗帶回使用者眼前(還活著就 show/focus,不在就重建)。
 *
 * 為什麼需要它(見 docs/UX_FINDINGS.md 第三輪 P0-2):主視窗關閉之後,App 可能只剩
 * 浮層活著,而浮層的空狀態指示「到主視窗『提詞講稿』頁按『開始提詞』」—— 指示一條
 * 到不了的路,比沒有指示更糟。
 *
 * 為什麼是 windows.ts 而不是留在 ipc.ts 的 handler 裡:現在有**兩個**呼叫端 ——
 * 浮層上那顆鈕(IPC.AppShowMain)與系統匣選單(tray.ts)。這種「重建/叫回」的分支
 * 寫兩份就會漂移,而漂移的症狀是其中一個入口叫不回視窗(最不可能被發現的那種:
 * 另一條路是好的)。
 */
export function showMainWindow(): void {
  const win = state.mainWindow
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return
  }
  // 重建。
  //
  // **不要**在這裡 show():createMainWindow 是 show:false,而且它自己的
  // 'ready-to-show' 才會 show。現在立刻 show 會讓使用者先看到一個還沒有任何內容的
  // 暗色空框,再換成主畫面 —— 那正是「叫回主視窗」這顆鈕不該給的體驗
  // (second-instance 走的是同一條重建路,它也只 focus)。
  const fresh = createMainWindow()
  fresh.once('ready-to-show', () => {
    if (!fresh.isDestroyed()) fresh.focus()
  })
}

function cancelQuitWhenOverlayHidden(): void {
  if (quitTimer) {
    clearTimeout(quitTimer)
    quitTimer = null
  }
}

export function createMainWindow(): BrowserWindow {
  cancelQuitWhenOverlayHidden()
  // 一律用區域變數 win 操作,不在事件觸發時重新讀 state.mainWindow:
  // second-instance 可能在舊視窗與新視窗之間交替,重讀全域會作用到錯誤的視窗。
  // 僅 e2e:AI_TP_E2E_DISPLAY 指定時把主視窗開在那台螢幕(見 testDisplay.ts);正式版為 null
  const testDisplay = e2eTestDisplay()
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    ...(testDisplay ? placeOnDisplay(testDisplay, 1180, 780, 'center') : {}),
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0d12',
    show: false,
    autoHideMenuBar: true,
    // 視窗/工作列圖示:打包版的 Windows 本來就用 exe 內嵌圖示;這一行讓 dev 與 Linux 也顯示品牌圖示
    // (否則 dev 的工作列是 Electron 原子圖示)。macOS 由 .icns 決定,忽略此欄位。
    ...(process.platform === 'darwin' ? {} : { icon: trayIconPath({ isPackaged: app.isPackaged, dirname: __dirname, resourcesPath: process.resourcesPath }, process.platform === 'win32' ? 'icon.ico' : 'tray-icon@2x.png') }),
    title: '真詞 ScriptZen',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  state.mainWindow = win

  win.on('ready-to-show', () => {
    // 測試視窗(AI_TP_E2E_DISPLAY)以不搶焦點的方式出現,避免打斷使用者正在用的程式;正式版照常 show()
    if (win.isDestroyed()) return
    if (testDisplay) win.showInactive()
    else win.show()
  })
  hardenWebContents(win)
  watchRendererHealth(win, 'main')

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 新視窗 = 新的守衛狀態(second-instance 會重建主視窗)
  closeConfirmed = false
  clearClosePrompt()

  // renderer 重載會讓它自己回報的 blocker 失效(重載後一個守衛都沒掛,
  // report() 不會再被呼叫),但 main 端這個值會留著。症狀是按 X 跳出一個
  // 「正在錄音」的警告而畫面上根本沒在錄音。renderer 端也會清一次,這裡是第二道。
  win.webContents.on('did-start-loading', () => {
    state.closeBlocker = null
    clearClosePrompt()
  })

  win.on('close', (e) => {
    if (closeConfirmed || quitting) return
    const blocker = state.closeBlocker
    // 沒有守衛就放行:使用者回答過(或本來就沒東西會掉)時,不能再被對話框困住。
    if (!blocker) return
    // 有守衛就擋 —— **包含「已經在問」的情況**。
    e.preventDefault()
    // 已經在問了:使用者又按了一次 X。此刻不能重發確認事件(ConfirmHost 會疊出
    // 第二個對話框),但**絕對不能在這裡放行** —— 那正是這個守衛存在的目的被推翻:
    // 他還沒回答「要不要保留」,未存的講稿/正在錄的那一段就沒了。
    if (closePromptPending) return
    closePromptPending = true
    win.webContents.send(IPC.AppCloseRequested, blocker)
    // 具名函式而不是內聯箭頭:它要自己重排自己(多等一輪再退回原生框)
    const onFallbackTimeout = (): void => {
      closePromptTimer = null
      if (!closePromptPending) return
      // renderer 活著 = App 內的 ConfirmDialog 已經在螢幕上了,使用者看得到、
      // 也正在回答。這時候再彈原生框只會讓兩個對話框同時存在,而原生框沒有
      // 可關閉它的 handle —— 使用者若接著選「取消」,那個灰白視窗會孤零零留著。
      // 所以先多等 MAX_FALLBACK_ROUNDS 輪(共 12 秒),真的不回應才退回原生框。
      if (!win.isDestroyed() && !win.webContents.isCrashed() && closePromptRounds < MAX_FALLBACK_ROUNDS) {
        closePromptRounds += 1
        closePromptTimer = setTimeout(onFallbackTimeout, CLOSE_PROMPT_FALLBACK_MS)
        return
      }
      // 彈原生框之前先把 pending 收掉:原生框是這條流程的最後一輪,若使用者
      // 選「取消」而 pending 還留著,下一次按 X 就會卡在「已經在問」→
      // 視窗從此再也關不掉(必須靠一個已經不在的 App 內對話框回應)。
      // 收掉之後,下一次按 X 會重跑整條流程(含新的退回計時)。
      clearClosePrompt()
      void dialog
        .showMessageBox(win, {
          type: 'warning',
          buttons: ['放棄並關閉', '取消'],
          defaultId: 1,
          cancelId: 1,
          title: '結束前確認',
          message: blocker,
          detail: '主視窗沒有回應，無法顯示 App 內的確認對話框。'
        })
        .then((res) => {
          if (res.response === 0) forceCloseMainWindow()
        })
    }
    closePromptTimer = setTimeout(onFallbackTimeout, CLOSE_PROMPT_FALLBACK_MS)
  })

  win.on('closed', () => {
    // 只在自己仍是「當前主視窗」時才清空:second-instance 會在舊視窗與新視窗
    // 關閉順序交錯時,舊視窗不可清除新視窗的參照。
    if (state.mainWindow !== win) return
    clearClosePrompt()
    state.closeBlocker = null
    state.mainWindow = null
    // 隱藏的 overlay BrowserWindow 仍會讓 Electron 保持「有視窗」,
    // 因此 window-all-closed 不會在關閉主視窗時觸發。
    if (process.platform !== 'darwin') quitWhenOverlayHidden()
  })

  return win
}

/**
 * 判斷一塊矩形是否「還算看得到」。
 * 門檻不是「完全在畫面內」而是「有足夠比例落在工作區內」——
 * 提詞時把浮層刻意推到螢幕邊緣是正常用法(只露出上半截)，
 * 用「完全在內」的標準會把這些正常狀態誤判成消失、把它拉回來。
 */
function coverageOnDisplay(win: BrowserWindow, display: Electron.Display): number {
  const [x, y] = win.getPosition()
  const [w, h] = win.getSize()
  const b = display.workArea
  const ix = Math.max(0, Math.min(x + w, b.x + b.width) - Math.max(x, b.x))
  const iy = Math.max(0, Math.min(y + h, b.y + b.height) - Math.max(y, b.y))
  return (ix * iy) / Math.max(1, w * h)
}

/**
 * 把浮層視窗的可縮放下限對齊「目前形態」的需求。
 *
 * 為什麼需要:同一個 frameless 視窗要服務三種需求完全不同的版面 —— 展開(使用者
 * 自訂,可以很窄)、藥丸(固定一列)、貼鏡(640×170)。用單一 280×40 當下限時,
 * 藥丸與貼鏡可以被縮到它們的內容放不下,而超出的部分是 overflow-hidden:
 * 使用者看到的是「按鈕被切掉、正文整段不見」,最右邊那顆(展開鈕,也是藥丸唯一
 * 的出口)甚至點不到。
 *
 * 為什麼取 min(形態下限, 目前尺寸):
 *   形態切換有動畫。若在動畫開始的瞬間就把下限拉到目標形態的需求(例如藥丸
 *   460×56 → 貼鏡 640×170 時把最小高度設成 170),OS 會立刻把視窗擘高,
 *   動畫就從一個已被夾過的尺寸起跳。取 min 之後,下限只會跟著目前尺寸走,
 *   永遠不會夾住正在跑的 morph;等 morph 定案(OverlaySetSize)時視窗已經是
 *   目標尺寸,那時算出來的就是完整的形態下限。
 */
export function applyOverlayMinSize(): void {
  const win = state.overlayWindow
  if (!win || win.isDestroyed()) return
  const min = overlayShapeMin(state.settings.overlay)
  const [curW, curH] = win.getSize()
  win.setMinimumSize(Math.min(min.w, curW), Math.min(min.h, curH))
}

/** 把浮層移到指定螢幕頂部置中,並落盤(避免下次啟動又用舊座標)。 */
function moveOverlayToDisplay(win: BrowserWindow, display: Electron.Display): void {
  const [w] = win.getSize()
  const wa = display.workArea
  win.setPosition(wa.x + Math.round((wa.width - w) / 2), wa.y + 8)
  const [x, y] = win.getPosition()
  state.settings.overlay.x = x
  state.settings.overlay.y = y
  // 節流而非同步落盤:本函式掛在 display-removed / 熱鍵 / setOverlayVisible 上,
  // 磁碟滿時同步 writeSettingsFileAtomic 會 throw 成 uncaughtException = 對話框 + 整個
  // app 退出(與下方 'moved' handler 同一個教訓);節流版有 persistCaught 兜底。退出時
  // will-quit 的 flushSettingsSave 仍會把最後一筆沖出去。
  saveSettingsThrottled(state.settings)
}

/**
 * 執行期把浮層拉回畫面內。
 *
 * createOverlayWindow 已經防護「上次座標落在已拔掉的螢幕上」,
 * 但執行中拔螢幕 / 改解析度 / 改鏡射模式會讓當下的座標失效,
 * 浮層會靜默消失——使用者在台上只能靠盲按熱鍵猜。
 * 這裡在每次顯示前與螢幕變動時補上防護。
 */
export function ensureOverlayOnScreen(): void {
  const win = state.overlayWindow
  // 不檢查 isVisible:隱藏中的浮層同樣可能已經落在畫面外,
  // 顯示前才修正正是這裡的用途。
  if (!win || win.isDestroyed()) return
  const displays = screen.getAllDisplays()
  // 還看得到就什麼都不做(允許使用者刻意貼邊)
  if (displays.some((d) => coverageOnDisplay(win, d) >= 0.5)) return
  // 否則挑「遮住最多」的那台(而非一律主螢幕),使用者接外接螢幕時浮層才不會跳離
  let best = displays[0]
  let bestCover = -1
  for (const d of displays) {
    const c = coverageOnDisplay(win, d)
    if (c > bestCover) {
      bestCover = c
      best = d
    }
  }
  moveOverlayToDisplay(win, best)
}

/** 使用者按「置頂置中」:回到主螢幕上緣正中(靠近鏡頭;名稱與行為一致見 e2e/overlay-recenter)。 */
export function recenterOverlay(): void {
  const win = state.overlayWindow
  if (!win || win.isDestroyed()) return
  moveOverlayToDisplay(win, screen.getPrimaryDisplay())
}

export function createOverlayWindow(): void {
  // 還原上次位置前先驗證還在任一螢幕範圍內:拔掉外接螢幕後舊座標會落於畫面外,
  // 不驗證的話浮層會「消失」,使用者只能刪 settings.json 救回
  const s = state.settings
  const savedPos =
    s.overlay.x !== null && s.overlay.y !== null &&
    screen.getAllDisplays().some(
      (d) =>
        s.overlay.x! >= d.bounds.x - 40 &&
        s.overlay.x! < d.bounds.x + d.bounds.width &&
        s.overlay.y! >= d.bounds.y - 40 &&
        s.overlay.y! < d.bounds.y + d.bounds.height
    )
      ? { x: s.overlay.x, y: s.overlay.y }
      : {}
  // 僅 e2e:沒有存過位置時,浮層初始位置放到 AI_TP_E2E_DISPLAY 指定的螢幕上緣正中
  const testDisplay = 'x' in savedPos ? null : e2eTestDisplay()
  // 初始尺寸就跟著還原後的形態走:直接沿用展開尺寸的話,啟動時會先出現一個
  // 720×260 的暗方塊,renderer 掛載後才被還原成藥丸(那一眼就是「閃一下」)。
  const initial = fitSizeToDisplays(
    overlayShapeDesignSize(s.overlay) ?? { w: s.overlay.width, h: s.overlay.height },
    screen.getAllDisplays().map((d) => d.workArea)
  )
  state.overlayWindow = new BrowserWindow({
    width: initial.w,
    height: initial.h,
    minWidth: EXPANDED_MIN.w,
    minHeight: EXPANDED_MIN.h,
    ...savedPos,
    ...(testDisplay ? (({ x, y }) => ({ x, y }))(placeOnDisplay(testDisplay, initial.w, initial.h, 8)) : {}),
    frame: false,
    transparent: true,
    // 底色必須是透明。BrowserWindow 的 backgroundColor 預設是 #FFF(白),
    // 而頁面只在**面板形狀內**畫東西 —— 面板的四個圓角外是透明的,於是那四塊
    // 三角形露出的是視窗的白底,而它們的外緣就是視窗矩形(方角)。
    // `transparent: true` 不代表底色透明 —— 那是兩個分開的設定。
    // (同一輪修掉的另一層是視窗的系統材質;兩層都看不見於頁面稽核。)
    backgroundColor: '#00000000',
    // 防禦性設定,不是白角落的根因:本輪實測到的白角落來自底色與系統材質
    // (兩者都在本檔內修掉)。這一行留著的理由是 frameless + resizable 在某些
    // Windows 版本上會讓 DWM 沿視窗矩形畫一圈邊框,而那種邊框也是 web 內容
    // 之外的合成結果、CSS 改不掉;thickFrame:false 拿掉那個可能性,成本零。
    thickFrame: false,
    hasShadow: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    paintWhenInitiallyHidden: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  // 底色必須是透明,而且**要在視窗存在之後顯式設一次**。
  //
  // 為什麼(使用者看得到的缺陷:浮層「四個角有白邊、應該是弧線卻變成方正的」):
  //   頁面只在**面板形狀內**畫東西,面板的四個圓角外是透明的 —— 那四塊三角形
  //   露出的是**視窗自己的底色**,而 BrowserWindow 的 backgroundColor 預設是
  //   #FFF(白)。它們的外緣就是視窗矩形(方角),所以看起來就是「白色的方角」。
  //   實測(200% DPI,對照值是「把視窗搬走」的同一塊桌面):
  //     白底: 246,245,244,…  桌面: 43,43,43,…
  //     底色透明後: 41,41,41,…
  //   `transparent: true` 不管底色 —— 那是兩個分開的設定。
  //
  // 為什麼上面的選項不夠、還要在這裡再設一次:
  //   選項在建立時不會生效(`getBackgroundColor()` 仍回 #FFFFFF),建立後呼叫
  //   才會(同一支探針:240 → 38≈桌面)。兩個都留:選項是意圖,這一行是實際生效的。
  //
  // **不要再呼叫 setBackgroundMaterial**:它把底色重設回 #FFF。實測順序
  //   (setBackgroundColor(透明) → 量:37=桌面;setBackgroundMaterial('none')
  //    → 量:232=白、getBackgroundColor 回 #FFFFFF)。而材質本身也不該用:
  //   它是畫在**視窗矩形**上的(DWM),展開面板是圓角矩形,四個角會各露出一塊
  //   方形材質補丁 —— 同一輪量到:展開形態下切換該設定會改變視窗矩形 95.4%
  //   的像素、平均 165 級。這是兩層同源的缺陷,一起關掉。
  state.overlayWindow.setBackgroundColor('#00000000')
  state.overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  applyOverlayWindowSettings()
  hardenWebContents(state.overlayWindow)
  watchRendererHealth(state.overlayWindow, 'overlay')
  state.overlayWindow.webContents.on('did-start-loading', () => state.pendingShow.onLoadStart())

  state.overlayWindow.on('hide', () => {
    notifyOverlayVisibility(false)
    overlayVisibilityHook?.(false)
  })
  state.overlayWindow.on('show', () => {
    notifyOverlayVisibility(true)
    overlayVisibilityHook?.(true)
  })
  // 記住使用者拖過的位置:走 settings 的統一節流(單一 pending 寫入源,
  // 退出時在 will-quit 一次沖刷)。刻意不再自己 setTimeout + 直呼 saveSettings:
  // 那條路沒有 try/catch,磁碟滿時 timer callback 同步 throw = uncaughtException
  // =「無法復原的錯誤」對話框 + 整個 app 退出(第十輪修掉的缺陷)。
  state.overlayWindow.on('moved', () => {
    if (!state.overlayWindow || state.overlayWindow.isDestroyed()) return
    const [x, y] = state.overlayWindow.getPosition()
    state.settings.overlay.x = x
    state.settings.overlay.y = y
    saveSettingsThrottled(state.settings)
  })
  state.overlayWindow.on('closed', () => {
    overlayVisibilityHook?.(false)
    state.overlayWindow = null
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    state.overlayWindow.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/#/overlay`)
  } else {
    state.overlayWindow.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'overlay' })
  }
}

/**
 * 穿透是**單向門**,這裡是門把。
 *
 * 為什麼需要它(2026-10-16 使用者回報「滑鼠穿透後卡死,只能強制結束程式」):
 *   `setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件 —— 工具列的每一顆鈕、
 *   狀態點的 title、底欄整條全部到不了,而原本唯一的解除入口是**主視窗的設定頁開關**。
 *   那顆開關在真實情境裡等於不存在:浮層可能蓋在簡報軟體上、主視窗在另一台螢幕或
 *   最小化,於是使用者只能強制結束程式。
 *
 * 為什麼**兩個方向**都解除(而不是只在重新顯示時):
 *   `toggleOverlay` 熱鍵的第二下(顯示)原本就會解除,但 `hideOverlay`(一步藏起來)
 *   過去只呼叫 hide —— 於是「按熱鍵 → 浮層消失、滑鼠回來了,但設定裡還是穿透中」,
 *   下次顯示時工具列又不能點,而畫面上只有一句「穿透中」。把解除放在這裡(而不是
 *   各自的 if 分支)是刻意的:任何把浮層藏起來或叫出來的使用者動作都該取回滑鼠,
 *   而這個函式正是那些動作的**唯一入口**(呼叫端見 ipc.ts:熱鍵 toggle / hide、
 *   OverlayShow、OverlayHide、OverlayToggle、以及系統匣選單 tray.ts)。
 *
 * 為什麼可以無條件清:這個函式只由使用者動作呼叫(退出與清理路徑都不會呼叫它),
 * 而重新開啟穿透的成本是一下點擊(工具列或設定頁開關),卡死的成本是重啟程式。
 * 為什麼要落盤:讓「取回滑鼠」活過重啟 —— 使用者不該在下一次啟動時再想一次
 * 「我上次是怎麼出來的」。
 */
export function releaseClickThrough(): void {
  if (!state.settings.overlay.clickThrough) return
  state.settings.overlay.clickThrough = false
  // 節流而非同步落盤,理由同 moveOverlayToDisplay(熱鍵/系統匣路徑,磁碟滿不能變成退出)。
  saveSettingsThrottled(state.settings)
  applyOverlayWindowSettings()
  broadcastSettings()
}

/**
 * 浮層顯示狀態的掛鉤 —— ipc.ts 用它在浮層顯示時才掛播放/語速/章節熱鍵(syncOverlayHotkeys)。
 * 用掛鉤而不是直接 import:ipc.ts 已經 import 這個檔,反過來會形成循環。
 */
let overlayVisibilityHook: ((visible: boolean) => void) | null = null
export function setOverlayVisibilityHook(fn: ((visible: boolean) => void) | null): void {
  overlayVisibilityHook = fn
}

export function setOverlayVisible(visible: boolean): void {
  if (!state.overlayWindow || state.overlayWindow.isDestroyed()) {
    if (visible) createOverlayWindow()
    else return
  }
  const win = state.overlayWindow!
  releaseClickThrough()
  if (visible) {
    // 顯示前先確認還在畫面上(執行中拔螢幕的情況),否則使用者會以為熱鍵壞了
    ensureOverlayOnScreen()
    win.showInactive() // 不搶焦點，避免打斷正在使用的應用
  } else {
    win.hide()
  }
}

/**
 * 浮層顯示狀態廣播。
 *
 * 為什麼也要送給浮層自己:
 *   浮層被隱藏(熱鍵/工具列 ✕)後視窗仍然活著,裡面的 renderer 照常跑 —— 語音跟讀
 *   一旦啟動就會繼續開著麥克風與 Whisper 轉錄,指示燈亮著、CPU 照燒,而畫面上
 *   什麼都看不到。浮層需要知道「我被藏起來了」才有辦法自己收手。
 *   只送主視窗(原本的寫法)時,浮層是唯一不知道這件事的一方。
 */
/**
 * 睡眠/待機回來的廣播(見 index.ts 的 powerMonitor)。
 *
 * 兩個視窗都送:主視窗要靠它判斷「有沒有擷取在跑、要不要說話」,浮層則可能在
 * 跑語音跟讀。**main 端不判斷誰需要它** —— main 不知道 renderer 手上還有沒有
 * 擷取,猜錯的方向只有一種(在沒錄音時吵使用者),而那比不通知更糟。
 */
export function notifySystemResumed(): void {
  for (const win of [state.mainWindow, state.overlayWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send(IPC.SystemResumed)
  }
}

export function notifyOverlayVisibility(visible: boolean): void {
  // 兩邊都要查 isDestroyed:hide/show 事件與主視窗銷毀交錯時(關主視窗的同時
  // 熱鍵藏浮層),對已銷毀 webContents.send 會丟例外並沿事件 handler 直上退出。
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send(IPC.OverlayVisibilityChanged, visible)
  }
  if (state.overlayWindow && !state.overlayWindow.isDestroyed()) {
    state.overlayWindow.webContents.send(IPC.OverlayVisibilityChanged, visible)
  }
}

/** 主視窗關閉後的浮層續命寬限;到期仍可見則再等一輪,隱藏後退出整個 app */
const QUIT_GRACE_MS = 10_000
export function quitWhenOverlayHidden(): void {
  if (process.platform === 'darwin' || state.mainWindow || quitTimer) return
  quitTimer = setTimeout(() => {
    quitTimer = null
    // 使用者可能在寬限期間以第二個 instance 重新開啟主視窗。
    if (state.mainWindow) return
    const overlayVisible =
      state.overlayWindow !== null && !state.overlayWindow.isDestroyed() && state.overlayWindow.isVisible()
    if (overlayVisible) quitWhenOverlayHidden()
    else app.quit()
  }, QUIT_GRACE_MS)
}
