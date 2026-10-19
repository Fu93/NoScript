/**
 * lazyBlocks.ts — 超長講稿的分段容器 + content-visibility + 分幀重排(2026-10-20)。
 *
 * 問題(實測,overlay-long-script.spec):10 萬字稿在播放中改字級,一次強制重排約 90 ms,
 * 那一幀就是一次肉眼可見的卡頓。
 *
 * 作法:
 *   1. 連續捲動的正文以「章節段落」為單位包成 block(章節標題本來就是 block,視覺不變;
 *      文字節點內容一字不改 → topForCharOffset 的字元位置換算照舊)。
 *   2. 每個 block `content-visibility: auto` + `contain-intrinsic-size: auto <估計>`:
 *      畫面外的 block 跳過版面計算,改字級時只重排看得到的那幾塊。
 *   3. 跳過的 block 高度是「上次排版的記憶值」—— 改字級後就過期了,scrollHeight 與章節位置
 *      會暫時失準。所以改字級/換稿/改尺寸後啟動**分幀暖機**:每幀在預算內把幾塊設回 visible
 *      排一次版、下一幀還原成 auto(瀏覽器在那次 rendering update 記住真實高度)。
 *      整份稿在數十幀內更新完,沒有任何一幀超過預算。
 *   4. 需要精確位置的動作(跳章)先 flushWarmBlocks() 同步排完剩下的 block 再量。
 */

export const BLOCK_ATTR = 'data-cv-block'
const STALE = 'cvStale'

/** 標記全部 block 為過期(改字級/行高/欄寬/視窗寬、換稿後呼叫) */
export function markBlocksStale(root: HTMLElement | null): void {
  root?.querySelectorAll<HTMLElement>(`[${BLOCK_ATTR}]`).forEach((b) => {
    b.dataset[STALE] = '1'
  })
}

function staleBlocks(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${BLOCK_ATTR}][data-cv-stale="1"]`))
}

/** 同步排完所有過期 block(跳章前用;成本 = 一次完整重排,只在使用者按跳章時付) */
export function flushWarmBlocks(root: HTMLElement | null): void {
  if (!root) return
  const list = staleBlocks(root)
  if (list.length === 0) return
  for (const b of list) b.style.contentVisibility = 'visible'
  void root.scrollHeight
  for (const b of list) delete b.dataset[STALE]
  // 下一幀才還原成 auto:那次 rendering update 會記住真實高度
  requestAnimationFrame(() => {
    for (const b of list) b.style.contentVisibility = 'auto'
  })
}

/**
 * 啟動分幀暖機。回傳取消函式。budgetMs:每幀最多花多少時間排版(預設 6 ms,留給捲動與繪製)。
 * onProgress:每批完成後呼叫(呼叫端據此重新量 scrollHeight)。
 */
export function startWarmBlocks(root: HTMLElement | null, budgetMs = 6, onProgress?: (left: number) => void): () => void {
  if (!root) return () => undefined
  let raf = 0
  let prev: HTMLElement[] = []
  const step = (): void => {
    for (const b of prev) b.style.contentVisibility = 'auto'
    prev = []
    const list = staleBlocks(root)
    if (list.length === 0) {
      onProgress?.(0)
      return
    }
    const t0 = performance.now()
    for (const b of list) {
      b.style.contentVisibility = 'visible'
      void b.offsetHeight
      delete b.dataset[STALE]
      prev.push(b)
      if (performance.now() - t0 >= budgetMs) break
    }
    onProgress?.(list.length - prev.length)
    raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
  return () => {
    cancelAnimationFrame(raf)
    for (const b of prev) b.style.contentVisibility = 'auto'
  }
}
