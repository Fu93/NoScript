/**
 * glassGeometry.ts — 玻璃折射的 bezel / 位移參數(自 useGlassRefraction 抽出,行為不變)。
 * 參數隨圓角半徑**按比例**縮放,而不是常數(理由見 useGlassRefraction 的過程記錄)。
 */
export function glassBezel(radius: number): number {
  return Math.max(6, Math.min(22, Math.round(radius * 0.55)))
}

export function glassDisp(bezel: number): number {
  return Math.max(3, Math.round(bezel * 0.8))
}