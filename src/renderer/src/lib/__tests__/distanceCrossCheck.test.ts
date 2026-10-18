import { describe, expect, it } from 'vitest'
import { OUTER_EYE_WIDTH_MM, crossCheckDistance, distanceMm, focalPxFromHfov, nearFarConsistent } from '../distanceCrossCheck'

const f = focalPxFromHfov(640, 65)
const px = (mm: number, cm: number): number => (f * mm) / (cm * 10)

describe('視距多地標交叉驗證(合成)', () => {
  it('一致的人體尺寸 → 兩個距離都等於真值,信心 high', () => {
    const r = crossCheckDistance({ focalPx: f, ipdMm: 63, ipdPx: px(63, 60), outerEyePx: px(OUTER_EYE_WIDTH_MM, 60) })!
    expect(r.distancesCm.ipd).toBeCloseTo(60, 6)
    expect(r.distancesCm.outerEye).toBeCloseTo(60, 6)
    expect(r.confidence).toBe('high')
    expect(r.advice).toBeNull()
  })
  it('IPD 估計偏 12%(例如虹膜尺度誤差):兩個距離分歧 → 降低信心並提示重量', () => {
    const r = crossCheckDistance({ focalPx: f, ipdMm: 63 * 1.2, ipdPx: px(63, 60), outerEyePx: px(OUTER_EYE_WIDTH_MM, 60) })!
    expect(r.spread).toBeGreaterThan(0.15)
    expect(r.confidence).toBe('low')
    expect(r.advice).toContain('重量')
  })
  it('焦距錯誤會讓兩個距離同比例偏移 —— 交叉驗證抓不到(誠實的限制)', () => {
    const r = crossCheckDistance({ focalPx: f * 1.3, ipdMm: 63, ipdPx: px(63, 60), outerEyePx: px(OUTER_EYE_WIDTH_MM, 60) })!
    expect(r.confidence).toBe('high')
    expect(r.meanCm).toBeCloseTo(78, 5)
  })
  it('無效輸入 → null / 0', () => {
    expect(crossCheckDistance({ focalPx: f, ipdMm: 63, ipdPx: 0, outerEyePx: 10 })).toBeNull()
    expect(distanceMm(NaN, 63, 50)).toBe(0)
  })
  it('遠近兩點:像素比等於距離反比才一致', () => {
    expect(nearFarConsistent({ px: px(63, 40), cm: 40 }, { px: px(63, 80), cm: 80 }).ok).toBe(true)
    expect(nearFarConsistent({ px: px(63, 40), cm: 40 }, { px: px(63, 80), cm: 100 }).ok).toBe(false)
  })
})
