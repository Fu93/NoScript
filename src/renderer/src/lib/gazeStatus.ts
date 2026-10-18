import type { GazeInfo } from '@shared/types'
import { DEFAULT_VIEWING_DISTANCE_CM } from './calibration'
import { ASSUMED_SCREEN_DPI, cssPxToMm, type ScreenDpi } from './screenDpi'

/**
 * 凝視錨點狀態文字(純函式,設定頁與測試共用)。
 *
 * 鎖定「◎」存的是:浮層視窗左上角的螢幕座標 x/y(DIP)、所在螢幕 id、攝影機名稱標籤
 * (main/ipc.ts OverlaySetGazeAnchor);它不是量測鏡頭位置 —— 是**使用者把浮層拖到鏡頭
 * 正下方**的自述。視線偏角 = atan(錨點到文字帶頂緣的實體偏移 ÷ 視距)(gazeOffsetDeg),
 * 偏移 px 以 96dpi 換算 cm,所以整個數字是估計。
 */
export type GazeState = 'overlay-closed' | 'uncalibrated' | 'stale' | 'calibrated'

export function describeGazeStatus(
  gaze: GazeInfo | null,
  viewingDistanceCm: number | undefined,
  dpi: ScreenDpi = ASSUMED_SCREEN_DPI
): { state: GazeState; summary: string; detail: string } {
  if (!gaze) {
    return { state: 'overlay-closed', summary: '尚未開啟浮層', detail: '按「開啟貼鏡浮層」開始:把它拖到攝影機正下方,再按「鎖定目前浮層位置」。' }
  }
  if (!gaze.anchored) {
    return { state: 'uncalibrated', summary: '未校正', detail: '按「開啟貼鏡浮層」,把浮層拖到攝影機正下方,再按「鎖定目前浮層位置」。' }
  }
  if (gaze.stale) {
    return { state: 'stale', summary: '已校正,但錨點所在的螢幕已拔除', detail: '請重設後重新校正(目前吸附會退回上中)。' }
  }
  const dist = viewingDistanceCm && viewingDistanceCm > 0 ? viewingDistanceCm : DEFAULT_VIEWING_DISTANCE_CM
  const offsetCm = cssPxToMm(gaze.offsetPx ?? 0, dpi) / 10
  const cm = offsetCm.toFixed(1)
  const deg = ((Math.atan(offsetCm / dist) * 180) / Math.PI).toFixed(1)
  const dpiNote = dpi.source === 'assumed' ? '螢幕尺度為 96dpi 假設(讀不到螢幕 EDID 時可手動校正)' : `螢幕尺度 ${dpi.cssDpi}dpi(${dpi.source === 'edid' ? '螢幕 EDID' : dpi.source === 'spec' ? '螢幕規格' : '手動'})`
  return {
    state: 'calibrated',
    summary: `已校正(${gaze.cameraLabel ?? '攝影機'}):視線偏角約 ${deg}°(估計)`,
    detail: `來源:你鎖定的浮層位置。文字帶頂緣在鏡頭下方約 ${cm} cm,臉距 ${dist} cm${viewingDistanceCm && viewingDistanceCm > 0 ? '' : '(未校準,用預設值)'}。${dpiNote}。`
  }
}
