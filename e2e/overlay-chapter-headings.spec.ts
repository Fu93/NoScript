/**
 * 章節標題不是台詞(2026-10-19 用戶回報):逐句短語把「開場」放大成第一句,真正第一句被擠成「下一句」。
 * 逐句/逐詞/要點都不能把標題當作要唸的內容;章節只在角落標示,換章時短暫亮起;連續捲動保留小型分隔標示。
 */
import { test, expect, type Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const CONTENT = '# 開場\n大家好,歡迎來到今天的分享。先講結論:準備好稿子。\n\n# 練習方法\n第一步,把稿子唸出聲音。最後,謝謝大家。'

async function pause(ov: Page): Promise<void> {
  const btn = ov.locator('[data-toolbar-shell] button[title^="暫停"]')
  if (await btn.count()) await btn.first().click()
  // 滑鼠留在工具列鈕上時,底欄被說明列佔用、章節徽章依設計讓位(底部帶互斥)。
  // 這組測的是徽章本身,把游標移到正文區,模擬「按完暫停、眼睛回到稿子」。
  const box = await ov.locator('[data-toolbar-shell]').first().boundingBox()
  if (box) await ov.mouse.move(box.x + box.width / 2, box.y + box.height + 80)
}
const bigText = (ov: Page): Promise<string> =>
  ov.evaluate(() => (document.querySelector('.flex-wrap.font-semibold') as HTMLElement | null)?.textContent ?? '')

test('逐句短語 / 逐詞高亮：第一句是台詞而不是章節標題；跳章落在該章第一句；換章提示亮起', async () => {
  test.setTimeout(90_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    for (const mode of ['phrase', 'karaoke'] as const) {
      await main.evaluate(async (m) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260, fontSize: 30 } })
      }, mode)
      await main.evaluate((c) => window.api.overlayShow({ title: '章節標題', content: c }), CONTENT + `\n(${mode})`)
      await pause(ov)
      await ov.evaluate(() => window.__auditForce?.('overlay.chapterStep', -1))
      await expect.poll(() => bigText(ov), { timeout: 10_000 }).toContain('大家好')
      expect(await bigText(ov), `${mode}:標題不該被當成台詞`).not.toMatch(/開場|#/)
      const badge = ov.locator('[data-chapter-badge]')
      await expect(badge).toContainText('第 1 / 2 章 · 開場')
      await ov.evaluate(() => window.__auditForce?.('overlay.chapterStep', 1))
      await expect.poll(() => bigText(ov)).toContain('第一步')
      expect(await bigText(ov)).not.toContain('練習方法')
      await expect(badge).toContainText('第 2 / 2 章 · 練習方法')
      await expect(badge).toHaveAttribute('data-chapter-cue', '1')
      // 提示是短暫的:之後回到平常樣子
      await expect(badge).not.toHaveAttribute('data-chapter-cue', '1', { timeout: 5_000 })
      // 提示不擋正文:徽章在正文區之外(下方)
      const overlap = await ov.evaluate(() => {
        const b = document.querySelector('[data-chapter-badge]')!.getBoundingClientRect()
        const t = (document.querySelector('.flex-wrap.font-semibold') as HTMLElement).getBoundingClientRect()
        return b.top < t.bottom && b.bottom > t.top && b.left < t.right && b.right > t.left
      })
      expect(overlap, `${mode}：換章提示不能蓋到正文`).toBe(false)
      const shadow = await ov.evaluate(() => getComputedStyle(document.querySelector('[data-chapter-badge]')!).boxShadow)
      expect(shadow).toBe('none')
    }
  } finally {
    await app.close()
  }
})

test('連續捲動：章節標題是小型分隔標示（字級明顯小於正文）', async () => {
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(async (c) => {
      await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30 } })
      await window.api.overlayShow({ title: '章節標題', content: c })
    }, CONTENT)
    const h = ov.locator('[data-chapter-heading]').first()
    await expect(h).toBeVisible({ timeout: 10_000 })
    const [hs, bs] = await ov.evaluate(() => {
      const hh = document.querySelector('[data-chapter-heading]') as HTMLElement
      return [parseFloat(getComputedStyle(hh).fontSize), parseFloat(getComputedStyle(hh.parentElement!).fontSize)]
    })
    expect(hs).toBeLessThan(bs * 0.75)
  } finally {
    await app.close()
  }
})
