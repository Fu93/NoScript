/**
 * cloudBackoff.ts — 雲端辨識失敗後的退避（第十二輪 P3-4）。
 *
 * 舊行為：端點壞掉（甚至 401 金鑰錯）時，每個語音片段都照送——34 秒內 16–17 次，
 * 使用者的聲音持續送給一個根本不會回應的服務。現在：
 *   - 一般失敗：2 s、4 s、8 s … 最長 30 s，退避期間**不送出**，直接以上一次的失敗原因回報；
 *   - 設定錯誤（fatal：金鑰／網址／格式）：直接 60 s；
 *   - 成功一次就歸零。
 */
export const BACKOFF_BASE_MS = 2_000
export const BACKOFF_MAX_MS = 30_000
export const BACKOFF_FATAL_MS = 60_000

export interface CloudBackoff {
  /** 現在能不能送？不能時回傳要重複顯示的上次錯誤。 */
  blocked(now: number): string | null
  failed(now: number, error: string, fatal: boolean): void
  succeeded(): void
}

export function createCloudBackoff(): CloudBackoff {
  let streak = 0
  let until = 0
  let lastError = ''
  return {
    blocked(now) {
      return now < until ? lastError : null
    },
    failed(now, error, fatal) {
      streak += 1
      lastError = error
      const wait = fatal ? BACKOFF_FATAL_MS : Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (streak - 1))
      until = now + wait
    },
    succeeded() {
      streak = 0
      until = 0
      lastError = ''
    }
  }
}
