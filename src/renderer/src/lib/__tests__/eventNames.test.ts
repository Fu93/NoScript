import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * eventNames.test.ts — 事件名必須一對一(來源合約)。
 *
 * ## 為什麼是字串掃描
 *
 * 這條契約管的是**每個呼叫端用了哪個名字**,而不是名字本身的行為 ——
 * 名字能不能被存進去由 main/__tests__/observability.test.ts 守。
 * 這裡守的是:下一次有人在 renderer 加一個「寫入失敗」的 catch 時,
 * 不會又繞回 `backup_failed`(或別的通用名)。
 *
 * ## 修掉之前的症狀(P1-9)
 *
 * `grep -rn "'backup_failed'" src/` 回 12 筆,其中 **5 個真實呼叫端根本不是備份**:
 * 練習紀錄存檔、講稿儲存、匯出、複製行動清單、複製診斷報告。
 * 後果是診斷報告在說謊:看到 `backup_failed` 的開發者會去追一個他根本沒用過的
 * 備份功能,而真的要問「幾個人備份失敗」時,拿到的是五件事的總和。
 *
 * 與 calibrationObservability.test.ts 同一族:規則管的是**字面**
 * (呼叫了哪個入口、用了哪個名字),不是渲染結果。
 */
const HERE = dirname(fileURLToPath(import.meta.url))
/** 這裡是 src/renderer/src/lib/__tests__ → 兩層上來是 src/renderer/src */
const RENDERER_SRC = join(HERE, '..', '..')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...walk(p))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(p)
    }
  }
  return out
}

const sourceFiles = walk(RENDERER_SRC)
const readRel = (rel: string): string => readFileSync(join(RENDERER_SRC, rel), 'utf-8')
const countOf = (text: string, re: RegExp): number => (text.match(re) ?? []).length

describe('事件名一對一(P1-9,來源合約)', () => {
  it('backup_failed 只准出現在真正的備份程式碼裡', () => {
    // 反向斷言:掃整棵 renderer 樹,列出所有還在使用 backup_failed 的檔案。
    // 修掉之前這裡會回 SettingsPage.tsx / Record.tsx / Practice.tsx。
    const users = sourceFiles
      .filter((f) => readFileSync(f, 'utf-8').includes("'backup_failed'"))
      .map((f) => basename(f))
      .sort()
    expect(
      users,
      '`backup_failed` 代表「備份匯出/還原失敗」。任何其他步驟的失敗都要有自己的名字,' +
        '否則診斷報告會把不同的事混成一個數字。'
    ).toEqual(['BackupSection.tsx'])
  })

  it('BackupSection 的三個備份失敗點仍然用 backup_failed', () => {
    expect(countOf(readRel('components/BackupSection.tsx'), /'backup_failed'/g)).toBe(3)
  })

  it('五個被誤用的呼叫端各自換成一對一的名字', () => {
    const record = readRel('pages/Record.tsx')
    expect(countOf(record, /event: 'storage_write_failed'/g), '講稿儲存失敗').toBe(1)
    expect(countOf(record, /event: 'export_failed'/g), '匯出失敗').toBe(1)
    expect(countOf(record, /event: 'clipboard_failed'/g), '複製行動清單失敗').toBe(1)

    expect(countOf(readRel('pages/Practice.tsx'), /event: 'storage_write_failed'/g), '練習紀錄儲存失敗').toBe(1)
    expect(
      countOf(readRel('pages/SettingsPage.tsx'), /event: 'diagnostics_report_failed'/g),
      '複製診斷報告失敗'
    ).toBe(1)
  })
})
