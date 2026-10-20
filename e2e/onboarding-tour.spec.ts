/**
 * onboarding-tour.spec.ts — 首次啟動 3 步互動引導(階段 1)。
 * 驗:出現且高亮目標存在 → 不擋操作 → 浮層步驟的按鈕跟著浮層實際開關 → 跳過後重新載入不再出現 → 設定頁可重播。
 * debug/e2e 模式預設不自動開始,所以這裡用 localStorage 強制鍵開啟。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { join } from 'path'
import { evidenceDir } from './helpers/evidence'
// 與 src/renderer/src/lib/tour.ts 的 TOUR_KEY 相同(e2e tsconfig 不收 src,故不 import)
const TOUR_KEY = 'ai-tp.tour.v1'

async function force(main: Page): Promise<void> {
  await main.evaluate((k) => {
    localStorage.setItem('ai-tp.tour.force', '1')
    localStorage.removeItem(k)
  }, TOUR_KEY)
  await main.reload()
  await main.waitForLoadState('domcontentloaded')
  await expect(main.locator('aside')).toBeVisible({ timeout: 10_000 })
}

test('引導：3 步有高亮、不擋操作、可跳過且不再出現、可在設定重播', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    await force(main)
    const card = main.locator('[data-tour-card]')
    await expect(card).toBeVisible({ timeout: 10_000 })
    await expect(card).toHaveAttribute('data-tour-card', 'script')
    // 實際聚焦高亮:ring 存在、有尺寸,且框住側欄「提詞講稿」
    const ring = main.locator('[data-tour-ring="script"]')
    await expect(ring).toBeVisible()
    const rb = await ring.boundingBox()
    const tb = await main.locator('[data-tour="nav-scripts"]').boundingBox()
    expect(rb && tb && rb.x <= tb.x && rb.y <= tb.y && rb.x + rb.width >= tb.x + tb.width).toBeTruthy()
    // 無陰影
    expect(await card.evaluate((e) => getComputedStyle(e).boxShadow)).toBe('none')
    // 不擋操作:引導在場時直接點側欄「設定」可以切頁
    await main.locator('[data-tour="nav-settings"]').click()
    await expect(main.getByRole('heading', { name: '設定' }).first()).toBeVisible()
    await expect(card).toBeVisible()
    // 走完 3 步
    await card.locator('[data-tour-next]').click()
    await expect(card).toHaveAttribute('data-tour-card', 'overlay')
    await expect(main.locator('[data-tour-ring="overlay"]')).toBeVisible()
    await card.locator('[data-tour-next]').click()
    await expect(card).toHaveAttribute('data-tour-card', 'precheck')
    await expect(main.locator('[data-tour-ring="precheck"]')).toBeVisible()
    // 第 3 步跳過 → 重新載入不再出現
    await card.locator('[data-tour-skip]').click()
    await expect(card).toHaveCount(0)
    await main.reload()
    await expect(main.locator('aside')).toBeVisible({ timeout: 10_000 })
    await main.waitForTimeout(1500)
    await expect(main.locator('[data-tour-card]')).toHaveCount(0)
    // 設定頁重播
    await main.locator('[data-tour="nav-settings"]').click()
    await main.getByRole('button', { name: '重播新手引導' }).click()
    await expect(main.locator('[data-tour-card="script"]')).toBeVisible()
    await main.screenshot({ path: join(evidenceDir('feat'), 'stage1-tour.png') })
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('引導：只有一個「跳過」；浮層步驟的按鈕跟著浮層實際開關（含非按鈕途徑）', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    await force(main)
    const card = main.locator('[data-tour-card]')
    await expect(card).toBeVisible({ timeout: 10_000 })
    // 沒有「稍後再說」,跳過只有一顆
    await expect(card.locator('[data-tour-later]')).toHaveCount(0)
    await expect(card.locator('[data-tour-skip]')).toHaveCount(1)
    await expect(card.getByText('稍後再說')).toHaveCount(0)
    await card.locator('[data-tour-next]').click()
    await expect(card).toHaveAttribute('data-tour-card', 'overlay')
    const act = card.locator('[data-tour-act]')
    await expect(act).toHaveText('顯示浮層')
    await act.click()
    await expect(act).toHaveText('關閉浮層', { timeout: 5_000 })
    // 非按鈕途徑(等同熱鍵):直接叫 main 切換,按鈕必須跟著變
    await main.evaluate(() => window.api.overlayToggle())
    await expect(act).toHaveText('顯示浮層', { timeout: 5_000 })
    await main.evaluate(() => window.api.overlayToggle())
    await expect(act).toHaveText('關閉浮層', { timeout: 5_000 })
    await act.click()
    await expect(act).toHaveText('顯示浮層', { timeout: 5_000 })
    // 跳過 → 紀錄為 skipped,重新載入不再出現
    await card.locator('[data-tour-skip]').click()
    await expect(card).toHaveCount(0)
    expect(await main.evaluate((k) => localStorage.getItem(k), TOUR_KEY)).toContain('skipped')
    await main.reload()
    await expect(main.locator('aside')).toBeVisible({ timeout: 10_000 })
    await main.waitForTimeout(1500)
    await expect(main.locator('[data-tour-card]')).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})
