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

// ───────── 多路徑交叉驗證(2026-10-18 起接進校準頁)─────────
/** 眼中點到嘴(stomion)的成人平均約 67mm,個體差與抬頭低頭影響大 → 最弱的一條,容忍度放寬 */
export const EYE_MOUTH_MM = 67
export interface Route { name: 'ipd' | 'outerEye' | 'eyeMouth'; label: string; realMm: number; px: number }
export interface MultiCheck {
  routes: { name: Route['name']; label: string; cm: number }[]
  meanCm: number
  /** 保守誤差(cm):取「各路徑半距」與「5% 平均」的較大者 */
  errCm: number
  spread: number
  confidence: Confidence
  advice: string | null
}
export function crossCheckMulti(i: { focalPx: number; routes: Route[] }): MultiCheck | null {
  const rs = i.routes
    .map((r) => ({ name: r.name, label: r.label, cm: distanceMm(i.focalPx, r.realMm, r.px) / 10 }))
    .filter((r) => r.cm > 0)
  if (rs.length < 2) return null
  const cms = rs.map((r) => r.cm)
  const mean = cms.reduce((a, b) => a + b, 0) / cms.length
  const range = Math.max(...cms) - Math.min(...cms)
  const spread = range / mean
  const confidence: Confidence = spread <= 0.1 ? 'high' : spread <= 0.18 ? 'medium' : 'low'
  return {
    routes: rs,
    meanCm: mean,
    errCm: Math.max(range / 2, mean * 0.05),
    spread,
    confidence,
    advice: confidence === 'low' ? '各路徑推出的距離差很多:請正面對鏡頭、頭不要歪或仰、坐穩後重量。' : null
  }
}

export const CONFIDENCE_LABEL: Record<Confidence, string> = { high: '高', medium: '中', low: '低' }

export function median(xs: readonly number[]): number {
  const s = xs.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
  if (s.length === 0) return 0
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * 從相機 track 的 settings/capabilities 找水平視角。標準 MediaStreamTrack **沒有** FOV 欄位,
 * 絕大多數瀏覽器/相機會回 assumed;這裡只接受明確的 FOV 欄位(或 焦距mm + 感光元件寬mm),
 * 且必須落在 30–130° 才採信,否則退回假設值並標示。
 */
export function hfovFromTrack(
  settings: Record<string, unknown> | undefined,
  capabilities: Record<string, unknown> | undefined,
  fallbackDeg: number
): { hfovDeg: number; source: 'track' | 'assumed' } {
  const num = (o: Record<string, unknown> | undefined, k: string): number | null => {
    const v = o?.[k]
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
  }
  const fov = num(settings, 'horizontalFieldOfView') ?? num(capabilities, 'horizontalFieldOfView') ?? num(settings, 'fieldOfView')
  if (fov != null && fov >= 30 && fov <= 130) return { hfovDeg: fov, source: 'track' }
  const fl = num(settings, 'focalLengthMm')
  const sw = num(settings, 'sensorWidthMm')
  if (fl != null && sw != null) {
    const d = (2 * Math.atan(sw / 2 / fl) * 180) / Math.PI
    if (d >= 30 && d <= 130) return { hfovDeg: d, source: 'track' }
  }
  return { hfovDeg: fallbackDeg, source: 'assumed' }
}

/** 把交叉驗證結果翻成一句人話(進階數字另外收在可展開區)。 */
export function plainConfidence(c: MultiCheck): string {
  const pct = Math.round(c.spread * 100)
  const n = c.routes.length
  const head = `${n === 3 ? '三' : '兩'}種方法相差 ${pct}%`
  if (c.confidence === 'high') return `${head},可信`
  if (c.confidence === 'medium') return `${head},大致可信(建議坐穩再量一次更準)`
  return `${head},差距偏大,建議重新量測`
}
