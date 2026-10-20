/**
 * detectionCadence.ts — 臉部偵測的節拍。
 *
 * 校準頁原本在**每一個 requestAnimationFrame**都跑一次 detectForVideo:螢幕是 60/120/144 Hz,
 * 攝影機通常只有 30 fps,於是同一格畫面被偵測 2~5 次。Windows 實測(2026-10-20,
 * stress-resources 的 camera 狀態)主視窗 renderer 的主執行緒忙碌率 92% —— 校準頁上的
 * 按鈕與輸入框都在跟它搶。偵測上限 30 次/秒就是攝影機本身的速率,量測不會變少。
 */
export const MAX_DETECTIONS_PER_SEC = 30

/** 距上一次偵測是否已經滿一個節拍(容許 2ms 的 rAF 抖動,避免 30 Hz 被量化成 20 Hz)。 */
export function shouldRunDetection(nowMs: number, lastMs: number | null, maxPerSec = MAX_DETECTIONS_PER_SEC): boolean {
  if (lastMs === null) return true
  return nowMs - lastMs >= 1000 / maxPerSec - 2
}
