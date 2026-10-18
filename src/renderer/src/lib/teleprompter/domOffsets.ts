/** domOffsets.ts — 在捲動容器內,把「內容字元位置」換算成容器內的像素高度(跟讀 span 或單一文字節點皆可)。 */
export function topForCharOffset(root: HTMLElement, offset: number): number | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let remaining = Math.max(0, offset)
  let last: Text | null = null
  let node = walker.nextNode() as Text | null
  while (node) {
    last = node
    const len = node.data.length
    if (remaining <= len) {
      const r = document.createRange()
      r.setStart(node, Math.min(remaining, len))
      r.setEnd(node, Math.min(remaining + 1, len))
      let rect = r.getClientRects()[0] ?? r.getBoundingClientRect()
      if (!rect || (rect.width === 0 && rect.height === 0 && len > 0)) {
        // 落在換行字元上:改量下一個字元
        r.setStart(node, Math.min(remaining + 1, len))
        r.setEnd(node, len)
        rect = r.getClientRects()[0] ?? r.getBoundingClientRect()
      }
      if (!rect) return null
      return rect.top - root.getBoundingClientRect().top + root.scrollTop
    }
    remaining -= len
    node = walker.nextNode() as Text | null
  }
  if (!last) return null
  return root.scrollHeight
}