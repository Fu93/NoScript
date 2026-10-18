/**
 * limits.ts — 講稿匯入的硬性上限(惡意檔 / 誤選大檔防線)。
 * 一律在「解壓或解析之前」就用宣告的大小擋掉;解析途中再用實際累積量二次擋。
 */
/** 純文字類(txt/md/srt/vtt/rtf/html)原始檔上限,沿用既有講稿上限 2MB */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024
/** 容器類(docx/pptx/pdf)原始檔上限 */
export const MAX_CONTAINER_BYTES = 25 * 1024 * 1024
/** zip 內:項目數、單一項目解壓後、全部解壓後的上限(防 zip 炸彈) */
export const MAX_ZIP_ENTRIES = 2000
export const MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024
export const MAX_ZIP_TOTAL_BYTES = 60 * 1024 * 1024
/** 單項壓縮比上限(解壓後 / 壓縮後) */
export const MAX_ZIP_RATIO = 200
/** PDF 頁數上限 */
export const MAX_PDF_PAGES = 400
/** 解析出來的文字上限(超過就截斷並警告) */
export const MAX_EXTRACTED_CHARS = 1_000_000

export class ImportError extends Error {
  constructor(
    public code:
      | 'too-large'
      | 'zip-bomb'
      | 'corrupt'
      | 'unsupported'
      | 'empty'
      | 'encrypted'
      | 'too-many-pages',
    message: string
  ) {
    super(message)
    this.name = 'ImportError'
  }
}