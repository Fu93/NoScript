import { describe, expect, it } from 'vitest'
import { OUTER_EYE_WIDTH_MM, crossCheckDistance, crossCheckMulti, distanceMm, focalPxFromHfov, hfovFromTrack, median, nearFarConsistent, plainConfidence } from '../distanceCrossCheck'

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

describe('多路徑交叉驗證 / 焦距來源', () => {
  const r = (name: 'ipd' | 'outerEye' | 'eyeMouth', realMm: number, cm: number) => ({ name, label: name, realMm, px: px(realMm, cm) })
  it('三條路徑一致 → high,誤差下限 5%', () => {
    const m = crossCheckMulti({ focalPx: f, routes: [r('ipd', 63, 60), r('outerEye', 90, 60), r('eyeMouth', 67, 60)] })!
    expect(m.confidence).toBe('high')
    expect(m.meanCm).toBeCloseTo(60, 6)
    expect(m.errCm).toBeCloseTo(3, 6)
  })
  it('其中一條偏 25% → 低信心並提示', () => {
    const m = crossCheckMulti({ focalPx: f, routes: [r('ipd', 63, 60), r('outerEye', 90, 60), { ...r('eyeMouth', 67, 60), realMm: 67 * 1.25 }] })!
    expect(m.confidence).toBe('low')
    expect(m.advice).toContain('重量')
  })
  it('少於兩條有效 → null', () => {
    expect(crossCheckMulti({ focalPx: f, routes: [r('ipd', 63, 60), { name: 'outerEye', label: 'x', realMm: 90, px: 0 }] })).toBeNull()
  })
  it('hfovFromTrack:沒有欄位 → assumed;有合理 FOV → track;離譜值 → assumed', () => {
    expect(hfovFromTrack({ width: 640 }, {}, 65)).toEqual({ hfovDeg: 65, source: 'assumed' })
    expect(hfovFromTrack({ horizontalFieldOfView: 78 }, {}, 65)).toEqual({ hfovDeg: 78, source: 'track' })
    expect(hfovFromTrack({ horizontalFieldOfView: 400 }, {}, 65).source).toBe('assumed')
    const d = hfovFromTrack({ focalLengthMm: 3, sensorWidthMm: 4.8 }, {}, 65)
    expect(d.source).toBe('track')
    expect(d.hfovDeg).toBeCloseTo(77.3, 0)
  })
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([])).toBe(0)
  })
})



describe('plainConfidence', () => {
  it('用人話描述差距與信心', () => {
    const rt = (name: 'ipd' | 'outerEye' | 'eyeMouth', mm: number) => ({ name, label: name, realMm: mm, px: px(mm, 60) })
    const hi = crossCheckMulti({ focalPx: f, routes: [rt('ipd', 63), rt('outerEye', 90), rt('eyeMouth', 67)] })!
    expect(plainConfidence(hi)).toBe('三種方法相差 0%，可信')
    const lo = crossCheckMulti({ focalPx: f, routes: [rt('ipd', 63), { ...rt('outerEye', 90), realMm: 130 }] })!
    expect(plainConfidence(lo)).toContain('重新量測')
  })
})
