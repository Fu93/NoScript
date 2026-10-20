/**
 * overlayStatus.ts — 浮層狀態點與播放鈕的文字,四種形態(藥丸/貼鏡/展開)× 四模式共用一份。
 *
 * 2026-10-20 一致性審查:
 *   - 播放到一半按暫停,狀態點寫「待機」(paused 被併進 idle)—— 待機是「還沒開始」,
 *     暫停是「講到一半停下」,意思不同,使用者會以為進度被重置。
 *   - 貼鏡工具列的播放鈕在播畢時仍寫「播放」、倒數中也沒有「取消倒數」,與展開工具列不一致。
 */
export type OverlayState = 'clickThrough' | 'following' | 'playing' | 'paused' | 'completed' | 'idle'

export function overlayStateOf(i: { clickThrough: boolean; following: boolean; status: 'idle' | 'playing' | 'paused' | 'completed' }): OverlayState {
  if (i.clickThrough) return 'clickThrough'
  if (i.following) return 'following'
  return i.status
}

export const OVERLAY_STATE_TEXT: Record<Exclude<OverlayState, 'clickThrough'>, string> = {
  following: '跟讀中：麥克風正在聽，捲動跟著你念',
  playing: '播放中',
  paused: '已暫停',
  completed: '已播畢',
  idle: '待機'
}

/** 播放鈕(toggle)的文字與說明:倒數中 → 取消倒數;播放中 → 暫停;播畢 → 重播;其餘 → 播放 */
export function playButtonText(i: { countdown: boolean; playing: boolean; finished: boolean; key: string }): { label: string; title: string } {
  if (i.countdown) return { label: '取消倒數', title: `取消倒數（${i.key}）` }
  if (i.playing) return { label: '暫停', title: `暫停（${i.key}；浮層有焦點時可用空白鍵）` }
  if (i.finished) return { label: '重播', title: `播放（從頭重播；${i.key}）` }
  return { label: '播放', title: `播放（${i.key}；浮層有焦點時可用空白鍵）` }
}
