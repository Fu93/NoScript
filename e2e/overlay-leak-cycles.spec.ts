/**
 * 洩漏檢查(2026-10-20):浮層開關 50 次 + 切講稿 50 次(四模式輪流),
 * 以 CDP Performance 量 JS listener 數、DOM 節點、JS heap(先強制 GC);
 * 再量「播放 2 秒引擎走了多少」—— 若有雙重 RAF 迴圈,elapsed 會是 2 倍。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const EN = 'Today we discuss how a teleprompter stays smooth and stable during long sessions.'
const MODES = ['scroll', 'phrase', 'karaoke', 'bullet'] as const

test('浮層開關 52 次 + 切講稿 52 次（四模式輪流，結束在同一模式）：listener / DOM / heap 不累積，沒有雙重計時迴圈', async () => {
  test.setTimeout(240_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
    const cdp = await ov.context().newCDPSession(ov)
    await cdp.send('Performance.enable')
    const metrics = async (): Promise<Record<string, number>> => {
      // 浮層藏起來時 renderer 被節流,CDP 呼叫會卡住 → 量測前先顯示(內容不變)
      await main.evaluate(() => window.api.overlayToggle())
      await ov.waitForTimeout(300)
      if (process.env.LEAK_DEBUG) console.log('[gc]')
      let gcTimeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          cdp.send('HeapProfiler.collectGarbage'),
          new Promise<never>((_, reject) => {
            gcTimeout = setTimeout(() => reject(new Error('CDP garbage collection timed out; heap comparison would be invalid')), 15_000)
          })
        ])
      } finally {
        if (gcTimeout) clearTimeout(gcTimeout)
      }
      if (process.env.LEAK_DEBUG) console.log('[gc done]')
      await ov.waitForTimeout(200)
      const { metrics: ms } = await cdp.send('Performance.getMetrics')
      const pick = ['JSEventListeners', 'Nodes', 'JSHeapUsedSize']
      await main.evaluate(() => window.api.overlayHide())
      return Object.fromEntries(ms.filter((m) => pick.includes(m.name)).map((m) => [m.name, m.value]))
    }
    const script = (i: number): string => Array.from({ length: 40 }, (_, k) => `${i}-${k} ${i % 2 ? EN : ZH}`).join('\n')
    const cycle = async (i: number, page: Page): Promise<void> => {
      const t = Date.now()
      await main.evaluate((m) => window.api.setSettings({ overlay: { displayMode: m } }), MODES[i % 4])
      await main.evaluate((a) => window.api.overlayShow({ scriptId: a.id, title: `s${a.id}`, content: a.c }), { id: 100 + i, c: script(i) })
      await page.waitForTimeout(60)
      await main.evaluate(() => window.api.overlayHide())
      if (process.env.LEAK_DEBUG) console.log('[cycle]', i, Date.now() - t)
    }
    // 暖機(第一次掛載的模組/快取不算洩漏)
    for (let i = 0; i < 4; i++) await cycle(i, ov)
    if (process.env.LEAK_DEBUG) console.log('[warm done]')
    const m0 = await metrics()
    if (process.env.LEAK_DEBUG) console.log('[m0]', JSON.stringify(m0))
    for (let i = 0; i < Number(process.env.LEAK_N ?? 52); i++) await cycle(i, ov)
    const m1 = await metrics()
    console.log('[leak]', JSON.stringify({ m0, m1 }))
    expect(m1.JSEventListeners - m0.JSEventListeners, 'listener 數不隨開關/換稿累積').toBeLessThan(20)
    expect(m1.Nodes - m0.Nodes, 'DOM 節點不累積').toBeLessThan(400)
    expect(m1.JSHeapUsedSize / m0.JSHeapUsedSize, 'heap 不隨次數成長').toBeLessThan(1.5)
    // 雙重計時迴圈:scroll 模式播放 2 秒,引擎時間 ≈ 2 秒
    await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'phrase' } }))
    await main.evaluate((c) => window.api.overlayShow({ scriptId: 999, title: 'x', content: c }), script(1))
    await expect.poll(() => ov.evaluate(() => document.body.dataset.engineStatus), { timeout: 10_000 }).toBe('playing')
    const e0 = await ov.evaluate(() => ({ el: Number(document.body.dataset.engineElapsed), t: performance.now() }))
    await ov.waitForTimeout(2000)
    const e1 = await ov.evaluate(() => ({ el: Number(document.body.dataset.engineElapsed), t: performance.now() }))
    const ratio = (e1.el - e0.el) / (e1.t - e0.t)
    console.log('[leak] engine/wall ratio', ratio.toFixed(3))
    expect(ratio, '引擎時間 / 牆上時間(雙重迴圈會 ≈ 2)').toBeGreaterThan(0.8)
    expect(ratio).toBeLessThan(1.2)
  } finally {
    await app.close()
  }
})
