import { mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * 證據截圖的輸出目錄。可用環境變數 NOSCRIPT_EVIDENCE_DIR 指定;
 * 沒設時寫到系統暫存目錄,不依賴任何人的家目錄路徑。
 */
export function evidenceDir(...sub: string[]): string {
  const dir = join(process.env.NOSCRIPT_EVIDENCE_DIR || join(tmpdir(), 'noscript-evidence'), ...sub)
  mkdirSync(dir, { recursive: true })
  return dir
}
