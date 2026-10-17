import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

/**
 * 全螢幕底色視窗的安全契約:稽核腳本曾殘留一個全螢幕純白視窗,鎖住使用者整個畫面。
 * 任何會開全螢幕視窗的腳本都必須有:硬性逾時、Esc/點擊關閉、try/finally;
 * 呼叫端必須在 finally 強制 Stop-Process 子行程。
 */
const scripts = join(process.cwd(), 'scripts')
const bg = readFileSync(join(scripts, 'audit-window-shape-bg.ps1'), 'utf-8')
const caller = readFileSync(join(scripts, 'audit-window-shape.ps1'), 'utf-8')

describe('audit-window-shape-bg.ps1(全螢幕底色視窗)', () => {
  it('硬性逾時(預設 ≤ 20 秒)', () => {
    expect(bg).toMatch(/\$MaxSeconds\s*=\s*20/)
    expect(bg).toContain('Windows.Forms.Timer')
    expect(bg).toMatch(/Add_Tick\(\{[^}]*\.Close\(\)/)
  })
  it('按任意鍵(含 Esc)或點擊即關閉', () => {
    expect(bg).toContain('KeyPreview = $true')
    expect(bg).toContain('Add_KeyDown')
    expect(bg).toContain('Add_MouseDown')
  })
  it('try/finally 釋放表單與計時器', () => {
    expect(bg).toMatch(/try \{[\s\S]*\} finally \{[\s\S]*Dispose\(\)/)
  })
})

describe('audit-window-shape.ps1(呼叫端)', () => {
  it('finally 強制結束所有子行程', () => {
    expect(caller).toMatch(/\} finally \{\s*Stop-Leftovers/)
    expect(caller).toContain('function Stop-Leftovers')
    expect(caller).toContain('audit-window-shape-bg.ps1')
    expect(caller).toContain('Stop-Process')
  })
  it('每個底色子行程都登記並帶 -MaxSeconds', () => {
    expect(caller).toContain('$script:bgProcs.Add($bgp)')
    expect(caller).toContain("'-MaxSeconds'")
  })
})

describe('其他腳本不得自行開全螢幕視窗', () => {
  it('只有 audit-window-shape-bg.ps1 使用 System.Windows.Forms.Form 的 Bounds=螢幕', () => {
    const offenders = readdirSync(scripts)
      .filter((f) => f.endsWith('.ps1') && f !== 'audit-window-shape-bg.ps1')
      .filter((f) => /PrimaryScreen\.Bounds/.test(readFileSync(join(scripts, f), 'utf-8')) && /New-Object Windows\.Forms\.Form/.test(readFileSync(join(scripts, f), 'utf-8')))
    expect(offenders).toEqual([])
  })
})