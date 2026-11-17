import { describe, it, expect } from 'vitest'
import { assembleBundle, bundleFileName, scrubText, MAX_LINE_CHARS } from '../diagnosticsBundle'

const home = 'C:\\Users\\alice'
const userData = 'C:\\Users\\alice\\AppData\\Roaming\\ai-teleprompter'

describe('診斷包的隱私規則（這個檔案會離開這台電腦）', () => {
  it('使用者資料夾路徑換成佔位符：兩種斜線、大小寫都算', () => {
    const t = [
      `載入失敗 ${userData}\\logs\\main.log`,
      `at C:/Users/ALICE/AppData/Local/Temp/x.js:1`,
      `D:\\other\\path`
    ].join('\n')
    const out = scrubText(t, { home, userData })
    expect(out).not.toMatch(/alice/i)
    expect(out).toContain('%USERDATA%\\logs\\main.log')
    expect(out).toContain('%USERPROFILE%/AppData/Local/Temp/x.js:1')
    expect(out).toContain('D:\\other\\path')
  })

  it('金鑰樣式的字串再遮蔽一次（舊版日誌可能寫過）', () => {
    const t = 'cloud failed apiKey=sk-abcdef1234567890XYZ Authorization: Bearer abcdef1234567890 {"token":"hunter2hunter2"}'
    const out = scrubText(t, { home, userData })
    expect(out).not.toContain('sk-abcdef1234567890XYZ')
    expect(out).not.toContain('abcdef1234567890')
    expect(out).not.toContain('hunter2')
  })

  it('過長的一行只留開頭（防止不小心帶進大段文字）', () => {
    const long = '講稿內容'.repeat(500)
    const out = scrubText(`ok\n${long}\nend`, {})
    const lines = out.split('\n')
    expect(lines[0]).toBe('ok')
    expect(lines[1]!.length).toBeLessThan(MAX_LINE_CHARS + 40)
    expect(lines[1]).toContain('已截斷')
    expect(lines[2]).toBe('end')
  })

  it('assembleBundle：只放預期的檔案；日誌檔名不能夾帶路徑；全部內容都經過遮蔽', () => {
    const entries = assembleBundle({
      version: '0.3.0-rc.1',
      buildId: 'abc1234',
      generatedAt: '2026-11-17T00:00:00Z',
      reportText: `版本：0.3.0-rc.1\nkey = sk-live-secret1234567890`,
      systemText: `作業系統：Windows\n${home}`,
      logs: [
        { name: 'main.log', text: `[INFO] start ${userData}` },
        { name: '..\\..\\evil.log', text: 'x' },
        { name: 'keys.enc', text: 'SHOULD NOT BE HERE' },
        { name: 'settings.json', text: '{"apiKey":"zzz"}' }
      ],
      scrub: { home, userData }
    })
    const names = entries.map((e) => e.name)
    expect(names).toEqual(['README.txt', 'diagnostics.txt', 'system.txt', 'logs/main.log', 'logs/evil.log'])
    const all = entries.map((e) => e.data.toString('utf8')).join('\n')
    expect(all).not.toMatch(/alice/i)
    expect(all).not.toContain('sk-live-secret1234567890')
    expect(all).not.toContain('SHOULD NOT BE HERE')
    expect(all).not.toContain('zzz')
    expect(all).toContain('建置 abc1234')
    expect(entries[0]!.data.toString('utf8')).toContain('沒有：講稿內容、API 金鑰')
  })

  it('檔名含版本與時間，且是合法的 Windows 檔名', () => {
    const n = bundleFileName('0.3.0-rc.1', new Date(2026, 10, 17, 9, 5, 7))
    expect(n).toBe('真詞診斷包-0.3.0-rc.1-20261117-090507.zip')
    expect(n).not.toMatch(/[<>:"/\\|?*]/)
  })
})
