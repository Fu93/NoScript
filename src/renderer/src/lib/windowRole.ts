/**
 * windowRole.ts — 「這個視窗是主視窗還是浮層」的唯一出處。
 *
 * ── 為什麼要抽成一條規則 ──
 *   兩個視窗載入的是**同一份** `index.html`(只有 hash 不同),所以每一個「這
 *   件事只該發生在主視窗」的判斷,都得自己回答一次這個問題。原本只有 `App.tsx`
 *   問過它(`useState(() => /^#\/?overlay$/...)`),而當第二個呼叫端出現
 *   (`captureHealth` 的擷取提示不能畫在藥丸上)時,兩份 regex 就開始各自漂移:
 *   改了一邊、另一邊不紅,症狀是「浮層上突然多出一張卡片把那顆藥丸撐開」——
 *   這正是這個專案反覆記載的失敗模式(一份規則寫兩份)。
 *
 *   dev 走 `#/overlay`、打包走 `loadFile(..., { hash })` 產生 `#overlay`,
 *   兩種都要認;`#/` 與大小寫的變體也一併容忍。
 */
const OVERLAY_HASH = /^#\/?overlay\/?$/i

export function isOverlayWindow(hash: string = window.location?.hash ?? ''): boolean {
  return OVERLAY_HASH.test(hash)
}
