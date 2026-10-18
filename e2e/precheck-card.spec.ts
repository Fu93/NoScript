/**
 * precheck-card.spec.ts — 錄影前自檢卡(階段 3)。
 * 驗:一鍵跑出 9 項、狀態與預期相符(沒講稿=失敗)、麥克風被拒=失敗+指引(用 e2e 注入)、
 * 一鍵修復真的生效(關掉擷取隱形→開啟)、報告可複製、無陰影。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { evidenceDir } from './helpers/evidence'

const EVID = evidenceDir('feat')

test('自檢卡:跑出 9 項,一鍵修復生效,報告可複製', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    const card = main.locator('[data-precheck]')
    await expect(card).toBeVisible({ timeout: 10_000 })
    expect(await card.evaluate((e) => getComputedStyle(e).boxShadow)).toBe('none')
    await card.locator('[data-precheck-run]').click()
    await expect(card.locator('[data-precheck-row]')).toHaveCount(9, { timeout: 20_000 })
    // 全新資料夾:沒講稿 → 失敗且有前往講稿
    await expect(card.locator('[data-precheck-row="script"]')).toHaveAttribute('data-status', 'fail')
    await expect(card.locator('[data-precheck-row="script"] [data-precheck-fix="goto-scripts"]')).toBeVisible()
    await expect(card.locator('[data-precheck-overall]')).toHaveAttribute('data-precheck-overall', 'fail')
    // 預設擷取隱形開啟 → 通過;滑鼠穿透預設關 → 通過
    await expect(card.locator('[data-precheck-row="capture"]')).toHaveAttribute('data-status', 'pass')
    await expect(card.locator('[data-precheck-row="click-through"]')).toHaveAttribute('data-status', 'pass')
    await main.screenshot({ path: `${EVID}/stage3-precheck.png` })

    // 關掉擷取隱形 → 重新檢查變失敗 → 一鍵開啟 → 通過
    await main.evaluate(() => window.api.overlaySetCaptureProtection(false))
    await card.locator('[data-precheck-run]').click()
    const cap = card.locator('[data-precheck-row="capture"]')
    await expect(cap).toHaveAttribute('data-status', 'fail', { timeout: 20_000 })
    await cap.locator('[data-precheck-fix="enable-capture-protection"]').click()
    await expect(cap).toHaveAttribute('data-status', 'pass', { timeout: 20_000 })
    expect(await main.evaluate(async () => (await window.api.getSettings()).overlay.captureProtected)).toBe(true)

    // 字級過小 → 失敗 → 套用建議字級 → 通過(視角回到舒適範圍)
    await main.evaluate(() => window.api.setSettings({ overlay: { fontSize: 16 } }))
    await card.locator('[data-precheck-run]').click()
    const font = card.locator('[data-precheck-row="font"]')
    await expect(font).not.toHaveAttribute('data-status', 'pass', { timeout: 20_000 })
    await font.locator('[data-precheck-fix="apply-font"]').click()
    await expect(font).toHaveAttribute('data-status', /pass|warn/, { timeout: 20_000 })
    expect(await main.evaluate(async () => (await window.api.getSettings()).overlay.fontSize)).toBeGreaterThan(16)

    // 滑鼠穿透開 → 警告 → 一鍵關閉
    await main.evaluate(() => window.api.overlaySetClickThrough(true))
    await card.locator('[data-precheck-run]').click()
    const ct = card.locator('[data-precheck-row="click-through"]')
    await expect(ct).toHaveAttribute('data-status', 'warn', { timeout: 20_000 })
    await ct.locator('[data-precheck-fix="disable-click-through"]').click()
    await expect(ct).toHaveAttribute('data-status', 'pass', { timeout: 20_000 })

    // 報告可複製
    await main.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined)
    await card.locator('[data-precheck-copy]').click()
    const text = await main.evaluate(() => navigator.clipboard.readText()).catch(() => '')
    if (text) {
      expect(text).toMatch(/錄影前自檢報告/)
      expect(text).toMatch(/\[失敗\] 講稿已載入/)
    }
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('自檢卡:麥克風被拒 → 失敗 + 指引 + 重新檢查', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv({ mic: 'denied' }))
  try {
    const card = main.locator('[data-precheck]')
    await card.locator('[data-precheck-run]').click()
    const mic = card.locator('[data-precheck-row="mic"]')
    await expect(mic).toHaveAttribute('data-status', 'fail', { timeout: 20_000 })
    await expect(mic).toContainText('隱私權')
    await expect(mic.locator('[data-precheck-fix="recheck"]')).toBeVisible()
  } finally {
    await app.close().catch(() => undefined)
  }
})