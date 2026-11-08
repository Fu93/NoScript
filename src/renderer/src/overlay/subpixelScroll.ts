/**
 * subpixelScroll.ts — 連續捲動的次像素推進(2026-10-19)。
 *
 * 問題:慢速捲動(中文 240 字/分 ≈ 9 px/s ≈ 0.15 px/幀)若只寫 `scrollTop`,Chromium 在
 * DPR 1 的螢幕上把捲動位移對齊到裝置像素 → 畫面「停 6 幀、跳 1px」,就是使用者看到的抖。
 * 作法(混合式):
 *   - `scrollTop` 仍是**粗位置**(整數像素部分)—— 手動捲動、跟讀 scrollTo、跳章、
 *     暫停時的反向同步、量測 scrollHeight 全部照舊以 scrollTop 為真相,不必重寫;
 *   - 剩下的小數(以及 scrollTop 被瀏覽器夾住的那一截,例如尾端緩衝)用正文容器的
 *     `transform: translate3d(0, -offset px, 0)` 補上 —— transform 走合成器,不觸發 layout,
 *     可以落在次像素位置。
 *   - 暫停/停止時清掉 transform,畫面回到純 scrollTop(誤差 < 1px 的一次性回正)。
 * 參考:MDN requestAnimationFrame(時間制推進)、web.dev「Stick to compositor-only properties」。
 */

/** transform 補位的上限:超過代表 scrollTop 被夾住太多(版面還沒量好),不該硬推 */
export const MAX_SUBPIXEL_OFFSET_PX = 64

export interface SubpixelResult {
  scrollTop: number
  offset: number
}

/** 純函數:給目標位置與瀏覽器實際接受的 scrollTop,算出要補的 transform 位移 */
export function subpixelOffset(target: number, actualScrollTop: number): number {
  const off = target - actualScrollTop
  if (!Number.isFinite(off) || off <= 0.001) return 0
  return Math.min(off, MAX_SUBPIXEL_OFFSET_PX)
}

export function applySubpixelScroll(el: HTMLElement, pos: number): SubpixelResult {
  const coarse = Math.floor(pos)
  if (Math.abs(el.scrollTop - coarse) >= 1) el.scrollTop = coarse
  // 讀回瀏覽器實際接受的值(可能被夾在 scrollHeight − clientHeight,或保留小數)
  const actual = el.scrollTop
  const offset = subpixelOffset(pos, actual)
  const inner = el.firstElementChild as HTMLElement | null
  if (inner) {
    inner.style.transform = offset > 0 ? `translate3d(0, ${(-offset).toFixed(3)}px, 0)` : ''
    // willChange 與 dataset 都有「值沒變就不寫」守衛:這是 60fps 的最熱路徑,
    // setProperty 即使同值也會過一次樣式解析、setAttribute 會排 mutation record,
    // 每幀各寫一次是白付的(dataset 的兩個消費者是 e2e,值不變時讀到的一樣)。
    if (inner.style.willChange !== 'transform') inner.style.willChange = 'transform'
    const s = offset.toFixed(3)
    if (inner.dataset.subpixelOffset !== s) inner.dataset.subpixelOffset = s
  }
  return { scrollTop: actual, offset }
}

export function clearSubpixelScroll(el: HTMLElement | null): void {
  const inner = el?.firstElementChild as HTMLElement | null | undefined
  if (!inner) return
  inner.style.transform = ''
  inner.style.willChange = ''
  delete inner.dataset.subpixelOffset
}
