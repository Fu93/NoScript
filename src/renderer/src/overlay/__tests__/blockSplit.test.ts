import { describe, expect, it } from 'vitest'
import { BLOCK_SEARCH_WINDOW, BLOCK_TARGET_CHARS, splitLongText } from '../blockSplit'

describe('splitLongText（第十二輪 P3-2）', () => {
  it('短文字不切', () => {
    const t = '短短的一段。'.repeat(50)
    expect(splitLongText(t)).toEqual([t])
    const edge = 'a'.repeat(BLOCK_TARGET_CHARS + BLOCK_SEARCH_WINDOW)
    expect(splitLongText(edge)).toEqual([edge])
  })

  it('不論怎麼切，接回去一字不差', () => {
    const cases = [
      '我們今天要談的是提詞機。'.repeat(9000),
      '沒有任何標點的一整行文字'.repeat(9000),
      'word '.repeat(30000),
      '😀字'.repeat(20000),
      ('一行文字沒有標點\n').repeat(9000),
    ]
    for (const t of cases) {
      const pieces = splitLongText(t)
      expect(pieces.length).toBeGreaterThan(5)
      expect(pieces.join('')).toBe(t)
      for (const p of pieces) expect(p.length).toBeGreaterThan(0)
    }
  })

  it('每塊大小受控（不超過目標 + 搜尋視窗 + 少量）', () => {
    const pieces = splitLongText('字'.repeat(108_000))
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(BLOCK_TARGET_CHARS + BLOCK_SEARCH_WINDOW + 1)
    expect(pieces.length).toBeGreaterThanOrEqual(30)
  })

  it('優先在換行之後切，其次句末標點', () => {
    const withNl = (`${'字'.repeat(1000)}。\n`).repeat(40)
    for (const p of splitLongText(withNl).slice(0, -1)) expect(p.endsWith('\n')).toBe(true)
    const noNl = '句子一二三四五六七八九十。'.repeat(8000)
    for (const p of splitLongText(noNl).slice(0, -1)) expect(p.endsWith('。')).toBe(true)
    const en = 'This is a sentence. '.repeat(8000)
    for (const p of splitLongText(en).slice(0, -1)) expect(p.trimEnd().endsWith('.')).toBe(true)
  })

  it('硬切時不切開代理對與英文單字', () => {
    const emoji = '😀'.repeat(6000)
    for (const p of splitLongText(emoji)) expect([...p].join('')).toBe(p) // 沒有孤立代理
    for (const p of splitLongText(emoji).slice(0, -1)) expect(p.charCodeAt(p.length - 1) & 0xfc00).not.toBe(0xd800)
    const words = 'extraordinarily '.repeat(6000).trim()
    const pieces = splitLongText(words)
    for (const p of pieces.slice(0, -1)) expect(/\s$/.test(p)).toBe(true)
  })
})
