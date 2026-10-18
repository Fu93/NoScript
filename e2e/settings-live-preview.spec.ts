/**
 * settings-live-preview.spec.ts — 設定頁調字級/不透明度時,隱藏的浮層要短暫顯示當預覽(B4 最小版)。
 *
 * 斷言:浮層隱藏 → 拖「字體大小」滑桿 → 浮層出現;停手後自動隱藏;
 *       浮層原本就顯示 → 調整不會替使用者關掉它。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import './helpers/auditBridge'

const dragFont = (main: import('@playwright/test').Page, v: number): Promise<void> =>
  main.evaluate((val) => {
    const lbl = Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent?.trim() === '字體大小')
    const input = lbl?.closest('div')?.parentElement?.querySelector('input[type=range]') ?? lbl?.parentElement?.parentElement?.querySelector('input[type=range]')
    if (!input) throw new Error('找不到字體大小滑桿')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, String(val))
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, v)

test('調字級:隱藏的浮層短暫顯示、之後自動隱藏;已顯示的不被關掉', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    await main.evaluate((x) => window.__auditForce?.('app.navigate', x), 'settings')
    await expect(main.locator('text=字體大小').first()).toBeVisible({ timeout: 10_000 })
    await main.evaluate(() => window.api.overlayHide())
    expect(await main.evaluate(() => window.api.overlayIsVisible())).toBe(false)

    await dragFont(main, 40)
    await expect.poll(() => main.evaluate(() => window.api.overlayIsVisible()), { timeout: 5_000 }).toBe(true)
    await expect.poll(() => main.evaluate(() => window.api.overlayIsVisible()), { timeout: 8_000 }).toBe(false)

    // 原本就顯示:調整不關它
    await main.evaluate(() => window.api.overlayShow({ title: 't', content: '內容' }))
    await dragFont(main, 44)
    await main.waitForTimeout(4_000)
    expect(await main.evaluate(() => window.api.overlayIsVisible())).toBe(true)
  } finally {
    await app.close().catch(() => undefined)
  }
})