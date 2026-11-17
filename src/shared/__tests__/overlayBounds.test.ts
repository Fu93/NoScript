import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../types'
import {
  OVERLAY_MAX,
  clampOverlayExpandedSize,
  clampOverlayLiveSize,
  fitSizeToDisplays,
  sanitizeOverlayNumbers
} from '../overlayBounds'

describe('clampOverlayExpandedSize（IPC overlaySetSize）', () => {
  it('荒謬的大值夾到 8K 上限，不是 1e9', () => {
    expect(clampOverlayExpandedSize(1e9, 1e9)).toEqual({ w: OVERLAY_MAX.w, h: OVERLAY_MAX.h })
    expect(clampOverlayExpandedSize(Number.MAX_VALUE, 5)).toEqual({ w: OVERLAY_MAX.w, h: 40 })
  })
  it('負數、0 夾到展開形態下限', () => {
    expect(clampOverlayExpandedSize(-5, -5)).toEqual({ w: 280, h: 40 })
    expect(clampOverlayExpandedSize(0, 0)).toEqual({ w: 280, h: 40 })
  })
  it('NaN／Infinity／非數字整筆丟棄', () => {
    expect(clampOverlayExpandedSize(NaN, 100)).toBeNull()
    expect(clampOverlayExpandedSize(Infinity, 100)).toBeNull()
    expect(clampOverlayExpandedSize('720' as unknown as number, 260)).toBeNull()
  })
  it('合理值四捨五入、不改動', () => {
    expect(clampOverlayExpandedSize(720.4, 260.6)).toEqual({ w: 720, h: 261 })
  })
})

describe('clampOverlayLiveSize（動畫每幀）', () => {
  it('負值與 0 不會傳到原生 setSize', () => {
    expect(clampOverlayLiveSize(-5, -5)).toEqual({ w: 100, h: 24 })
    expect(clampOverlayLiveSize(1e9, 1e9)).toEqual({ w: OVERLAY_MAX.w, h: OVERLAY_MAX.h })
  })
  it('精簡列大小（320×48）通過', () => {
    expect(clampOverlayLiveSize(320, 48)).toEqual({ w: 320, h: 48 })
    expect(clampOverlayLiveSize(260, 48)).toEqual({ w: 260, h: 48 })
  })
})

describe('sanitizeOverlayNumbers（settings.json／備份載入）', () => {
  const fresh = () => structuredClone(DEFAULT_SETTINGS.overlay)
  it('預設值原封不動', () => {
    const o = fresh()
    sanitizeOverlayNumbers(o, DEFAULT_SETTINGS.overlay)
    expect(o).toEqual(DEFAULT_SETTINGS.overlay)
  })
  it('汙染值全被夾回，座標歸 null', () => {
    const o = { ...fresh(), width: 1e9, height: -1, x: 1e9, y: 5, fontSize: 0, opacity: 0, lineHeight: -3, pillScale: 99, columnChars: 1e6, playCountdown: -4, rate: 0, guideLinePos: 5, guideLineWidth: 500 }
    sanitizeOverlayNumbers(o, DEFAULT_SETTINGS.overlay)
    expect(o.width).toBe(OVERLAY_MAX.w)
    expect(o.height).toBe(40)
    expect(o.fontSize).toBe(12)
    expect(o.opacity).toBe(0.1)
    expect(o.lineHeight).toBe(1)
    expect(o.pillScale).toBe(1.3)
    expect(o.columnChars).toBe(200)
    expect(o.playCountdown).toBe(0)
    expect(o.rate).toBe(0.1)
    expect(o.guideLinePos).toBe(0.95)
    expect(o.guideLineWidth).toBe(12)
    expect([o.x, o.y]).toEqual([null, null])
  })
  it('合法的使用者位置（含負座標的左側螢幕）保留', () => {
    const o = { ...fresh(), x: -1920, y: 40 }
    sanitizeOverlayNumbers(o, DEFAULT_SETTINGS.overlay)
    expect([o.x, o.y]).toEqual([-1920, 40])
  })
})

describe('fitSizeToDisplays（視窗建立時貼合實際螢幕）', () => {
  it('比所有螢幕都大的浮層縮到最大那台的可用區', () => {
    expect(fitSizeToDisplays({ w: 6000, h: 4000 }, [{ width: 1920, height: 1040 }, { width: 2560, height: 1400 }])).toEqual({ w: 2560, h: 1400 })
  })
  it('沒有螢幕資訊時原樣回傳', () => {
    expect(fitSizeToDisplays({ w: 700, h: 200 }, [])).toEqual({ w: 700, h: 200 })
  })
  it('小螢幕也不會小於展開形態下限', () => {
    expect(fitSizeToDisplays({ w: 700, h: 200 }, [{ width: 100, height: 10 }])).toEqual({ w: 280, h: 40 })
  })
})
