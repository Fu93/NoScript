import { describe, expect, it } from 'vitest'
import { cssDpiFromPhysical, matchDisplaySizeMm, plausibleEdidSize, sizeMmFromEdid } from '../edidSize'

function edid(opts: { dtdMm?: [number, number]; cm?: [number, number] }): number[] {
  const b = new Array(128).fill(0)
  ;[0, 255, 255, 255, 255, 255, 255, 0].forEach((v, i) => (b[i] = v))
  b[21] = opts.cm?.[0] ?? 0
  b[22] = opts.cm?.[1] ?? 0
  if (opts.dtdMm) {
    b[54] = 1
    b[66] = opts.dtdMm[0] & 0xff
    b[67] = opts.dtdMm[1] & 0xff
    b[68] = ((opts.dtdMm[0] >> 8) << 4) | (opts.dtdMm[1] >> 8)
  }
  return b
}

describe('EDID 尺寸', () => {
  it('優先用 DTD 的 mm,沒有時用 cm', () => {
    expect(sizeMmFromEdid(edid({ dtdMm: [344, 215], cm: [34, 22] }))).toEqual({ widthMm: 344, heightMm: 215 })
    expect(sizeMmFromEdid(edid({ cm: [34, 22] }))).toEqual({ widthMm: 340, heightMm: 220 })
  })
  it('大於 255mm 的高位元(例如 527mm)', () => {
    expect(sizeMmFromEdid(edid({ dtdMm: [527, 296] }))).toEqual({ widthMm: 527, heightMm: 296 })
  })
  it('壞標頭/太短/全 0 → null', () => {
    expect(sizeMmFromEdid([1, 2, 3])).toBeNull()
    expect(sizeMmFromEdid(new Array(128).fill(0))).toBeNull()
    expect(sizeMmFromEdid(edid({}))).toBeNull()
  })
  it('合理性:1×0cm 虛擬螢幕與比例不符被拒', () => {
    expect(plausibleEdidSize(340, 220, 1440, 900)).toBe(true)
    expect(plausibleEdidSize(10, 0, 1920, 1080)).toBe(false)
    expect(plausibleEdidSize(300, 300, 1920, 1080)).toBe(false)
  })
  it('對應:唯一解析度直接配對;同解析度且無法分辨 → null(不猜)', () => {
    const gdi = [
      { x: 0, y: 0, pxW: 1440, pxH: 900, primary: true, code: 'BOE1600' },
      { x: 1440, y: 0, pxW: 1280, pxH: 800, primary: false, code: 'LEN8A15' }
    ]
    const edids = [
      { code: 'BOE1600', widthMm: 340, heightMm: 220 },
      { code: 'LEN8A15', widthMm: 300, heightMm: 190 }
    ]
    expect(matchDisplaySizeMm({ pxW: 1440, pxH: 900, primary: true }, gdi, edids)?.widthMm).toBe(340)
    expect(matchDisplaySizeMm({ pxW: 1280, pxH: 800, primary: false }, gdi, edids)?.widthMm).toBe(300)
    const twin = [
      { x: 0, y: 0, pxW: 1920, pxH: 1080, primary: false, code: 'A' },
      { x: 1920, y: 0, pxW: 1920, pxH: 1080, primary: false, code: 'B' }
    ]
    expect(matchDisplaySizeMm({ pxW: 1920, pxH: 1080, primary: false }, twin, [{ code: 'A', widthMm: 527, heightMm: 296 }])).toBeNull()
  })
  it('實體寬度換 CSS dpi:344mm / 1440px / 縮放 1 → 約 106', () => {
    expect(cssDpiFromPhysical(344, 1440, 1)).toBeCloseTo(106.3, 1)
    expect(cssDpiFromPhysical(344, 1440, 1.5)).toBeCloseTo(70.9, 1)
    expect(cssDpiFromPhysical(0, 1440, 1)).toBeNull()
  })
})
