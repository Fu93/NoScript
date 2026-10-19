/** domOffsets.ts — 在捲動容器內,把「內容字元位置」換算成容器內的像素高度(跟讀 span 或單一文字節點皆可)。 */

/**
 * 字元位置 → 所在文字節點與節點內位置。
 *
 * 邊界規則:offset 剛好落在兩個文字節點的交界時,屬於「下一個」節點的第 0 字。
 * 2026-10-20 根因:舊版用 `remaining <= len`,交界算給前一個節點的尾端 → 量到的是
 * 上一段最後一行(章節標題前的 `\n` 後面),跳章落點比標題高一整行加段距,
 * 標題停在容器頂端下方 ~90px 而不是 12px。章節標題永遠是獨立節點的開頭,必中這個邊界。
 * 只有超過最後一個節點時才退回最後一個節點的尾端。
 */
export function locateCharOffset<N extends { data: string }>(nodes: N[], offset: number): { node: N; index: number } | null {
  let remaining = Math.max(0, offset)
  for (const node of nodes) {
    const len = node.data.length
    if (remaining < len) return { node, index: remaining }
    remaining -= len
  }
  const last = nodes[nodes.length - 1]
  return last ? { node: last, index: last.data.length } : null
}

export function topForCharOffset(root: HTMLElement, offset: number): number | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
  if (nodes.length === 0) return null
  // 超出內容尾端:沿用舊行為(內容高度)
  if (offset > nodes.reduce((sum, x) => sum + x.data.length, 0)) return root.scrollHeight
  const hit = locateCharOffset(nodes, offset)
  if (!hit) return null
  const { node, index } = hit
  const len = node.data.length
  const r = document.createRange()
  r.setStart(node, Math.min(index, len))
  r.setEnd(node, Math.min(index + 1, len))
  let rect = r.getClientRects()[0] ?? r.getBoundingClientRect()
  if (!rect || (rect.width === 0 && rect.height === 0 && len > 0)) {
    // 落在換行字元上:改量下一個字元
    r.setStart(node, Math.min(index + 1, len))
    r.setEnd(node, len)
    rect = r.getClientRects()[0] ?? r.getBoundingClientRect()
  }
  if (!rect) return null
  return rect.top - root.getBoundingClientRect().top + root.scrollTop
}
