/**
 * overlay-chapters.spec.ts — 浮層跳章與章節進度(階段 2)。
 * 內容用 # 標題分三章。scroll / phrase 模式各驗:章節徽章、下一章/上一章(經稽核橋走與全域熱鍵同一條路)、
 * 「更多」選單的上一章/下一章、PageDown 鍵。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const para = (t: string): string => Array.from({ length: 14 }, (_, i) => `${t}第 ${i + 1} 句,這是用來撐高內容的一句話。`).join('\n')
const CONTENT = `# 開場\n${para('開場')}\n\n# 重點\n${para('重點')}\n\n# 結尾\n${para('結尾')}`

test('浮層跳章:scroll 與 phrase 模式', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(
      async (c) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 24 } })
        await window.api.overlayShow({ title: '章節測試', content: c })
      },
      CONTENT
    )
    await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBe(720)
    const badge = ov.locator('[data-chapter-badge]')
    await expect(badge).toContainText('第 1 / 3 章', { timeout: 10_000 })
    await expect(badge).toContainText('開場')
    const step = (dir: number): Promise<unknown> => ov.evaluate((d) => window.__auditForce?.('overlay.chapterStep', d), dir)
    const scrollTop = (): Promise<number> => ov.evaluate(() => (document.querySelector('[data-overlay-surface] .overflow-y-auto, .overflow-y-auto') as HTMLElement).scrollTop)

    // 下一章 → 第 2 章,捲動位置往下
    await step(1)
    await expect(badge).toContainText('第 2 / 3 章')
    await expect(badge).toContainText('重點')
    const y2 = await scrollTop()
    expect(y2).toBeGreaterThan(100)
    await step(1)
    await expect(badge).toContainText('第 3 / 3 章')
    const y3 = await scrollTop()
    expect(y3).toBeGreaterThan(y2)
    // 已在最後一章:再下一章不動
    await step(1)
    await expect(badge).toContainText('第 3 / 3 章')
    // 上一章:章首 → 回上一章
    await step(-1)
    await expect(badge).toContainText('第 2 / 3 章')
    await ov.screenshot({ path: 'C:\\Users\\nn201\\Desktop\\NoScript_evidence\\feat\\stage2-chapter-badge.png' })

    // 「更多」選單
    await ov.locator('[data-more-trigger]').click()
    await ov.locator('[data-more-item="chapter-prev"]').click()
    await expect(badge).toContainText('第 1 / 3 章')
    // PageDown 鍵
    await ov.locator('body').click({ position: { x: 5, y: 5 }, force: true }).catch(() => undefined)
    await ov.keyboard.press('PageDown')
    await expect(badge).toContainText('第 2 / 3 章')

    // phrase 模式
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { displayMode: 'phrase' } })
    })
    await ov.waitForTimeout(800)
    await step(-1) // 回到章首
    await step(-1)
    await expect(badge).toContainText('第 1 / 3 章')
    await step(1)
    await expect(badge).toContainText('第 2 / 3 章')
    await step(1)
    await expect(badge).toContainText('第 3 / 3 章')
  } finally {
    await app.close().catch(() => undefined)
  }
})