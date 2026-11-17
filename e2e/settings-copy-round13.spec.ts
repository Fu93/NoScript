/**
 * 第十二輪 P3-10：文案與實際位置一致。
 *   - 「精簡列大小」「滑鼠穿透」在收合的「進階設定」裡 → 摘要列把它們排在最前面（摘要會截斷），完整內容在 title；
 *   - 「重點要點」的翻頁鍵 ← → 只在浮層內有效（快捷鍵是 Alt+,／Alt+.）→ 設定頁不再寫成裸的「手動（← →）翻頁」。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

test('設定頁：進階設定摘要先列出被文案指路的項目；翻頁鍵說明講清楚在哪按', async () => {
  const { app, main } = await launchApp(e2eEnv())
  try {
    await main.locator('aside button', { hasText: '設定' }).first().click()
    const summary = main.locator('[data-settings-advanced="overlay"] > summary')
    await expect(summary).toBeVisible()
    const hint = (await summary.locator('span').nth(1).textContent()) ?? ''
    expect(hint.indexOf('精簡列大小')).toBeGreaterThanOrEqual(0)
    expect(hint.indexOf('滑鼠穿透')).toBeLessThan(15)
    await expect(summary.locator('span').nth(1)).toHaveAttribute('title', hint)
    const body = (await main.locator('body').textContent()) ?? ''
    expect(body).toContain('在浮層內按 ← →')
    expect(body).not.toContain('手動（← →）翻頁')
    expect(body).not.toContain('重點要點靠 ← → 翻頁')
  } finally {
    await app.close()
  }
})
