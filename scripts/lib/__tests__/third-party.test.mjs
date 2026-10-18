import { describe, it, expect } from 'vitest'
import { isAllowed, normalizeLicense, renderNotices } from '../third-party.mjs'

describe('third-party', () => {
  it('授權表達式判斷', () => {
    expect(isAllowed('MIT')).toBe(true)
    expect(isAllowed('(MIT OR GPL-3.0)')).toBe(true)
    expect(isAllowed('GPL-3.0')).toBe(false)
    expect(isAllowed('MIT AND GPL-3.0')).toBe(false)
    expect(isAllowed('UNKNOWN')).toBe(false)
  })
  it('normalizeLicense 支援舊格式', () => {
    expect(normalizeLicense({ license: 'ISC' })).toBe('ISC')
    expect(normalizeLicense({ licenses: [{ type: 'MIT' }] })).toBe('MIT')
    expect(normalizeLicense({})).toBe('UNKNOWN')
  })
  it('renderNotices 含待確認項目與表格', () => {
    const md = renderNotices([{ name: 'a', version: '1.0.0', license: 'MIT', homepage: 'https://x' }])
    expect(md).toContain('| a | 1.0.0 | MIT | https://x |')
    expect(md).toContain('flowprompt-v3')
    expect(md).toContain('待確認')
  })
})