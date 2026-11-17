import { describe, expect, it } from 'vitest'
import { markdownToText } from '../markup'
import { buildImportPreview } from '../index'

describe('markdownToText（第十二輪 P3-7）', () => {
  it('強調、連結、圖片、行內程式碼只留文字', () => {
    expect(markdownToText('這是**粗體**和*斜體*還有_底線斜體_與~~刪除~~。')).toBe('這是粗體和斜體還有底線斜體與刪除。')
    expect(markdownToText('看[官網](https://example.com/a_b)與![圖](x.png)還有<https://x.io>')).toBe('看官網與圖還有https://x.io')
    expect(markdownToText('用 `npm run build` 與 ``a`b``')).toBe('用 npm run build 與 a`b')
    expect(markdownToText('[文字][ref]\n\n[ref]: https://example.com')).toBe('文字\n')
  })
  it('標題保留 # 前綴（章節切分要用），尾端 # 與行內語法去掉', () => {
    expect(markdownToText('# 第一章 **開場** ##\n## [小節](u)')).toBe('# 第一章 開場\n## 小節')
  })
  it('Setext 標題轉成 # / ##；單獨的 --- *** ___ 是分隔線被拿掉', () => {
    expect(markdownToText('第一章\n======\n內文\n\n第二節\n------\n內文二')).toBe('# 第一章\n內文\n\n## 第二節\n內文二')
    expect(markdownToText('甲\n\n---\n\n乙\n\n***\n\n丙\n\n___')).toBe('甲\n\n\n乙\n\n\n丙\n')
  })
  it('引言前綴與圍欄行拿掉，圍欄裡的文字原樣保留且不處理強調', () => {
    expect(markdownToText('> 引言一\n> > 巢狀')).toBe('引言一\n巢狀')
    expect(markdownToText('前\n```js\nconst a = **b**\n```\n後')).toBe('前\nconst a = **b**\n後')
    expect(markdownToText('~~~\nx_y_z\n~~~')).toBe('x_y_z')
  })
  it('YAML front matter 拿掉；清單符號與表格照舊', () => {
    expect(markdownToText('---\ntitle: 內部\ntags: [a]\n---\n正文')).toBe('正文')
    expect(markdownToText('- 一\n* 二\n+ 三\n| a | b |')).toBe('- 一\n* 二\n+ 三\n| a | b |')
  })
  it('不誤傷：單字內底線、乘號、跳脫、未成對的星號', () => {
    expect(markdownToText('snake_case_name 與 2*3*4')).toBe('snake_case_name 與 2*3*4')
    expect(markdownToText('\\*不是斜體\\* 與 5 * 3')).toBe('*不是斜體* 與 5 * 3')
    expect(markdownToText('孤單的 ** 與 __')).toBe('孤單的 ** 與 __')
  })
})

describe('.md 匯入（端到端）', () => {
  it('預覽文字沒有星號、方括號、反引號、圍欄，標題仍切出章節', async () => {
    const md = '# 開場\n\n大家好，**歡迎**來到 _今天_ 的分享，詳見[文件](https://x.io)。\n\n```\ncode\n```\n\n## 結尾\n\n> 謝謝 `大家`\n'
    const p = await buildImportPreview('talk.md', new TextEncoder().encode(md))
    expect(p.text).not.toMatch(/[*`]|\]\(|```|^>/m)
    expect(p.text).toContain('大家好，歡迎來到 今天 的分享，詳見文件。')
    expect(p.chapters.map((c) => c.title)).toEqual(['開場', '結尾'])
  })
  it('.txt 內容不被當 Markdown 處理（星號照舊）', async () => {
    const p = await buildImportPreview('a.txt', new TextEncoder().encode('這是 **粗體** 的字面'))
    expect(p.text).toContain('**粗體**')
  })
})
