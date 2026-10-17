import { describe, expect, it } from 'vitest'
import { describeImportUnsupported } from '../scriptImport'

describe('describeImportUnsupported(A4:不支援的副檔名要講清楚)', () => {
  it('.txt / .md / .markdown(任意大小寫)可匯入', () => {
    for (const n of ['a.txt', '稿.MD', 'x.Markdown', 'a.b.txt']) expect(describeImportUnsupported(n), n).toBeNull()
  })
  it('沒有副檔名的純文字檔放行', () => {
    expect(describeImportUnsupported('README')).toBeNull()
  })
  it('Word/PDF/簡報:說出檔名類型,並教他另存 .txt 或貼上', () => {
    for (const n of ['報告.docx', '報告.DOC', 'a.pdf', 'a.pptx', 'a.rtf', 'a.odt']) {
      const m = describeImportUnsupported(n)
      expect(m, n).toMatch(/不支援/)
      expect(m, n).toMatch(/\.txt/)
      expect(m, n).toMatch(/貼上/)
    }
  })
  it('其他副檔名:列出支援的格式', () => {
    const m = describeImportUnsupported('clip.mp4')
    expect(m).toMatch(/\.mp4/)
    expect(m).toMatch(/\.txt/)
    expect(m).toMatch(/\.md/)
  })
})