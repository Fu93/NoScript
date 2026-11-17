/**
 * 第十二輪 P3-2：10.8 萬字「單一長段、沒有任何換行／章節標題」的稿子。
 * 舊行為：整份是一個 content-visibility 塊，每次重排要排版 10 萬字（~0.7 秒／次），
 *   顯示時排了 6 次 → 主執行緒停住 ~9 秒、內容 ~18 秒後才出現。
 * 修正後：長文字再切成 ~2500 字的塊（blockSplit.ts），文字內容不變。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const SENT = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定，不漂移也不卡頓。'
const giant = (chars: number): string => SENT.repeat(Math.ceil(chars / SENT.length))

for (const [name, content] of [['單行 10.8 萬字（有句號）', giant(108_000)], ['單行 10 萬字（完全無標點）', '字'.repeat(100_000)]] as const) {
  test(`超長單段：${name}不再卡住浮層`, async () => {
    test.setTimeout(120_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
      const t0 = Date.now()
      await main.evaluate((c) => window.api.overlayShow({ title: 'giant', content: c }), content)
      const surf = ov.locator('[data-scroll-surface]')
      await expect.poll(() => surf.evaluate((el) => el.scrollHeight), { timeout: 60_000 }).toBeGreaterThan(20_000)
      const loadMs = Date.now() - t0
      const m = await ov.evaluate(() => {
        const blocks = document.querySelectorAll('[data-cv-block]')
        const text = [...blocks].map((b) => b.textContent ?? '').join('')
        // 強制重排（播放中按 A+）
        const inner = (document.querySelector('[data-scroll-surface]') as HTMLElement).firstElementChild as HTMLElement
        const fs0 = inner.style.fontSize
        const a = performance.now()
        inner.style.fontSize = '31px'
        void inner.scrollHeight
        const reflowMs = performance.now() - a
        inner.style.fontSize = fs0
        return { blocks: blocks.length, textLen: text.length, reflowMs }
      })
      test.info().annotations.push({ type: 'giant-line', description: JSON.stringify({ loadMs, ...m }) })
      // 結構：被切成很多塊，文字一字不少
      expect(m.blocks).toBeGreaterThanOrEqual(20)
      expect(m.textLen).toBe(content.length)
      // 舊碼：載入 ~18 s、單次重排 ~700 ms；新碼：兩者都在 1/5 以內（門檻留足 CI 餘裕）
      expect(loadMs).toBeLessThan(9_000)
      expect(m.reflowMs).toBeLessThan(400)
    } finally {
      await app.close()
    }
  })
}
