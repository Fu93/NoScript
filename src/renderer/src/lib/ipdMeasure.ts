/**
 * ipdMeasure.ts — 真正量測瞳距(IPD),與「人臉到相機距離」是兩件事。
 *
 * 舊邏輯為什麼錯:校準頁的「瞳距」只是使用者手填(預設 63)的數字,從來沒被量過;
 * 相機量到的像素瞳距反而是**假設**這個 63mm 再反推「臉離鏡頭幾 cm」。
 * 也就是被量的是距離,瞳距是輸入。
 *
 * 新算法:虹膜的實體直徑(角膜緣橫徑)個體差很小,成人平均約 11.7mm
 * (±0.5mm 左右)。畫面上虹膜直徑 = D_px、雙眼虹膜中心距 = P_px,
 * 兩者在同一深度同一鏡頭下比例相同,故 IPD_mm = P_px / D_px × 11.7。
 * 不需要知道鏡頭視角或距離。
 *
 * 限制(UI 必須如實說):
 *  - 這是**估計值**,誤差主要來自虹膜直徑的個體差(約 ±4%,即約 ±3mm),
 *    加上 landmark 抖動;不能取代驗光或尺量。
 *  - 轉頭會讓像素瞳距縮短(虹膜也變橢圓),所以只取正面畫格(呼叫端把關)。
 *  - 離群值剔除後的中位數;範圍 54–74mm 之外視為量測失敗,不寫入。
 */

/** 成人虹膜(角膜緣橫徑)平均直徑 mm */
export const IRIS_DIAMETER_MM = 11.7
/** 量測結果的合理範圍(成人 IPD 常見範圍);之外一律不接受 */
export const MEASURED_IPD_MIN_MM = 54
export const MEASURED_IPD_MAX_MM = 74
/** 至少要有這麼多個有效畫格才給結果 / 剔除離群後至少剩這麼多 */
export const MIN_IPD_SAMPLES = 15
export const MIN_KEPT_SAMPLES = 10
/** 虹膜直徑個體差(相對)。誤差範圍的下限由它決定 */
export const IRIS_DIAMETER_REL_SD = 0.04

export interface Pt {
  x: number
  y: number
}

/** MediaPipe 虹膜 landmark:中心 468(受測者右)/473(左);環上橫向兩點 469+471 / 474+476 */
export const IRIS_RING_HORIZONTAL_RIGHT: [number, number] = [469, 471]
export const IRIS_RING_HORIZONTAL_LEFT: [number, number] = [474, 476]
const IDX_CENTER_RIGHT = 468
const IDX_CENTER_LEFT = 473

export interface IrisScale {
  /** 兩虹膜中心距(px) */
  pixelIpd: number
  /** 兩眼虹膜橫向直徑的平均(px) */
  irisDiameterPx: number
}

function dist(a: Pt, b: Pt, w: number, h: number): number {
  return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h)
}

/** 從一張臉的 landmark(正規化座標)取出像素瞳距與虹膜直徑;缺點/退化回 null */
export function irisScaleFromLandmarks(lm: readonly Pt[], w: number, h: number): IrisScale | null {
  const cr = lm[IDX_CENTER_RIGHT]
  const cl = lm[IDX_CENTER_LEFT]
  const r0 = lm[IRIS_RING_HORIZONTAL_RIGHT[0]]
  const r1 = lm[IRIS_RING_HORIZONTAL_RIGHT[1]]
  const l0 = lm[IRIS_RING_HORIZONTAL_LEFT[0]]
  const l1 = lm[IRIS_RING_HORIZONTAL_LEFT[1]]
  if (!cr || !cl || !r0 || !r1 || !l0 || !l1) return null
  if (!(w > 0) || !(h > 0)) return null
  const pixelIpd = dist(cr, cl, w, h)
  const irisDiameterPx = (dist(r0, r1, w, h) + dist(l0, l1, w, h)) / 2
  if (!Number.isFinite(pixelIpd) || !Number.isFinite(irisDiameterPx)) return null
  if (pixelIpd <= 0 || irisDiameterPx <= 0) return null
  return { pixelIpd, irisDiameterPx }
}

/** 單一畫格的 IPD(mm) = 像素瞳距 ÷ 虹膜直徑 × 11.7 */
export function ipdMmFromIris(s: IrisScale): number {
  return (s.pixelIpd / s.irisDiameterPx) * IRIS_DIAMETER_MM
}

function median(xs: number[]): number {
  const a = [...xs].sort((p, q) => p - q)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

export type IpdMeasureStatus = 'ok' | 'insufficient' | 'out-of-range'

export interface IpdMeasurement {
  status: IpdMeasureStatus
  /** status==='ok' 時才有:四捨五入到整數 mm */
  ipdMm?: number
  /** 誤差範圍(±mm),含虹膜個體差與樣本散布;一律標為估計 */
  errorMm?: number
  kept: number
  rejected: number
  /** out-of-range 時給 UI 說明用的原始中位數(不寫入) */
  rawMedianMm?: number
}

/**
 * 多幀 → 一個估計值:剔非有限值 → MAD 離群值剔除(>3σ̂,σ̂ 至少 1mm)→ 中位數。
 * 範圍 54–74 之外回 out-of-range(不是夾到邊界 —— 夾限會把壞量測偽裝成有效值)。
 */
export function aggregateIpd(samplesMm: readonly number[]): IpdMeasurement {
  const finite = samplesMm.filter((x) => Number.isFinite(x) && x > 0)
  if (finite.length < MIN_IPD_SAMPLES) return { status: 'insufficient', kept: finite.length, rejected: 0 }
  const med = median(finite)
  const mad = median(finite.map((x) => Math.abs(x - med)))
  const sigma = Math.max(mad * 1.4826, 1)
  const kept = finite.filter((x) => Math.abs(x - med) <= 3 * sigma)
  const rejected = finite.length - kept.length
  if (kept.length < MIN_KEPT_SAMPLES) return { status: 'insufficient', kept: kept.length, rejected }
  const value = median(kept)
  if (value < MEASURED_IPD_MIN_MM || value > MEASURED_IPD_MAX_MM) {
    return { status: 'out-of-range', kept: kept.length, rejected, rawMedianMm: Math.round(value) }
  }
  const spread = Math.sqrt(kept.reduce((s, x) => s + (x - value) ** 2, 0) / kept.length)
  const systematic = value * IRIS_DIAMETER_REL_SD
  const errorMm = Math.max(2, Math.ceil(Math.hypot(systematic, spread)))
  return { status: 'ok', ipdMm: Math.round(value), errorMm, kept: kept.length, rejected }
}
