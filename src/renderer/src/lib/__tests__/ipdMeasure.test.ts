import { describe, expect, it } from 'vitest'
import {
  IRIS_DIAMETER_MM,
  aggregateIpd,
  ipdMmFromIris,
  irisScaleFromLandmarks,
  type Pt
} from '../ipdMeasure'

/** 合成一張臉:在給定畫面與 ipd/虹膜實體尺寸、相機焦距下,放置 468–477 */
function synthFace(opts: { w: number; h: number; ipdMm: number; irisMm: number; pxPerMm: number }): Pt[] {
  const { w, h, ipdMm, irisMm, pxPerMm } = opts
  const lm: Pt[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))
  const cy = h / 2
  const half = (ipdMm * pxPerMm) / 2
  const r = (irisMm * pxPerMm) / 2
  const set = (i: number, px: number, py: number): void => {
    lm[i] = { x: px / w, y: py / h }
  }
  const cxR = w / 2 - half
  const cxL = w / 2 + half
  set(468, cxR, cy); set(469, cxR - r, cy); set(471, cxR + r, cy); set(470, cxR, cy - r); set(472, cxR, cy + r)
  set(473, cxL, cy); set(474, cxL - r, cy); set(476, cxL + r, cy); set(475, cxL, cy - r); set(477, cxL, cy + r)
  return lm
}

describe('瞳距量測(虹膜尺度)', () => {
  it('合成 landmark:63mm 瞳距、11.7mm 虹膜 → 63mm,且與距離(像素/mm)無關', () => {
    for (const pxPerMm of [3, 5, 8]) {
      const s = irisScaleFromLandmarks(synthFace({ w: 640, h: 480, ipdMm: 63, irisMm: 11.7, pxPerMm }), 640, 480)!
      expect(ipdMmFromIris(s)).toBeCloseTo(63, 6)
    }
  })
  it('非正方形畫面:x/y 正規化座標按各自的寬高換算(不會把 y 當成 x)', () => {
    const lm = synthFace({ w: 1280, h: 720, ipdMm: 60, irisMm: 11.7, pxPerMm: 6 })
    // 讓兩眼不同高度,斜向的距離也要用像素算
    lm[473] = { x: lm[473].x, y: lm[473].y + 20 / 720 }
    const s = irisScaleFromLandmarks(lm, 1280, 720)!
    expect(s.pixelIpd).toBeCloseTo(Math.hypot(60 * 6, 20), 5)
  })
  it('虹膜較大的人(12.5mm)會被高估:這是誤差來源,不是 bug —— 值約 +6.8%', () => {
    const s = irisScaleFromLandmarks(synthFace({ w: 640, h: 480, ipdMm: 63, irisMm: 12.5, pxPerMm: 5 }), 640, 480)!
    expect(ipdMmFromIris(s)).toBeCloseTo((63 * IRIS_DIAMETER_MM) / 12.5, 6)
  })
  it('缺 landmark / 退化直徑 → null', () => {
    expect(irisScaleFromLandmarks([], 640, 480)).toBeNull()
    const lm = synthFace({ w: 640, h: 480, ipdMm: 63, irisMm: 0, pxPerMm: 5 })
    expect(irisScaleFromLandmarks(lm, 640, 480)).toBeNull()
  })
  it('多幀:中位數 + 離群值剔除', () => {
    const base = Array.from({ length: 30 }, (_, i) => 63 + ((i % 5) - 2) * 0.3)
    const noisy = [...base, 30, 120, 95]
    const m = aggregateIpd(noisy)
    expect(m.status).toBe('ok')
    expect(m.ipdMm).toBe(63)
    expect(m.rejected).toBe(3)
    expect(m.errorMm).toBeGreaterThanOrEqual(2)
  })
  it('樣本不足 → insufficient,不給數字', () => {
    expect(aggregateIpd([63, 63, 63])).toMatchObject({ status: 'insufficient' })
    expect(aggregateIpd([63, 63, 63]).ipdMm).toBeUndefined()
  })
  it('範圍 54–74 之外 → out-of-range 且不寫入(不夾限成邊界值)', () => {
    const lowM = aggregateIpd(Array.from({ length: 20 }, () => 45))
    expect(lowM.status).toBe('out-of-range')
    expect(lowM.ipdMm).toBeUndefined()
    expect(aggregateIpd(Array.from({ length: 20 }, () => 90)).status).toBe('out-of-range')
    expect(aggregateIpd(Array.from({ length: 20 }, () => 54)).status).toBe('ok')
    expect(aggregateIpd(Array.from({ length: 20 }, () => 74)).status).toBe('ok')
  })
  it('NaN / 負值被濾掉', () => {
    const m = aggregateIpd([...Array.from({ length: 20 }, () => 62), NaN, -3, Infinity])
    expect(m.status).toBe('ok')
    expect(m.ipdMm).toBe(62)
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
describe('瞳距來源接線(寫入端與顯示端用同一組欄位)', () => {
  const root = join(__dirname, '..', '..')
  const cal = readFileSync(join(root, 'pages', 'Calibration.tsx'), 'utf-8')
  const set = readFileSync(join(root, 'pages', 'SettingsPage.tsx'), 'utf-8')
  it('存檔寫入 ipdSource / ipdErrorMm;量測成功才自動寫入,手動覆蓋後不再被量測蓋回', () => {
    expect(cal).toContain('ipdSource,')
    expect(cal).toContain('ipdErrorMm')
    expect(cal).toContain("ipdSourceRef.current !== 'manual'")
    expect(cal).toContain("ipdSourceRef.current = 'manual'")
    expect(cal).toContain('重新量測 / 還原預設')
  })
  it('設定頁依來源顯示 估計/手動/預設,而不是一律當成量測值', () => {
    expect(set).toContain("ipdSource === 'measured'")
    expect(set).toContain("ipdSource === 'manual'")
  })
})
