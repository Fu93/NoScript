/**
 * 每支會啟動 Electron 的腳本都必須隔離 userData(AI_TP_E2E=1 或 --user-data-dir)。
 * 2026-10-20:capture-ui.mjs 沒有隔離,會把範例講稿與設定寫進使用者真實資料夾。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('scripts/*.mjs 啟動 Electron 時隔離 userData', () => {
  it('沒有任何一支裸啟動', () => {
    const bad = readdirSync('scripts')
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const s = readFileSync(join('scripts', f), 'utf8')
        return /electron\.launch\(/.test(s) && !/AI_TP_E2E|user-data-dir/.test(s)
      })
    expect(bad).toEqual([])
  })
  it('每支都預設把視窗開在外接螢幕(AI_TP_E2E_DISPLAY)', () => {
    const bad = readdirSync('scripts')
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const s = readFileSync(join('scripts', f), 'utf8')
        return /electron\.launch\(/.test(s) && !/AI_TP_E2E_DISPLAY \?\?= 'external'/.test(s)
      })
    expect(bad).toEqual([])
    expect(readFileSync('playwright.config.ts', 'utf8')).toMatch(/AI_TP_E2E_DISPLAY \?\?= 'external'/)
  })

  it('每支都預設不註冊全域熱鍵(AI_TP_E2E_NO_GLOBAL_HOTKEYS),測試期間不攔使用者在其他程式的 Alt+← 等按鍵', () => {
    const bad = readdirSync('scripts')
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const s = readFileSync(join('scripts', f), 'utf8')
        return /electron\.launch\(/.test(s) && !/AI_TP_E2E_NO_GLOBAL_HOTKEYS \?\?= '1'/.test(s)
      })
    expect(bad).toEqual([])
    expect(readFileSync('playwright.config.ts', 'utf8')).toMatch(/AI_TP_E2E_NO_GLOBAL_HOTKEYS \?\?= '1'/)
  })

  it('每支都預設假攝影機/麥克風(AI_TP_E2E_FAKE_MEDIA),測試絕不開真裝置', () => {
    const bad = readdirSync('scripts')
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => {
        const s = readFileSync(join('scripts', f), 'utf8')
        return /electron\.launch\(/.test(s) && !/AI_TP_E2E_FAKE_MEDIA \?\?= '1'/.test(s)
      })
    expect(bad).toEqual([])
    expect(readFileSync('playwright.config.ts', 'utf8')).toMatch(/AI_TP_E2E_FAKE_MEDIA \?\?= '1'/)
  })
})
