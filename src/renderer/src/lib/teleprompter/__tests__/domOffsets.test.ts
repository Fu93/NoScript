import { describe, it, expect } from 'vitest'
import { locateCharOffset } from '../domOffsets'

const n = (...xs: string[]) => xs.map((data) => ({ data }))

describe('locateCharOffset(字元位置 → 文字節點)', () => {
  it('落在節點交界時屬於下一個節點的開頭(章節標題不被量成上一段尾端)', () => {
    const nodes = n('前一段文字\n', '# ', '第2章')
    const hit = locateCharOffset(nodes, 6)
    expect(hit?.node).toBe(nodes[1])
    expect(hit?.index).toBe(0)
  })
  it('節點中間照常換算', () => {
    const nodes = n('abc', 'defg')
    expect(locateCharOffset(nodes, 4)).toEqual({ node: nodes[1], index: 1 })
    expect(locateCharOffset(nodes, 0)).toEqual({ node: nodes[0], index: 0 })
  })
  it('剛好在內容尾端 → 最後一個節點的尾端;沒有節點 → null', () => {
    const nodes = n('ab', 'cd')
    expect(locateCharOffset(nodes, 4)).toEqual({ node: nodes[1], index: 2 })
    expect(locateCharOffset([], 3)).toBeNull()
  })
  it('跳過空節點', () => {
    const nodes = n('ab', '', 'cd')
    expect(locateCharOffset(nodes, 2)).toEqual({ node: nodes[2], index: 0 })
  })
})
