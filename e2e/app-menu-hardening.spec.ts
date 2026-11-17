/**
 * app-menu-hardening.spec.ts — 正式版不留 Electron 預設選單與瀏覽器式快捷鍵（第十二輪 P1-1）。
 *
 * 實測過的傷害：Ctrl+R 把主視窗／正在講的浮層整個重新載入；Ctrl+Shift+I 打開 DevTools
 * （繞過 DEBUG 閘）；單按 Alt 讓主視窗跳出選單列。
 * 這條在 e2e 環境（AI_TP_E2E=1 → DEBUG=false，等同正式版）驗三件事：
 *   1. 應用程式選單不存在（Windows／Linux），視窗也沒有選單列。
 *   2. 兩個視窗對 Ctrl+R／F5／Ctrl+Shift+I／F12 的 before-input-event 都被擋下，
 *      而 Ctrl+S、Alt+K 這類 App 自己的鍵不會被擋。
 *   3. 真的對視窗送 Ctrl+R 輸入事件後，頁面沒有重新載入（用 window 上的標記判斷）。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'

test('正式版沒有預設選單，兩個視窗擋下重載／DevTools 快捷鍵，重載真的不會發生', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchApp()
  try {
    await expect.poll(async () => app.windows().length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

    const info = await app.evaluate(async ({ BrowserWindow, Menu }) => {
      const wins = BrowserWindow.getAllWindows()
      const keys = [
        { type: 'keyDown', key: 'r', control: true },
        { type: 'keyDown', key: 'R', control: true, shift: true },
        { type: 'keyDown', key: 'F5' },
        { type: 'keyDown', key: 'I', control: true, shift: true },
        { type: 'keyDown', key: 'F12' },
        { type: 'keyDown', key: 's', control: true },
        { type: 'keyDown', key: 'k', alt: true }
      ]
      return {
        platform: process.platform,
        menu: Menu.getApplicationMenu() === null ? 'none' : 'present',
        wins: wins.map((w) => ({
          url: w.webContents.getURL().includes('overlay') ? 'overlay' : 'main',
          menuBar: w.isMenuBarVisible(),
          blocked: keys.map((k) => {
            let prevented = false
            w.webContents.emit('before-input-event', { preventDefault: () => (prevented = true) }, k)
            return prevented
          })
        }))
      }
    })
    if (info.platform !== 'darwin') expect(info.menu).toBe('none')
    expect(info.wins.map((w) => w.url).sort()).toEqual(['main', 'overlay'])
    for (const w of info.wins) {
      if (info.platform !== 'darwin') expect(w.menuBar, `${w.url} 不該有選單列`).toBe(false)
      expect(w.blocked, `${w.url} 的 Ctrl+R／Ctrl+Shift+R／F5／Ctrl+Shift+I／F12 要擋、Ctrl+S／Alt+K 不擋`).toEqual([true, true, true, true, true, false, false])
    }

    // 真的送 Ctrl+R：頁面不能重載
    await main.evaluate(() => { (window as unknown as { __r13: number }).__r13 = 1 })
    await app.evaluate(async ({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) {
        w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'R', modifiers: ['control'] })
        w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'R', modifiers: ['control'] })
        w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F5' })
        w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F5' })
      }
    })
    await main.waitForTimeout(1500)
    expect(await main.evaluate(() => (window as unknown as { __r13?: number }).__r13)).toBe(1)
    const devtools = await app.evaluate(async ({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.isDevToolsOpened()))
    expect(devtools).toBe(false)
  } finally {
    await app.close()
  }
})
