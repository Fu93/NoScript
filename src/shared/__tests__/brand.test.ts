import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_DISPLAY_NAME, APP_ID, USER_DATA_DIR_NAME } from '../brand'

const yml = readFileSync('electron-builder.yml', 'utf8')

describe('改名為真詞 ScriptZen:資料與升級相容', () => {
  it('userData 資料夾維持 ai-teleprompter,main 顯式釘住', () => {
    expect(USER_DATA_DIR_NAME).toBe('ai-teleprompter')
    expect(readFileSync('src/main/index.ts', 'utf8')).toMatch(/app\.setPath\('userData', join\(app\.getPath\('appData'\), USER_DATA_DIR_NAME\)\)/)
  })
  it('appId 不變(避免新舊版並存與重複解除安裝項目)', () => {
    expect(yml).toMatch(new RegExp(`^appId: ${APP_ID.replace(/\./g, '\\.')}$`, 'm'))
  })
  it('productName / 安裝檔名 / 捷徑名已改', () => {
    expect(yml).toMatch(/^productName: ScriptZen$/m)
    expect(yml).toMatch(/artifactName: ScriptZen-Setup-/)
    expect(yml).toMatch(/artifactName: ScriptZen-Portable-/)
    expect(yml).toContain(`shortcutName: ${APP_DISPLAY_NAME}`)
    expect(yml).toContain(`uninstallDisplayName: ${APP_DISPLAY_NAME} ${'${version}'}`)
    // 中英文之間要有空格(改名時機械替換留下過「真詞 ScriptZen需要」)
    expect(yml).not.toMatch(/ScriptZen\p{Script=Han}/u)
  })
  it('主要程式碼不再出現舊名(歷史紀錄 docs/archive、CHANGELOG 舊條目、舊錄影資料夾相容除外)', () => {
    for (const f of ['src/main/windows.ts', 'src/main/tray.ts', 'src/renderer/index.html', 'src/renderer/src/App.tsx']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/AI 提詞機|AI-Teleprompter/)
    }
  })
  it('使用者看得到的字串:「真詞 ScriptZen」與前後中文之間有空格', () => {
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const p = join(d, n)
        if (n === '__tests__' || n === 'node_modules') return []
        return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css|html)$/.test(n) ? [p] : []
      })
    const bad = walk('src').flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l] as const).filter(([, , l]) => /ScriptZen\p{Script=Han}|\p{Script=Han} 真詞 ScriptZen/u.test(l))
    )
    expect(bad.map(([f, n]) => `${f}:${n}`)).toEqual([])
  })
})

describe('安裝檔:清掉 0.2.0 遺留的孤兒解除安裝項目', () => {
  const nsh = readFileSync('build/installer.nsh', 'utf8')
  it('只在它指向的 exe 已不存在時才刪(不誤刪還裝著的舊版)', () => {
    expect(nsh).toMatch(/!macro customInstall/)
    expect(nsh).toContain('eb21db44-fcb4-534f-8d9b-4d349c078caf')
    expect(nsh.indexOf('IfFileExists')).toBeGreaterThan(-1)
    expect(nsh.indexOf('IfFileExists')).toBeLessThan(nsh.indexOf('DeleteRegKey'))
  })
})
