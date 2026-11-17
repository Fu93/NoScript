import { app, globalShortcut, Menu, powerMonitor, screen } from 'electron'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { USER_DATA_DIR_NAME } from '@shared/brand'
import { initState, state } from './state'
import {
  createMainWindow,
  createOverlayWindow,
  isAppOwnedUrl,
  markQuitting,
  quitWhenOverlayHidden,
  ensureOverlayOnScreen,
  notifySystemResumed
} from './windows'
import { installPermissionHandlers } from './permissions'
import { registerHotkeys, registerIpc } from './ipc'
import { consumeSettingsLoadFallback, flushSettingsSave, offerStartupNotice, saveSettings } from './settings'
import { initLogging, logMain } from './logging'
import { recordEvent } from './events'
import { DEBUG } from './debug'
import { appMenuPlan, macMinimalMenuTemplate } from './appMenu'
import { initUpdater } from './updater'
import { createQuitGuard } from './quitGuard'
import { createTray, destroyTray } from './tray'
import { KEYS_CORRUPT_NOTICE, checkUserKeysFile, migrateLegacyKeys } from './secureKeys'
import { registerAppAssetProtocol, registerAppAssetScheme } from './appProtocol'
import { resolveE2EIsolation } from './e2eIsolation'
import { shouldPinUserData } from './userDataPin'
import { testMediaSwitches } from './testMedia'

// app:// 資源 scheme(mediapipe wasm/模型):privileged 註冊必須在 ready 之前
registerAppAssetScheme()

// e2e 隔離:測試進程以 AI_TP_E2E=1 啟動時,把 userData(以及錄影子系統用的
// temp / videos)一起重導到暫存目錄,測試建立的講稿/設定/錄影檔不會汙染
// 真實使用者資料(真實發生過:測試講稿出現在使用者 Dashboard)。
// 必須在 initState()(讀 settings.json)之前執行。
//
// 決策在 e2eIsolation.ts(純函式、單測釘住),這裡只做副作用。
// **那道 `!app.isPackaged` 界線不是整潔偏好**:原本這裡只有 `AI_TP_E2E === '1'`,
// 而註解卻寫著「打包後的使用者永遠走不到」—— 安裝版只要環境裡有這個變數,
// userData(含日誌)就會被搬到暫存目錄,使用者看到的是「資料全不見了」。
// 見 e2eIsolation.ts 檔頭。
const isolation = resolveE2EIsolation({
  isPackaged: app.isPackaged,
  e2e: process.env['AI_TP_E2E'],
  pinned: process.env['AI_TP_E2E_USERDATA'],
  // 必須在下面的 setPath('temp') 之前讀,否則預設根會落在自己剛造出來的目錄裡
  systemTemp: app.getPath('temp'),
  now: Date.now()
})
// 改名為「真詞 ScriptZen」後仍**固定 userData 為 %APPDATA%\\ai-teleprompter**(2026-10-19):
// Electron 預設依 productName/name 決定這個資料夾,改名若讓它跟著變,使用者的講稿
// (IndexedDB)、設定、金鑰與日誌會「全部不見」。顯式釘住 = 零遷移、舊資料原地沿用。
// e2e 隔離(下一段)會再覆寫,不受影響。
// 但命令列明確給了 --user-data-dir 就尊重它(見 userDataPin.ts:曾讓 e2e 與冒煙腳本寫進真實設定)。
// 測試環境一律假攝影機/假麥克風(見 testMedia.ts);一般使用者是空陣列。
// 只在未打包版生效:安裝版使用者殼上殘留 AI_TP_E2E_FAKE_MEDIA=1 時,錄出來的會是
// 假內容 —— 與上面 resolveE2EIsolation 對 isPackaged 的待遇同方向
// (「isPackaged 是安全邊界,不是整潔偏好」)。AI_TP_E2E_DISPLAY 刻意不受此閘,
// 見 windows.ts e2eTestDisplay 的註解(打包版量測需要它)。
if (!app.isPackaged) for (const sw of testMediaSwitches(process.env)) app.commandLine.appendSwitch(sw)

