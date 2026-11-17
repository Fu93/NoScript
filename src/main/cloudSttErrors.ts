/**
 * cloudSttErrors.ts — 雲端語音辨識的失敗說明（第十二輪 P3-4）。
 *
 * 舊行為：逾時顯示英文 `The operation was aborted due to timeout`；伺服器回非 JSON 顯示
 * `Unexpected token '<'…`；500 時把 HTML 片段原文貼進狀態列。這裡把它們全部轉成一句中文，
 * 並標出「重試也不會好」的情形（金鑰錯、網址錯）讓 renderer 不要再把使用者的聲音送過去。
 */

export interface CloudSttFailure {
  ok: false
  error: string
  /** 設定錯誤（401/403/404…）：同一份設定再送多少次都一樣失敗，renderer 應長時間退避 */
  fatal?: boolean
}

function looksLikeHtml(s: string): boolean {
  return /^\s*<(!doctype|html|head|body|\?xml)/i.test(s)
}

/** 從伺服器回應內文挑出一小段可讀的原因（JSON 的 error.message／message；HTML 或過長就丟掉）。 */
export function readableDetail(body: string): string {
  const t = body.trim()
  if (!t || looksLikeHtml(t)) return ''
  try {
    const j = JSON.parse(t) as { error?: unknown; message?: unknown; detail?: unknown }
    const e = j.error
    const m =
      typeof e === 'string' ? e
      : e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message
      : typeof j.message === 'string' ? j.message
      : typeof j.detail === 'string' ? j.detail
      : ''
    return m.replace(/\s+/g, ' ').trim().slice(0, 120)
  } catch {
    // 純文字：只收單行短訊息，免得把半頁錯誤堆疊貼進狀態列
    return t.length <= 120 && !t.includes('\n') ? t : ''
  }
}

/** HTTP 狀態碼 → 中文說明。 */
export function cloudSttHttpFailure(status: number, body: string): CloudSttFailure {
  const detail = readableDetail(body)
  const tail = detail ? `（伺服器說：${detail}）` : ''
  if (status === 401 || status === 403) {
    return { ok: false, fatal: true, error: `雲端語音 API 拒絕了金鑰（${status}）。請到「設定 → 語音辨識」檢查 API Key。${tail}` }
  }
  if (status === 404) {
    return { ok: false, fatal: true, error: `雲端語音 API 找不到這個網址或模型（404）。請檢查「設定 → 語音辨識」的 Base URL 與模型名稱。${tail}` }
  }
  if (status === 413) {
    return { ok: false, error: `雲端語音 API 嫌這一段錄音太大（413）。${tail}` }
  }
  if (status === 429) {
    return { ok: false, error: `雲端語音 API 要求慢一點（429，額度用完或請求太頻繁）。${tail}` }
  }
  if (status >= 500) {
    return { ok: false, error: `雲端語音 API 暫時出問題（${status}），稍後會自動重試。${tail}` }
  }
  return { ok: false, error: `雲端語音 API 回應 ${status}。${tail}` }
}

/** 拋出的例外（逾時、連不上、回的不是 JSON、被政策擋下…）→ 中文說明。 */
export function cloudSttThrownFailure(err: unknown): CloudSttFailure {
  const name = err instanceof Error ? err.name : ''
  const msg = err instanceof Error ? err.message : String(err)
  const causeCode = (err as { cause?: { code?: string } } | null)?.cause?.code ?? ''
  if (name === 'TimeoutError' || /aborted due to timeout|timed? ?out/i.test(msg) || causeCode === 'UND_ERR_CONNECT_TIMEOUT') {
    return { ok: false, error: '雲端語音 API 等太久沒回應（逾時 60 秒）。請稍後再試，或檢查 Base URL 與服務狀態。' }
  }
  if (name === 'AbortError') {
    return { ok: false, error: '雲端語音辨識被中止了。' }
  }
  // redirect: 'error' 觸發：伺服器想把請求轉去別處
  if (/redirect/i.test(msg)) {
    return { ok: false, fatal: true, error: '雲端語音 API 想把請求轉址到別處，已擋下（為了保護你的錄音）。請把 Base URL 改成最終的網址。' }
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|ETIMEDOUT|network/i.test(msg) || causeCode) {
    return { ok: false, error: '無法連線到雲端語音 API。請確認網路可用，並檢查「設定 → 語音辨識」的 Base URL 是否正確。' }
  }
  // 回應不是 JSON（常見：Base URL 指到網頁而不是 API）
  if (err instanceof SyntaxError || /Unexpected token|JSON/i.test(msg)) {
    return { ok: false, fatal: true, error: '雲端語音 API 回的不是預期的格式（不是 JSON）。Base URL 可能指到網頁而不是 API，請檢查「設定 → 語音辨識」。' }
  }
  return { ok: false, error: msg }
}
