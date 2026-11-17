import { describe, expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { decodeText, looksBinary } from '../encoding'
import { stripSubtitles } from '../subtitles'
import { htmlToText, rtfToText } from '../markup'
import { docxToText, pptxToText } from '../ooxml'
import { applySplitMode, chapterIndexAt, detectSplitMode, parseChapters, splitByBlankLines } from '../chapters'
import { buildImportPreview, describeImportFailure, formatFromName, ImportError } from '../index'
import { MAX_ZIP_ENTRIES } from '../limits'

/** 以 TextDecoder 反推出「字 → 位元組」,就能在測試裡產生真正的 Big5 / GBK 檔 */
function encoder(label: 'big5' | 'gbk'): (s: string) => Uint8Array {
  const map = new Map<string, number[]>()
  const dec = new TextDecoder(label)
  const lead0 = label === 'big5' ? 0xa1 : 0x81
  for (let a = lead0; a <= 0xfe; a++)
    for (let b = 0x40; b <= 0xfe; b++) {
      if (b === 0x7f) continue
      const ch = dec.decode(new Uint8Array([a, b]))
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, [a, b])
    }
  return (s) => {
    const out: number[] = []
    for (const ch of s) {
      if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0))
      else out.push(...(map.get(ch) ?? [0x3f]))
    }
    return new Uint8Array(out)
  }
}
/** Shift-JIS 單字元編碼:以 TextDecoder 反推 */
const sjisMap = (() => {
  const map = new Map<string, number[]>()
  const dec = new TextDecoder('shift_jis')
  for (let a = 0x81; a <= 0xfc; a++)
    for (let b = 0x40; b <= 0xfc; b++) {
      if (b === 0x7f) continue
      const ch = dec.decode(new Uint8Array([a, b]))
      if (ch.length === 1 && ch !== '\uFFFD' && !map.has(ch)) map.set(ch, [a, b])
    }
  return map
})()
function sjisBytes(ch: string): number[] {
  return ch.charCodeAt(0) < 0x80 ? [ch.charCodeAt(0)] : (sjisMap.get(ch) ?? [0x3f])
}
const SAMPLE_TW = '大家好，今天要跟各位介紹我們的新產品。這個產品可以幫助你在會議中更有自信，也可以讓整個團隊的工作變得更簡單。'
const SAMPLE_CN = '大家好，今天要跟各位介绍我们的新产品。这个产品可以帮助你在会议中更有自信，也可以让整个团队的工作变得更简单。'

describe('編碼偵測', () => {
  it('UTF-8 / BOM / UTF-16', () => {
    expect(decodeText(new TextEncoder().encode(SAMPLE_TW)).encoding).toBe('utf-8')
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('你好')])
    expect(decodeText(bom)).toEqual({ text: '你好', encoding: 'utf-8-bom' })
    const u16 = new Uint8Array([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59])
    expect(decodeText(u16)).toEqual({ text: '你好', encoding: 'utf-16le' })
  })
  it('Big5 繁體檔', () => {
    const r = decodeText(encoder('big5')(SAMPLE_TW))
    expect(r.encoding).toBe('big5')
    expect(r.text).toBe(SAMPLE_TW)
  })
  it('GBK 簡體檔', () => {
    const r = decodeText(encoder('gbk')(SAMPLE_CN))
    expect(r.encoding).toBe('gbk')
    expect(r.text).toBe(SAMPLE_CN)
  })
})

