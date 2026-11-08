/**
 * srt.ts — 把 Whisper 的帶時間戳分段轉成 SRT 字幕檔(純函數,可單元測試)。
 *
 * 為什麼在這裡而不是匯入處:格式慣例(時間碼、cue 編號、邊界夾限)只該有一份,
 * 與 lib/import/subtitles 的 srt **匯入**解析互為表裡 — 匯入認得的形狀,
 * 匯出就要長得一樣。
 */

export interface SrtCue {
  /** 這一段的字幕文字(呼叫端不用先 trim;這裡統一清理) */
  text: string
  /** 開始(秒);Whisper 的時間戳是浮點秒 */
  start: number
  /** 結束(秒);最後一段可能是 null(模型不知道自己什麼時候停)— 這裡夾 */
  end: number | null
}

/** 秒 → SRT 時間碼(00:00:00,000;逗號是規格,不是筆誤) */
export function formatSrtTime(sec: number): string {
  // 先把毫秒四捨五入進位(0.9995 → 1.000 秒),否則 ms 會算出 1000,
  // 產出 `00:00:59,1000` 這種非法時間碼(規格要求 000–999)
  const t0 = Number.isFinite(sec) && sec > 0 ? sec : 0
  const t = Math.round(t0 * 1000) / 1000
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = Math.floor(t % 60)
  const ms = Math.round((t - Math.floor(t)) * 1000)
  const pad = (n: number, w: number): string => String(n).padStart(w, '0')
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(ms, 3)}`
}

/** 最後一段結束點未知時給的兜底時長(秒):口語一段通常 1–4 秒,取保守值 */
const NULL_END_FALLBACK_SEC = 2

export function buildSrt(cues: SrtCue[]): string {
  const clean = cues
    // 去掉純空白段(Whisper 偶爾吐「 」);文字統一 trim、壓縮內部連續空白
    .map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() }))
    .filter((c) => c.text.length > 0)
    .sort((a, b) => a.start - b.start)
  const out: string[] = []
  let n = 0
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]
    // end 夾限:null → 兜底;≤ start → 至少 1 秒(時間碼倒序是非法 SRT)
    const nextStart = clean[i + 1]?.start
    let end = c.end ?? Math.max(c.start + NULL_END_FALLBACK_SEC, c.start + 0.2)
    if (!(end > c.start)) end = c.start + 1
    // 與下一條重疊時收在下一條開始(播放器對重疊 cue 的行為不一)
    if (nextStart !== undefined && end > nextStart) end = nextStart
    n += 1
    out.push(`${n}\n${formatSrtTime(c.start)} --> ${formatSrtTime(end)}\n${c.text}`)
  }
  return out.join('\n\n')
}
