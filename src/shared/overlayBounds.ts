/**
 * overlayBounds.ts — 浮層數值的「合理範圍」唯一出處（第十二輪 P2-1）。
 *
 * 第十二輪實測：
 *   - IPC `overlaySetSize(1e9, 1e9)`／`overlaySetSizeLive(-5, -5)` 只擋 NaN／Infinity，
 *     Electron 原生 `setSize` 收到荒謬值會讓整個 App 結束；
 *   - 更糟的是 `overlay.width = 1e9` 會被存進 settings.json，之後**每次啟動**都建立不出
 *     主視窗（"no main window"），只能手動刪設定檔。
 * 這裡的夾限同時用在三個入口：IPC（寫入）、settings.json 載入、備份還原 / 設定寫入。
 * 數值型別本來就由 validateSettingsPatch 保證是有限數字，這裡處理的是「有限但荒謬」。
 */
import { EXPANDED_MIN, clampPillScale } from './overlayShapes'

/** 浮層尺寸絕對上限：8K 螢幕。再大不是合法使用，是壞資料。 */
export const OVERLAY_MAX = { w: 7680, h: 4320 } as const
/** 動畫即時尺寸的下限：低於這個值的視窗沒有任何形態用得到（精簡列最小 260×48 × 縮放）。 */
export const OVERLAY_LIVE_MIN = { w: 100, h: 24 } as const

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  if (!finite(v)) return fallback
  return Math.min(max, Math.max(min, Math.round(v)))
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (!finite(v)) return fallback
  return Math.min(max, Math.max(min, v))
}

/** 展開尺寸（會落盤的那組）。 */
export function clampOverlayExpandedSize(w: unknown, h: unknown): { w: number; h: number } | null {
  if (!finite(w) || !finite(h)) return null
  return {
    w: clampInt(w, EXPANDED_MIN.w, OVERLAY_MAX.w, EXPANDED_MIN.w),
    h: clampInt(h, EXPANDED_MIN.h, OVERLAY_MAX.h, EXPANDED_MIN.h)
  }
}

/** 動畫用即時尺寸（不落盤）。 */
export function clampOverlayLiveSize(w: unknown, h: unknown): { w: number; h: number } | null {
  if (!finite(w) || !finite(h)) return null
  return {
    w: clampInt(w, OVERLAY_LIVE_MIN.w, OVERLAY_MAX.w, OVERLAY_LIVE_MIN.w),
    h: clampInt(h, OVERLAY_LIVE_MIN.h, OVERLAY_MAX.h, OVERLAY_LIVE_MIN.h)
  }
}

export interface OverlayNumbers {
  width: number
  height: number
  fontSize: number
  lineHeight: number
  opacity: number
  pillScale: number
  guideLinePos: number
  guideLineWidth: number
  columnChars: number
  playCountdown: number
  rate: number
  x: number | null
  y: number | null
}

/** 座標的合理範圍：超過這個距離的視窗不會出現在任何真實的多螢幕排列上。 */
const COORD_LIMIT = 100_000

/**
 * 就地夾限一份浮層設定。預設值只在「值是 0／負數等明顯壞掉」時才用於回退；
 * 範圍內的值一個位元都不動。
 */
export function sanitizeOverlayNumbers(o: OverlayNumbers, defaults: OverlayNumbers): void {
  o.width = clampInt(o.width, EXPANDED_MIN.w, OVERLAY_MAX.w, defaults.width)
  o.height = clampInt(o.height, EXPANDED_MIN.h, OVERLAY_MAX.h, defaults.height)
  o.fontSize = clampNum(o.fontSize, 12, 120, defaults.fontSize)
  o.lineHeight = clampNum(o.lineHeight, 1, 3, defaults.lineHeight)
  o.opacity = clampNum(o.opacity, 0.1, 1, defaults.opacity)
  o.pillScale = clampPillScale(o.pillScale)
  o.guideLinePos = clampNum(o.guideLinePos, 0.05, 0.95, defaults.guideLinePos)
  o.guideLineWidth = clampNum(o.guideLineWidth, 1, 12, defaults.guideLineWidth)
  o.columnChars = clampInt(o.columnChars, 0, 200, 0)
  o.playCountdown = clampInt(o.playCountdown, 0, 30, 0)
  o.rate = clampNum(o.rate, 0.1, 10, defaults.rate)
  o.x = finite(o.x) && Math.abs(o.x) <= COORD_LIMIT ? Math.round(o.x) : null
  o.y = finite(o.y) && Math.abs(o.y) <= COORD_LIMIT ? Math.round(o.y) : null
  // 只有一軸有值沒有意義（位置還原要兩軸都有），一起放掉
  if (o.x === null || o.y === null) { o.x = null; o.y = null }
}

/**
 * 視窗建立時再貼合實際螢幕：設定值（8K 上限內）合法，但比所有螢幕都大的浮層
 * 一開起來就整個在畫面外。上限取「最大那台的可用區」，至少留 EXPANDED_MIN。
 */
export function fitSizeToDisplays(size: { w: number; h: number }, workAreas: Array<{ width: number; height: number }>): { w: number; h: number } {
  if (workAreas.length === 0) return size
  const maxW = Math.max(...workAreas.map((d) => d.width))
  const maxH = Math.max(...workAreas.map((d) => d.height))
  return { w: Math.max(EXPANDED_MIN.w, Math.min(size.w, maxW)), h: Math.max(EXPANDED_MIN.h, Math.min(size.h, maxH)) }
}
