/**
 * blockSplit.ts — 超長「單段」文字的分塊切點（第十二輪 P3-2）。
 *
 * 問題：連續捲動的 content-visibility 分塊（見 lazyBlocks.ts）原本只在「章節標題」處切開。
 * 一份 10.8 萬字、沒有任何換行的稿子是**一個**塊：任何一次重排都要整段 10 萬字重新排版
 * （實測 ~0.7 秒／次，一次顯示就排了 6 次，浮層主執行緒停住 ~9 秒、內容 18 秒後才出現）。
 * 有換行但沒有章節標題的 10 萬字稿也是同一個塊。
 *
 * 做法：把長文字再切成約 2500 字的塊。切點優先順序（越前面越不可見）：
 *   1. 換行之後（作者本來就在這裡換行，視覺完全相同）；
 *   2. 句末標點之後（。！？；!?;… 與「. 」）：塊與塊之間等於在句末換行；
 *   3. 都沒有（真的是一整行沒有標點）才在字元邊界硬切，不切開代理對、盡量不切開英文單字。
 * 切開後文字內容一字不改（`pieces.join('') === text`），所以字元位置→DOM 的換算照舊。
 */

export const BLOCK_TARGET_CHARS = 2500
/** 在目標長度之後多看這麼遠，找比較好的切點 */
export const BLOCK_SEARCH_WINDOW = 1500

const SENTENCE_END = /[。！？；!?;…]/

function newlineBoundary(text: string, from: number, to: number): number {
  for (let p = from; p <= to && p < text.length; p++) {
    if (text[p - 1] === '\n' && text[p] !== '\n' && text[p] !== '\r') return p
  }
  return -1
}

function sentenceBoundary(text: string, from: number, to: number): number {
  for (let p = from; p <= to && p < text.length; p++) {
    const prev = text[p - 1]
    if (SENTENCE_END.test(prev)) return p
    if (prev === '.' && /\s/.test(text[p] ?? '')) return p + 1
  }
  return -1
}

function hardCut(text: string, at: number): number {
  let p = at
  // 不切開代理對
  const c = text.charCodeAt(p - 1)
  if (c >= 0xd800 && c <= 0xdbff) p += 1
  // 在英文單字中間：往回找最近的空白（最多 120 字），找不到就照切
  const word = /[A-Za-z0-9'’\-]/
  if (word.test(text[p - 1] ?? '') && word.test(text[p] ?? '')) {
    for (let q = p; q > p - 120 && q > 0; q--) if (/\s/.test(text[q - 1])) return q
  }
  return p
}

/** 把一段文字切成塊。`pieces.join('') === text`，且每塊至少 1 字。 */
export function splitLongText(text: string, target = BLOCK_TARGET_CHARS, window = BLOCK_SEARCH_WINDOW): string[] {
  if (text.length <= target + window) return [text]
  const out: string[] = []
  let start = 0
  while (text.length - start > target + window) {
    const lo = start + target
    const hi = lo + window
    let cut = newlineBoundary(text, lo, hi)
    if (cut < 0) cut = sentenceBoundary(text, lo, hi)
    if (cut < 0) cut = hardCut(text, lo)
    if (cut <= start) cut = lo // 防呆：保證前進
    out.push(text.slice(start, cut))
    start = cut
  }
  out.push(text.slice(start))
  return out
}
