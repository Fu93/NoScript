/**
 * oneTimeHints.ts — 錄影前 3-2-1 倒數的「不再顯示」旗標(單一出處)。
 *
 * 倒數浮層裡的「這次之後不再顯示倒數」checkbox 讀寫這個鍵(Scripts.tsx);
 * 取消勾選的框長在倒數浮層上,不再另外提供設定頁的重設入口。
 * 存 localStorage:一次性偏好不該跟著備份跑到別台電腦。
 */
export const REC_COUNTDOWN_OFF_KEY = 'rec-countdown-off'

/**
 * 錄影前 3-2-1 剛跑完的時間戳(localStorage,Scripts 頁與浮層視窗同源共用)。
 * 浮層的「播放倒數」看到它在 15 秒內就略過,避免用戶被連數兩次。
 */
export const REC_COUNTDOWN_AT_KEY = 'rec-countdown-at'
export const REC_COUNTDOWN_DEDUPE_MS = 15_000
export function markCountedDown(now: number = Date.now()): void {
  try {
    localStorage.setItem(REC_COUNTDOWN_AT_KEY, String(now))
  } catch {
    /* 無 localStorage 就不去重,最壞是多數一次 */
  }
}
export function recentlyCountedDown(now: number = Date.now()): boolean {
  try {
    const t = Number(localStorage.getItem(REC_COUNTDOWN_AT_KEY))
    return Number.isFinite(t) && t > 0 && now - t >= 0 && now - t < REC_COUNTDOWN_DEDUPE_MS
  } catch {
    return false
  }
}
