/**
 * chapterText.ts — 把含 `#` 標題行的講稿拆成「標題 / 正文」片段,供捲動模式渲染。
 *
 * 標題行規則與 parseChapters 完全相同(1–3 個 #、後接空白)。
 * 重點:**字元一個都不能少** —— 浮層跳章靠 DOM 文字節點的累計長度對回原文位置
 * (domOffsets.topForCharOffset)。所以標記 `# ` 不能從 DOM 拿掉,只能視覺隱藏;
 * 這裡把 mark / title / eol 分開保存,拼回去必須等於原文。
 */
export type ChapterSegment =
  | { kind: 'text'; text: string }
  | { kind: 'heading'; mark: string; title: string; eol: string }

const HEADING_LINE = /^(#{1,3}[ \t]+)(.+?)([ \t]*)$/

/** 這一行是不是章節標題(與 parseChapters / renderChapterText 同一條規則)。 */
export function isHeadingLine(line: string): boolean {
  return HEADING_LINE.test(line.endsWith('\r') ? line.slice(0, -1) : line)
}

/**
 * 把章節標題行換成空行(行數與其他行的位置不變)。
 * 給「可唸的內容」用:逐句/逐詞切句、語速與時長、語音跟讀對位都不該把標題當台詞
 * (2026-10-19 用戶回報:逐句模式把「開場」放大當成第一句,真正第一句被擠成「下一句」)。
 */
export function blankHeadingLines(text: string): string {
  if (!text) return ''
  return text
    .split('\n')
    .map((l) => (isHeadingLine(l) ? '' : l))
    .join('\n')
}

export function splitChapterText(text: string): ChapterSegment[] {
  if (!text) return []
  const out: ChapterSegment[] = []
  let buf = ''
  const flush = (): void => {
    if (buf) out.push({ kind: 'text', text: buf })
    buf = ''
  }
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const nl = i < lines.length - 1 ? '\n' : ''
    const cr = line.endsWith('\r') ? '\r' : ''
    const body = cr ? line.slice(0, -1) : line
    const m = HEADING_LINE.exec(body)
    if (m) {
      flush()
      // 標題尾端的空白併入 eol,使 mark+title+eol 逐字等於原行
      out.push({ kind: 'heading', mark: m[1], title: m[2], eol: m[3] + cr + nl })
    } else {
      buf += line + nl
    }
  })
  flush()
  return out
}