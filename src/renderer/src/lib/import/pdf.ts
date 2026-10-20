/**
 * pdf.ts — PDF 文字層抽取(pdfjs-dist,Apache-2.0)。
 * 只讀文字層,不做 OCR:掃描檔(沒有文字層)會明確告知。
 * 上限:檔案 25MB、400 頁、抽出文字 1,000,000 字;加密檔回 encrypted。
 */
import { ImportError, MAX_CONTAINER_BYTES, MAX_EXTRACTED_CHARS, MAX_PDF_PAGES } from './limits'

export interface PdfResult {
  text: string
  pages: number
  truncated: boolean
}

export async function pdfToText(data: Uint8Array): Promise<PdfResult> {
  if (data.length > MAX_CONTAINER_BYTES) throw new ImportError('too-large', 'PDF 超過匯入上限')
  if (!(data.length >= 5 && String.fromCharCode(...data.subarray(0, 5)) === '%PDF-'))
    throw new ImportError('corrupt', '這不是有效的 PDF。')
  const pdfjs = await import('pdfjs-dist')
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const task = pdfjs.getDocument({
    data: data.slice(),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false
  })
  let doc
  try {
    doc = await task.promise
  } catch (e) {
    const name = (e as { name?: string }).name
    if (name === 'PasswordException') throw new ImportError('encrypted', '這份 PDF 有密碼保護，無法讀取。請先解除保護後再匯入。')
    throw new ImportError('corrupt', `無法讀取 PDF:${(e as Error).message}`)
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES)
      throw new ImportError('too-many-pages', `這份 PDF 有 ${doc.numPages} 頁，超過上限 ${MAX_PDF_PAGES} 頁。講稿通常不需要這麼長，請拆分後再匯入。`)
    let out = ''
    let truncated = false
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      let line = ''
      for (const it of content.items) {
        if (!('str' in it)) continue
        line += it.str
        if (it.hasEOL) line += '\n'
      }
      out += line.trim() + '\n\n'
      page.cleanup()
      if (out.length > MAX_EXTRACTED_CHARS) {
        out = out.slice(0, MAX_EXTRACTED_CHARS)
        truncated = true
        break
      }
    }
    return { text: out.replace(/\n{3,}/g, '\n\n').trim(), pages: doc.numPages, truncated }
  } finally {
    void task.destroy()
  }
}