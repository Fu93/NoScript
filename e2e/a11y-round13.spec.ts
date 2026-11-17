/**
 * 第十二輪 P3-9（axe 4.10 找到的）：
 *   - 浮層捲動區無法用鍵盤聚焦（serious：scrollable-region-focusable）；
 *   - 講稿頁沒有 h1（moderate：page-has-heading-one）。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

test('浮層捲動區可用 Tab 聚焦、有名稱；講稿頁有 h1', async () => {
  const { app, main, overlay } = await launchApp(e2eEnv())
  try {
    await main.locator('aside button', { hasText: '講稿' }).first().click()
    await expect(main.locator('h1')).toHaveCount(1)
    await expect(main.locator('h1')).toHaveText('講稿')

    const ov = overlay!
    await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, playCountdown: 0 } }))
    await main.evaluate(() => window.api.overlayShow({ title: 'a11y', content: '第一行\n'.repeat(80) }))
    const surf = ov.locator('[data-scroll-surface]')
    await expect(surf).toContainText('第一行')
    await expect(surf).toHaveAttribute('tabindex', '0')
    await expect(surf).toHaveAttribute('aria-label', '講稿內容')
    // 鍵盤真的走得到：從文件開頭一路 Tab
    await ov.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    let reached = false
    for (let i = 0; i < 30 && !reached; i++) {
      await ov.keyboard.press('Tab')
      reached = await ov.evaluate(() => (document.activeElement as HTMLElement | null)?.hasAttribute('data-scroll-surface') ?? false)
    }
    expect(reached).toBe(true)
  } finally {
    await app.close()
  }
})