if (shouldPinUserData({ isolated: !!isolation, hasUserDataDirSwitch: app.commandLine.hasSwitch('user-data-dir') })) {
  app.setPath('userData', join(app.getPath('appData'), USER_DATA_DIR_NAME))
}
if (isolation) {
  // setPath 對不存在的目錄會丟錯,所以先建立(見 Electron 的 app.setPath 說明)。
  // 先建 userData 之外的兩個子目錄:錄影的第一片之前就寫檔,沒有 recursive 的話
  // 「磁碟滿/唯讀」會在錄影中途才爆,而不是在啟動時。
  mkdirSync(isolation.temp, { recursive: true })
  mkdirSync(isolation.videos, { recursive: true })
  app.setPath('userData', isolation.userData)
  app.setPath('temp', isolation.temp)
  app.setPath('videos', isolation.videos)
}

initState()
initLogging()
// 讓「為什麼看不到除錯面板」有唯一的可查答案(設定、e2e 排除都會影響這個結果)
logMain('INFO', `debug 能力：${DEBUG ? '已啟用（Ctrl+Shift+D 開面板）' : '已停用'}`)
// initState() 載入 settings.json 若失敗,回退原因先記在 settings.ts;日誌目錄到
// initLogging 才建立,所以要在這裡才送進主日誌 ——「我的設定沒了」必須查得到,
// 零痕跡的回退會讓每次回報都變成猜謎(第十輪)。
const settingsFallback = consumeSettingsLoadFallback()
if (settingsFallback) logMain('WARN', settingsFallback)

