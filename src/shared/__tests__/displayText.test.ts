import { describe, expect, it } from 'vitest'
import { stripDisplayHazards } from '../displayText'

describe('stripDisplayHazards（第十二輪 P3-8）', () => {
  it('RLO／LRO／隔離符／ALM 等雙向控制字元被剝掉（否則 evil 會顯示成 live）', () => {
    expect(stripDisplayHazards('x\u202Eevil\u202C y')).toBe('xevil y')
    expect(stripDisplayHazards('\u202A\u202B\u202D\u2066\u2067\u2068\u2069\u061C\u200E\u200F')).toBe('')
  })
  it('C0（BEL、ESC…）、DEL、C1 控制字元被剝掉；\\t \\n \\r 留下', () => {
    expect(stripDisplayHazards('a\u0007b\u001bc\u007Fd\u0085e\u009Ff')).toBe('abcdef')
    expect(stripDisplayHazards('a\tb\nc\rd')).toBe('a\tb\nc\rd')
  })
  it('不誤傷：中文、emoji（含 ZWJ）、全形空格、一般標點', () => {
    const s = '你好　世界 👨‍👩‍👧 “quote” — ok\u200D'
    expect(stripDisplayHazards(s)).toBe(s)
  })
})
