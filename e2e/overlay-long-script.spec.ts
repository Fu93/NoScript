/**
 * 超長講稿(10 萬字中文 / 2 萬詞英文)在真實 Electron 浮層的成本(2026-10-19):
 *   - 載入到可捲動的時間、DOM 節點數、JS heap、強制重排(改字級)耗時
 *   - 播放中 RAF 幀間隔(p95 / max)與每幀位移誤差
 * 決定是否需要虛擬化:門檻見各 expect;量測值寫進 annotation 與 docs/research/playback-stability.md。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const ZH_LINE = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const zh = (chars: number): string => {
  const out: string[] = []
  for (let i = 0, n = 0; n < chars; i++, n += ZH_LINE.length) {
    if (i % 40 === 0) out.push(`# 第${i / 40 + 1}章`)
    out.push(ZH_LINE)
  }
  return out.join('\n')
}
const EN_LINE = 'Today we discuss how a teleprompter stays smooth and stable during long sessions, without drift or stutter.'
const en = (words: number): string => {
  const out: string[] = []
  const per = EN_LINE.split(' ').length
  for (let i = 0; i * per < words; i++) {
    if (i % 40 === 0) out.push(`# Chapter ${i / 40 + 1}`)
    out.push(EN_LINE)
  }
  return out.join('\n')
}

for (const [name, content] of [['zh100k', zh(100_000)], ['en20k', en(20_000)]] as const) {
  test(`超長講稿(${name}):載入、記憶體、重排與播放幀時在門檻內`, async () => {
    test.setTimeout(120_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
      const heap0 = await ov.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0)
      const t0 = Date.now()
      await main.evaluate((c) => window.api.overlayShow({ title: 'long', content: c }), content)
      const surf = ov.locator('[data-scroll-surface]')
      await expect.poll(() => surf.evaluate((el) => el.scrollHeight), { timeout: 60_000 }).toBeGreaterThan(20_000)
      const loadMs = Date.now() - t0
      await expect.poll(() => surf.evaluate((el) => el.scrollTop), { timeout: 20_000 }).toBeGreaterThan(1)
      const m = await ov.evaluate(async () => {
        const el = document.querySelector('[data-scroll-surface]') as HTMLElement
        const inner = el.firstElementChild as HTMLElement
        const nodes = document.getElementsByTagName('*').length
        const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0
        // 播放中幀間隔
        let a = 0
        const dts: number[] = []
        const pos: number[] = []
        await new Promise<void>((res) => {
          let last = 0
          const f = (t: number): void => {
            if (last) dts.push(t - last)
            last = t
            pos.push(el.scrollTop + (parseFloat(inner.dataset.subpixelOffset ?? '0') || 0))
            if (dts.length < 180) requestAnimationFrame(f)
            else res()
          }
          requestAnimationFrame(f)
        })
        // 強制重排:改字級後讀 scrollHeight(使用者在播放中按 A+/A− 的代價)
        const fs0 = inner.style.fontSize
        a = performance.now()
        inner.style.fontSize = '31px'
        void el.scrollHeight
        const reflowMs = performance.now() - a
        inner.style.fontSize = fs0
        void el.scrollHeight
        const s = [...dts].sort((x, y) => x - y)
        let backwards = 0
        for (let i = 1; i < pos.length; i++) if (pos[i]! < pos[i - 1]! - 0.01) backwards++
        return { nodes, heapMB: +(heap / 1048576).toFixed(1), reflowMs: +reflowMs.toFixed(1), p95: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(1), max: +(s[s.length - 1] ?? 0).toFixed(1), backwards, scrollHeight: el.scrollHeight }
      })
      // 程序實際記憶體(performance.memory 未開精確模式時是量化值,不可靠)
      const procMB = await app.evaluate(({ app: a }) =>
        Math.round(a.getAppMetrics().filter((x) => x.type === 'Tab' || x.type === 'Renderer' as string).reduce((n, x) => n + x.memory.workingSetSize, 0) / 1024)
      )
      const stats = { name, loadMs, rendererWorkingSetMB: procMB, heap0MB: +(heap0 / 1048576).toFixed(1), ...m }
      console.log('[long-script]', JSON.stringify(stats))
      test.info().annotations.push({ type: 'long-script', description: JSON.stringify(stats) })
      expect(loadMs, '送稿到可捲動').toBeLessThan(8000)
      expect(m.heapMB, 'JS heap').toBeLessThan(300)
      expect(procMB, '所有 renderer 工作集合計(主視窗 + 浮層)').toBeLessThan(1500)
      expect(m.reflowMs, '改字級的強制重排').toBeLessThan(500)
      expect(m.p95, '播放中 RAF p95').toBeLessThan(40)
      expect(m.max, '播放中最長一幀(穩態,不含改字級)').toBeLessThan(100)
      expect(m.backwards).toBe(0)
    } finally {
      await app.close()
    }
  })
}
