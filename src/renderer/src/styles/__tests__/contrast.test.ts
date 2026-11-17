import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** WCAG 相對亮度與對比（第十二輪 P3-9：浮層 10px 小字 #8a8a96 on #24262b = 4.43，差 0.07 到 4.5） */
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const f = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!)
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const css = readFileSync(join(__dirname, '..', 'global.css'), 'utf8')
const token = (name: string): string => new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)![1]!

describe('浮層小字對比', () => {
  it('studio-400（浮層 10px 次要文字）對棚內底色 #24262b ≥ 4.5:1，也比 studio-300 暗（層次還在）', () => {
    expect(contrast(token('studio-400'), '#24262b')).toBeGreaterThanOrEqual(4.5)
    expect(lum(token('studio-400'))).toBeLessThan(lum(token('studio-300')))
  })
})
