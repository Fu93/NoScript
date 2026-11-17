/**
 * pdf.ts — PDF 文字層抽取(pdfjs-dist,Apache-2.0)。
 * 只讀文字層,不做 OCR:掃描檔(沒有文字層)會明確告知。
 * 上限:檔案 25MB、400 頁、抽出文字 1,000,000 字;加密檔回 encrypted。
 */
import { assemblePdfText, type PdfPageText } from './pdfLayout'
import { ImportError, MAX_CONTAINER_BYTES, MAX_EXTRACTED_CHARS, MAX_PDF_PAGES } from './limits'

/** PDF 讀不出來時的下一步(兩種 corrupt 共用) */
const PDF_FIX = '請用原程式重新匯出 PDF，或直接把文字複製貼上。'

export interface PdfResult {
  text: string
  pages: number
  truncated: boolean
}

export async function pdfToText(data: Uint8Array): Promise<PdfResult> {
  if (data.length > MAX_CONTAINER_BYTES) throw new ImportError('too-large', 'PDF 超過匯入上限')
  if (!(data.length >= 5 && String.fromCharCode(...data.subarray(0, 5)) === '%PDF-'))
    throw new ImportError('corrupt', `這不是有效的 PDF（可能只是改了副檔名）。${PDF_FIX}`)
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
    // pdfjs 的原始訊息是英文內部字串(「Invalid PDF structure.」),對使用者沒有資訊量;
    // 留在 console 給回報問題時用,畫面上講人話與下一步。
    console.warn('[import] pdfjs getDocument failed:', (e as Error).message)
    throw new ImportError('corrupt', `這份 PDF 已損毀或格式不完整，讀不出內容。${PDF_FIX}`)
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES)
      throw new ImportError('too-many-pages', `這份 PDF 有 ${doc.numPages} 頁，超過上限 ${MAX_PDF_PAGES} 頁。講稿通常不需要這麼長，請拆分後再匯入。`)
    const pages: PdfPageText[] = []
    let total = 0
    let truncated = false
    for (let i = 1; i <= doc.numPages; i++) {
      // 單頁即時檢查,不等整頁累加完:getTextContent() 會把整頁的文字項一次性
      // 建進記憶體,pdfjs worker 端的 inflate 對惡意/損毀檔沒有等價於 zip 炸彈
      // 四重檢查的防線(見 ooxml.ts)—— 上限檢查每多晚一行,就多餵它一行。
      // (worker 端單頁內部的膨脹仍無法完全約束,這裡收的是「我們這一側」的界。)
      if (total > MAX_EXTRACTED_CHARS) {
        truncated = true
        break
      }
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const items: PdfPageText['items'] = []
      for (const it of content.items) {
        if (!('str' in it)) continue
        total += it.str.length
        const t = it.transform as number[]
        items.push({
          str: it.str,
          x: t[4],
          y: t[5],
          height: it.height,
          width: it.width,
          upright: Math.abs(t[1]) < 0.01 && Math.abs(t[2]) < 0.01,
          hasEOL: it.hasEOL
        })
      }
      pages.push({ height: page.view[3] - page.view[1], items })
      page.cleanup()
    }
    // 版面整理(行內依 x 排序、濾掉重複的頁首／頁尾與頁碼)見 pdfLayout.ts
    let out = assemblePdfText(pages)
    if (out.length > MAX_EXTRACTED_CHARS) {
      out = out.slice(0, MAX_EXTRACTED_CHARS)
      truncated = true
    }
    return { text: out.replace(/\n{3,}/g, '\n\n').trim(), pages: doc.numPages, truncated }
  } finally {
    void task.destroy()
  }
}