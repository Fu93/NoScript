import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, powerSaveBlocker, screen, shell } from 'electron'
import { writeFile, stat } from 'fs/promises'
import {
  AppInfo,
  IPC,
  type AppSettings,
  type DebugOverlayAction,
} from '@shared/types'
import { overlayShapeOf, patchTouchesOverlayWindow } from '@shared/overlayShapes'
import { clampOverlayExpandedSize, clampOverlayLiveSize } from '@shared/overlayBounds'
import type { DebugOverlayInfo, OverlayShowPayload } from '@shared/api'
import { canSyncOverlayScript } from '@shared/overlayScript'
import { AUDIT, DEBUG, E2E, E2E_ENV } from './debug'
import { consumeStartupNotice, mergeSettingsPatch, sanitizeSettingsPatch, saveSettings, saveSettingsThrottled, setPersistFailureNotifier } from './settings'
import { stripDisplayHazards } from '@shared/displayText'
import { cloudSttHttpFailure, cloudSttThrownFailure } from './cloudSttErrors'
import { describeOutboundDenial, normalizeCloudEndpointUrl } from './outbound/outboundEndpoint'
import { getUserKeys, setUserKeys } from './secureKeys'
import { importJsonFile } from './importJsonFile'
import { writeTextFileAtomically } from './atomicExport'
import { broadcastSettings, state } from './state'
import { gazeInfo, resolveGazeDock } from './gaze'
import { applyMacPrivateCapture, macPrivateCaptureStatus } from './macCaptureHost'
import { planShareShots } from '@shared/shareSimulation'
import { getDisplaySize } from './displayInfo'
import { clampMaxBytes, isSafeExternalUrl, maskSecureKeys, sanitizeFileName, sanitizeSecureKeys, validateCloudTranscribeArgs } from './ipcGuards'

/** 匯入備份的大小硬上限(renderer 傳來的 maxBytes 不得超過) */
const MAX_IMPORT_BYTES_HARD = 200 * 1024 * 1024
import {
  applyOverlayMinSize,
  applyOverlayWindowSettings,
  setOverlayVisible,
  setOverlayVisibilityHook,
  recenterOverlay,
  cancelCloseRequest,
  forceCloseMainWindow,
  showMainWindow
} from './windows'
import { logFromRenderer, logDir, logMain } from './logging'
import { redactMessageSecrets } from '@shared/observability'
import {
  abortVideoRecording,
  appendVideoChunk,
  beginVideoRecording,
  finishVideoRecording,
  listOrphanRecordings,
  resolveOrphanRecordings,
  saveVideoRecording
} from './videoRecording'
import { recordEvent } from './events'
import { setTrayCaptureIndicator } from './tray'
import { buildDiagnosticsReport } from './diagnostics'
import { buildDiagnosticsBundle } from './diagnosticsExport'
import { BUILD_ID } from './buildId'
import { wipeMainLocalData } from './localData'
import { readFreeBytes } from './diskSpace'
import type { EventPayload } from '@shared/observability'

/**
 * 這一刻有沒有任何一顆「解除穿透」的熱鍵**真的註冊成功**;回傳那顆的 accelerator,沒有則空字串。
 *
 * 為什麼要問這個問題(2026-10-16 的回報:滑鼠穿透後「卡死」,只能強制結束程式):
 *   穿透是單向門 —— `setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件,
 *   工具列 / 狀態點 / 底欄全部到不了,而**原本唯一的出口是主視窗設定頁的那顆開關**。
 *   那顆開關在真實情境裡等於不存在:浮層蓋在簡報軟體上、主視窗在另一台螢幕或最小化,
 *   而使用者當下的處置就是強制結束程式。現在有兩顆熱鍵能把滑鼠拿回來
 *   (windows.ts 的 releaseClickThrough 在**藏起來與叫出來兩個方向**都解除),
 *   但這道保險必須確認那兩顆**真的可用**。
 *
 * 為什麼讀 state.hotkeyConflicts 而不是 settings:
 *   兩者是不同的事 —— `globalShortcut.register` 被別的程式佔走時**回傳 false 不丟例外**,
 *   設定檔完全正常、畫面完全正常,只有按下去沒反應。名單來源就是 registerHotkeys
 *   自己記下的那一份(理由見該函式)。
 *
 * 為什麼唯一讀它的地方是 registerHotkeys:名單是**熱鍵註冊的副產品**,所以「還有沒有
 * 逃生熱鍵」只在那一刻有意義 —— 見 releaseClickThroughWithoutEscape 對兩條進入路徑的說明。
 */
function escapeHotkeyForClickThrough(): string {
  const { hideOverlay, toggleOverlay } = state.settings.hotkeys
  for (const accel of [hideOverlay, toggleOverlay]) {
    if (accel && !state.hotkeyConflicts.includes(accel)) return accel
  }
  return ''
}

/**
 * 逃生熱鍵全掛時,把穿透關掉(它不能留在「開」)。
 *
 * 為什麼不在「開啟穿透」那一側擋(原本寫過一版,刻意拿掉):
 *   1. 擋不住 —— renderer 的 setSettings 是同一條路(稽核與 e2e 都走它),只擋
 *      OverlaySetClickThrough 會留下一個「換一條路就進得去」的假不變式;
 *   2. 不必要 —— 這一代的出口不只熱鍵:主視窗的「提詞」(OverlayShow)一樣會經
 *      setOverlayVisible 解除,而那一條在那個狀態下永遠到得了。
 *   真正需要保證的只有一件事:熱鍵註冊結果**變了**的時候,不能把一個「說明不了
 *   自己」的狀態留在那裡 —— 而熱鍵會變的時機只有兩個,都在這個函式的守備範圍裡:
 *   啟動時從 settings.json 讀到的舊值,以及使用者把逃生熱鍵改成被別的程式佔走的
 *   組合(SettingsSet → 只改熱鍵時會重新註冊,那時名單就變了)。
 *
 * 為什麼要落盤 + 廣播 + 記一筆:設定頁那顆開關的狀態是從 settings 畫出來的,
 * 不廣播就會留下一個「畫面說開、實際是關」的分歧;而使用者的說法是「我的穿透
 * 自己跑掉了」—— 這種話只有日誌能回答(見 observability 的
 * overlay_click_through_released)。
 */
function releaseClickThroughWithoutEscape(): void {
  if (!state.settings.overlay.clickThrough) return
  const escape = escapeHotkeyForClickThrough()
  if (escape) return
  state.settings.overlay.clickThrough = false
  saveSettings(state.settings)
  applyOverlayWindowSettings()
  broadcastSettings()
  recordEvent({
    name: 'overlay_click_through_released',
    // 數量而不是 accelerator:回報會離開這台電腦(同 startup_hotkey_conflict 的理由)
    metrics: { conflicts: state.hotkeyConflicts.length }
  })
}

/** 浮層專用熱鍵(accelerator → 處理函式)。registerHotkeys 試註冊成功的才會在這裡。 */
const overlayBindings = new Map<string, () => void>()
/** 一直掛著的兩顆(開關/隱藏浮層):浮層藏起來時不能跟著放掉 */
const alwaysAccels = (): string[] => [state.settings.hotkeys.toggleOverlay, state.settings.hotkeys.hideOverlay].filter(Boolean)

/**
 * 浮層顯示/隱藏時呼叫(windows.ts 的 show/hide/closed 事件)。
 * 顯示 → 把播放/語速/章節熱鍵掛上;隱藏 → 放掉,按鍵還給其他程式。
 * 顯示時才被別的程式搶走的組合記進衝突名單(設定頁會講),不靜默。
 */