/** Windows-1252:只涵蓋測試用到的符號,其餘 ASCII 原樣 */
function cp1252(s: string): Uint8Array {
  const special: Record<string, number> = { '“': 0x93, '”': 0x94, '‘': 0x91, '’': 0x92, '—': 0x97, '–': 0x96, '€': 0x80, 'é': 0xe9, 'ü': 0xfc, 'ñ': 0xf1, '…': 0x85, '•': 0x95 }
  return new Uint8Array([...s].map((ch) => special[ch] ?? ch.charCodeAt(0)))
}
function utf16(s: string, le: boolean): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    out.push(...(le ? [c & 0xff, c >> 8] : [c >> 8, c & 0xff]))
  }
  return new Uint8Array(out)
}
const SAMPLE_EN = '“Hello”, she said — it’s the café’s ‘best’ price: €5. Piñata • naïve… the quick brown fox jumps over the lazy dog.'
const SAMPLE_JA = '皆さんこんにちは。今日はスクリーン録画のときに自然に話すためのコツをお話しします。まず原稿を用意してください。'

describe('編碼偵測(第十二輪 P2-4:cp1252／Shift-JIS／無 BOM UTF-16)', () => {
  it('Windows-1252 英文稿(彎引號、破折號、重音字)不再被判成 GBK', () => {
    const r = decodeText(cp1252(SAMPLE_EN))
    expect(r.encoding).toBe('windows-1252')
    expect(r.text).toBe(SAMPLE_EN)
  })
  it('短的 cp1252 句子也判得對', () => {
    const t = '“Hello”, she said — it’s the café’s ‘best’ price: €5.'
    expect(decodeText(cp1252(t))).toEqual({ text: t, encoding: 'windows-1252' })
  })
  it('Shift-JIS 日文稿', () => {
    const bytes = new Uint8Array([
      ...[...SAMPLE_JA].flatMap((ch) => {
        const b = sjisBytes(ch)
        return b
      })
    ])
    const r = decodeText(bytes)
    expect(r.encoding).toBe('shift-jis')
    expect(r.text).toBe(SAMPLE_JA)
  })
  it('沒有 BOM 的 UTF-16 LE／BE(中文與英文)', () => {
    expect(decodeText(utf16(SAMPLE_TW, true))).toEqual({ text: SAMPLE_TW, encoding: 'utf-16le-nobom' })
    expect(decodeText(utf16(SAMPLE_TW, false))).toEqual({ text: SAMPLE_TW, encoding: 'utf-16be-nobom' })
    expect(decodeText(utf16('Hello world, this is a plain English script.', true)).encoding).toBe('utf-16le-nobom')
    expect(decodeText(utf16('Hello world, this is a plain English script.', false)).encoding).toBe('utf-16be-nobom')
  })
  it('不能回歸:Big5／GBK 的中文(含夾英文、很短、英文為主夾幾個中文字)仍判對', () => {
    const mixedTw = 'Hello 大家好，今天要介紹 ScriptZen 這個 app，它可以 record 你的畫面。'
    expect(decodeText(encoder('big5')(mixedTw)).encoding).toBe('big5')
    const mixedCn = 'Hello 大家好，今天要介绍 ScriptZen 这个 app，它可以 record 你的画面。'
    expect(decodeText(encoder('gbk')(mixedCn)).encoding).toBe('gbk')
    const englishWithFew = 'The product is called 真詞 and it is a teleprompter for creators who record their screen every day.'
    expect(decodeText(encoder('big5')(englishWithFew)).encoding).toBe('big5')
    expect(decodeText(encoder('gbk')('你好，世界')).encoding).toBe('gbk')
    expect(decodeText(encoder('big5')('你好，世界')).encoding).toBe('big5')
  })
  it('looksBinary:NUL／大量控制字元是二進位;一般文字不是', () => {
    expect(looksBinary(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 8]))).toBe(true)
    expect(looksBinary(new Uint8Array(Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? 1 : 65))))).toBe(true)
    expect(looksBinary(new TextEncoder().encode('第一行\r\n第二行\t\n'))).toBe(false)
    expect(looksBinary(cp1252(SAMPLE_EN))).toBe(false)
  })
  it('二進位檔改名成 .txt 匯入 → 明確拒絕,不是匯入亂碼', async () => {
    const bin = new Uint8Array(400).map((_, i) => (i * 37) % 251)
    await expect(buildImportPreview('fake.txt', bin)).rejects.toThrow(/不是文字檔/)
  })
  it('依內容猜的編碼會在預覽裡提醒', async () => {
    const p = await buildImportPreview('en.txt', cp1252(SAMPLE_EN))
    expect(p.encodingText).toContain('Windows-1252')
    expect(p.warnings.join('')).toContain('已依內容判斷為')
  })
})


