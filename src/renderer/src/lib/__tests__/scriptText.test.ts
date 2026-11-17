import { describe, it, expect } from 'vitest'
import { cleanScriptText } from '../scriptText'
import { tokenizeForKaraoke } from '../teleprompter/modeTransforms'
import { buildImportPreview } from '../import'

describe('cleanScriptText', () => {
  it('零寬空格被移除(否則卡拉 OK 會多出一個看不見的字、兩個英文字黏在一起)', () => {
    const dirty = 'hello\u200bworld and more\u200b words'
    // 修前:tokenizer 把零寬空格當成獨立的一個「字」
    expect(tokenizeForKaraoke(dirty)).toContain('\u200b')
    const cleaned = cleanScriptText(dirty)
    expect(cleaned).toBe('helloworld and more words')
    expect(tokenizeForKaraoke(cleaned).every((t) => t.trim().length > 0 && !/\u200b/.test(t))).toBe(true)
  })
  it('不換行空格與各種 Unicode 空白一律變一般空格,但全形空格(中文縮排)保留', () => {
    expect(cleanScriptText('a\u00a0b\u2009c\u202fd')).toBe('a b c d')
    expect(cleanScriptText('\u3000\u3000首行縮排')).toBe('\u3000\u3000首行縮排')
  })
  it('U+2028 / U+2029 變成真正的換行;CRLF 與單獨 CR 正規化', () => {
    expect(cleanScriptText('一\u2028二\u2029三\r\n四\r五')).toBe('一\n二\n三\n四\n五')
  })
  it('BOM、軟連字號、方向控制字元被移除', () => {
    expect(cleanScriptText('\ufeffco\u00adop\u202ex\u202c')).toBe('coopx')
  })
  it('不動 emoji 組合用的 ZWJ,也不動一般文字與標點', () => {
    const family = '👨\u200d👩\u200d👧 大家好，Hello!'
    expect(cleanScriptText(family)).toBe(family)
  })
  it('乾淨的文字原樣回傳', () => {
    const s = '# 開場\n大家好。\n\nSecond paragraph.'
    expect(cleanScriptText(s)).toBe(s)
  })
})

describe('匯入走同一道清理', () => {
  it('txt 檔裡夾帶的零寬空格與 U+2028 在預覽文字中已被清掉', async () => {
    const bytes = new TextEncoder().encode('\ufeff第一行\u200b內容\u2028第二行 a\u00a0b')
    const p = await buildImportPreview('draft.txt', bytes)
    expect(p.text).toBe('第一行內容\n第二行 a b')
  })
})

describe('cleanScriptText 控制字元（第十二輪 P3-8）', () => {
  it('貼上／匯入也剝 C0 與雙向控制字元', () => {
    expect(cleanScriptText('a\u0007b\u202Ec\u200Bd\r\ne')).toBe('abcd\ne')
  })
})
