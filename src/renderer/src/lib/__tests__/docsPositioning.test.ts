import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../../..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

describe('README / 目前有效文件的定位', () => {
  const current = ['README.md', 'docs/PLATFORMS.md', 'docs/CAPTURE_COMPATIBILITY.md', 'docs/MAC_VERIFICATION_CHECKLIST.md', 'docs/README.md']
  it('不得出現面試/作弊定位字眼', () => {
    for (const f of current) {
      const text = read(f)
      expect(text, f).not.toMatch(/作弊|面試官|面試輔助|隱形面試|cheat/i)
    }
    // README 本體連「面試」都不該出現(歷史紀錄文件除外)
    expect(read('README.md')).not.toMatch(/面試/)
  })
  it('README 以創作者與學生為定位,並誠實說明平台限制', () => {
    const r = read('README.md')
    expect(r).toMatch(/螢幕錄製創作者/)
    expect(r).toMatch(/學生/)
    expect(r).toMatch(/Windows[^\n]*(?:可靠|設計上.*生效)/)
    expect(r).toMatch(/macOS[^\n]*盡力而為/)
    expect(r).toMatch(/Beta/)
    expect(r).toMatch(/未實機驗證/)
    expect(r).not.toMatch(/保證隱形|百分之百|100%\s*隱形/)
  })
  it('README 有隱私與授權/來源說明,且 flowprompt-v3 的授權如實標為待確認', () => {
    const r = read('README.md')
    expect(r).toMatch(/## 隱私說明/)
    expect(r).toMatch(/哪些功能會連網/)
    expect(r).toMatch(/## 授權與來源/)
    expect(r).toMatch(/flowprompt-v3[\s\S]*待確認/)
  })
  it('README 引用的本機圖片與文件都存在', () => {
    const r = read('README.md')
    for (const m of r.matchAll(/\]\((?!https?:)([^)#\s]+)(?:#[^)]*)?\)/g)) {
      expect(existsSync(join(root, m[1])), `README 連到不存在的檔案:${m[1]}`).toBe(true)
    }
  })
  it('docs/screenshots 不留已移除功能(會議/練習/錄音)的截圖', () => {
    for (const n of readdirSync(join(root, 'docs/screenshots'))) {
      expect(n, n).not.toMatch(/meeting|practice|record/)
    }
  })
  it('歷史紀錄文件都有「歷史紀錄」標註', () => {
    for (const f of ['docs/UX_FINDINGS.md', 'docs/DESIGN_RESEARCH.md', 'docs/PRODUCTIZATION_GAPS.md', 'docs/archive/INTEGRATION_PLAN.md']) {
      expect(read(f), f).toMatch(/歷史紀錄|產品範圍縮小/)
    }
  })
})