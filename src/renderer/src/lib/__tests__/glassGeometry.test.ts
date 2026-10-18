import { describe, expect, it } from 'vitest'
import { glassBezel, glassDisp } from '../glassGeometry'

describe('glassGeometry:折射參數隨半徑縮放', () => {
  it('藥丸(半徑 24)→ bezel 13 / 位移 10;展開(半徑 22)→ bezel 12 / 位移 10', () => {
    expect(glassBezel(24)).toBe(13)
    expect(glassDisp(glassBezel(24))).toBe(10)
    expect(glassBezel(22)).toBe(12)
    expect(glassDisp(glassBezel(22))).toBe(10)
  })
  it('夾在 [6, 22];位移下限 3', () => {
    expect(glassBezel(0)).toBe(6)
    expect(glassBezel(1000)).toBe(22)
    expect(glassDisp(6)).toBe(5)
    expect(glassDisp(1)).toBe(3)
  })
  it('單調:半徑越大 bezel 不會變小', () => {
    let prev = 0
    for (let r = 0; r <= 60; r++) {
      const b = glassBezel(r)
      expect(b).toBeGreaterThanOrEqual(prev)
      prev = b
    }
  })
})