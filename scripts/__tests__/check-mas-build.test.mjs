import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluate, scanDir } from '../check-mas-build.mjs'

function fixture(files) {
  const d = mkdtempSync(join(tmpdir(), 'masck-'))
  for (const [n, c] of Object.entries(files)) {
    mkdirSync(join(d, n, '..'), { recursive: true })
    writeFileSync(join(d, n), c)
  }
  return d
}

describe('check-mas-build', () => {
  it('乾淨產物:absent 通過、present 不通過', () => {
    const d = fixture({ 'main/index.js': 'console.log(1)', 'main/chunks/a.js': 'x' })
    try {
      expect(evaluate(scanDir(d), 'absent').ok).toBe(true)
      expect(evaluate(scanDir(d), 'present').ok).toBe(false)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
  it('含私有符號:absent 失敗並指出檔案、present 通過', () => {
    const d = fixture({ 'main/chunks/k.js': 'lib.func("int CGSSetWindowCaptureExcludeShape(uint32_t)")' })
    try {
      const r = evaluate(scanDir(d), 'absent')
      expect(r.ok).toBe(false)
      expect(r.message).toContain('CGSSetWindowCaptureExcludeShape')
      expect(evaluate(scanDir(d), 'present').ok).toBe(true)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
  it('參數錯誤不通過', () => {
    expect(evaluate([], 'maybe').ok).toBe(false)
  })
})