describe('編碼偵測(第十四輪:幾乎是 UTF-8 的檔案不能整份變亂碼)', () => {
  const zh = '各位同學大家好，今天我們要討論的主題是如何在螢幕錄影的時候保持自然流暢。首先，準備好講稿，其次，練習語速。'.repeat(20)
  it('大檔 UTF-8 中文稿只有 1 個壞位元組：仍是 UTF-8，只有那一處被替代，其餘正常', () => {
    const b = new TextEncoder().encode(zh)
    b[1000] = 0xff
    const r = decodeText(b)
    expect(r.encoding).toBe('utf-8')
    expect(r.lossy).toBeGreaterThan(0)
    expect(r.lossy).toBeLessThanOrEqual(3)
    expect(r.text.startsWith('各位同學大家好')).toBe(true)
    expect(r.text.length).toBeGreaterThan(zh.length - 5)
  })
  it('檔案尾巴被切在字中間：仍是 UTF-8', () => {
    const b = new TextEncoder().encode(zh)
    const r = decodeText(b.slice(0, b.length - 1))
    expect(r.encoding).toBe('utf-8')
    expect(r.text.startsWith('各位同學大家好')).toBe(true)
  })
  it('真正的 GBK／Big5 檔不會被這條新規則吞掉', () => {
    expect(decodeText(encoder('big5')(zh)).encoding).toBe('big5')
    expect(decodeText(encoder('gbk')(SAMPLE_CN.repeat(10))).encoding).toBe('gbk')
  })
  it('完整的 UTF-8（含 emoji、日文、韓文、簡體）沒有 lossy 標記', () => {
    for (const t of ['大家好😀今天👍分享🎉'.repeat(30), '皆さんこんにちは。今日は原稿の話をします。'.repeat(20), '안녕하세요 여러분 오늘은 대본 이야기를 합니다 '.repeat(20)]) {
      const r = decodeText(new TextEncoder().encode(t))
      expect(r.encoding).toBe('utf-8')
      expect(r.lossy).toBeUndefined()
    }
  })
})

describe('字幕去時間碼', () => {
  it('srt', () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,000\n大家好\n\n2\n00:00:03,500 --> 00:00:05,000\n<i>歡迎</i>收看\n第二行\n'
    expect(stripSubtitles(srt)).toBe('大家好\n歡迎收看\n第二行')
  })
  it('srt(ass 殘留):整個覆寫區塊剝掉,不只 {\\an8}', () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,000\n{\\pos(192,10)}{\\i1}大家好{\\i0}\n'
    expect(stripSubtitles(srt)).toBe('大家好')
  })
  it('vtt(含 WEBVTT 標頭、NOTE、cue 識別碼、樣式標籤)', () => {
    const vtt = 'WEBVTT\n\nNOTE 這是註解\n還是註解\n\nintro\n00:01.000 --> 00:03.000 align:start\n<c.yellow>大家好</c>\n\n00:00:04.000 --> 00:00:06.000\n<00:00:04.500>第二句\n'
    expect(stripSubtitles(vtt)).toBe('大家好\n第二句')
  })
})

