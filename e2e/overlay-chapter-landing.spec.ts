/**
 * 跳章落點(2026-10-20 根因修正後的回歸網):
 *   scroll 模式 —— 中/英 × 短稿/超長稿(≥8000 字走 content-visibility 分段):
 *     連跳後章節標題要停在容器頂端下方 CHAPTER_JUMP_OFFSET_PX(12px)附近,誤差 < 12px。
 *     舊版 domOffsets 把「節點交界」算給上一段尾端 → 標題落在 ~90px。
 *   phrase / karaoke / bullet —— 中/英:徽章章號正確,畫面顯示目標章的開頭。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const EN = 'Today we discuss how a teleprompter stays smooth and stable during long sessions, without drift.'
function script(lang: 'zh' | 'en', chapters: number, linesPer: number): string {
  const out: string[] = []
  for (let c = 1; c <= chapters; c++) {
    out.push(lang === 'zh' ? `# 第${c}章` : `# Chapter ${c}`)
    out.push(lang === 'zh' ? `章節${c}開頭的句子。` : `Opening line of section ${c}.`)
    for (let i = 1; i < linesPer; i++) out.push(lang === 'zh' ? ZH : EN)
  }
  return out.join('\n')
}

const CASES = [
  { name: 'zh-short', lang: 'zh', content: script('zh', 8, 5) },
  { name: 'en-short', lang: 'en', content: script('en', 8, 4) },
  { name: 'zh-long', lang: 'zh', content: script('zh', 40, 80) },
  { name: 'en-long', lang: 'en', content: script('en', 30, 60) }
] as const

for (const c of CASES) {
  test(`跳章落點 scroll(${c.name})：標題停在頂端 12px 附近`, async () => {
    test.setTimeout(90_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
      await main.evaluate((content) => window.api.overlayShow({ title: 'landing', content }), c.content)
      const surf = ov.locator('[data-scroll-surface]')
      await expect.poll(() => surf.evaluate((el) => el.scrollHeight), { timeout: 30_000 }).toBeGreaterThan(1000)
      if (c.name.endsWith('long')) expect(await ov.locator('[data-cv-block]').count(), '超長稿應走分段容器').toBeGreaterThan(0)
      await ov.locator('[data-toolbar-shell] button[title^="暫停"]').first().click()
      const badge = ov.locator('[data-chapter-badge]')
      const seq = [1, 1, 1, -1] as const
      let expectCh = 1
      for (const dir of seq) {
        await ov.evaluate((d) => window.__auditForce?.('overlay.chapterStep', d), dir)
        expectCh += dir
        await expect(badge).toContainText(`第 ${expectCh} /`)
        const off = await ov.evaluate((n) => {
          const el = document.querySelector('[data-scroll-surface]') as HTMLElement
          const h = document.querySelectorAll<HTMLElement>('[data-chapter-heading]')[n - 1]!
          return h.getBoundingClientRect().top - el.getBoundingClientRect().top
        }, expectCh)
        console.log(`[landing] ${c.name} ch${expectCh} offset=${off.toFixed(1)}px`)
        expect(Math.abs(off - 12), `第 ${expectCh} 章標題距頂端 ${off.toFixed(1)}px(目標 12px)`).toBeLessThan(12)
      }
    } finally {
      await app.close()
    }
  })
}

for (const mode of ['phrase', 'karaoke', 'bullet'] as const) {
  for (const lang of ['zh', 'en'] as const) {
    test(`跳章落點 ${mode}(${lang})：徽章與畫面都是目標章的開頭`, async () => {
      test.setTimeout(60_000)
      const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
      try {
        const ov = overlay!
        await main.evaluate((m) => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }), mode)
        await main.evaluate((content) => window.api.overlayShow({ title: 'landing', content }), script(lang, 6, 4))
        const badge = ov.locator('[data-chapter-badge]')
        await expect(badge).toContainText('第 1 /', { timeout: 15_000 })
        // bullet 模式不自動播放,沒有「暫停」鈕
        const pause = ov.locator('[data-toolbar-shell] button[title^="暫停"]').first()
        if (await pause.isVisible().catch(() => false)) await pause.click()
        for (const [dir, ch] of [[1, 2], [1, 3], [-1, 2]] as const) {
          await ov.evaluate((d) => window.__auditForce?.('overlay.chapterStep', d), dir)
          await expect(badge).toContainText(`第 ${ch} /`)
          // 浮層會在中英數字間補空白(「章節 2 開頭」),所以用 regex
          const marker = lang === 'zh' ? new RegExp(mode === 'bullet' ? `第\\s?${ch}\\s?章` : `章節\\s?${ch}\\s?開頭`) : new RegExp(mode === 'bullet' ? `Chapter ${ch}` : `section\\s?${ch}(?!\\d)`)
          const readingText = ov.locator(mode === 'phrase' ? '[data-phrase-text]' : mode === 'karaoke' ? '[data-karaoke-text]' : '[data-bullet-title]')
          await expect(readingText, `${mode} 跳到第 ${ch} 章後正文應顯示該章開頭`).toContainText(marker)
        }
      } finally {
        await app.close()
      }
    })
  }
}
