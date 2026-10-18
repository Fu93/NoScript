/**
 * distanceCrossCheck.ts — 視距的多地標針孔推導與交叉驗證(純函式;尚未接進校準頁 UI)。
 *
 * 針孔模型:距離 = 焦距px × 真實尺寸mm ÷ 影像尺寸px。每個地標對各自推一個距離:
 *  - 瞳距(IPD):真實尺寸來自虹膜尺度的估計值(誤差約 ±4%)
 *  - 外眼角距(biocular width):成人平均約 90mm(個體差約 ±5%)
 * 兩個互相獨立的人體尺寸,各自推出的距離若差太多,代表某個假設(焦距/頭歪/個體差)不成立,
 * 要降低信心並提示重量。焦距只有一個假設來源(視角),所以**無法**靠這個交叉驗證抓出焦距錯誤
 * —— 焦距錯會讓兩個距離同比例偏移。只有「遠近兩點」的比例一致性可檢查焦距/尺度比(見 nearFarConsistent)。
 */
export const OUTER_EYE_WIDTH_MM = 90

export function focalPxFromHfov(frameWidthPx: number, hfovDeg: number): number {
  return frameWidthPx / 2 / Math.tan((hfovDeg / 2) * (Math.PI / 180))
}

export function distanceMm(focalPx: number, realMm: number, imagePx: number): number {
  if (![focalPx, realMm, imagePx].every((n) => Number.isFinite(n) && n > 0)) return 0
  return (focalPx * realMm) / imagePx
}

export type Confidence = 'high' | 'medium' | 'low'

export interface CrossCheck {
  distancesCm: { ipd: number; outerEye: number }
  meanCm: number
  /** 兩個推導的相對差 |a-b| / mean */
  spread: number
  confidence: Confidence
  advice: string | null
}

export function crossCheckDistance(i: {
  focalPx: number
  ipdMm: number
  ipdPx: number
  outerEyePx: number
}): CrossCheck | null {
  const a = distanceMm(i.focalPx, i.ipdMm, i.ipdPx) / 10
  const b = distanceMm(i.focalPx, OUTER_EYE_WIDTH_MM, i.outerEyePx) / 10
  if (a <= 0 || b <= 0) return null
  const mean = (a + b) / 2
  const spread = Math.abs(a - b) / mean
  const confidence: Confidence = spread <= 0.08 ? 'high' : spread <= 0.15 ? 'medium' : 'low'
  return {
    distancesCm: { ipd: a, outerEye: b },
    meanCm: mean,
    spread,
    confidence,
    advice: confidence === 'low' ? '兩種推導差距很大:請正面對鏡頭、坐穩後重量;若仍很大,表示瞳距或視角假設不準。' : null
  }
}

/**
 * 遠近兩點一致性:同一人先後在兩個距離量到的像素尺寸,比例應等於距離反比。
 * 使用者回報(或另一獨立來源)的距離比 vs 像素比 → 相對差;只檢查比例,不給絕對尺度。
 */
export function nearFarConsistent(near: { px: number; cm: number }, far: { px: number; cm: number }, tol = 0.1): { ok: boolean; error: number } {
  if (![near.px, near.cm, far.px, far.cm].every((n) => Number.isFinite(n) && n > 0)) return { ok: false, error: Infinity }
  const pixelRatio = near.px / far.px
  const distRatio = far.cm / near.cm
  const error = Math.abs(pixelRatio - distRatio) / distRatio
  return { ok: error <= tol, error }
}
