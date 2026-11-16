/**
 * pendingShow.ts — 「開始提詞」比浮層就緒還早送達時,補上「自動播放」的意圖。
 *
 * 為什麼需要(2026-11-16 第十二輪,e2e 抓到):
 *   OverlayShow 是 main 推給浮層的一則事件。浮層視窗還在載入(或元件還沒掛載、
 *   還沒訂閱)時送達,事件直接丟掉;浮層啟動時雖會主動取一次「最後一份稿」把內容補上,
 *   卻不知道那是一次「開始提詞」,於是內容有了、卻不會自動播放。
 *   這在啟動後立刻開提詞時發生,啟動越慢、浮層程式碼越晚載入,窗口越大。
 *
 * 做法:main 記下「OverlayShow 發生時浮層還沒就緒(沒訂閱)」;浮層就緒後第一次取稿時,
 * 一併告知「這是一次還沒被播放的顯示」。就緒狀態在浮層頁面重新載入時歸零。
 */
export interface PendingShow {
  /** OverlayShow 送出時呼叫 */
  onShow(): void
  /** 浮層頁面開始(重新)載入時呼叫 */
  onLoadStart(): void
  /** 浮層就緒、取稿時呼叫;回傳這次取稿是否帶著未播放的「顯示」 */
  onSubscribe(): boolean
}

export function createPendingShow(): PendingShow {
  let subscribed = false
  let pending = false
  return {
    onShow() {
      if (!subscribed) pending = true
    },
    onLoadStart() {
      subscribed = false
    },
    onSubscribe() {
      subscribed = true
      const p = pending
      pending = false
      return p
    }
  }
}
