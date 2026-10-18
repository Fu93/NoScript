import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
describe('分享前模擬縮圖:看完可立刻刪除,且不落地', () => {
  const settings = readFileSync(join(__dirname, '..', '..', 'pages', 'SettingsPage.tsx'), 'utf-8')
  const ipc = readFileSync(join(__dirname, '..', '..', '..', '..', 'main', 'ipc.ts'), 'utf-8')
  it('有 X 與「關閉並刪除」,離開頁面也清掉', () => {
    expect(settings).toContain('data-testid="sim-shot-close"')
    expect(settings).toContain('關閉並刪除')
    expect(settings).toContain('setSimShots(null)')
  })
  it('main 端只經 IPC 回傳 dataURL,不寫檔、不快取、不上傳', () => {
    const seg = ipc.slice(ipc.indexOf('IPC.ShareSimulation'), ipc.indexOf('IPC.ShareSimulation') + 1600)
    expect(seg).not.toMatch(/writeFile|saveSync|fetch\(|net\.request|\.png|createWriteStream/)
  })
})
