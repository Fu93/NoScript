/**
 * overlay-chapters.spec.ts — 浮層跳章與章節進度(階段 2)。
 * 內容用 # 標題分三章。scroll / phrase 模式各驗:章節徽章、下一章/上一章(經稽核橋走與全域熱鍵同一條路)、
 * 「更多」選單的上一章/下一章、PageDown 鍵。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { join } from 'path'
import { evidenceDir } from './helpers/evidence'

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
    await ov.screenshot({ path: join(evidenceDir('feat'), 'stage2-chapter-badge.png') })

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
test('捲動模式:標題不顯示 # 標記、以章節分隔樣式渲染;徽章與正文不重疊', async () => {
  test.setTimeout(90_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(
      async (c) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 24 } })
        await window.api.overlayShow({ title: '章節樣式', content: c })
      },
      CONTENT
    )
    await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBe(720)
    const badge = ov.locator('[data-chapter-badge]')
    await expect(badge).toBeVisible({ timeout: 10_000 })

    // 1) 三個標題都以分隔樣式渲染:比正文小、半透明、上方有間距;# 標記寬度為 0(看不到)
    const info = await ov.evaluate(() => {
      const surface = document.querySelector('[data-scroll-surface]') as HTMLElement
      const body = surface.firstElementChild as HTMLElement
      const bodyFs = parseFloat(getComputedStyle(body).fontSize)
      const heads = [...surface.querySelectorAll('[data-chapter-heading]')] as HTMLElement[]
      return {
        bodyFs,
        n: heads.length,
        heads: heads.map((h) => {
          const cs = getComputedStyle(h)
          const mark = h.querySelector('[data-chapter-mark]') as HTMLElement
          return {
            fs: parseFloat(cs.fontSize),
            opacity: parseFloat(cs.opacity),
            mt: parseFloat(cs.marginTop),
            markW: mark.getBoundingClientRect().width,
            markText: mark.textContent,
            visibleText: h.textContent
          }
        })
      }
    })
    expect(info.n).toBe(3)
    for (const h of info.heads) {
      expect(h.fs).toBeLessThan(info.bodyFs)
      expect(h.opacity).toBeLessThan(1)
      expect(h.markW).toBe(0)
      expect(h.markText).toMatch(/^#+\s$/)
    }
    expect(info.heads[1].mt).toBeGreaterThan(10)

    // 2) 徽章與捲動正文區的 bounding box 不重疊(徽章在固定留白條,正文滑不到它底下)
    const overlap = async (): Promise<{ gap: number; surfaceBottom: number; badgeTop: number }> =>
      ov.evaluate(() => {
        const s = (document.querySelector('[data-scroll-surface]') as HTMLElement).getBoundingClientRect()
        const b = (document.querySelector('[data-chapter-badge]') as HTMLElement).getBoundingClientRect()
        return { gap: b.top - s.bottom, surfaceBottom: s.bottom, badgeTop: b.top }
      })
    const step = (dir: number): Promise<unknown> => ov.evaluate((d) => window.__auditForce?.('overlay.chapterStep', d), dir)
    for (let i = 0; i < 3; i++) {
      const o = await overlap()
      expect(o.gap, `徽章上緣(${o.badgeTop})應在正文區下緣(${o.surfaceBottom})之下`).toBeGreaterThanOrEqual(0)
      await step(1)
    }
    // 3) 正文區裡沒有任何文字落在徽章的矩形內(逐字量)
    const hit = await ov.evaluate(() => {
      const b = (document.querySelector('[data-chapter-badge]') as HTMLElement).getBoundingClientRect()
      const root = document.querySelector('[data-scroll-surface]') as HTMLElement
      const vis = root.getBoundingClientRect() // 超出捲動區的文字被裁掉看不到,只量「看得見的那一段」
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let n = 0
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
        const r = document.createRange()
        r.selectNodeContents(t)
        for (const q of r.getClientRects()) {
          const top = Math.max(q.top, vis.top)
          const bottom = Math.min(q.bottom, vis.bottom)
          if (q.width > 0 && bottom > top && q.left < b.right && q.right > b.left && top < b.bottom && bottom > b.top) n++
        }
      }
      return n
    })
    expect(hit).toBe(0)
    await ov.screenshot({ path: join(evidenceDir('feat'), 'polish-chapter-heading.png') })
  } finally {
    await app.close().catch(() => undefined)
  }
})
