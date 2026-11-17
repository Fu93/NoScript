/**
 * pdfLayout.ts — 把 pdfjs 的文字項整理成講稿文字（第十二輪 P2-5）。
 *
 * 第十二輪實測：一份 3 頁、有頁首「ACME 內部資料｜講稿草稿 v3」與頁尾「機密 — 請勿外流」的 PDF，
 * 匯入後每一頁開頭都帶著頁首、頁尾，而且頁尾字序被打亂成「—機密 請勿外流」。念稿時會把它們念出來。
 * 原因有兩個：
 *   1. 文字項照「內容串流順序」輸出，而 LibreOffice 等工具把頁尾排在正文**之前**、
 *      同一行的片段也不一定由左到右；
 *   2. 沒有任何頁首／頁尾辨識。
 * 做法（純函式，單元測試釘住）：
 *   - 同一行（y 相近）的文字項依 x 由左到右重排；行與行維持串流順序（雙欄排版不會被打散）。
 *   - 落在頁面頂端／底端 8% 內的行是頁首／頁尾候選：同一份文件裡「去掉數字後相同」的候選
 *     出現在至少一半的頁面（且至少 2 頁）→ 視為重複的頁首／頁尾，整份濾掉；單獨的頁碼（「3」「第 3 頁」
 *     「3 / 10」「Page 3」）也濾掉。
 *   - 沒被濾掉的頁首／頁尾仍照視覺位置放回頁首／頁尾，不會跑到正文中間。
 * 只有 1 頁的文件不濾「重複」的行（無從判斷），但頁碼樣式的孤立數字仍會濾掉。
 */

export interface PdfTextItem {
  str: string
  /** transform[4]、transform[5]（PDF 座標：原點在左下，y 往上） */
  x: number
  y: number
  height: number
  /** 文字項寬度（PDF 單位）；用來判斷相鄰片段之間是不是隔了一個空格 */
  width: number
  /** 文字有旋轉／傾斜時為 false:不參與 x 重排,原位輸出 */
  upright: boolean
  hasEOL: boolean
}

export interface PdfPageText {
  /** 頁面高度（view[3] - view[1]） */
  height: number
  items: PdfTextItem[]
}

interface Line {
  text: string
  y: number
}

const MARGIN_RATIO = 0.08
const PAGE_NUMBER_RE = /^(第\s*\d+\s*[頁页]?|\d+\s*[頁页]|[-–—‒―\s]*\d+[-–—‒―\s]*|page\s*\d+(\s*(of|\/)\s*\d+)?|\d+\s*[/／]\s*\d+)$/i

/** 中日文字元（含全形標點）：這種相鄰不補空格 */
function isCjk(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0
  return (c >= 0x3000 && c <= 0x9fff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0xac00 && c <= 0xd7a3)
}

function linesOfPage(page: PdfPageText): Line[] {
  const lines: Line[] = []
  let run: PdfTextItem[] = []
  let runY = 0
  const flush = (): void => {
    if (run.length === 0) return
    const ordered = run.every((i) => i.upright) ? [...run].sort((a, b) => a.x - b.x) : run
    let text = ''
    let prev: PdfTextItem | null = null
    for (const i of ordered) {
      // 片段之間的空隙夠寬就補一個空格（PDF 常把空格畫成「位移」而不是字元）；
      // 兩邊都是中日文時不補（行內對齊造成的空隙不是詞間空格）。
      if (prev && prev.upright && i.upright && text && i.str) {
        const gap = i.x - (prev.x + prev.width)
        const a = text[text.length - 1]
        const b = i.str[0]
        if (gap > Math.max(1.5, (i.height || 0) * 0.18) && !/\s/.test(a) && !/\s/.test(b) && !(isCjk(a) && isCjk(b))) text += ' '
      }
      text += i.str
      if (i.str) prev = i
    }
    text = text.replace(/\s+$/g, '')
    if (text.trim()) lines.push({ text, y: runY })
    run = []
  }
  for (const it of page.items) {
    if (it.str === '' && !it.hasEOL) continue
    const tol = Math.max(2, (it.height || 0) * 0.5)
    if (run.length > 0 && (!it.upright || Math.abs(it.y - runY) > tol)) flush()
    if (run.length === 0) runY = it.y
    run.push(it)
    // pdfjs 在換行處塞一個空字串項並標 hasEOL:它的座標屬於「下一行的起點」,別讓它把行切開
    if (it.hasEOL && it.str !== '') flush()
  }
  flush()
  return lines
}

/** 比對「同一個頁首」用:去掉所有數字與空白,小寫。 */
export function normalizeRepeating(text: string): string {
  return text.replace(/[\d\s]+/g, '').toLowerCase()
}

export function assemblePdfText(pages: PdfPageText[]): string {
  const perPage = pages.map((p) => ({ page: p, lines: linesOfPage(p) }))
  const margin = (page: PdfPageText, line: Line): 'top' | 'bottom' | null => {
    if (page.height <= 0) return null
    const rel = line.y / page.height
    if (rel >= 1 - MARGIN_RATIO) return 'top'
    if (rel <= MARGIN_RATIO) return 'bottom'
    return null
  }
  // 候選 → 出現在幾頁（同一頁只算一次）
  const seen = new Map<string, number>()
  for (const { page, lines } of perPage) {
    const onThisPage = new Set<string>()
    for (const l of lines) {
      if (!margin(page, l)) continue
      const key = normalizeRepeating(l.text)
      if (key) onThisPage.add(key)
    }
    for (const k of onThisPage) seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  const need = Math.max(2, Math.ceil(pages.length / 2))
  const pageTexts: string[] = []
  for (const { page, lines } of perPage) {
    const head: string[] = []
    const body: string[] = []
    const foot: string[] = []
    for (const l of lines) {
      const m = margin(page, l)
      if (m) {
        const key = normalizeRepeating(l.text)
        const repeating = pages.length >= 2 && key !== '' && (seen.get(key) ?? 0) >= need
        if (repeating || PAGE_NUMBER_RE.test(l.text.trim())) continue
      }
      ;(m === 'top' ? head : m === 'bottom' ? foot : body).push(l.text)
    }
    const text = [...head, ...body, ...foot].join('\n').trim()
    if (text) pageTexts.push(text)
  }
  return pageTexts.join('\n\n')
}
