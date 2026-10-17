/**
 * overlay-recenter.spec.ts — 「置頂置中」的名稱與行為必須一致(B3)。
 *
 * 旅程體驗:按鈕叫「浮層置中」,實際上只水平置中、貼在螢幕上緣(y = 工作區頂 + 8)。
 * 使用者預期的「置中」是畫面正中央,結果浮層跑去上緣,以為壞了。
 * 取捨:提詞機放在鏡頭附近(螢幕上緣正中)才是對的位置,所以保留行為、改名「置頂置中」並在 title 說明。
 *
 * 斷言:(1) 按鈕文字與 title 都明講「置頂置中」;(2) 按下去後視窗水平置中於主螢幕工作區、
 * 上緣離工作區頂部 8px。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { revealMore } from './helpers/overlayMenu'

test('浮層置頂置中:名稱說清楚,行為 = 水平置中 + 貼上緣', async () => {
  test.setTimeout(60_000)
  const { app, main, overlay } = await launchApp(e2eEnv())
  try {
    const ov = overlay!
    await main.evaluate(() => window.api.overlayShow({ title: '置頂置中測試', content: '測試內容' }))
    await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBeGreaterThan(300)
    await revealMore(ov)
    const item = ov.locator('button[title*="置頂置中"]').first()
    await expect(item).toBeVisible()
    await expect(item).toContainText('置頂置中')
    expect(await item.getAttribute('title')).toMatch(/上緣|頂部/)

    const move = (x: number, y: number): Promise<void> =>
      app.evaluate(({ BrowserWindow }, p) => {
        const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('overlay'))
        w?.setPosition(p[0], p[1])
      }, [x, y])
    await move(40, 400)
    await item.dispatchEvent('click')
    const r = await app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes('overlay'))!
      const [x, y] = w.getPosition()
      const [width] = w.getSize()
      return { x, y, width, wa: screen.getPrimaryDisplay().workArea }
    })
    expect(Math.abs(r.x - (r.wa.x + (r.wa.width - r.width) / 2))).toBeLessThanOrEqual(2)
    expect(Math.abs(r.y - (r.wa.y + 8))).toBeLessThanOrEqual(2)
  } finally {
    await app.close().catch(() => undefined)
  }
})