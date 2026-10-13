/**
 * update.ts — 「有更新待安裝」的單一出處。
 *
 * 為什麼不能像原本那樣把狀態放在設定頁的 useState:
 *
 *   1. **它是一次性事件。** main 在 `update-downloaded` 廣播,而 renderer 的
 *      訂閱是在 mount 時才建立的。更新預設在啟動 30 秒後下載完,那時使用者
 *      幾乎一定在總覽頁或別的頁 —— 事件送達時沒有任何訂閱者,就永遠丟了。
 *      之後才進設定頁的人看到的是空白,而 `autoInstallOnAppQuit` 會在他下次
 *      關閉 App 時默默換掉版本。
 *
 *   2. **主視窗可能根本不在。** 浮層模式下關掉主視窗是正常用法,那時
 *      `state.mainWindow` 是 null,廣播直接沒有收件人。
 *
 * 所以兩條路都要走:訂閱事件(即時)+ 掛載時回 `appInfo().updateInfo`(補問)。
 * 後者是這個模組存在的主要理由 —— 沒有它,「錯過了」與「沒有更新」不可分辨。
 */
import { create } from 'zustand'
import type { UpdateDownloadedInfo } from '@shared/types'
import { registerAuditControl } from './auditBridge'

interface UpdateStore {
  info: UpdateDownloadedInfo | null
  /** 使用者按過「稍後」:同一次待安裝更新不再重複打擾 */
  dismissed: boolean
  set(info: UpdateDownloadedInfo | null): void
  dismiss(): void
}

export const useUpdate = create<UpdateStore>((set) => ({
  info: null,
  dismissed: false,
  set: (info) => set((s) => (s.info?.version === info?.version ? s : { info, dismissed: false })),
  dismiss: () => set({ dismissed: true })
}))

/**
 * 側欄復原入口的渲染條件(單一齣處,App.tsx 與測試共用)。
 *
 * 為什麼抽成函式而不是把 `info && dismissed` 寫在元件裡:
 * 「元件裡的條件」單元測試觸不到 —— 把條件拿掉的負向驗證會照樣綠
 * (測的是狀態組合,不是渲染)。抽成純函式後,App.tsx 直接呼叫它,
 * 拿掉呼叫 = 拿掉功能,測試才能紅在正確的地方。
 *
 * 兩個條件都是必須的:
 *   - info 非空:沒有待安裝更新時入口是謊言。
 *   - dismissed 為真:橫幅在場時它是重複 —— 兩個「重新啟動」互搶焦点。
 */
export function updateEntryVisible(s: Pick<UpdateStore, 'info' | 'dismissed'>): boolean {
  return s.info !== null && s.dismissed
}

/**
 * 掛載時補問一次 main。
 *
 * 只在 mount 時呼叫一次:更新下載完成與畫面掛載沒有因果關係,而這是一個
 * 每次 render 都打一次 IPC 的東西 —— 放在 render 裡等於每秒打幾十次。
 */
export async function hydrateUpdate(): Promise<void> {
  try {
    const app = await window.api.appInfo()
    if (app.updateInfo) useUpdate.getState().set(app.updateInfo)
  } catch {
    // appInfo 失敗不阻擋啟動:拿不到更新資訊的最壞後果是看不到橫幅,
    // 而為它讓 App 起不來是典型的撿芝麻丟西瓜
  }
}

/** 訂閱即時事件;回傳解除訂閱函式。必須在 hydrateUpdate 之前呼叫,否則中間那段是空窗 */
export function watchUpdate(): () => void {
  return window.api.onUpdateDownloaded((info) => useUpdate.getState().set(info))
}

/**
 * 稽核橋:強制一則「已下載更新」。
 *
 * 為什麼需要它(這是這一輪補上的一個洞):
 *   真實的更新提示要真的下載一個更新才會出現,而稽核環境永遠不會 —— 於是
 *   「重新啟動以更新」這顆鈕**從來沒有被任何稽核列舉過**。它是一個只存在
 *   五秒鐘的橫幅,而錯過那五秒鐘就等於這條提示從未被量過。
 *
 *   更值得記的是:橫幅搬到 App 層之後它長在**六個頁面上方**,所以「它在不在」
 *   變成一個每頁都成立的宣稱 —— 那正是 P1-C 的內容(它不該只住在設定頁)。
 *   沒有這個橋,新的六頁會各自多一筆「沒登記」,而那正是稽核該報的東西。
 */
/** 目前已註冊的解除函式;null = 未註冊 */
let unregisterBridge: (() => void) | null = null
export function installUpdateBridge(): () => void {
  // 形狀與 lib/hotkeys.ts 的 installHotkeyConflictBridge 一致,**而且必須一致**。
  //
  // 這裡原本是一個 `bridgeInstalled` 布林守門,而它從來沒有被設回 false。在
  // React.StrictMode 下(main.tsx 有,App.tsx 的 effect 因此會跑兩次):
  //
  //     掛載 → 註冊 → 清理(解除,registry 裡的項目被刪掉)→ 再掛載
  //     → 看到 bridgeInstalled === true,**直接回一個什麼都不做的函式**
  //
  // 於是 `__auditForce('update.downloaded', '9.9.9')` 在第二次掛載之後完全失效:
  // 呼叫回 ok,畫面上的橫幅卻不會出現。而那顆「重新啟動以更新」只存在於這個
  // 強制路徑裡(真實更新要真的下載一個版本),所以它會變成一個**再也造不出來的
  // 畫面** —— 而「強制成功但沒渲染」正是這個專案花最多次學費的失敗模式。
  //
  // 為什麼不是「先解除再註冊就丟掉」:浮層與主視窗各有一份 React 樹,兩個
  // 同時掛載的實例不該互相踢掉對方。正確的形狀是記住自己註冊的解除函式,
  // 重複呼叫時先把前一份解除。
  unregisterBridge?.()
  unregisterBridge = registerAuditControl('update.downloaded', (arg) => {
    if (arg === null || arg === undefined) {
      useUpdate.setState({ info: null, dismissed: false })
      return true
    }
    // 版本字串:稽核端傳 '9.9.9-audit' 這類的值。刻意不驗格式 ——
    // 這個控制項的用途是讓橫幅渲染,不是測 electron-updater 的版本比對。
    useUpdate.getState().set({ version: String(arg), releaseNotes: '' })
    return true
  })
  return () => {
    unregisterBridge?.()
    unregisterBridge = null
  }
}
