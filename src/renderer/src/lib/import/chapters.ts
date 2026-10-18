/**
 * chapters.ts — 章節:以 `#` 標題行為準(內容裡就是章節的唯一真相)。
 *
 * 匯入時依來源自動產生標題行(docx 標題樣式、pptx 每張投影片、html h1–h6、md 的 #),
 * 沒有標題的純文字可選「依空行」切章(插入 `# 第 N 段` 標題行)。
 * 浮層跳章、章節進度全部從 parseChapters(content) 算出,不需要額外儲存。
 */
export interface Chapter {
  title: string
  /** 標題行在 content 中的字元位置 */
  offset: number
  /** 標題行是第幾行(0 起算) */
  line: number
}

const HEADING = /^(#{1,3})[ \t]+(.+?)[ \t]*$/

export function parseChapters(content: string): Chapter[] {
  const out: Chapter[] = []
  let offset = 0
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = HEADING.exec(lines[i].replace(/\r$/, ''))
    if (m) out.push({ title: m[2], offset, line: i })
    offset += lines[i].length + 1
  }
  return out
}

/** 現在位置(字元)屬於第幾章;還沒到第一章回 -1 */
export function chapterIndexAt(chapters: Chapter[], charOffset: number): number {
  let idx = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].offset <= charOffset) idx = i
    else break
  }
  return idx
}

export type SplitMode = 'headings' | 'blank-lines' | 'none'

/** 依空行切成區塊(連續空行算一個分隔),每塊前面插 `# 第 N 段` */
export function splitByBlankLines(text: string): string {
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((b) => b.trim())
    .filter(Boolean)
  if (blocks.length < 2) return text
  return blocks.map((b, i) => `# 第 ${i + 1} 段\n${b}`).join('\n\n')
}

/** 預設切法:有標題就用標題,否則不動(讓使用者在預覽裡選要不要依空行) */
export function detectSplitMode(text: string): SplitMode {
  return parseChapters(text).length > 0 ? 'headings' : 'none'
}

export function applySplitMode(text: string, mode: SplitMode): string {
  if (mode === 'blank-lines') return parseChapters(text).length > 0 ? text : splitByBlankLines(text)
  return text
}