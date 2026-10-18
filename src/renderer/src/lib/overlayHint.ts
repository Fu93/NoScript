/**
 * overlayHint.ts — 首次啟動「浮層在哪、怎麼叫出來」的指路提示(B7)。
 *
 * 旅程體驗:新使用者貼好講稿後,不知道提詞浮層是另一個視窗、也不知道熱鍵。
 * 提示是**提示**不是成就:關掉就存 localStorage(`OVERLAY_HINT_OFF_KEY`),
 * 關掉後不再自動出現(沒有重設入口)。
 */
export const OVERLAY_HINT_OFF_KEY = 'ai-tp.overlay-hint.off'

export function shouldShowOverlayHint(s: {
  dismissed: boolean
  overlayVisible: boolean
  /** 有任何一份稿真的被送上過浮層 = 他已經找到了 */
  everPrompted: boolean
}): boolean {
  return !s.dismissed && !s.overlayVisible && !s.everPrompted
}