describe('html / rtf', () => {
  it('html:標題成 # 章節、去 script/style、解實體', () => {
    const t = htmlToText('<html><head><title>x</title><style>p{}</style></head><body><h1>開場</h1><p>你好&amp;歡迎&#33;</p><script>alert(1)</script><h2>第二部分</h2><p>內容<br>換行</p></body></html>')
    expect(t).toBe('# 開場\n\n你好&歡迎!\n\n# 第二部分\n\n內容\n換行')
  })
  it('漏寫 </head> 時不把整份內文刪光(head 在 <body> 隱式結束)', () => {
    const t = htmlToText('<html><head><title>標題</title><meta charset="utf-8"><body><p>內文第一段</p><p>第二段</p></body></html>')
    expect(t).toContain('內文第一段')
    expect(t).toContain('第二段')
    expect(t).not.toContain('標題')
  })
  it('漏寫 </head> 也沒有 <body> 時仍保留內文', () => {
    const t = htmlToText('<head><meta charset="utf-8"><p>只有段落</p>')
    expect(t).toContain('只有段落')
  })
  it('html:未閉合的 <script> 截到檔尾,不把 JS 原文當內容(瀏覽器同語意)', () => {
    const t = htmlToText('<p>開場</p><script>alert(1)\nfetch("/api")\n</p>這段不該出現')
    expect(t).toBe('開場')
  })
  it('rtf:段落、Unicode 與 Big5 位元組', () => {
    const rtf = '{\\rtf1\\ansi\\ansicpg950{\\fonttbl{\\f0 Arial;}}\\f0 Hello\\par \\u20320?\\u22909?\\par \\\'a7\\\'41\\\'a6\\\'6e}'
    expect(rtfToText(rtf)).toBe('Hello\n你好\n你好')
  })
})

