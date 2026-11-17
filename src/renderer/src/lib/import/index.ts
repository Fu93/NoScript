/**
 * import/index.ts — 講稿檔案 → 預覽結果(格式、編碼、章節、警告)。
 * 這裡不碰 DOM、不寫資料庫;呼叫端(Scripts 頁的預覽對話框)決定要不要採用。
 */
import { decodeText, encodingLabel, isGuessedEncoding, looksBinary, type DetectedEncoding } from './encoding'
import { cleanScriptText } from '../scriptText'
import { stripSubtitles } from './subtitles'
import { htmlToText, markdownToText, rtfToText } from './markup'
import { docxToText, pptxToText } from './ooxml'
import { pdfToText } from './pdf'
import { parseChapters, type Chapter } from './chapters'
import { ImportError, MAX_CONTAINER_BYTES, MAX_EXTRACTED_CHARS, MAX_TEXT_BYTES } from './limits'

export type ImportFormat = 'txt' | 'md' | 'srt' | 'vtt' | 'docx' | 'pptx' | 'pdf' | 'rtf' | 'html'

const EXT_FORMAT: Record<string, ImportFormat> = {
  '.txt': 'txt', '.md': 'md', '.markdown': 'md', '.srt': 'srt', '.vtt': 'vtt', '.docx': 'docx',
  '.pptx': 'pptx', '.pdf': 'pdf', '.rtf': 'rtf', '.html': 'html', '.htm': 'html'
}

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  txt: '純文字', md: 'Markdown', srt: 'SRT 字幕', vtt: 'WebVTT 字幕', docx: 'Word 文件',
  pptx: 'PowerPoint 簡報', pdf: 'PDF（文字層）', rtf: 'RTF 文件', html: 'HTML 網頁'
}

export function formatFromName(name: string): ImportFormat | null {
  const m = /\.[^./\\]+$/.exec(name)
  if (!m) return 'txt'
  return EXT_FORMAT[m[0].toLowerCase()] ?? null
}

/** UI 的讀檔前檢查與解析入口共用同一份格式上限。 */
export function maxImportBytesForName(name: string): number {
  const format = formatFromName(name)
  return format === 'docx' || format === 'pptx' || format === 'pdf' ? MAX_CONTAINER_BYTES : MAX_TEXT_BYTES
}

export interface ImportPreview {
  format: ImportFormat
  /** 文字類才有;docx/pptx/pdf 一律 UTF-8 內部編碼,不顯示 */
  encoding: DetectedEncoding | null
  encodingText: string | null
  text: string
  chapters: Chapter[]
  warnings: string[]
}

function clamp(text: string, warnings: string[]): string {
  if (text.length <= MAX_EXTRACTED_CHARS) return text
  warnings.push(`內容超過 ${MAX_EXTRACTED_CHARS.toLocaleString()} 字，已截斷。`)
  return text.slice(0, MAX_EXTRACTED_CHARS)
}

export async function buildImportPreview(name: string, bytes: Uint8Array): Promise<ImportPreview> {
  const format = formatFromName(name)
  if (!format) throw new ImportError('unsupported', `不支援這種檔案：${name}`)
  const warnings: string[] = []
  const container = format === 'docx' || format === 'pptx' || format === 'pdf'
  if (bytes.length > maxImportBytesForName(name))
    throw new ImportError('too-large', `檔案過大（${(bytes.length / 1048576).toFixed(1)} MB），超過 ${format} 的匯入上限。`)
  let text = ''
  let encoding: DetectedEncoding | null = null
  if (container) {
    if (format === 'docx') text = docxToText(bytes)
    else if (format === 'pptx') {
      const r = pptxToText(bytes)
      text = r.text
      warnings.push(
        r.slidesWithNotes > 0
          ? `共 ${r.slides} 張投影片，其中 ${r.slidesWithNotes} 張有備忘稿——有備忘稿的投影片使用備忘稿，其餘使用投影片文字。`
          : `共 ${r.slides} 張投影片，都沒有備忘稿，使用投影片上的文字。`
      )
    } else {
      const r = await pdfToText(bytes)
      text = r.text
      if (r.truncated) warnings.push('PDF 內容過長，已截斷。')
      if (!text.trim()) throw new ImportError('empty', '這份 PDF 沒有文字層（可能是掃描檔）。目前不支援 OCR，請用其他工具轉成文字後再匯入。')
    }
  } else {
    const dec = decodeText(bytes)
    encoding = dec.encoding
    text = dec.text
    if (!encoding.startsWith('utf-16') && looksBinary(bytes))
      throw new ImportError('corrupt', '這個檔案看起來不是文字檔（裡面有大量無法顯示的控制字元），可能是 Word、PDF 或圖片被改了副檔名。請用原本的程式開啟，另存成 .txt、.docx 或 .pdf 後再匯入。')
    if (format === 'srt' || format === 'vtt') text = stripSubtitles(text)
    else if (format === 'md') text = markdownToText(text)
    else if (format === 'html') text = htmlToText(text)
    else if (format === 'rtf') text = rtfToText(text)
    if (dec.lossy) warnings.push(`檔案裡有 ${dec.lossy} 處讀不出來的字元（可能是複製時被截斷），已用「\uFFFD」代替；其餘內容照 UTF-8 讀入，請匯入後檢查一下。`)
    if (isGuessedEncoding(encoding) && encoding) warnings.push(`這個檔案不是 UTF-8，已依內容判斷為 ${encodingLabel(encoding)}。如果有亂碼，請在原程式另存成 UTF-8。`)
  }
  text = clamp(cleanScriptText(text).split(String.fromCharCode(0)).join(''), warnings)
  if (!text.trim()) throw new ImportError('empty', '檔案裡沒有可用的文字（可能是空白檔，或只有空格與換行）。')
  return {
    format,
    encoding,
    encodingText: encoding ? encodingLabel(encoding) : null,
    text,
    chapters: parseChapters(text),
    warnings
  }
}

/**
 * 匯入失敗的 toast 文案:一律點名是哪個檔案(拖了好幾個檔、或從下載資料夾選錯檔時,
 * 光說「無法讀取」不知道是哪一個),後面接 ImportError 已寫好的原因與下一步。
 * 非 ImportError(讀檔本身失敗,例如檔案被其他程式鎖住)給通用的下一步,原始訊息放括號。
 */
export function describeImportFailure(name: string, err: unknown): string {
  const head = `無法匯入「${name}」：`
  if (err instanceof ImportError) return head + err.message
  const raw = err instanceof Error ? err.message : String(err)
  return `${head}檔案可能已損壞、正被其他程式開啟，或格式不完整——關掉其他程式，或另存成 .txt／.docx 再試一次。${raw ? `（${raw}）` : ''}`
}

export { ImportError } from './limits'
