import { createPendingShow } from '../shared/pendingShow'
import { BrowserWindow, type Tray } from 'electron'
import { IPC, type AppSettings } from '@shared/types'
import type { OverlayShowPayload } from '@shared/api'
import { loadSettings } from './settings'

/**
 * 共享可變單例:全 main 模組的唯一狀態源,依賴方向一律指向這裡。
 * settings 用屬性存取(state.settings)而非直接綁定——SettingsSet 的 deepMerge
 * 是整顆重賦值,直接 re-export 變數會讓其他模組拿到 stale 參照。
 *
 * settings 不在 module level 載入:e2e 隔離要把 userData 重導到暫存目錄,
 * 該重導發生在 index.ts 本體(晚於所有 import 求值),必須等 initState() 顯式呼叫。
 */
const state = {
  settings: null as unknown as AppSettings,
  mainWindow: null as BrowserWindow | null,
  overlayWindow: null as BrowserWindow | null,
  /**
   * 系統匣圖示。null = 沒有(還沒建立,或建立失敗 —— 見 tray.ts 的 createTray)。
   *
   * 為什麼放在這裡而不是 tray.ts 的模組變數:它是 App 層級的資源(與兩個視窗同類),
   * 而且「有沒有匣出口」是診斷與測試都想知道的事。單一擁有者仍然是 tray.ts。
   */
  tray: null as Tray | null,
  /** 最近一次 OverlayShow/OverlaySync 的內容;浮層要重建或重新顯示時直接用這一塊 */
  /** 浮層就緒前送達的「開始提詞」要在浮層取稿時補上自動播放(shared/pendingShow.ts) */
  pendingShow: createPendingShow(),
  lastOverlayPayload: { title: undefined, content: undefined } as OverlayShowPayload,
  /**
   * renderer 宣告的「現在關掉會丢東西」訊息(未存講稿 / 錄音中)。
   * main 無法同步查詢 renderer,所以由 renderer 主動上報,close 事件只讀這裡。
   * null = 沒有阻擋,視窗正常關閉。
   */
  closeBlocker: null as string | null,
  /**
   * renderer 上報的「現在正在錄音」事實。
   *
   * 與 closeBlocker 分開的理由見 IPC.AppSetRecording 的註解。退出前的沖刷
   * (quitGuard)會讀這一個布林:錄影是分片寫到磁碟的,而收尾(關檔、讓下一個
   * 啟動能撿起來)只有 renderer 做得完 —— 而 App 退出流程(before-quit)會繞過
   * close 守衛,於是 OS 關機或自動更新可以在一段錄影收尾前就靜默退出。
   */
  isRecording: false,
  /**
   * 註冊失敗的全域熱鍵(已被其他程式佔用或無效)。
   *
   * 為什麼要記:globalShortcut.register() 失敗時回傳 false 而不丟例外,
   * 所以「熱鍵沒反應」原本是完全靜默的。使用者只能體驗到「按了沒用」,
   * 而診斷快照裡也不會有任何線索。這份清單是讓它變得可見的唯一地方。
   */
  hotkeyConflicts: [] as string[],
  /**
   * 已下載、待重啟安裝的更新。null = 沒有。
   *
   * 為什麼不能只靠 `update-downloaded` 廣播:那是一次性事件,送到時沒人在
   * 訂閱就永遠丟了 —— 而更新通常在啟動 30 秒後下載完,那時使用者多半在
   * 總覽頁,訂閱卻原本長在設定頁。存在這裡,任何時候掛載的畫面都能補問。
   */
  updateInfo: null as { version: string; releaseNotes: string } | null
}

/** e2e userData 重導之後、任何模組讀取 settings 之前呼叫(index.ts whenReady 前) */
export function initState(): void {
  state.settings = loadSettings()
}

export function broadcastSettings(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    // hide/show 與視窗銷毀交錯時,getAllWindows 可能仍回傳銷毀中的視窗;
    // 對已銷毀 webContents.send 會丟 "Object has been destroyed" → uncaughtException。
    if (!win.isDestroyed()) win.webContents.send(IPC.OverlaySettingsChanged, state.settings)
  }
}

export { state }
