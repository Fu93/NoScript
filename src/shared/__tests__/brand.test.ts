import { readFileSync } from 'node:fs'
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
  })
  it('主要程式碼不再出現舊名(歷史紀錄 docs/archive、CHANGELOG 舊條目、舊錄影資料夾相容除外)', () => {
    for (const f of ['src/main/windows.ts', 'src/main/tray.ts', 'src/renderer/index.html', 'src/renderer/src/App.tsx']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/AI 提詞機|AI-Teleprompter/)
    }
  })
})
