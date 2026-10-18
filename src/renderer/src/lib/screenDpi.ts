/**
 * screenDpi.ts — 螢幕實體尺度(CSS px ↔ mm)。
 *
 * Electron 只提供螢幕的像素尺寸與 scaleFactor,**不提供實體 mm**,所以光靠它算不出 DPI;
 * 真正的來源只有:使用者用尺量「畫面上標明長度的線」(ruler),或預設的 96 CSS dpi 假設。
 * 來源因此是 'ruler' | 'manual' | 'assumed'。
 */
export const ASSUMED_CSS_DPI = 96
export const MM_PER_INCH = 25.4
export const MIN_CSS_DPI = 50
export const MAX_CSS_DPI = 250

export type DpiSource = 'edid' | 'spec' | 'manual' | 'assumed'
export interface ScreenDpi {
  cssDpi: number
  source: DpiSource
}

export const ASSUMED_SCREEN_DPI: ScreenDpi = { cssDpi: ASSUMED_CSS_DPI, source: 'assumed' }

/**
 * 由螢幕規格算 CSS dpi。
 * @param nativeWidthPx / nativeHeightPx 原生(物理)像素解析度 = screen.width/height × devicePixelRatio
 * @param diagonalInch 銘牌對角線英寸(使用者回報)
 * @param dpr devicePixelRatio(縮放比例)
 */
export function dpiFromSpec(nativeWidthPx: number, nativeHeightPx: number, diagonalInch: number, dpr: number): ScreenDpi | null {
  if (![nativeWidthPx, nativeHeightPx, diagonalInch, dpr].every((x) => Number.isFinite(x) && x > 0)) return null
  if (diagonalInch < 5 || diagonalInch > 100) return null
  const physical = Math.hypot(nativeWidthPx, nativeHeightPx) / diagonalInch
  const css = physical / dpr
  if (css < MIN_CSS_DPI || css > MAX_CSS_DPI) return null
  return { cssDpi: Math.round(css * 10) / 10, source: 'spec' }
}
/** 與假設 96dpi 的比例誤差(%)。正 = 假設把實體長度低估 */
export function dpiErrorPercent(d: ScreenDpi): number {
  return Math.round(((d.cssDpi - ASSUMED_CSS_DPI) / ASSUMED_CSS_DPI) * 1000) / 10
}

/** 偏差 > 3% 才提示需要修正 */
export function dpiNeedsCorrection(d: ScreenDpi): boolean {
  return Math.abs(dpiErrorPercent(d)) > 3
}

/** CSS px → mm,用有效 dpi */
export function cssPxToMm(px: number, d: ScreenDpi): number {
  return (px / d.cssDpi) * MM_PER_INCH
}

const KEY = 'screen-dpi'
export function loadScreenDpi(storage: Pick<Storage, 'getItem'> | undefined): ScreenDpi {
  try {
    const raw = storage?.getItem(KEY)
    if (!raw) return ASSUMED_SCREEN_DPI
    const v = JSON.parse(raw) as Partial<ScreenDpi>
    if (typeof v.cssDpi === 'number' && v.cssDpi >= MIN_CSS_DPI && v.cssDpi <= MAX_CSS_DPI && (v.source === 'spec' || v.source === 'manual')) {
      return { cssDpi: v.cssDpi, source: v.source }
    }
  } catch {
    /* 壞資料退回假設 */
  }
  return ASSUMED_SCREEN_DPI
}
export function saveScreenDpi(storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined, d: ScreenDpi | null): void {
  try {
    if (!d || d.source === 'assumed') storage?.removeItem(KEY)
    else storage?.setItem(KEY, JSON.stringify(d))
  } catch {
    /* 存不了就放棄記憶 */
  }
}
