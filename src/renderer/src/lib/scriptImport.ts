/**
 * scriptImport.ts — 匯入講稿檔案時的「這是合理的講稿嗎」判斷。
 *
 * ── 為什麼需要 ──
 *   講稿匯入原本是 `await file.text()` 然後整份塞進 draft:沒有任何大小上限。
 *   檔案選擇框什麼都收,於是選到一個 800MB 的影片、整包 node_modules,或一份
 *   客戶資料備份時,renderer 會把它整份讀成字串 —— 主執行緒卡住、記憶體被吃掉,
 *   而畫面上唯一能看到的反應是「匯入中」然後整個 App 沒反應。使用者不會知道
 *   自己選錯了檔案,只會知道這個提詞機很脆弱。
 *
 * ── 上限為什麼是 2MB ──
 *   這是**文字稿**的上限,不是任何檔案的上限。2MB 的中文約 60–70 萬字,是一場
 *   四小時的逐字稿再乘兩倍 —— 超過這個量級的東西已經不是一份講稿,使用者多半
 *   是選錯檔案(備份檔、影音、資料庫 dump)。
 *
 *   刻意**不**把這個上限套到備份匯入上:備份本來就會隨使用者的資料量長大,
 *   幾十 MB 很正常,拿講稿的上限去擋它會擋掉真正的備份。兩個入口的合理上限不同,
 *   把它們混成一個共用常數只會讓其中一個錯。
 */
import { maxImportBytesForName } from './import'
import { MAX_TEXT_BYTES } from './import/limits'

export const MAX_SCRIPT_IMPORT_BYTES = MAX_TEXT_BYTES

/** 人話的檔案大小(使用者看到的是 MB,不是 bytes)。 */
function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 檔案太大時要顯示的訊息;在上限之內(或拿不到大小)回傳 null 代表可以匯入。
 *
 * 訊息刻意指出「選錯檔案」這個可能:使用者剛才做的事就是按了檔案選擇框,
 * 而「匯入失敗」對他毫無幫助。
 */
export function describeImportTooLarge(
  size: number | undefined,
  fileName = ''
): string | null {
  const max = maxImportBytesForName(fileName)
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= max) return null
  return `這個檔案是 ${mb(size)}，超過講稿匯入的上限 ${mb(max)}。大到這種程度可能是選錯了檔案（例如影片或資料備份）。請確認後再匯入一次。`
}

/** 講稿匯入支援的副檔名(沒有副檔名的純文字檔也放行) */
export const SUPPORTED_IMPORT_EXTS = [
  '.txt', '.md', '.markdown', '.srt', '.vtt', '.docx', '.pptx', '.pdf', '.rtf', '.html', '.htm'
] as const

/** 使用者最常拿來匯入、但我們讀不了的「文件類」格式:給他針對性的下一步 */
const DOCUMENT_EXTS = new Set(['.doc', '.ppt', '.odt', '.odp', '.pages', '.key', '.xls', '.xlsx'])

/**
 * 副檔名不支援時要顯示的訊息;可以匯入回傳 null。
 *
 * 旅程體驗(2026-10-18):選了 .docx,畫面毫無反應 —— 或更糟,把 zip 二進位當成文字貼進編輯器。
 * 文件類格式直接告訴他兩條路:另存成 .txt,或整段複製貼上。
 */
export function describeImportUnsupported(fileName: string): string | null {
  const m = /\.[^./\\]+$/.exec(fileName)
  const ext = m ? m[0].toLowerCase() : ''
  if (!ext || (SUPPORTED_IMPORT_EXTS as readonly string[]).includes(ext)) return null
  if (DOCUMENT_EXTS.has(ext)) {
    const modern = ext === '.doc' ? '.docx' : ext === '.ppt' ? '.pptx' : '.txt'
    return `不支援直接匯入 ${ext} 檔案。請在原本的程式裡另存成 ${modern}（或 .txt），或把內容複製後貼上到編輯區。`
  }
  return `不支援 ${ext} 檔案。講稿匯入只接受 ${SUPPORTED_IMPORT_EXTS.join(' / ')}；也可以直接把文字貼上到編輯區。`
}
