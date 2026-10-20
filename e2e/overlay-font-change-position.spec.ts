/**
 * 改字級不能讓讀到的那一行跳走(2026-10-20 審計)。
 * 舊行為:引擎 scrollPos 是像素,改字級後內容放大但像素不變 → 頂端那行往回跳
 * (30→44px 時跳回 1/3;位置越後面跳越多)。修法:engine.setOptions 依 totalH 比例換算。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const EN = 'Today we discuss how a teleprompter stays smooth and stable during long sessions.'

/** 容器頂端附近那一個字在全稿中的字元位置 */
const topOffset = (ov: Page): Promise<number> =>
  ov.evaluate(() => {
    const el = document.querySelector('[data-scroll-surface]') as HTMLElement
    const r = el.getBoundingClientRect()
    const c = document.caretRangeFromPoint(r.left + 60, r.top + 40)
    if (!c) return -1
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let off = 0
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n === c.startContainer) return off + c.startOffset
      off += (n as Text).data.length
    }
    return -1
  })

for (const lang of ['zh', 'en'] as const) {
  test(`改字級保持閱讀位置(${lang}):暫停中與播放中`, async () => {
    test.setTimeout(60_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
      const line = lang === 'zh' ? ZH : EN
      await main.evaluate((c) => window.api.overlayShow({ title: 't', content: c }), Array.from({ length: 120 }, (_, i) => `${i} ${line}`).join('\n'))
      const surf = ov.locator('[data-scroll-surface]')
      await expect.poll(() => surf.evaluate((el) => el.scrollHeight), { timeout: 15_000 }).toBeGreaterThan(4000)
      await ov.locator('[data-toolbar-shell] button[title^="暫停"]').first().click()
      await surf.evaluate((el) => (el.scrollTop = 2400))
      await ov.waitForTimeout(300)
      // 暫停中
      const p0 = await topOffset(ov)
      await main.evaluate(() => window.api.setSettings({ overlay: { fontSize: 44 } }))
      await ov.waitForTimeout(800)
      const p1 = await topOffset(ov)
      console.log(`[font-pos] ${lang} paused ${p0} → ${p1}`)
      expect(Math.abs(p1 - p0), `暫停中改字級,頂端字元位置 ${p0} → ${p1}`).toBeLessThan(lang === 'zh' ? 30 : 60)
      // 播放中
      await ov.locator('[data-toolbar-shell] button[title^="播放"]').first().click()
      await ov.waitForTimeout(500)
      const q0 = await topOffset(ov)
      await main.evaluate(() => window.api.setSettings({ overlay: { fontSize: 30 } }))
      await ov.waitForTimeout(800)
      const q1 = await topOffset(ov)
      console.log(`[font-pos] ${lang} playing ${q0} → ${q1}`)
      expect(q1 - q0, `播放中改字級,頂端字元位置 ${q0} → ${q1}`).toBeGreaterThan(lang === 'zh' ? -30 : -60)
      expect(q1 - q0).toBeLessThan(lang === 'zh' ? 40 : 80)
    } finally {
      await app.close()
    }
  })
}