export function syncOverlayHotkeys(visible: boolean): void {
  if (!app.isPackaged && process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS'] === '1') return
  for (const [accel, fn] of overlayBindings) {
    if (alwaysAccels().includes(accel)) continue
    if (!visible) {
      globalShortcut.unregister(accel)
      continue
    }
    if (globalShortcut.isRegistered(accel)) continue
    let ok = false
    try {
      ok = globalShortcut.register(accel, fn)
    } catch {
      ok = false
    }
    if (!ok && !state.hotkeyConflicts.includes(accel)) {
      state.hotkeyConflicts = [...state.hotkeyConflicts, accel]
      console.warn(`熱鍵 ${accel} 在浮層顯示時註冊失敗——剛被其他程式佔用。`)
    }
  }
}

export function registerHotkeys(): void {
  globalShortcut.unregisterAll()
  const { toggleOverlay, hideOverlay } = state.settings.hotkeys

  /**
   * 為什麼不能只看有沒有丟例外。
   *
   * globalShortcut.register() 在 accelerator 已經被別的程式佔住時**回傳 false,
   * 不丟例外**。所以外面包 try/catch 是接不到的 —— 註冊失敗是完全靜默的。
   *
   * 使用者看到的是:按了熱鍵,什麼都沒發生,而且 App 不會說為什麼。
   * 這正是這個專案要避免的失敗模式(使用者永遠不知道發生了什麼事)。
   * 而它同時是 e2e flake 的來源:每個測試實例啟動都會註冊 6 個 OS 層級的熱鍵,
   * 前一個實例還沒完全退出時,後一個就會拿到 false —— 熱鍵從此不觸發。
   * 本 session 觀察到的 debug-panel「element not found」就是這個形狀。
   */
  const taken: string[] = []
  overlayBindings.clear()
  // 「只在浮層顯示時才需要」的熱鍵(播放/語速/章節):浮層藏著時不佔住整台電腦的按鍵。
  // 第十一輪(2026-11-16):原本 App 一開著就全域註冊 —— 浮層根本沒開,使用者在瀏覽器
  // 按 Alt+← 回上一頁也會被吃掉。現在浮層隱藏時只做一次「試註冊再放掉」,
  // 衝突照樣看得見(設定頁的警示仍然準),但按鍵還給其他程式;浮層顯示時才真的掛上。
  const overlayVisible = (): boolean =>
    !!state.overlayWindow && !state.overlayWindow.isDestroyed() && state.overlayWindow.isVisible()
  const bind = (accel: string | undefined | null, fn: () => void, scope: 'always' | 'overlay' = 'always'): void => {
    if (!accel) return
    // 僅測試:AI_TP_E2E_NO_GLOBAL_HOTKEYS=1 時不向 OS 註冊(e2e 走稽核橋觸發同一個處理函式)。
    // 否則測試期間 Alt+K、Alt+, 等會被整台電腦攔走 —— 使用者在別的程式的按鍵會失靈。
    // 一般使用者沒有這個環境變數,行為不變。
    // 只在未打包版生效:安裝版殼上殘留這個變數時,所有全域熱鍵(含穿透逃生鍵)會靜默失效,
    // 且 escapeHotkeyForClickThrough 會因衝突名單為空而誤判逃生鍵可用(isPackaged 是安全邊界)。
    if (!app.isPackaged && process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS'] === '1') return
    let ok = false
    try {
      ok = globalShortcut.register(accel, fn)
    } catch (err) {
      console.error(`熱鍵註冊丟出例外 ${accel}:`, err)
      taken.push(accel)
      return
    }
    if (!ok) {
      taken.push(accel)
      console.warn(
        `熱鍵 ${accel} 註冊失敗——已被其他程式佔用或無效。` +
          `App 仍可操作，但這個快捷鍵不會有反應。`
      )
      return
    }
    if (scope === 'overlay') {
      overlayBindings.set(accel, fn)
      if (!overlayVisible() && !alwaysAccels().includes(accel)) globalShortcut.unregister(accel)
    }
  }

  bind(toggleOverlay, () => {
    const visible = state.overlayWindow?.isVisible() ?? false
    setOverlayVisible(!visible)
  })
  bind(hideOverlay, () => setOverlayVisible(false))
  // 播放/語速熱鍵:浮層可被滑鼠穿透或失焦,全域熱鍵是唯一可靠入口。
  // 廣播給浮層;未顯示時忽略(而且未顯示時根本沒有註冊,見上)
  const toOverlay = (channel: string, ...args: unknown[]) => (): void => {
    if (overlayVisible()) state.overlayWindow!.webContents.send(channel, ...args)
  }
  bind(state.settings.hotkeys.playPause, toOverlay(IPC.OverlayPlayPause), 'overlay')
  bind(state.settings.hotkeys.speedUp, toOverlay(IPC.OverlaySpeedStep, 1), 'overlay')
  bind(state.settings.hotkeys.speedDown, toOverlay(IPC.OverlaySpeedStep, -1), 'overlay')
  // 章節跳轉:同樣是全域熱鍵(浮層可穿透/失焦)
  bind(state.settings.hotkeys.nextChapter, toOverlay(IPC.OverlayChapterStep, 1), 'overlay')
  bind(state.settings.hotkeys.prevChapter, toOverlay(IPC.OverlayChapterStep, -1), 'overlay')

  if (taken.length) {
    // 寫進診斷快照,讓 DebugPanel 的「複製診斷 JSON」與使用者的回報裡
    // 看得到「你的熱鍵根本沒有註冊上去」,而不只是一句「沒反應」。
    state.hotkeyConflicts = taken
    /**
     * `startup_hotkey_conflict` —— 宣告了很久,但沒有任何呼叫端。
     *
     * 沒有這一筆的症狀很難講:使用者說「Ctrl+Shift+P 沒反應」,而我們看到的
     * 日誌裡「App 正常啟動、主視窗正常」—— 兩邊都對,拼不出問題。
     * 有了它,`grep startup_hotkey_conflict` 就能分出「沒衝突」與「有衝突但
     * 他不知道是什麼」;而 conflict count 是**數量**而不是名單,因為六個欄位
     * 名稱都是已知的(與 diagnostics.ts 的 hotkey_conflict_count 同一個理由)。
     */
    recordEvent({
      name: 'startup_hotkey_conflict',
      // 只放**數量**,不放 accelerator 本身。
      // accelerator 是使用者自己設定的字串,而日誌會隨著「回報問題時附上」
      // 離開這台電腦 —— 「有幾個被佔走 / 總共幾個」就足以定位問題。
      metrics: { count: taken.length, total: Object.keys(state.settings.hotkeys).length }
    })
  } else {
    state.hotkeyConflicts = []
  }

  // 名單已經更新,所以「還有沒有逃生熱鍵」要在**這之後**問(見 releaseClickThroughWithoutEscape:
  // 使用者在設定頁把逃生熱鍵改成被別的程式佔走的組合時,穿透必須跟著關掉)
  releaseClickThroughWithoutEscape()
}

export function registerIpc(): void {
  setOverlayVisibilityHook(syncOverlayHotkeys)
  // 落盤失敗 → 所有視窗(主視窗顯示 toast;浮層目前不顯示)
  setPersistFailureNotifier((message) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.PersistFailed, message)
  })
  ipcMain.handle(IPC.StartupNotice, () => consumeStartupNotice())
  const settings = (): AppSettings => state.settings

  ipcMain.handle(IPC.SettingsGet, () => settings())

  ipcMain.handle(IPC.SettingsSet, (_e, rawPatch: unknown, rawOpts?: unknown) => {
    // 第十四輪：morph 動畫期間的形態旗標寫入帶 { morph: true }，main 不先一步改視窗尺寸（見 applyOverlayWindowSettings）
    const keepSize = typeof rawOpts === 'object' && rawOpts !== null && (rawOpts as { morph?: unknown }).morph === true
    // 紅隊 F1:未知鍵丟棄 + 字串夾 4KB — settings 是唯一無界通道,被控 renderer
    // 可以塞 100MB junk 進 settings.json 並在重啟後存活。sanitize 在 validate 之前:
    // 先把不認識的東西剝掉,再做形狀驗證(載入路徑保留未知鍵以兼容舊檔,IPC 寫入不保留)。
    const patch = sanitizeSettingsPatch(rawPatch)
    if (patch === null) return false
    /**
     * 形狀不對的 patch 在**任何賦值之前**整包退回去。
     *
     * 只擋頂層不夠:`deepMerge` 對「base 是物件、patch 是 null/陣列/字串」是
     * 原樣取代,所以 `{ overlay: null }` 會讓 `state.settings.overlay` 變 null ——
     * 下一行讀 `overlay.paceCpm` 就丟 TypeError,IPC 以 reject 結束,而記憶體裡的
     * 設定已經半毀(修正前更早的版本還會把壞值落盤)。
     *
     * 判斷本身住在 settings.ts(載入路徑也走同一份),這裡只負責「先問、再動」:
     * 拒絕時 `state.settings` 的參照與內容都不變,不廣播、不落盤、也不套用視窗 ——
     * renderer 收到的錯誤不會夾著一半已生效的設定。
     */
    const result = mergeSettingsPatch(state.settings, patch)
    if (!result.ok) {
      logMain('WARN', `設定寫入被拒絕（未套用任何變更）：${result.reason}`)
      return state.settings
    }
    const hotkeysBefore = JSON.stringify(state.settings.hotkeys)
    state.settings = result.settings
    saveSettingsThrottled(state.settings)
    // 只有 patch 真的會改變原生視窗狀態才套用(鍵集見 shared/overlayShapes 的
    // patchTouchesOverlayWindow):設定頁每敲一個字都是一次 SettingsSet,無條件
    // 套用就是每次 3 個原生視窗呼叫 + 尺寸比對(第十輪實測 10 次不相干寫入 =
    // 10/10/10)。broadcast 不受影響——renderer 要的資料照發。
    if (patchTouchesOverlayWindow(patch)) applyOverlayWindowSettings({ keepSize })
    broadcastSettings()
    // 熱鍵只有在真的變了才重新註冊:設定頁的字體/速度滑桿拖一格就是一次
    // SettingsSet,每 tick 都 unregisterAll + 註冊 6 顆 OS 層熱鍵是純浪費,
    // 也放大「前一個實例還沒退乾淨就 register 失敗」的 flake 面積
    // (見 registerHotkeys 對 globalShortcut.register 回傳 false 的說明)。
    if (JSON.stringify(state.settings.hotkeys) !== hotkeysBefore) registerHotkeys()
    return state.settings
  })

  ipcMain.handle(IPC.OverlayShow, (_e, payload: { title?: string; content?: string }) => {
    // 紅隊 F2:payload 來自 renderer(可被 XSS),形狀與大小都要閘 —
    // main 會長期持有這個物件,且原樣轉發給浮層。只留已知鍵、字串夾長度。
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const raw = payload as Record<string, unknown>
      state.lastOverlayPayload = {
        ...(typeof raw.title === 'string' ? { title: stripDisplayHazards(raw.title.slice(0, 200)) } : {}),
        ...(typeof raw.content === 'string' ? { content: stripDisplayHazards(raw.content.slice(0, 4_000_000)) } : {}),
        ...(Number.isFinite(raw.scriptId) ? { scriptId: raw.scriptId as number } : {}),
        ...(typeof raw.lang === 'string' ? { lang: raw.lang.slice(0, 10) } : {}),
        ...(raw.sync === true ? { sync: true } : {})
      }
    } else {
      state.lastOverlayPayload = {}
    }
    state.pendingShow.onShow()
    setOverlayVisible(true)
    state.overlayWindow?.webContents.send(IPC.OverlayLoadScript, state.lastOverlayPayload)
  })

  ipcMain.handle(IPC.OverlayGetLastPayload, (e) => {
    // 只有浮層自己取稿才代表「浮層就緒了」;主視窗(自檢、視距鎖定)取稿不算
    if (e.sender === state.overlayWindow?.webContents && state.pendingShow.onSubscribe()) {
      return { ...state.lastOverlayPayload, autoplay: true }
    }
    return state.lastOverlayPayload
  })

  /**
   * 主視窗改稿 → 浮層換稿(2026-10-03)。
   *
   * 為什麼需要:浮層內容只在 OverlayShow 收到一次,所以「改一句稿 → 立刻上台」
   * 這個主流程會讓使用者站在台上講舊版,而且畫面上沒有任何地方說明它是舊的。
   *
   * 為什麼不直接每次存檔都推:使用者編輯 A 稿(浮層正在講 A)時存檔 B 稿是正常
   * 操作,那時換掉浮層等於**把沒人要的稿子推上舞台**。所以規則是「同一份稿才同步」
   * (見 shared/overlayScript.ts),而 payload 帶 scriptId 就是為了能做這個判斷。
   *
   * 刻意不呼叫 setOverlayVisible:使用者是存檔不是要求開浮層,同步不應該叫出視窗。
   * 回傳是否真的同步了,呼叫端可用它決定要不要提示(現在只用於除錯與日誌)。
   */
  ipcMain.handle(IPC.OverlaySync, (_e, payload: OverlayShowPayload) => {
    if (!canSyncOverlayScript(state.lastOverlayPayload, payload)) return false
    // 與 OverlayShow 同一標準夾限:超大內容經存檔同步灌進浮層會造成
    // 凍結→崩潰→reload→再灌入的循環(紅隊第十一輪發現 1)
    const clamped: OverlayShowPayload = {}
    // typeof 而非 truthy:使用者把稿清空後存檔,content 是 '' —— 也必須同步過去,
    // 否則浮層會繼續顯示清空前的舊稿。
    if (typeof payload.title === 'string') clamped.title = stripDisplayHazards(payload.title.slice(0, 200))
    if (typeof payload.content === 'string') clamped.content = stripDisplayHazards(payload.content.slice(0, 4_000_000))
    if (Number.isFinite(payload.scriptId)) clamped.scriptId = payload.scriptId
    const { sync: _ignored, ...rest } = clamped
    state.lastOverlayPayload = rest
    const win = state.overlayWindow
    // isDestroyed 守衛:存檔是日常操作,而浮層視窗關閉/重建之間是有空窗的,
    // 在那裡 send 會拋「Object has been destroyed」而讓整次存檔失敗。
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      // sync 只放在這次送出的訊息上,不存進 lastOverlayPayload(浮層重載時那是一次「顯示」)
      win.webContents.send(IPC.OverlayLoadScript, { ...state.lastOverlayPayload, sync: true })
    }
    return true
  })

  ipcMain.handle(IPC.OverlayHide, () => setOverlayVisible(false))
  ipcMain.handle(IPC.OverlayToggle, () => setOverlayVisible(!(state.overlayWindow?.isVisible() ?? false)))
  ipcMain.handle(IPC.OverlayIsVisible, () => state.overlayWindow?.isVisible() ?? false)

  ipcMain.handle(IPC.OverlaySetClickThrough, (_e, v: boolean) => {
    // main 不信任 renderer 的形狀:型別錯了就整包忽略,而不是把壞值寫進 settings
    // (SettingsSet 走 mergeSettingsPatch 先驗形狀;這幾個直寫的 handler 靠這道閘補上同一條紀律)。
    if (typeof v !== 'boolean') return
    state.settings.overlay.clickThrough = v
    saveSettingsThrottled(state.settings)
    applyOverlayWindowSettings()
    broadcastSettings()
  })

  ipcMain.handle(IPC.MacCaptureSetBeta, async (_e, v: boolean) => {
    state.settings.overlay.macPrivateCapture = v === true
    saveSettingsThrottled(state.settings)
    applyOverlayWindowSettings()
    broadcastSettings()
    return applyMacPrivateCapture(state.overlayWindow, v === true)
  })
  ipcMain.handle(IPC.MacCaptureStatus, () => macPrivateCaptureStatus())

  ipcMain.handle(IPC.OverlaySetCaptureProtection, (_e, v: boolean) => {
    if (typeof v !== 'boolean') return
    state.settings.overlay.captureProtected = v
    saveSettingsThrottled(state.settings)
    applyOverlayWindowSettings()
    broadcastSettings()
  })

  /**
   * 定案尺寸。
   *
   * 只在**展開形態**才把尺寸記進 settings:
   *   overlay.width/height 的語意是「展開形態的尺寸」—— 由展開形態自己寫入
   *   （離開 morph 時的定案、以及 renderer 在視窗 resize 之後的同步）。原本這裡
   *   寫的是「拖曳視窗」，2026-10-17 實測更正:浮層視窗沒有 WS_THICKFRAME
   *   （`thickFrame:false`），拖邊角的縮放不存在，所以這兩個欄位實際上的作者
   *   只剩程式（morph / resize 同步 / 稽核橋），而它們是目前唯一能把展開尺寸
   *   帶到 280×40 的路徑（手改 settings.json）—— 下面的夾取才因此不能鬆。
   *   藥丸/貼鏡呼叫這裡是為了把視窗定案到形態尺寸，
   *   如果把藥丸的 320×48 也寫進去，下次啟動的展開視窗就會是一顆藥丸(實際上會被
   *   EXPANDED_MIN 夾成 280×40 的怪尺寸)，而 morph 期間的展開尺寸也失去來源。
   *   （所以 useMorph 在藥丸/貼鏡定案時會把展開尺寸暫存在 renderer 的 ref；
   *    視窗尺寸本身現在由形態決定，見 applyOverlayWindowSettings。）
   */
  ipcMain.handle(IPC.OverlaySetSize, (_e, w: number, h: number) => {
    // 壞幀防護:Math.round(NaN)=NaN、Math.max(280,NaN) 仍是 NaN,會以 NaN 寫進 settings,
    // JSON 序列化成 null → 下次啟動 validateSettingsPatch 拒整份檔 → 全部設定回退預設。
    // morph 動畫的退化幀真的會送出 NaN(實測過),所以這裡必須在賦值之前擋掉。
    // 第十二輪 P2-1:只擋 NaN 不夠 —— 1e9 會讓原生 setSize 直接把整個 App 帶走,
    // 而且會被存進 settings.json 讓之後每次啟動都開不起來。上下限見 shared/overlayBounds.ts。
    const size = clampOverlayExpandedSize(w, h)
    if (!size) return
    const shape = overlayShapeOf(state.settings.overlay)
    if (shape === 'expanded') {
      state.settings.overlay.width = size.w
      state.settings.overlay.height = size.h
      saveSettings(state.settings)
    }
    applyOverlayWindowSettings()
  })

  /** 動畫用即時尺寸:每幀呼叫,只改視窗與記憶體設定,不落盤(結束時由 OverlaySetSize 定案)。
   *  刻意不走 applyOverlayWindowSettings:那裡含 setContentProtection/setIgnoreMouseEvents
   *  等原生呼叫,每幀 60 次全是浪費,morph 只需要 setSize。
   *  這裡以前每幀也呼叫一次 syncOverlayMaterial(材質的形態閘);那個函式已移除
   *  —— 材質會鋪滿視窗矩形、而且 setBackgroundMaterial 會把底色重設回白色
   *  (兩者都是實測結論,見 windows.ts 的 createOverlayWindow)。 */
  ipcMain.handle(IPC.OverlaySetSizeLive, (_e, w: number, h: number) => {
    // 同 OverlaySetSize 的壞幀防護:每幀 setSize(NaN) 會讓 morph 動畫以原生例外收場。
    const size = clampOverlayLiveSize(w, h)
    if (!size) return
    if (state.overlayWindow && !state.overlayWindow.isDestroyed()) {
      // 形態下限必須跟著動畫走,理由見 applyOverlayMinSize 的註解。
      // 這裡不能整包走 applyOverlayWindowSettings:那會每帧做 setContentProtection 與
      // setIgnoreMouseEvents 這類原生呼叫。
      applyOverlayMinSize()
      // 刻意不寫 settings.overlay.width/height:那兩個欄位是「使用者選的展開尺寸」，
      // 這條路徑每帧呼叫(morph 動畫)，寫進去等於用動畫中的尺寸不斷污染它。
      state.overlayWindow.setSize(size.w, size.h)
    }
  })

  ipcMain.handle(IPC.AppInfo, (): AppInfo => ({
    version: app.getVersion(),
    buildId: BUILD_ID,
    platform: process.platform,
    userDataPath: app.getPath('userData'),
    debug: DEBUG,
    audit: AUDIT,
    e2e: E2E,
    // 附在 AppInfo 上是為了讓「熱鍵沒反應」有唯一可查答案:e2e 失敗時把它
    // 印出來,就不必再用「疑似全域熱鍵爭用」去猜(那個說法查過之後不成立)。
    hotkeyConflicts: [...state.hotkeyConflicts],
    // 待安裝的更新:讓「事件已經送過了」不再等於「永遠看不到」(見 AppInfo 註解)
    updateInfo: state.updateInfo,
    /**
     * e2e 環境情境。renderer 用它在 getUserMedia / fetch 的邊界注入故障,
     * 而「測試跑在哪個世界裡」需要一個單一出處 —— 否則 e2e 失敗時只能猜。
     *
     * 打包版裡這一定是 E2E_ENV_DEFAULT(兩個 'ok'),見 debug.ts 的說明。
     */
    e2eEnv: E2E_ENV
  }))

  // ---- 雲端語音辨識代理 ----
  ipcMain.handle(IPC.CloudTranscribe, async (_e, rawArgs: unknown) => {
    // IPC 邊界:先驗形狀與大小,再談端點政策
    const checked = validateCloudTranscribeArgs(rawArgs)
    if (!checked.ok) return { ok: false, error: checked.error }
    const args = checked.value
    // 出站端點先過政策。STT 這條尤其不該漏 ——
    // 它會把**錄音內容** POST 出去,擋下來等於少洩漏一次使用者的聲音。
    const endpoint = normalizeCloudEndpointUrl(args.baseUrl, '/audio/transcriptions')
    if (!endpoint.ok) {
      return { ok: false, error: describeOutboundDenial(endpoint.reason) }
    }
    try {
      const secureSttKey = getUserKeys()?.sttApiKey
      const apiKey = typeof secureSttKey === 'string' && secureSttKey ? secureSttKey : args.apiKey
      const form = new FormData()
      form.append('file', new Blob([args.audio], { type: 'audio/wav' }), 'audio.wav')
      form.append('model', args.model)
      if (args.language && args.language !== 'auto') form.append('language', args.language)
      const res = await fetch(endpoint.url, {
        method: 'POST',
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
        body: form,
        // 不跟隨轉址:通過政策的 https 端點若 302 到 metadata/內網,就不該跟過去
        redirect: 'error',
        signal: AbortSignal.timeout(60_000)
      })
      if (!res.ok) {
        const detail = await res.text().catch(() => '')
        return cloudSttHttpFailure(res.status, detail)
      }
      const data = (await res.json()) as { text?: string }
      return { ok: true, text: (data.text ?? '').trim() }
    } catch (err) {
      return cloudSttThrownFailure(err)
    }
  })

  // ---- 錄影存檔(舊路徑:整段 bytes 一次過 IPC)----
  ipcMain.handle(IPC.SaveRecording, async (_e, args: { bytes: Uint8Array; defaultName: string }) => {
    if (!state.mainWindow) return { ok: false, error: 'no-window' }
    const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
      defaultPath: sanitizeFileName(args?.defaultName, '提詞錄影.webm'),
      filters: [{ name: '影片', extensions: ['webm', 'mp4'] }]
    })
    if (canceled || !filePath) return { ok: false, error: 'canceled' }
    try {
      await writeFile(filePath, Buffer.from(args.bytes))
    } catch (err) {
      // 磁碟滿/唯讀/路徑無效:讓使用者知道是「存不下」而不是「app 壞了」
      throw new Error(`影片存檔失敗（${err instanceof Error ? err.message : String(err)}）`)
    }
    return { ok: true, filePath }
  })

  // ---- 錄影分片落盤(見 videoRecording.ts;為什麼不是一次把整段丟過來看那裡)----
  ipcMain.handle(IPC.VideoRecordingBegin, async () => {
    try {
      const res = await beginVideoRecording()
      // 退出流程(quitGuard)只看這個布林。錄影中退出時它必須是 true,
      // 否則 before-quit 直接放行 —— 而暫存檔雖然已經在磁碟上,
      // 沒有人會在下次啟動告訴使用者「這裡有一段未完成的錄影」。
      if (res.ok) state.isRecording = true
      return res
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.VideoRecordingChunk, async (_e, bytes: Uint8Array) => {
    try {
      // 紅隊 F4:型別嚴格化 — 原本的 `new Uint8Array(bytes as ArrayBuffer)` 在 bytes
      // 是數字時會零化分配任意大小記憶體(2GB 分配 = 幾 byte 的 IPC 封包,main 被打掛)。
      // 只接受 Uint8Array,且單片上限 64MB(錄影分片實際 ~500KB/片,上限只擋攻擊)。
      if (!(bytes instanceof Uint8Array)) return { ok: false, error: 'invalid-chunk-type' }
      if (bytes.byteLength > 64 * 1024 * 1024) return { ok: false, error: 'chunk-too-large' }
      return await appendVideoChunk(bytes)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  // Finish 只關檔不結案:isRecording 要到 Save/Abort 才放下 —— 中間那段是
  // 存檔對話框,那時使用者關掉 App 一樣會丢掉這一段。
  ipcMain.handle(IPC.VideoRecordingFinish, async () => {
    try {
      const res = await finishVideoRecording()
      if (!res.ok) state.isRecording = false
      return res
    } catch (err) {
      state.isRecording = false
      return { ok: false, bytes: 0, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.VideoRecordingSave, async (_e, args: { defaultName: string }) => {
    state.isRecording = false
    try {
      return await saveVideoRecording(sanitizeFileName(args?.defaultName, '提詞錄影.webm'))
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.VideoRecordingAbort, async () => {
    state.isRecording = false
    await abortVideoRecording()
    return true
  })
  ipcMain.handle(IPC.VideoRecordingOrphans, () => listOrphanRecordings())
  ipcMain.handle(IPC.VideoRecordingResolveOrphans, (_e, args: { mode: 'keep' | 'discard' }) =>
    // 驗證失敗的預設方向必須是破壞性較小的 keep:畸形輸入(含 undefined、未來改名)
    // 若落到 discard,會 unlink 掉所有當機/斷電救回的錄影 —— 那是救援功能的全部價值。
    resolveOrphanRecordings(args?.mode === 'discard' ? 'discard' : 'keep')
  )

  // ---- 分享前模擬測試:回傳全部螢幕的擷取縮圖(擷取保護生效時浮層不會出現)----
  ipcMain.handle(IPC.DisplaySize, async () => {
    try {
      return await getDisplaySize()
    } catch {
      return { ok: false, reason: 'error' }
    }
  })
  ipcMain.handle(IPC.ShareSimulation, async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 960, height: 540 }
      })
      if (sources.length === 0) return { ok: false, error: 'no-screen' }
      // 每個螢幕都拍,浮層所在的排第一(原本只取 sources[0],浮層在別的螢幕時測試與事實無關)
      const primaryId = screen.getPrimaryDisplay().id
      const displays = screen.getAllDisplays().map((d) => ({ id: d.id, primary: d.id === primaryId, bounds: d.bounds }))
      const ow = state.overlayWindow
      const overlayBounds = ow && !ow.isDestroyed() ? ow.getBounds() : null
      const shots = planShareShots(
        sources.map((s) => ({ displayId: s.display_id, dataUrl: s.thumbnail.toDataURL() })),
        displays,
        overlayBounds
      )
      return { ok: true, dataUrl: shots[0].dataUrl, shots }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // ---- 貼鏡模式吸附:浮層移到螢幕上緣角落 ----
  // 抽成內部函式而不是寫在 handler 裡:snapOverlayGaze 的「未鎖定 / 螢幕已拔」
  // 退回路徑走的是同一條(退回上中),兩份實作遲早漂移 —— 而漂移的症狀是
  // 「同一顆按鈕在兩種情況下吸到不同的地方」,沒有任何稽核看得到。
  const snapToCorner = (corner: 'tl' | 'tc' | 'tr'): void => {
    if (!state.overlayWindow || state.overlayWindow.isDestroyed()) return
    // 用「目前遮住浮層最多的那台螢幕」而不是一律主螢幕:浮層在外接/投影
    // 螢幕上時,吸附到主螢幕等於把它從使用者眼前拽走(與 ensureOverlayOnScreen
    // 的多螢幕原則同一條,見 windows.ts)。
    const { workArea } = screen.getDisplayMatching(state.overlayWindow.getBounds())
    const [w] = state.overlayWindow.getSize()
    const x = corner === 'tl' ? workArea.x + 8 : corner === 'tr' ? workArea.x + workArea.width - w - 8 : workArea.x + Math.round((workArea.width - w) / 2)
    state.overlayWindow.setPosition(x, workArea.y + 8)
  }
  ipcMain.handle(IPC.OverlaySnapCorner, (_e, corner: 'tl' | 'tc' | 'tr') => {
    snapToCorner(corner)
  })

  // ---- 貼鏡凝視錨點(DESIGN_RESEARCH P0-1):鎖定 / 停靠 / 狀態 ----
  // 「◎ 鎖定」:把浮層目前位置存成錨點。座標與螢幕 id 都在 main 端取 ——
  // renderer 的 window.screenX/Y 在 200% DPI 下與 DIP 座標有已知偏差,
  // 而浮層自己 persist 的 overlay.x/y 用的是 win.getPosition()(DIP),兩套
  // 座標混用會讓錨點偏半個螢幕縮放。
  ipcMain.handle(IPC.OverlaySetGazeAnchor, (_e, cameraLabel: unknown) => {
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return false
    const [x, y] = win.getPosition()
    const label = typeof cameraLabel === 'string' && cameraLabel.trim() ? cameraLabel.trim() : '攝影機'
    state.settings.overlay.gazeAnchor = {
      x,
      y,
      displayId: screen.getDisplayMatching(win.getBounds()).id,
      cameraLabel: label
    }
    // 節流而非同步落盤(與 moveOverlayToDisplay 同一個教訓):磁碟滿時同步
    // writeSettingsFileAtomic throw → handler reject → renderer 的 void 呼叫只留
    // unhandledRejection,「鎖定」靜默失敗。
    saveSettingsThrottled(state.settings)
    // 廣播兩個消費者:① 貼鏡工具列的「◎ 鎖定」按鈕顏色(已鎖定=綠)② 進貼鏡的
    // 自動停靠讀的是 renderer 側的 o.gazeAnchor —— 不廣播的話,鎖定後要重啟 App
    // 自動停靠才會生效,而那是「按了鎖定卻什麼都沒發生」的最糟版本。
    broadcastSettings()
    return true
  })
  // 「◉ 鏡頭」與進貼鏡的自動停靠:決策全在 gaze.ts(resolveGazeDock),
  // 這裡只執行 —— 三條路徑(有效/未鎖定/螢幕已拔)才有同一個判斷標準。
  ipcMain.handle(IPC.OverlaySnapGaze, () => {
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return { docked: false, stale: false }
    const decision = resolveGazeDock(state.settings.overlay.gazeAnchor, screen.getAllDisplays())
    if (decision.action === 'dock') {
      win.setPosition(decision.x, decision.y)
      return { docked: true, stale: false }
    }
    snapToCorner('tc')
    return { docked: false, stale: decision.stale }
  })
  // 設定頁狀態列:只回資料(角度由 renderer 用 calibration.ts 換算 ——
  // px→cm 的 96dpi 假設住在 renderer,main 不 import renderer 的 lib)。
  ipcMain.handle(IPC.OverlayGazeInfo, () => {
    return gazeInfo(state.settings.overlay.gazeAnchor, screen.getAllDisplays())
  })

  // ---- 浮層置中:掉出畫面時的保險,使用者不必重開浮層 ----
  ipcMain.handle(IPC.OverlayRecenter, () => {
    recenterOverlay()
  })

  // ---- 關閉視窗守衛 ----
  // renderer 在「未存講稿 / 錄音中」時上報訊息,main 在 close 事件裡讀它。
  // main 沒有辦法同步查詢 renderer,所以方向必須是 renderer 主動推。
  ipcMain.handle(IPC.AppSetCloseBlocker, (_e, text: string | null) => {
    state.closeBlocker = typeof text === 'string' && text.trim() ? text : null
    return true
  })
  // 「正在錄音」是給退出流程讀的事實,與給人看的 closeBlocker 分開存。
  ipcMain.handle(IPC.AppSetRecording, (_e, recording: unknown) => {
    state.isRecording = recording === true
    return true
  })
  ipcMain.handle(IPC.AppConfirmClose, () => {
    forceCloseMainWindow()
    return true
  })
  ipcMain.handle(IPC.AppCancelClose, () => {
    cancelCloseRequest()
    return true
  })

  // ---- 開發者除錯(UI/UX debug 支援)----
  // 每個 handler 都先檢查 DEBUG:未啟用時能力完全不存在,而不是「存在但藏起來」。
  ipcMain.handle(IPC.DebugOpenDevTools, (_e, target: 'main' | 'overlay') => {
    if (!DEBUG) return false
    const win = target === 'overlay' ? state.overlayWindow : state.mainWindow
    if (!win || win.isDestroyed()) return false
    // detach:浮層是 280px 起跳的窄視窗,內嵌 DevTools 會把內容擠到看不見
    win.webContents.openDevTools({ mode: 'detach' })
    return true
  })

  ipcMain.handle(IPC.DebugOverlaySnapshot, async () => {
    if (!DEBUG) return null
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return null
    try {
      // 在主世界執行 —— 浮層的 React 掛在 main world,preload 的隔離世界看不到它
      return await win.webContents.executeJavaScript(
        'window.__debugSnapshot ? window.__debugSnapshot() : null'
      )
    } catch {
      return null
    }
  })

  /**
   * 在浮層裡跑同一套 DOM 稽核(src/renderer/src/lib/domAudit.ts)。
   * 面板的「稽核」分頁用它,離線的 audit-deep.mjs 用同一支函式 ——
   * 兩邊的規則必須是同一個,否則面板說合格、稽核說不合格。
   */
  ipcMain.handle(IPC.DebugOverlayAudit, async () => {
    if (!DEBUG) return null
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return null
    try {
      return await win.webContents.executeJavaScript(
        'window.__debugAudit ? window.__debugAudit() : null'
      )
    } catch {
      return null
    }
  })

  ipcMain.handle(IPC.DebugOverlayCall, async (_e, action: DebugOverlayAction) => {
    if (!DEBUG) return false
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return false
    if (action === 'recenter') {
      recenterOverlay()
      return true
    }
    // 其餘動作交給浮層自己的控制項:形態切換(compact/lens)會改變視窗尺寸
    // (藥丸 460×56、貼鏡 640×170,展開則回到設定的寬高)。從 main 端 setSettings
    // 只會翻動設定旗標而不會 resize,morph 動畫也不會跑 —— 結果是「藥丸的內容
    // 裝在展開的視窗裡」這種前後不一致的狀態。走浮層自己的按鈕才是真實路徑。
    try {
      return Boolean(
        await win.webContents.executeJavaScript(
          `window.__debugControl ? window.__debugControl(${JSON.stringify(action)}) : false`
        )
      )
    } catch {
      return false
    }
  })

  ipcMain.handle(IPC.DebugOverlayInfo, (): DebugOverlayInfo | null => {
    if (!DEBUG) return null
    const win = state.overlayWindow
    if (!win || win.isDestroyed()) return null
    const [x, y] = win.getPosition()
    const [width, height] = win.getSize()
    const display = screen.getDisplayMatching({ x, y, width, height })
    return {
      x,
      y,
      width,
      height,
      visible: win.isVisible(),
      scaleFactor: display.scaleFactor,
      workArea: display.workArea,
      displayBounds: display.bounds
    }
  })

  // ---- 在檔案總管顯示檔案 ----
  ipcMain.handle(IPC.RevealPath, async (_e, path: string) => {
    if (!path || typeof path !== 'string') return
    // 只 reveal 真的存在檔案:呼叫端是「開啟錄影檔所在資料夾」,路徑來自存檔對話框
    // —— 包含使用者自選的任意位置(Scripts.tsx 的預覽對這種檔案明確降級成
    // 「App 內不預覽、按鈕用系統播放器開啟」),所以**不能**限縮到 recordingRoots。
    // 存在性檢查讓壞路徑(檔案已被移走/改名)安靜地無事發生,而不是開一個空的
    // 檔案總管視窗讓使用者以為 app 瘋了。
    try {
      const info = await stat(path)
      if (!info.isFile()) return
    } catch {
      return
    }
    shell.showItemInFolder(path)
  })

  // ---- 開外部連結(只准 http/https)----
  ipcMain.handle(IPC.OpenExternal, async (_e, url: unknown) => {
    // 只准 http/https、無內嵌帳密、無控制字元(見 ipcGuards.isSafeExternalUrl)。
    // file:// 等於開本機檔案,javascript: 等於注入腳本,data: 可拿來做釣魚頁。
    const safe = isSafeExternalUrl(url)
    if (!safe) return false
    await shell.openExternal(safe)
    return true
  })

  // ---- 崩潰回報基礎:renderer 錯誤落盤 + 開啟記錄資料夾 ----
  ipcMain.handle(IPC.LogFromRenderer, (_e, args: { level: 'ERROR' | 'WARN' | 'INFO'; message: string }) => {
    // renderer 的自由文字通道:與 recordEvent 的 message 同一待遇 —— 內容有一部分
    // 不是我們寫的(供應商原文),寧可過度遮蔽。
    logFromRenderer(args.level, redactMessageSecrets(String(args.message).slice(0, 4000)))
  })

  ipcMain.handle(IPC.OpenLogDir, () => {
    shell.openPath(logDir())
  })

  // ---- 刪除所有本機資料(P1-5)----
  //
  // 這是**不可逆的全毀**:講稿、設定、加密金鑰、日誌、語音模型快取。
  // renderer 那一側(IndexedDB / localStorage / 模型快取)由呼叫端先清掉
  // (lib/wipeLocalData.ts,逐項讀回驗證),這裡負責檔案與收尾。
  //
  // 順序與收尾方式都是刻意的,不是風格選擇:
  //
  // 1. **先刪檔案再看結果**,而不是刪完就直接重啟。有一項刪不掉(被占用、
  //    唯讀、權限)時回報 ok:false 且**不重啟** —— 重啟之後那顆按鈕還在,
  //    但使用者看不到「哪一項還在」,而他已經失去的那一半也回不來了。
  //    留在原地至少讓他能重試、或自己去那個資料夾處理。
  //
  // 2. **用 app.exit() 而不是 app.quit()**。一般退出會走:before-quit →
  //    quitGuard(app/index.ts 的退出前沖刷,用 executeJavaScript 呼叫 renderer
  //    的沖刷鉤子,把手上還沒落地的講稿**存回 IndexedDB**)
  //    → will-quit → flushSettingsSave(把記憶體裡的設定寫回 settings.json)。
  //    兩者都會把剛剛刪掉的東西重新寫回磁碟 —— 那正是這個功能最不能出的錯
  //    (按了「刪除」之後東西還在)。app.exit() 不觸發那兩個事件。
  //
  // 3. **relaunch 是必要的、不是禮貌**。記憶體裡還留著 state.settings、
  //    secureKeys 的金鑰快取、renderer 的 zustand store 與浮層狀態;
  //    只刪檔案的話,下一次任何設定變更都會把 settings.json 寫回來,
  //    使用者拿到的是「刪了但好像沒刪」。
  ipcMain.handle(IPC.DataDeleteAll, () => {
    const outcome = wipeMainLocalData({ userData: app.getPath('userData'), logDir: logDir() })
    if (!outcome.ok) {
      // 先把是哪一項、為什麼寫進日誌再回報。訊息給使用者看的是人話名字
      // (shared/localData 的 label),日誌留原始字串(EBUSY/EPERM 那些)。
      const detail = outcome.failed.map((f) => `${f.id}(${f.detail})`).join('、')
      logMain('WARN', `刪除本機資料未完成：${detail}`)
      return { ok: false, failed: outcome.failed }
    }
    // 成功才重啟。這一行之後進程就結束了,所以 IPC 回覆不會送出 ——
    // 呼叫端的 await 永遠停在 pending(見 shared/api.ts 的說明)。
    app.relaunch()
    app.exit(0)
    return { ok: true, failed: [] }
  })

  // ---- 結構化事件(純本機)----
  // 遮蔽在 main 端的 recordEvent 裡做(shared/observability.ts 的 redactEventFields),
  // 這裡**不**再過濾一次:兩層各過濾一次會讓「到底遮了什麼」沒有單一出處,
  // 而遮蔽規則正是這個功能唯一不能出錯的部分。
  ipcMain.handle(IPC.LogEvent, (_e, payload: EventPayload) => {
    recordEvent(payload)
  })

  ipcMain.handle(IPC.DiagnosticsReport, () => {
    recordEvent({ name: 'diagnostics_report_requested' })
    // 熱鍵衝突數**必須傳進去**:不傳的話報告會寫 0,而「六個熱鍵全部被佔走」
    // 正是使用者會來回報的那件事 —— 一個寫 0 的欄位會讓我們主動排除它。
    return buildDiagnosticsReport(state.settings, { hotkeyConflicts: state.hotkeyConflicts.length })
  })

  // 診斷包：實機測試時把「報告＋系統／顯示器資訊＋日誌」打成一個 zip 讓使用者寄回。
  // 內容組成與遮蔽在 diagnosticsBundle.ts（有測試）；這裡只負責對話框與落盤。
  ipcMain.handle(IPC.DiagnosticsExportBundle, async () => {
    if (!state.mainWindow) return { ok: false, error: 'no-window' }
    recordEvent({ name: 'diagnostics_report_requested' })
    let bundle: { fileName: string; data: Buffer }
    try {
      bundle = buildDiagnosticsBundle(state.settings, { hotkeyConflicts: state.hotkeyConflicts.length })
    } catch (err) {
      throw new Error(`診斷包組不起來（${err instanceof Error ? err.message : String(err)}）`)
    }
    const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
      defaultPath: bundle.fileName,
      filters: [{ name: 'Zip', extensions: ['zip'] }]
    })
    if (canceled || !filePath) return { ok: false, error: 'canceled' }
    try {
      await writeFile(filePath, bundle.data)
    } catch (err) {
      throw new Error(`診斷包沒有寫入（${err instanceof Error ? err.message : String(err)}）`)
    }
    // e2e 不彈檔案總管（會偷走焦點、也不是被測行為）
    if (!E2E) shell.showItemInFolder(filePath)
    return { ok: true, filePath }
  })

  // ---- 匯出檔案 ----
  ipcMain.handle(IPC.ExportFile, async (_e, args: { defaultName: string; content: string }) => {
    if (!state.mainWindow) return { ok: false, error: 'no-window' }
    if (typeof args?.content !== 'string') return { ok: false, error: 'invalid-args' }
    const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
      defaultPath: sanitizeFileName(args.defaultName, 'export.txt')
    })
    if (canceled || !filePath) return { ok: false, error: 'canceled' }
    try {
      await writeTextFileAtomically(filePath, args.content)
    } catch (err) {
      throw new Error(`匯出失敗，檔案沒有寫入（${err instanceof Error ? err.message : String(err)}）`)
    }
    return { ok: true, filePath }
  })

  // ---- 讀入 JSON(資料備份的還原)----
  ipcMain.handle(IPC.ImportJsonFile, async (_e, args: { defaultName?: string; maxBytes?: number }) => {
    if (!state.mainWindow) return { ok: false, error: 'no-window' }
    const { canceled, filePaths } = await dialog.showOpenDialog(state.mainWindow, {
      properties: ['openFile'],
      filters: [{ name: '真詞 ScriptZen 備份', extensions: ['json'] }],
      ...(args?.defaultName ? { defaultPath: sanitizeFileName(args.defaultName, 'backup.json') } : {})
    })
    if (canceled || filePaths.length === 0) return { ok: false, error: 'canceled' }
    // 讀取與大小上限都在 importJsonFile 裡(可單元測試)。
    // 原本這段寫在 handler 裡,而 handler 是 ipcMain.handle 的閉包 —— 測不到,
    // 導致「先讀進來才檢查大小」這個順序錯誤一直沒有人看出來。見該模組檔頭。
    return importJsonFile(filePaths[0], typeof args?.maxBytes === 'number' ? clampMaxBytes(args.maxBytes, MAX_IMPORT_BYTES_HARD, MAX_IMPORT_BYTES_HARD) : undefined)
  })

  // ---- 安全儲存裡的金鑰(keys.enc;雲端語音辨識用)----
  // 明文只給主視窗（設定頁要顯示／編輯它）；浮層等其他視窗只拿到「有沒有」。
  // cloudTranscribe 的金鑰本來就由 main 端 getUserKeys() 補，浮層不需要明文。
  ipcMain.handle(IPC.KeysGet, (e) => {
    const keys = getUserKeys()
    return e.sender === state.mainWindow?.webContents ? keys : maskSecureKeys(keys)
  })

  ipcMain.handle(IPC.KeysSet, (_e, keys: unknown) => {
    // 只收已知欄位、限制長度(見 ipcGuards.sanitizeSecureKeys)
    const clean = sanitizeSecureKeys(keys)
    return clean ? setUserKeys(clean) : false
  })

  // ---- 電源:錄音/轉錄期間阻止系統睡眠 ----
  // 開會的人常常已經沒在碰電腦(正是系統會想睡覺的時候),而 OS 睡眠會直接
  // 打斷擷取與逐字稿,app 端無警示也無恢復。'prevent-app-suspension' 不阻止
  // 螢幕變暗;app 退出時 Electron 會自動清掉 blocker,不需要額外收尾。
  let powerSaveId: number | null = null
  ipcMain.handle(IPC.PowerSaveStart, () => {
    if (powerSaveId === null || !powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveId = powerSaveBlocker.start('prevent-app-suspension')
    }
    return true
  })
  ipcMain.handle(IPC.PowerSaveStop, () => {
    if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) powerSaveBlocker.stop(powerSaveId)
    powerSaveId = null
    return true
  })

  // ---- 磁碟剩餘空間(見 main/diskSpace.ts 與 IPC.SystemDiskSpace)----
  //
  // 問的是 **userData 所在的磁碟**:語音模型(75–500MB)的快取、IndexedDB、日誌
  // 都住在那裡,而使用者問的「還有沒有空間」也是指那一顆。
  //
  // 回 `ok: false` 而不是 0:呼叫端要能分辨「問不到」與「沒有空間」——
  // 前者照常下載,後者才說話(理由寫在 diskSpace.ts 檔頭)。
  ipcMain.handle(IPC.SystemDiskSpace, async () => {
    const freeBytes = await readFreeBytes(app.getPath('userData'))
    return freeBytes === null ? { ok: false } : { ok: true, freeBytes }
  })

  // ---- 錄影前自檢:浮層與螢幕幾何(正式版也可用,不含任何內容)----
  ipcMain.handle(IPC.PrecheckOverlayGeometry, () => {
    const win = state.overlayWindow
    const alive = !!win && !win.isDestroyed()
    const primaryId = screen.getPrimaryDisplay().id
    return {
      platform: process.platform,
      exists: alive,
      visible: alive ? win!.isVisible() : false,
      bounds: alive ? win!.getBounds() : null,
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id,
        primary: d.id === primaryId,
        scaleFactor: d.scaleFactor,
        bounds: d.bounds,
        workArea: d.workArea
      }))
    }
  })

  // ---- 錄音/錄影中的環境指示(見 IPC.WindowCaptureIndicator)----
  // 最小化後「還在錄」是完全不可見的:攝影機/麥克風指示燈在機殼上,
  // 而工作列底下的視窗看起來與平時一樣。三個表面由這一個訊號驅動:
  // 視窗標題、工作列閃爍、系統匣圖示(on-air 紅點)。
  // 還原值 '真詞 ScriptZen' = createMainWindow 的 title(見 windows.ts),兩處同字串。
  ipcMain.handle(IPC.WindowCaptureIndicator, (_e, s: { active: boolean; label?: string }) => {
    /**
     * 匣圖示**放在視窗守衛之外**(順序是刻意的)。
     *
     * 主視窗在錄影中被關掉是正常情境,而那一刻匣圖示正是**唯一**還說得出「還在錄」
     * 的地方 —— 寫在 `if (!win) return` 之後的話,它會跟標題一起被跳過,而那個缺陷
     * 只在「錄影中把主視窗關掉」這個組合下才看得到。
     */
    // label 不驗字串的話:setTitle 丟 TypeError(handler reject,renderer 端是 void
    // 呼叫,只留無人看的 unhandledRejection);匣那邊 label?.trim() 對數字也會丟。
    // 指示不該成為故障源 —— 與 tray.ts 為同一呼叫端吞例外的理由一致。
    // 紅隊 F3:label 是唯一「未遮蔽、無上限」進日誌的 renderer 文字 — 夾長度 + 遮蔽
    const label = typeof s?.label === 'string' ? redactMessageSecrets(s.label.slice(0, 80)) : ''
    setTrayCaptureIndicator(!!s?.active, label || undefined)
    const win = state.mainWindow
    if (!win || win.isDestroyed()) return
    win.setTitle(s?.active ? label || '真詞 ScriptZen' : '真詞 ScriptZen')
    // flashFrame(true):Windows/Linux 閃工作列直到視窗取得焦點;macOS 是 dock
    // 退避一次。停止時呼叫 false 只是停止目前的閃爍,不會反向閃。
    win.flashFrame(!!s?.active)
  })

  // ---- 設定頁「重新啟動以套用更新」----
  // quit 走正常關閉流程:electron-updater 的 autoInstallOnAppQuit 掛在 quit 上,
  // 用 app.exit() 反而不會安裝更新。
  ipcMain.handle(IPC.AppRelaunch, () => {
    app.relaunch()
    app.quit()
  })

  // ---- 浮層「主視窗」鈕:把主視窗叫回來(見 docs/UX_FINDINGS.md 第三輪 P0-2)----
  //
  // 主視窗「關掉」之後(不是隱藏),App 可能只剩浮層活著,而浮層的空狀態指示
  // 「到主視窗『提詞講稿』頁按『開始提詞』」—— 那扇窗唯一的重建路徑本來是
  // 「再啟動一次 App」(second-instance 走的就是 createMainWindow)。這裡把那條路
  // 做成一顆按鈕。
  //
  // 實作在 windows.ts 的 showMainWindow:系統匣選單(tray.ts)走的是**同一支**。
  //
  // 建回來的視窗自然會讓 quitWhenOverlayHidden 的寬限計時器看到
  // state.mainWindow 而放行 —— 不需要在這裡手動取消它。
  ipcMain.handle(IPC.AppShowMain, () => {
    showMainWindow()
  })

  // ── 這裡以前有一支 setDisplayMediaRequestHandler ──
  //
  // 它幫 renderer 的 getDisplayMedia 自動挑一個螢幕來源、附上 Windows 的
  // audio: 'loopback'(系統播放中的聲音),服務的是「錄音轉錄」那條雙軌轉錄:
  // 麥克風收「我」、螢幕回授收「對方」。那條功能整條移除之後,產品裡**沒有
  // 任何地方**再呼叫 getDisplayMedia —— 留著等於白送一個能力:任何打進
  // renderer 的程式碼都能在不跳任何選擇器的情況下拿到整台機器的畫面與聲音。
  //
  // 移除之後螢幕權限完全不存在:權限白名單不含 display-capture(見
  // permissions.ts),而 Chromium 在沒有 handler 時對 getDisplayMedia 的預設
  // 行為是拒絕(not-allowed)。要它回來的時候,連同來源驗證(原本的 isOurFrame)
  // 一起寫回來 —— 少了那一半就是「靜默錄製整台機器」。
  //
  // 分享前模擬測試(IPC.ShareSimulation)不受影響:那是 main 端自己用
  // desktopCapturer 抓一張主螢幕縮圖,不經過 renderer 的擷取權限。
}
