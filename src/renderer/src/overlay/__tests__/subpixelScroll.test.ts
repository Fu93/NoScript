import { describe, it, expect } from 'vitest'
import { subpixelOffset, MAX_SUBPIXEL_OFFSET_PX } from '../subpixelScroll'

describe('subpixelOffset — 次像素補位', () => {
  it('小數部分由 transform 補', () => {
    expect(subpixelOffset(100.37, 100)).toBeCloseTo(0.37, 6)
  })
  it('scrollTop 已經精確(或超過)時不補', () => {
    expect(subpixelOffset(100, 100)).toBe(0)
    expect(subpixelOffset(99.5, 100)).toBe(0)
  })
  it('scrollTop 被夾住(尾端緩衝)時補差額,但有上限', () => {
    expect(subpixelOffset(1030, 1000)).toBe(30)
    expect(subpixelOffset(5000, 1000)).toBe(MAX_SUBPIXEL_OFFSET_PX)
  })
  it('慢速 0.15px/幀:畫面位置逐幀單調、每幀誤差 < 0.01px', () => {
    let prev = -1
    for (let f = 0; f < 600; f++) {
      const pos = 50 + f * 0.155
      const coarse = Math.floor(pos)
      const visual = coarse + subpixelOffset(pos, coarse)
      expect(Math.abs(visual - pos)).toBeLessThan(0.01)
      expect(visual).toBeGreaterThan(prev)
      prev = visual
    }
  })
})
