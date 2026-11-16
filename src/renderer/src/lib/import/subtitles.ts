/** subtitles.ts — srt / vtt 去掉序號、時間碼與樣式標籤,只留台詞。 */
const TIME_LINE = /^\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}.*$/

export function stripSubtitles(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
  const out: string[] = []
  let inNote = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    if (i === 0 && /^WEBVTT/.test(t)) continue
    if (/^(NOTE|STYLE|REGION)\b/.test(t)) {
      inNote = true
      continue
    }
    if (t === '') {
      inNote = false
      continue
    }
    if (inNote) continue
    if (TIME_LINE.test(line)) continue
    // 序號行:純數字,且下一行是時間碼
    if (/^\d+$/.test(t) && TIME_LINE.test(lines[i + 1] ?? '')) continue
    // vtt cue 識別碼:下一行是時間碼的單行文字
    if (TIME_LINE.test(lines[i + 1] ?? '') && !TIME_LINE.test(line)) continue
    const cleaned = t
      .replace(/<[^>]+>/g, '') // <i> <b> <c.x> <00:00:01.000>
      .replace(/\{\\[^{}]*\}/g, '') // ASS/SSA 覆寫區塊:{\an8}、{\i1}、{\pos(192,10)}、{\fad(200,200)} ——
      // 只剝 {\anN} 的話,其餘覆寫標籤會以字面進提詞機,逐句/重點的切段也被雜訊干擾
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim()
    if (cleaned) out.push(cleaned)
  }
  return out.join('\n')
}