function makeDocx(body: string): Uint8Array {
  return zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`) })
}

describe('docx / pptx', () => {
  it('docx:標題樣式變 # 章節,一般段落保留,實體解碼', () => {
    const d = makeDocx(
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t xml:space="preserve">大家好 &amp; 歡迎</w:t></w:r><w:r><w:tab/><w:t>你</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>小節</w:t></w:r></w:p>'
    )
    expect(docxToText(d)).toBe('# 第一章\n大家好 & 歡迎\t你\n## 小節')
  })
  it('pptx:每張投影片一章;有備忘稿用備忘稿,沒有用投影片文字;頁碼欄位不入稿', () => {
    const slide = (n: string[]): string =>
      `<p:sld>${n.map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join('')}</p:sld>`
    const notes = (t: string): string =>
      `<p:notes><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld></a:p></p:sp><p:sp><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sp></p:notes>`
    const z = zipSync({
      'ppt/slides/slide2.xml': strToU8(slide(['市場分析', '要點 A'])),
      'ppt/slides/slide1.xml': strToU8(slide(['開場', '副標'])),
      'ppt/notesSlides/notesSlide1.xml': strToU8(notes('這是第一張的講稿'))
    })
    const r = pptxToText(z)
    expect(r.slides).toBe(2)
    expect(r.slidesWithNotes).toBe(1)
    expect(r.text).toBe('# 開場\n這是第一張的講稿\n\n# 市場分析\n要點 A')
  })
  it('pptx:展示順序跟 sldIdLst,不跟檔名序(中間插頁 → 新檔名取空號但插在前)', () => {
    const slide = (t: string): string => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`
    const z = zipSync({
      'ppt/slides/slide1.xml': strToU8(slide('第一張')),
      'ppt/slides/slide2.xml': strToU8(slide('第二張')),
      // slide3 是後來插到第 2 順位的頁:檔名取下一個空號,展示順序卻在中間
      'ppt/slides/slide3.xml': strToU8(slide('插在中間的新頁')),
      'ppt/presentation.xml': strToU8(
        '<p:presentation><p:sldIdLst>' +
          '<p:sldId id="256" r:id="rId1"/><p:sldId id="258" r:id="rId3"/><p:sldId id="257" r:id="rId2"/>' +
          '</p:sldIdLst></p:presentation>'
      ),
      'ppt/_rels/presentation.xml.rels': strToU8(
        '<Relationships>' +
          '<Relationship Id="rId1" Target="slides/slide1.xml"/>' +
          '<Relationship Id="rId2" Target="slides/slide2.xml"/>' +
          '<Relationship Id="rId3" Target="slides/slide3.xml"/>' +
          '</Relationships>'
      )
    })
    expect(pptxToText(z).text).toBe('# 第一張\n\n# 插在中間的新頁\n\n# 第二張')
  })
  it('pptx:備忘稿由 slide 自己的 rels 配對,不跟檔名數字;缺 rels 時退回檔名配對', () => {
    const slide = (t: string): string => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`
    const notes = (t: string): string => `<p:notes><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:notes>`
    const z = zipSync({
      'ppt/slides/slide1.xml': strToU8(slide('第一張')),
      'ppt/notesSlides/notesSlide1.xml': strToU8(notes('檔名配對會拿錯的這份')),
      'ppt/notesSlides/notesSlide2.xml': strToU8(notes('第一張真正的講稿')),
      'ppt/slides/_rels/slide1.xml.rels': strToU8(
        '<Relationships>' +
          '<Relationship Id="rId1" Target="../notesSlides/notesSlide2.xml"/>' +
          '</Relationships>'
      )
    })
    expect(pptxToText(z).text).toBe('# 第一張\n第一張真正的講稿')
  })
  it('壞掉的 zip → corrupt', () => {
    expect(() => docxToText(new Uint8Array([1, 2, 3, 4, 5]))).toThrowError(ImportError)
  })
  it('zip 炸彈:單項解壓後超過 20MB 被擋(宣告大小,不真的解壓)', () => {
    const big = new Uint8Array(30 * 1024 * 1024)
    const z = zipSync({ 'word/document.xml': big }, { level: 9 })
    expect(z.length).toBeLessThan(200_000)
    try {
      docxToText(z)
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(ImportError)
      expect((e as ImportError).code).toBe('zip-bomb')
    }
  })
  it('zip 炸彈:塞一堆不需要的巨大項目也算進總量', () => {
    const files: Record<string, Uint8Array> = { 'word/document.xml': strToU8('<w:p><w:r><w:t>x</w:t></w:r></w:p>') }
    for (let i = 0; i < 4; i++) files[`media/b${i}.bin`] = new Uint8Array(19 * 1024 * 1024)
    const z = zipSync(files, { level: 9 })
    expect(() => docxToText(z)).toThrowError(/壓縮結構異常/)
  })
  it(`zip 項目數超過 ${MAX_ZIP_ENTRIES} 被擋`, () => {
    const files: Record<string, Uint8Array> = { 'word/document.xml': strToU8('<w:p/>') }
    for (let i = 0; i <= MAX_ZIP_ENTRIES; i++) files[`f/${i}`] = new Uint8Array(1)
    expect(() => docxToText(zipSync(files))).toThrowError(ImportError)
  })
})

describe('章節', () => {
  const md = '前言\n\n# 開場\n內容一\n## 重點\n內容二\n#沒有空白不算\n# 結尾\n再見'
  it('parseChapters 只認 # 到 ### 且標題後要有空白', () => {
    const c = parseChapters(md)
    expect(c.map((x) => x.title)).toEqual(['開場', '重點', '結尾'])
    expect(md.slice(c[0].offset, c[0].offset + 4)).toBe('# 開場')
  })
  it('chapterIndexAt', () => {
    const c = parseChapters(md)
    expect(chapterIndexAt(c, 0)).toBe(-1)
    expect(chapterIndexAt(c, c[1].offset + 2)).toBe(1)
    expect(chapterIndexAt(c, 9999)).toBe(2)
  })
  it('依空行切章:每塊前面加 # 第 N 段;只有一塊不動;已有標題不動', () => {
    expect(splitByBlankLines('甲\n\n\n乙\n丙\n\n丁')).toBe('# 第 1 段\n甲\n\n# 第 2 段\n乙\n丙\n\n# 第 3 段\n丁')
    expect(splitByBlankLines('只有一塊\n沒有空行')).toBe('只有一塊\n沒有空行')
    expect(applySplitMode(md, 'blank-lines')).toBe(md)
    expect(detectSplitMode(md)).toBe('headings')
    expect(detectSplitMode('沒有標題')).toBe('none')
  })
})

describe('buildImportPreview', () => {
  it('副檔名對應', () => {
    expect(formatFromName('a.DOCX')).toBe('docx')
    expect(formatFromName('a.htm')).toBe('html')
    expect(formatFromName('a.exe')).toBeNull()
  })
  it('srt 預覽:去時間碼、無警告;Big5 txt 有編碼警告', async () => {
    const srt = await buildImportPreview('a.srt', new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\n你好\n'))
    expect(srt.text).toBe('你好')
    expect(srt.warnings).toEqual([])
    const big5 = await buildImportPreview('b.txt', encoder('big5')(SAMPLE_TW))
    expect(big5.encoding).toBe('big5')
    expect(big5.warnings[0]).toMatch(/Big5/)
  })
  it('空內容 / 過大 / 非 PDF', async () => {
    await expect(buildImportPreview('a.txt', new TextEncoder().encode('  \n '))).rejects.toMatchObject({ code: 'empty' })
    await expect(buildImportPreview('a.txt', new Uint8Array(3 * 1024 * 1024))).rejects.toMatchObject({ code: 'too-large' })
    await expect(buildImportPreview('a.pdf', new Uint8Array(30 * 1024 * 1024))).rejects.toMatchObject({ code: 'too-large' })
    await expect(buildImportPreview('a.pdf', new TextEncoder().encode('not a pdf at all'))).rejects.toMatchObject({ code: 'corrupt' })
    await expect(buildImportPreview('a.exe', new Uint8Array(4))).rejects.toMatchObject({ code: 'unsupported' })
  })
})
describe('匯入失敗的文案(第十一輪實走:PDF 冒出英文、半形冒號,docx 與 PDF 說法不一致)', () => {
  const noEnglishInternals = (msg: string): void => {
    expect(msg).not.toMatch(/invalid|structure|zip data/i)
    expect(msg).not.toMatch(/[\u4e00-\u9fff][:,;]/) // 中文後面不接半形標點
  }

  it('損毀的 docx:講人話、給下一步,不漏內部英文', async () => {
    const err = await buildImportPreview('壞檔.docx', strToU8('PK\u0003\u0004 garbage')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ImportError)
    expect((err as ImportError).code).toBe('corrupt')
    const msg = (err as ImportError).message
    expect(msg).toContain('已損毀')
    expect(msg).toContain('複製貼上')
    noEnglishInternals(msg)
  })

  it('副檔名是 .pdf 但不是 PDF:同一套說法(損毀/改副檔名 + 重新匯出或貼上)', async () => {
    const err = await buildImportPreview('報告.pdf', strToU8('hello, not a pdf')).catch((e: unknown) => e)
    expect((err as ImportError).code).toBe('corrupt')
    const msg = (err as ImportError).message
    expect(msg).toContain('改了副檔名')
    expect(msg).toContain('複製貼上')
    noEnglishInternals(msg)
  })

  it('空白檔:說明是空的', async () => {
    const err = await buildImportPreview('空.txt', strToU8('  \n\n \t ')).catch((e: unknown) => e)
    expect((err as ImportError).code).toBe('empty')
    expect((err as ImportError).message).toContain('空白檔')
  })

  it('toast 一律點名是哪個檔案,用全形冒號', () => {
    expect(describeImportFailure('a.docx', new ImportError('corrupt', '檔案已損毀。'))).toBe('無法匯入「a.docx」：檔案已損毀。')
  })

  it('讀檔本身失敗(非 ImportError):通用下一步,原始訊息放全形括號', () => {
    const msg = describeImportFailure('鎖住.txt', new Error('NotReadableError'))
    expect(msg.startsWith('無法匯入「鎖住.txt」：')).toBe(true)
    expect(msg).toContain('正被其他程式開啟')
    expect(msg.endsWith('（NotReadableError）')).toBe(true)
  })
})
