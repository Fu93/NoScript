/**
 * gaze-lock-card.spec.ts — 凝視錨點不要求使用者去找浮層工具列:
 * 設定頁的卡片上一顆「鎖定目前浮層位置」(必要時自動開浮層並切貼鏡),按下後資料層 anchored 變 true,
 * 「重設錨點」再變回 false。證據是 gazeInfo(資料層),不是按鈕自稱。
 */
import { test, expect } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'
import { openOverlayAdvanced } from './helpers/settings'
import { e2eEnv } from './helpers/env'

test('設定頁一顆鈕就能鎖定凝視錨點（自動開浮層），並可重設', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchMain(e2eEnv())
  try {
    await main.locator('[data-tour="nav-settings"]').click()
    await openOverlayAdvanced(main)
    const ctl = main.locator('[data-testid=gaze-lock-controls]')
    await ctl.scrollIntoViewIfNeeded()
    await expect(ctl.locator('[data-gaze-lock]')).toHaveText('鎖定目前浮層位置')
    expect(await main.evaluate(() => window.api.overlayIsVisible())).toBe(false)
    await ctl.locator('[data-gaze-lock]').click()
    await expect(ctl.locator('[data-testid=gaze-lock-msg]')).toContainText('已鎖定', { timeout: 10_000 })
    expect(await main.evaluate(() => window.api.overlayIsVisible())).toBe(true)
    expect((await main.evaluate(() => window.api.overlayGazeInfo()))?.anchored).toBe(true)
    await expect(ctl.locator('[data-gaze-lock]')).toHaveText('重新鎖定目前浮層位置')
    await ctl.locator('[data-gaze-reset]').click()
    await expect(ctl.locator('[data-testid=gaze-lock-msg]')).toContainText('已重設')
    expect((await main.evaluate(() => window.api.overlayGazeInfo()))?.anchored).toBe(false)
  } finally {
    await app.close().catch(() => undefined)
  }
})
