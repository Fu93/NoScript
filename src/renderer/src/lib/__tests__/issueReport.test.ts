import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * issueReport.test.ts — 「回報問題」那顆鈕的**接線**(來源合約)。
 *
 * ## 為什麼是字串掃描
 *
 * 這顆鈕有兩個獨立的部分:
 *   1. URL 的內容 —— 由 main/__tests__/observability.test.ts 的 buildIssueUrl 組守
 *   2. 鈕真的把它送出去 —— 由這裡守
 *
 * 少了第 2 部分,症狀是**按了只複製、瀏覽器不開**:剪貼簿成功、toast 也會說
 * 「已開啟回報頁面」,而畫面上什麼都沒發生。單元測試對這種事完全沒有感覺
 * (它測的是純函式),而稽核端攔不到系統瀏覽器(登記為 BROWSER_ENGINE 豁免)。
 * 與 calibrationObservability.test.ts / eventNames.test.ts 同一族:規則管的是字面。
 */
const HERE = dirname(fileURLToPath(import.meta.url))
/** 這裡是 src/renderer/src/lib/__tests__ → 兩層上來是 src/renderer/src */
const RENDERER_SRC = join(HERE, '..', '..')
const src = readFileSync(join(RENDERER_SRC, 'pages', 'SettingsPage.tsx'), 'utf-8')

describe('回報問題的接線(來源合約)', () => {
  it('鈕存在,而且用固定的身分 —— 稽核清單以 data-effect-id 認它', () => {
    expect(src, '沒有 data-effect-id 的話,稽核端會用文案當身分,而文案一改那筆登記就對不上').toContain(
      'data-effect-id="report-issue"'
    )
    expect(src).toContain('回報問題')
  })

  it('真的呼叫 openExternal(buildIssueUrl(report))', () => {
    // 這是整條鏈上唯一「做了才會發生」的一行。少了它,按鈕只會複製報告,
    // 而 toast 仍然會說「已開啟回報頁面」—— 產品在說謊。
    expect(src).toMatch(/await window\.api\.openExternal\(buildIssueUrl\(report\)\)/)
  })

  it('先複製完整報告,再開瀏覽器(順序反過來的話,沒貼上就什麼都沒有)', () => {
    const copy = src.indexOf('writeText(formatDiagnosticsReport(report))')
    const open = src.indexOf('openExternal(buildIssueUrl(report))')
    expect(copy, '找不到複製那一行').toBeGreaterThan(-1)
    expect(open, '找不到開啟那一行').toBeGreaterThan(-1)
    expect(copy, '複製必須在 openExternal 之前').toBeLessThan(open)
  })

  it('剪貼簿失敗不擋住回報,但要留痕(quiet,不跳第二個錯誤)', () => {
    // clipboard 在某些環境不可用。那時 URL 裡已經有版本/平台/錯誤碼,
    // 少了完整報告仍然是一次有用的回報 —— 所以這一步不能往外丟。
    expect(src).toContain("event: 'clipboard_failed', quiet: true")
  })

  it('開啟失敗留得下錯誤碼(issue_report_failed)', () => {
    expect(src).toContain("event: 'issue_report_failed'")
  })
})
