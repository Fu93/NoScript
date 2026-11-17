import { describe, expect, it } from 'vitest'
import { assemblePdfText, type PdfPageText, type PdfTextItem } from '../pdfLayout'

/** 寬度：中日文 11/字、其他 5.5/字，空字串 0（與實測 LibreOffice 輸出的座標一致） */
const widthOf = (s: string): number => [...s].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0x2e80 ? 11 : ch === '—' ? 11 : ch === ' ' ? 3 : 5.5), 0)
const it_ = (str: string, x: number, y: number, hasEOL = false, upright = true): PdfTextItem => ({ str, x, y, height: 11, width: widthOf(str), upright, hasEOL })

/** 照第十二輪實測的 LibreOffice 輸出順序：頁首 → 頁尾（且「—」排在「機密」前）→ 正文 */
function libreOfficePage(n: number, bodyLines: string[]): PdfPageText {
  const items: PdfTextItem[] = [
    it_('ACME', 90, 744), it_(' ', 118, 744), it_('內部資料｜講稿草稿', 121, 744), it_(' ', 220, 744), it_('v3', 222, 744),
    it_('', 115, 39, true), it_('—', 115, 39), it_('機密', 90, 39), it_(' ', 112, 39), it_('請勿外流', 129, 39)
  ]
  bodyLines.forEach((t, i) => {
    items.push(it_('', 90, 690 - i * 27, true), it_(t, 90, 690 - i * 27))
  })
  // 頁碼（底部正中，每頁不同）
  items.push(it_('', 300, 20, true), it_(String(n), 300, 20))
  return { height: 792, items }
}

describe('assemblePdfText（第十二輪 P2-5）', () => {
  const pages = [1, 2, 3].map((n) => libreOfficePage(n, [`第 ${n} 頁第 1 段：正文。`, `第 ${n} 頁第 2 段：正文。`]))

  it('重複的頁首、頁尾、頁碼整份濾掉，只留正文', () => {
    const text = assemblePdfText(pages)
    expect(text).not.toContain('ACME')
    expect(text).not.toContain('機密')
    expect(text).not.toContain('請勿外流')
    expect(text).toBe(
      ['第 1 頁第 1 段：正文。\n第 1 頁第 2 段：正文。', '第 2 頁第 1 段：正文。\n第 2 頁第 2 段：正文。', '第 3 頁第 1 段：正文。\n第 3 頁第 2 段：正文。'].join('\n\n')
    )
  })

  it('同一行依 x 由左到右：不再是「—機密 請勿外流」，只有 1 頁（無從判斷重複）時也是正確字序', () => {
    const text = assemblePdfText([libreOfficePage(1, ['只有一頁的正文。'])])
    // 單頁不濾「重複」的行，但字序要對；單獨的頁碼「1」仍被濾掉
    expect(text).toContain('機密 — 請勿外流')
    expect(text).not.toContain('—機密')
    expect(text.split('\n')[0]).toBe('ACME 內部資料｜講稿草稿 v3')
    expect(text.trim().split('\n').at(-1)).toBe('機密 — 請勿外流')
    expect(text).not.toMatch(/\n1$/)
  })

  it('頁面正文中間剛好重複的句子不會被誤刪（只看頂端／底端 12%）', () => {
    const mk = (n: number): PdfPageText => ({
      height: 792,
      items: [it_('', 90, 500, true), it_('謝謝大家。', 90, 500), it_('', 90, 450, true), it_(`獨特的第 ${n} 頁內容`, 90, 450)]
    })
    const text = assemblePdfText([mk(1), mk(2), mk(3)])
    expect(text.match(/謝謝大家。/g)?.length).toBe(3)
  })

  it('只有少數頁面出現的頁尾（例如只有最後一頁的「完」）不會被當成重複頁尾', () => {
    const base = (n: number): PdfPageText => ({ height: 792, items: [it_('', 90, 600, true), it_(`正文 ${n}`, 90, 600)] })
    const last: PdfPageText = { height: 792, items: [...base(4).items, it_('', 90, 30, true), it_('— 完 —', 90, 30)] }
    const text = assemblePdfText([base(1), base(2), base(3), last])
    expect(text).toContain('— 完 —')
  })

  it('雙欄排版：不同 y 的行維持串流順序，不被全頁 y 排序打散', () => {
    const page: PdfPageText = {
      height: 792,
      items: [
        it_('', 72, 600, true), it_('左欄第一行', 72, 600),
        it_('', 72, 580, true), it_('左欄第二行', 72, 580),
        it_('', 320, 600, true), it_('右欄第一行', 320, 600),
        it_('', 320, 580, true), it_('右欄第二行', 320, 580)
      ]
    }
    expect(assemblePdfText([page, page])).toContain('左欄第一行\n左欄第二行\n右欄第一行\n右欄第二行')
  })

  it('旋轉文字不參與 x 重排', () => {
    const page: PdfPageText = { height: 792, items: [it_('', 90, 500, true), it_('B', 200, 500, false, false), it_('A', 100, 500, false, false)] }
    expect(assemblePdfText([page])).toBe('B\nA')
  })
})