// ---------- 生命週期 ----------
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  // GPU／工具進程崩潰（Electron 會自己重啟它們，使用者只看到畫面閃一下或變慢）：
  // 沒有這一行，日誌裡完全沒有線索。renderer 進程消失另在 windows.ts watchRendererHealth 記錄。
  app.on('child-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return
    logMain('ERROR', `子進程消失：type=${details.type} reason=${details.reason} exitCode=${details.exitCode}${details.name ? ` name=${details.name}` : ''}`)
  })

  app.on('second-instance', () => {
    if (!state.mainWindow) {
      // 用回傳值而非 state.mainWindow:後者在 if 內已被窄化成 null,
      // 呼叫 createMainWindow() 不會解除窄化,直接讀會是 never。
      const win = createMainWindow()
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) win.focus()
      })
      return
    }
    if (state.mainWindow.isMinimized()) state.mainWindow.restore()
    state.mainWindow.focus()
  })

  app.whenReady().then(() => {
    // safeStorage 必須等 Electron ready 後才可依賴；在此遷移舊 settings.json 明文金鑰。
    // saveSettings 走靜態 import:settings.ts 已被 state/ipc/windows 靜態引入,
    // 動態 import 只是讓 vite 每次啟動都警告「dynamic import will not move module」。
    // keys.enc 解不開：留存原檔並給使用者一句話（以前是靜默當成沒有金鑰）
    const keysCheck = checkUserKeysFile()
    if (keysCheck.status === 'corrupt') {
      logMain('WARN', `keys.enc 解不開（${keysCheck.reason}）${keysCheck.backupPath ? `，原檔留存為 ${keysCheck.backupPath}` : '，且無法改名留存'}`)
      offerStartupNotice({ level: 'error', message: KEYS_CORRUPT_NOTICE(keysCheck.backupPath) })
    }
    if (migrateLegacyKeys(state.settings)) {
      saveSettings(state.settings)
    }
    /**
     * 啟動耗時的起點。
     *
     * 為什麼量這個:使用者回報「開很久」時,我們手上只有症狀。
     * 而啟動慢有兩個完全不同的成因(視窗建立 vs 遷移/熱鍵),分不出來就只能猜。
     */
    const startupT0 = Date.now()
    registerIpc()
    registerAppAssetProtocol()
    // 權限白名單。**必須在建立任何視窗之前**:Electron 沒有自訂 handler 時,
    // 權限請求的預設答案是「准」—— 而第一個視窗一建立就可能馬上有請求進來。
    // 規則與來源檢查其中一份在 permissions.ts(決策是純函式,有單測)。
    installPermissionHandlers(isAppOwnedUrl)
    // 應用程式選單：正式版不留 Electron 預設選單（Ctrl+R 重載、Ctrl+Shift+I DevTools、
    // Alt 選單列），見 appMenu.ts。必須在建立視窗之前，才不會有視窗先帶著預設選單出現。
    const menuPlan = appMenuPlan({ debug: DEBUG, platform: process.platform })
    if (menuPlan === 'none') Menu.setApplicationMenu(null)
    else if (menuPlan === 'mac-minimal') Menu.setApplicationMenu(Menu.buildFromTemplate(macMinimalMenuTemplate(app.name)))
    createMainWindow()
    createOverlayWindow()
    /**
     * 系統匣圖示。
     *
     * 時機是刻意的:它要在兩個視窗都建好之後(選單讀得到 overlayWindow 的可見性),
     * 而建立失敗只降級、不拋出 —— 匣圖示是穿透的**最後一道出口**,但它在這一步還不是
     * 任何功能的必要條件(見 tray.ts 的 createTray)。
     */
    createTray()
    // 執行中拔螢幕 / 改解析度 / 切鏡射模式會讓浮層座標失效而靜默消失。
    // createOverlayWindow 的防護只涵蓋「上次座標」,這裡補上執行中的。
    screen.on('display-removed', ensureOverlayOnScreen)
    screen.on('display-metrics-changed', ensureOverlayOnScreen)
    /**
     * 睡眠/待機回來。刻意只做**通知**,不做自動修復:自動重開擷取要動到
     * renderer 自己的狀態機(跟讀的音訊管線、錄影的 MediaRecorder),
     * 而先能說出來的那一步,價值已經等於「使用者知道要重新開始」。
     */
    powerMonitor.on('resume', notifySystemResumed)
    registerHotkeys()
    initUpdater()
    /**
     * `startup_main_ready` —— 這個事件名在 shared/observability.ts 裡早已宣告,
     * 但一直到這裡都沒有任何呼叫端。
     *
     * 沒有它,「他開不起來」與「他根本沒開過」在診斷報告裡長得一模一樣:
     * 兩者都沒有任何 startup 事件,而報告裡那份事件清單是唯一的證據。
     *
     * 熱鍵衝突數一起帶上:它是回報率最高的問題之一(「我的快捷鍵沒反應」),
     * 而它在啟動的同一刻就已經知道了 —— 不順手記下來就要等他自己另外去猜。
     */
    recordEvent({
      name: 'startup_main_ready',
      metrics: { ms: Date.now() - startupT0, conflicts: state.hotkeyConflicts.length },
      fields: { debug: DEBUG }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') return
    // 浮層預設隱藏 → 主視窗關閉後 10s 退出整個 app(過程中 second-instance 仍能救回);
    // 若使用者正開著浮層提詞則持續寬限,直到浮層隱藏才退出。
    quitWhenOverlayHidden()
  })

  /**
   * 真正要退出時(自動更新重啟、OS 關機、quitWhenOverlayHidden 的寬限到期)
   * 必須繞過「未存變更」的關閉守衛。
   *
   * 為什麼:守衛是在 close 事件裡 preventDefault + 問使用者。OS 關機時
   * (`before-quit` 先觸發) 沒有人有機會回答那個對話框,視窗就再也關不掉 ——
   * 使用者會看到「關機被一個程式的確認框卡住」。自動更新的 quitAndInstall
   * 同理。
   *
   * 但「繞過守衛」不等於「可以什麼都不管就退」:錄影的收尾在 renderer 手上
   * (分片寫在磁碟上,要關檔與補索引),而 `autoInstallOnAppQuit = true`
   * 意味著自動更新下載完就會退出安裝 —— 使用者正在錄影時,那一整段會在這裡
   * **靜默留在磁碟上而沒有收尾**。所以錄影中先讓 renderer 收尾一次,再真的退出。
   * 守衛本身的邏輯(逾時、第二次放行、失敗不阻擋)在 quitGuard.ts 裡,可單元測試。
   */
  const quitGuard = createQuitGuard({
    isRecording: () => state.isRecording,
    // 守衛站著 = renderer 手上還有會消失的東西(pending 自動存檔、錄影收尾)。
    // 沒有這一條,「改完講稿 1 秒內關機」會靜默吃掉那段字 —— 錄影與設定
    // 都有退出沖刷,唯獨講稿沒有(第十一輪,見 docs/UX_FINDINGS.md 之十二)。
    hasPendingWrites: () => state.closeBlocker != null,
    flush: async () => {
      const win = state.mainWindow
      if (!win || win.isDestroyed()) throw new Error('主視窗已不存在')
      // executeJavaScript 跑在 page 的 main world(與 renderer 程式碼同一個世界),
      // 並且會 await 回傳的 promise —— 所以「存好了才退出」是成立的。
      //
      // **兩個鉤子都要叫**(第十一輪):
      //   __aiTpFlushRecording —— 錄影的收尾(關檔、寫出可預覽的檔案)。
      //     它掛在講稿頁的錄影流程上,而不是「錄音頁」;
      //   __aiTpFlushPending —— closeGuard 的沖刷登記表(pending 講稿自動存檔)。
      // allSettled 而不是 all:兩邊互不相干,不能因為一邊失敗就放棄另一邊的
      // 收尾;等兩邊都結束再統一回報 —— 任一邊 reject 就 reject,quitGuard
      // 才會留下「退出前存檔失敗」而不是「完成(成功)」。
      const result = (await win.webContents.executeJavaScript(
        `Promise.allSettled([
          window.__aiTpFlushRecording ? window.__aiTpFlushRecording() : Promise.resolve(false),
          window.__aiTpFlushPending ? window.__aiTpFlushPending() : Promise.resolve(true)
        ]).then((results) => {
          const failed = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason))
          if (failed.length) throw new Error(failed.join('; '))
          return { recording: results[0].value, pending: results[1].value }
        })`
      )) as { recording: unknown; pending: unknown }
      // 兩個鉤子**各自**回報了什麼,也得留下痕跡(第十二輪限制 1 的負向驗證逼出來的):
      // `__aiTpFlushRecording` 回 false(錄影沒有收尾)在 allSettled 眼裡是
      // **成功** —— 它是 resolve 的,不是 reject —— 所以退出日誌會寫「完成(成功)」,
      // 而錄影其實沒有被關檔。上面那條 WARN 只在 reject 時才會有,回 false
      // 從來不會走到任何一行日誌。這一行讓「哪一半沒做事」查得到。
      logMain('INFO', `退出前 flush 回報：${JSON.stringify(result)}`)
      return result
    },
    markQuitting,
    requestQuit: () => app.quit(),
    log: (msg) => logMain('WARN', `退出流程：${msg}`)
  })
  app.on('before-quit', (e) => quitGuard.handleBeforeQuit(e))

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    // 匣圖示必須顯式收掉:留著的話使用者關掉 App 之後工作列上多一個點不動的幽靈圖示
    // (理由與差別見 tray.ts 的 destroyTray)。
    destroyTray()
    // 節流落盤的 pending 寫入必須在這裡沖刷:will-quit 之後 JS 事件循環就停,
    // 500ms timer 會連同進程消失 —— 實測(第十輪探針 P1)改一筆設定立刻退出,
    // 重開後那筆是不見的。flushSettingsSave 同步、失敗只留痕,不擋退出。
    flushSettingsSave()
  })
}
