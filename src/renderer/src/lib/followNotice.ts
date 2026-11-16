// 跟讀的轉錄失敗提示(純函式,供 useFollowMode 與測試共用)
import { describeError, type ErrorContext } from './describeError'

/**
 * 跟讀時單段語音轉錄失敗的文案。
 *
 * 舊實作 `.catch(() => undefined)` 把錯誤整個吞掉:使用者看到的只是「稿子不動了」,
 * 無從得知是模型當掉、逾時還是被取消。這裡把它變成狀態條上看得見的一句話,
 * 並明說「已略過這一段、仍在聆聽」,因為單段失敗不該讓整個跟讀停下來。
 */
export function transcribeFailureMessage(err: unknown, ctx?: ErrorContext): string {
  let detail = ''
  try {
    detail = describeError(err, ctx).trim()
  } catch {
    detail = ''
  }
  if (!detail) detail = '未知錯誤'
  if (detail.length > 60) detail = detail.slice(0, 60) + '…'
  return `語音辨識失敗：${detail}（已略過這一段，仍在聆聽）`
}

/** 跟讀用的靜音切段門檻(ms)。預設 750ms 會讓每句話多等近 1 秒才送辨識;450ms 仍不會切在句中停頓上 */
export const FOLLOW_MIN_SILENCE_MS = 450