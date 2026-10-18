import { describe, expect, it } from 'vitest'
import { splitChapterText } from '../chapterText'
import { parseChapters } from '../../import/chapters'

const join = (segs: ReturnType<typeof splitChapterText>): string =>
  segs.map((s) => (s.kind === 'heading' ? s.mark + s.title + s.eol : s.text)).join('')

describe('splitChapterText:把標題行與正文拆開渲染,字元一個都不能少', () => {
  const sample = '前言一行\n# 開場\n第一句。\n第二句。\n\n## 重點\n正文\n### 小結\n結尾'
  it('逐字還原(章節捲動位置依賴 DOM 文字長度與原文一致)', () => {
    expect(join(splitChapterText(sample))).toBe(sample)
  })
  it('標題行與 parseChapters 的判定完全一致(同樣數量、同樣標題)', () => {
    const heads = splitChapterText(sample).filter((s) => s.kind === 'heading')
    const ch = parseChapters(sample)
    expect(heads.map((h) => (h.kind === 'heading' ? h.title : ''))).toEqual(ch.map((c) => c.title))
  })
  it('標記(# 與空白)與標題分開,畫面只顯示標題', () => {
    const [h] = splitChapterText('# 開場\n內容').filter((s) => s.kind === 'heading')
    expect(h).toMatchObject({ kind: 'heading', mark: '# ', title: '開場', eol: '\n' })
  })
  it('沒有標題的文字只有一段 text', () => {
    expect(splitChapterText('一\n二\n')).toEqual([{ kind: 'text', text: '一\n二\n' }])
  })
  it('CRLF:\\r 留在 eol,仍能還原', () => {
    const s = '# 甲\r\n乙\r\n'
    expect(join(splitChapterText(s))).toBe(s)
  })
  it('#後沒空白不是標題;4 個 # 不是標題;最後一行無換行', () => {
    expect(splitChapterText('#沒空白\n').every((s) => s.kind === 'text')).toBe(true)
    expect(splitChapterText('#### 四\n').every((s) => s.kind === 'text')).toBe(true)
    const last = splitChapterText('# 末行')
    expect(last).toEqual([{ kind: 'heading', mark: '# ', title: '末行', eol: '' }])
  })
  it('空字串', () => {
    expect(splitChapterText('')).toEqual([])
  })
})