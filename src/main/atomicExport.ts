import { randomUUID } from 'crypto'
import { rename, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join } from 'path'

export interface AtomicExportDeps {
  writeFile: typeof writeFile
  rename: typeof rename
  unlink: typeof unlink
}

const defaultDeps: AtomicExportDeps = { writeFile, rename, unlink }

/** 匯出備份時先寫同目錄暫存檔；寫入失敗不能截斷使用者已存在的備份。 */
export async function writeTextFileAtomically(
  filePath: string,
  content: string,
  deps: AtomicExportDeps = defaultDeps
): Promise<void> {
  const tempPath = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`)
  try {
    await deps.writeFile(tempPath, content, { encoding: 'utf-8', flag: 'wx' })
    await deps.rename(tempPath, filePath)
  } catch (err) {
    await deps.unlink(tempPath).catch(() => undefined)
    throw err
  }
}
