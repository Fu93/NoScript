/**
 * ooxml.ts — .docx / .pptx 文字抽取(fflate 解壓 + 手寫 XML 掃描,不依賴 DOM)。
 *
 * 安全:先看 zip 中央目錄宣告的大小(項目數、單項、總量、壓縮比)再決定要不要解壓,
 * 而且只解壓需要的那幾個 xml,圖片/影片/內嵌物件一律不碰。
 */
import { unzipSync, type UnzipFileInfo } from 'fflate'
import {
  ImportError,
  MAX_CONTAINER_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_ENTRY_BYTES,
  MAX_ZIP_RATIO,
  MAX_ZIP_TOTAL_BYTES
} from './limits'

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h: string) => {
      const c = parseInt(h, 16)
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m
    })
    .replace(/&#(\d+);/g, (m, d: string) => {
      const c = parseInt(d, 10)
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 只解壓符合 wanted 的項目,並先用宣告大小做炸彈檢查 */
export function safeUnzip(data: Uint8Array, wanted: (name: string) => boolean): Record<string, Uint8Array> {
  if (data.length > MAX_CONTAINER_BYTES) throw new ImportError('too-large', '檔案超過匯入上限')
  let entries = 0
  let total = 0
  let bomb = false
  const filter = (f: UnzipFileInfo): boolean => {
    entries++
    if (entries > MAX_ZIP_ENTRIES) {
      bomb = true
      return false
    }
    // 不論要不要解壓,宣告的原始大小都要算進總量:攻擊者可以塞一堆「不需要」的巨大項目
    total += f.originalSize
    if (f.originalSize > MAX_ZIP_ENTRY_BYTES || total > MAX_ZIP_TOTAL_BYTES) {
      bomb = true
      return false
    }
    if (f.size > 0 && f.originalSize / f.size > MAX_ZIP_RATIO && f.originalSize > 1024 * 1024) {
      bomb = true
      return false
    }
    return wanted(f.name)
  }
  let out: Record<string, Uint8Array>
  try {
    out = unzipSync(data, { filter })
  } catch (e) {
    if (bomb) throw new ImportError('zip-bomb', '這個檔案的壓縮結構異常(解壓後大得不合理),已拒絕匯入。')
    throw new ImportError('corrupt', `無法讀取檔案內容(可能已損毀或不是正確的格式):${(e as Error).message}`)
  }
  if (bomb) throw new ImportError('zip-bomb', '這個檔案的壓縮結構異常(解壓後大得不合理),已拒絕匯入。')
  for (const [k, v] of Object.entries(out)) {
    if (v.length > MAX_ZIP_ENTRY_BYTES) throw new ImportError('zip-bomb', `內部項目 ${k} 解壓後過大,已拒絕匯入。`)
  }
  return out
}

const td = new TextDecoder('utf-8')

/** 取一個 <w:p>/<a:p> 段落裡的文字 */
function paragraphText(p: string, tag: 't', ns: 'w' | 'a'): string {
  let s = ''
  const re = new RegExp(`<${ns}:${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${ns}:${tag}>|<${ns}:tab\\s*/>|<${ns}:br\\s*/>`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(p))) {
    if (m[1] !== undefined) s += decodeXml(m[1])
    else if (m[0].includes(':tab')) s += '\t'
    else s += '\n'
  }
  return s
}

export function docxToText(data: Uint8Array): string {
  const files = safeUnzip(data, (n) => n === 'word/document.xml')
  const doc = files['word/document.xml']
  if (!doc) throw new ImportError('corrupt', '這不是有效的 .docx(找不到 word/document.xml)。')
  const xml = td.decode(doc)
  const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []
  const lines: string[] = []
  for (const p of paras) {
    const t = paragraphText(p, 't', 'w').trim()
    if (!t) {
      lines.push('')
      continue
    }
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(p)?.[1] ?? ''
    const lvl = /^(?:Heading|標題|标题)\s*([1-3])$/i.exec(style)
    if (lvl) lines.push(`${'#'.repeat(Number(lvl[1]))} ${t.replace(/\n/g, ' ')}`)
    else if (/^Title$/i.test(style)) lines.push(`# ${t.replace(/\n/g, ' ')}`)
    else lines.push(t)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export interface PptxResult {
  text: string
  slides: number
  slidesWithNotes: number
}

export function pptxToText(data: Uint8Array): PptxResult {
  const files = safeUnzip(data, (n) => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n))
  const num = (n: string): number => parseInt(/(\d+)\.xml$/.exec(n)?.[1] ?? '0', 10)
  const slideNames = Object.keys(files)
    .filter((n) => n.startsWith('ppt/slides/'))
    .sort((a, b) => num(a) - num(b))
  if (slideNames.length === 0) throw new ImportError('corrupt', '這不是有效的 .pptx(找不到任何投影片)。')
  const paraLines = (xml: string, dropPlaceholders: boolean): string[] => {
    let x = xml.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, '') // 頁碼/日期欄位
    if (dropPlaceholders) x = x.replace(/<p:sp>(?:(?!<\/p:sp>)[\s\S])*?<p:ph\s+type="(?:sldNum|hdr|ftr|dt|sldImg)"[\s\S]*?<\/p:sp>/g, '')
    const ps = x.match(/<a:p[ >][\s\S]*?<\/a:p>/g) ?? []
    return ps.map((p) => paragraphText(p, 't', 'a').replace(/\n/g, ' ').trim()).filter(Boolean)
  }
  const blocks: string[] = []
  let withNotes = 0
  slideNames.forEach((name, idx) => {
    const n = num(name)
    const slide = paraLines(td.decode(files[name]), false)
    const noteFile = files[`ppt/notesSlides/notesSlide${n}.xml`]
    const notes = noteFile ? paraLines(td.decode(noteFile), true) : []
    const title = slide[0] ?? `投影片 ${idx + 1}`
    const body = notes.length > 0 ? notes : slide.slice(1)
    if (notes.length > 0) withNotes++
    blocks.push([`# ${title}`, ...body].join('\n'))
  })
  return { text: blocks.join('\n\n'), slides: slideNames.length, slidesWithNotes: withNotes }
}