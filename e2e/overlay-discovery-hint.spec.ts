/**
 * overlay-discovery-hint.spec.ts — 首次啟動要有明確指向浮層入口的提示(B7)。
 *
 * 旅程體驗:新使用者貼好講稿後找不到「浮層在哪、怎麼叫出來」。
 * 斷言:全新資料夾啟動 → 主視窗頂部有提示(含熱鍵與「顯示浮層」鈕);
 * 按「不再顯示」→ 消失,而且重新載入頁面後仍然不出現。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

test('首次啟動:浮層入口提示出現、可關閉、關閉後不再出現', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    const hint = main.locator('[data-overlay-hint]')
    await expect(hint).toBeVisible({ timeout: 10_000 })
    await expect(hint).toContainText('浮層')
    await expect(hint).toContainText('Ctrl+Alt+T')
    await expect(hint.getByRole('button', { name: /顯示浮層/ })).toBeVisible()
    await hint.getByRole('button', { name: /不再顯示/ }).click()
    await expect(hint).toHaveCount(0)
    await main.reload()
    await main.waitForLoadState('domcontentloaded')
    await expect(main.locator('aside')).toBeVisible({ timeout: 10_000 })
    await main.waitForTimeout(1500)
    await expect(main.locator('[data-overlay-hint]')).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})