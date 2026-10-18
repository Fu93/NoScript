/**
 * oneTimeHints.ts — 錄影前 3-2-1 倒數的「不再顯示」旗標(單一出處)。
 *
 * 倒數浮層裡的「這次之後不再顯示倒數」checkbox 讀寫這個鍵(Scripts.tsx);
 * 取消勾選的框長在倒數浮層上,不再另外提供設定頁的重設入口。
 * 存 localStorage:一次性偏好不該跟著備份跑到別台電腦。
 */
export const REC_COUNTDOWN_OFF_KEY = 'rec-countdown-off'
