import { describe, expect, it } from 'vitest'
import {
  ASSUMED_SCREEN_DPI, cssPxToMm, dpiErrorPercent, dpiFromSpec, dpiNeedsCorrection, loadScreenDpi, saveScreenDpi
} from '../screenDpi'

describe('螢幕 DPI(由規格計算)', () => {
  it('15.6" 1920×1080、縮放 1 → 約 141 dpi', () => {
    const d = dpiFromSpec(1920, 1080, 15.6, 1)!
    expect(d.source).toBe('spec')
    expect(d.cssDpi).toBeCloseTo(141.2, 0)
    expect(dpiNeedsCorrection(d)).toBe(true)
  })
  it('縮放 1.5:CSS dpi = 物理 dpi ÷ 1.5(15.6" 1920×1080@150% → 約 94)', () => {
    const d = dpiFromSpec(1920, 1080, 15.6, 1.5)!
    expect(d.cssDpi).toBeCloseTo(94.1, 0)
    expect(dpiNeedsCorrection(d)).toBe(false)
  })
  it('偏差與 mm 換算一致', () => {
    const d = dpiFromSpec(2560, 1440, 27, 1)!
    expect(dpiErrorPercent(d)).toBeGreaterThan(0)
    expect(cssPxToMm(d.cssDpi, d)).toBeCloseTo(25.4, 5)
  })
  it('離譜輸入拒絕', () => {
    expect(dpiFromSpec(1920, 1080, 0, 1)).toBeNull()
    expect(dpiFromSpec(1920, 1080, 500, 1)).toBeNull()
    expect(dpiFromSpec(NaN, 1080, 15.6, 1)).toBeNull()
    expect(dpiFromSpec(1920, 1080, 15.6, 0)).toBeNull()
  })
  it('儲存/讀取:壞資料與 assumed 都退回假設', () => {
    const mem = new Map<string, string>()
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
    expect(loadScreenDpi(st)).toEqual(ASSUMED_SCREEN_DPI)
    saveScreenDpi(st, { cssDpi: 110, source: 'spec' })
    expect(loadScreenDpi(st)).toEqual({ cssDpi: 110, source: 'spec' })
    mem.set('screen-dpi', '{"cssDpi":9999,"source":"spec"}')
    expect(loadScreenDpi(st)).toEqual(ASSUMED_SCREEN_DPI)
    saveScreenDpi(st, ASSUMED_SCREEN_DPI)
    expect(mem.has('screen-dpi')).toBe(false)
  })
})
