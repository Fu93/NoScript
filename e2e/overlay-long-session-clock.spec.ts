/**
 * 60 分鐘模擬播放(page.clock,2026-10-20):四模式 × 中英。
 * clock.pauseAt 凍結自然流動後,以 clock.fastForward(250ms) 逐步推進(引擎單幀 dt 上限 250ms,見 engine.DEFAULT_MAX_TICK_DT_MS),
 * 每 10 分鐘取樣:引擎時間 vs 模擬時間(漂移)、DOM 節點、JS heap、listener 數。
 * SIM_MINUTES 可調:blocking 清單跑預設 10 分鐘(60 分鐘每條約 1~2 分鐘真實時間,8 條太久);
 * 60 分鐘的完整量測用 SIM_MINUTES=60 另跑,結果記在 docs/research/playback-stability.md。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const EN = 'Today we discuss how a teleprompter stays smooth and stable during long sessions.'
const MIN = Number(process.env.SIM_MINUTES ?? 10)

for (const lang of ['zh', 'en'] as const) {
  for (const mode of ['scroll', 'phrase', 'karaoke', 'bullet'] as const) {
    test(`${MIN} 分鐘模擬播放 ${mode}(${lang}):無漂移、DOM/記憶體不累積`, async () => {
      test.setTimeout(600_000)
      const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
      try {
        const ov = overlay!
        await main.evaluate((m) => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }), mode)
        // 夠講 60 分鐘以上:240 字/分 × 60 = 14400 字;英文 150 wpm × 60 = 9000 詞
        const n = lang === 'zh' ? 520 : 720
        await main.evaluate((c) => window.api.overlayShow({ title: 'long', content: c }), Array.from({ length: n }, (_, i) => `${i} ${lang === 'zh' ? ZH : EN}`).join('\n'))
        await ov.clock.install()
        await ov.reload()
        await ov.clock.fastForward(2000)
        // install 後時間仍會隨牆上時間自然流動(Playwright 的預設)—— 不暫停的話,
        // 測試本身花的真實秒數會被算成「漂移」(第一版量到 +5~20 秒全是這個)。
        // pauseAt 之後只有 fastForward 推進時間。
        await ov.clock.pauseAt((await ov.evaluate(() => Date.now())) + 1000)
        await expect.poll(() => ov.evaluate(() => document.body.dataset.engineStatus ?? ''), { timeout: 10_000 }).not.toBe('')
        const cdp = await ov.context().newCDPSession(ov)
        await cdp.send('Performance.enable')
        const sample = async (): Promise<Record<string, number>> => {
          await Promise.race([cdp.send('HeapProfiler.collectGarbage'), new Promise((r) => setTimeout(r, 3000))])
          const { metrics } = await cdp.send('Performance.getMetrics')
          const pick = ['JSEventListeners', 'Nodes', 'JSHeapUsedSize']
          const m = Object.fromEntries(metrics.filter((x) => pick.includes(x.name)).map((x) => [x.name, x.value]))
          const d = await ov.evaluate(() => ({ el: Number(document.body.dataset.engineElapsed), st: document.body.dataset.engineStatus ?? '' }))
          return { ...m, elapsed: d.el, playing: d.st === 'playing' ? 1 : 0 }
        }
        if (mode !== 'bullet') {
          const play = ov.locator('[data-toolbar-shell] button[title^="播放"]').first()
          if (await play.isVisible().catch(() => false)) await play.click()
          await ov.clock.fastForward(250)
        }
        const s0 = await sample()
        const samples = [s0]
        const t0 = s0.elapsed
        for (let minute = 1; minute <= MIN; minute++) {
          for (let k = 0; k < 240; k++) await ov.clock.fastForward(250)
          if (minute % 10 === 0 || minute === MIN) samples.push(await sample())
        }
        const last = samples[samples.length - 1]!
        console.log(`[sim-clock] ${mode}/${lang}`, JSON.stringify(samples.map((s) => ({ min: Math.round((s.elapsed - t0) / 60000), nodes: s.Nodes, heapMB: +(s.JSHeapUsedSize / 1e6).toFixed(1), listeners: s.JSEventListeners, playing: s.playing }))))
        if (mode === 'bullet') {
          expect(last.playing, 'bullet 不自動播放').toBe(0)
        } else {
          expect(last.playing, `${MIN} 分鐘後仍在播放(稿夠長)`).toBe(1)
          // 引擎時間 vs 模擬時間:fastForward 每步 250ms 都應被引擎完整計入
          const driftMs = last.elapsed - t0 - MIN * 60_000
          console.log(`[sim-clock] ${mode}/${lang} driftMs=${driftMs}`)
          expect(Math.abs(driftMs), '引擎時間與模擬時間的差').toBeLessThan(1000)
        }
        expect(last.Nodes - s0.Nodes, 'DOM 節點不隨時間累積').toBeLessThan(300)
        expect(last.JSEventListeners - s0.JSEventListeners, 'listener 不累積').toBeLessThan(20)
        expect(last.JSHeapUsedSize / s0.JSHeapUsedSize, 'heap 不隨時間成長').toBeLessThan(1.6)
      } finally {
        await app.close()
      }
    })
  }
}
