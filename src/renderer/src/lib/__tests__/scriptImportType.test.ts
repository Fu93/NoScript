import { describe, expect, it } from 'vitest'
import { describeImportUnsupported } from '../scriptImport'

describe('describeImportUnsupported(A4:不支援的副檔名要講清楚)', () => {
  it('.txt / .md / .markdown(任意大小寫)可匯入', () => {
    for (const n of ['a.txt', '稿.MD', 'x.Markdown', 'a.b.txt', 'a.docx', 'a.PPTX', 'a.pdf', 'a.rtf', 'a.html', 'a.srt', 'a.vtt']) expect(describeImportUnsupported(n), n).toBeNull()
  })
  it('沒有副檔名的純文字檔放行', () => {
    expect(describeImportUnsupported('README')).toBeNull()
  })
  it('舊版 Word/簡報等:說出檔名類型,並教他另存或貼上', () => {
    for (const n of ['報告.DOC', 'a.ppt', 'a.odt', 'a.xlsx']) {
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