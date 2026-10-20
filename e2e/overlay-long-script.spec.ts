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
  test(`超長講稿(${name})：載入、記憶體、重排與播放幀時在門檻內`, async () => {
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
      // 分段容器(content-visibility)後:10 萬字 ~10ms(舊版 ~90ms)
      expect(m.reflowMs, '改字級的強制重排').toBeLessThan(40)
      expect(m.p95, '播放中 RAF p95').toBeLessThan(40)
      expect(m.max, '播放中最長一幀(穩態,不含改字級)').toBeLessThan(100)
      expect(m.backwards).toBe(0)
    } finally {
      await app.close()
    }
  })
}

test('超長講稿播放中改字級：沒有長幀；暖機後 scrollHeight 準確；跳章落在章節標題', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
    await main.evaluate((c) => window.api.overlayShow({ title: 'long-font', content: c }), zh(100_000))
    const surf = ov.locator('[data-scroll-surface]')
    await expect.poll(() => surf.evaluate((el) => el.scrollTop), { timeout: 20_000 }).toBeGreaterThan(1)
    // 等初次暖機結束(沒有過期 block)
    await expect.poll(() => ov.evaluate(() => document.querySelectorAll('[data-cv-stale="1"]').length), { timeout: 20_000 }).toBe(0)
    // 量:改字級前後 3 秒的每幀間隔
    const sampling = ov.evaluate(
      () =>
        new Promise<number[]>((res) => {
          const dts: number[] = []
          let last = 0
          const t0 = performance.now()
          const f = (t: number): void => {
            if (last) dts.push(t - last)
            last = t
            if (t - t0 < 3000) requestAnimationFrame(f)
            else res(dts)
          }
          requestAnimationFrame(f)
        })
    )
    await ov.waitForTimeout(500)
    await main.evaluate(() => window.api.setSettings({ overlay: { fontSize: 34 } }))
    const dts = await sampling
    const maxFrame = Math.max(...dts)
    await expect.poll(() => ov.evaluate(() => document.querySelectorAll('[data-cv-stale="1"]').length), { timeout: 20_000 }).toBe(0)
    await ov.waitForTimeout(200)
    const acc = await ov.evaluate(() => {
      const el = document.querySelector('[data-scroll-surface]') as HTMLElement
      const lazyH = el.scrollHeight
      const blocks = [...document.querySelectorAll<HTMLElement>('[data-cv-block]')]
      blocks.forEach((b) => (b.style.contentVisibility = 'visible'))
      const fullH = el.scrollHeight
      blocks.forEach((b) => (b.style.contentVisibility = 'auto'))
      return { lazyH, fullH, blocks: blocks.length }
    })
    // 跳章:往後跳 3 章,目前章節標題應在容器頂端附近
    await ov.locator('[data-toolbar-shell] button[title^="暫停"]').first().click()
    for (let i = 0; i < 3; i++) await ov.evaluate(() => window.__auditForce?.('overlay.chapterStep', 1))
    await ov.waitForTimeout(300)
    const jump = await ov.evaluate(() => {
      const el = document.querySelector('[data-scroll-surface]') as HTMLElement
      const top = el.getBoundingClientRect().top
      const hs = [...document.querySelectorAll<HTMLElement>('[data-chapter-heading]')].map((h) => h.getBoundingClientRect().top - top)
      const near = hs.reduce((b, v) => (Math.abs(v) < Math.abs(b) ? v : b), Infinity)
      return { near, badge: document.querySelector('[data-chapter-badge]')?.textContent ?? '' }
    })
    const stats = { maxFrameMs: +maxFrame.toFixed(1), p95: +[...dts].sort((a, b) => a - b)[Math.floor(dts.length * 0.95)]!.toFixed(1), ...acc, heightErrPct: +((Math.abs(acc.lazyH - acc.fullH) / acc.fullH) * 100).toFixed(3), headingOffsetPx: +jump.near.toFixed(1), badge: jump.badge }
    console.log('[long-font]', JSON.stringify(stats))
    test.info().annotations.push({ type: 'long-font', description: JSON.stringify(stats) })
    expect(stats.heightErrPct, '暖機後 scrollHeight 與完整排版的差').toBeLessThan(0.5)
    // 落點 = CHAPTER_JUMP_OFFSET_PX(12px)。2026-10-20 前是 ~98px:domOffsets 把節點交界
    // 算給上一段尾端(見 domOffsets.locateCharOffset)
    expect(jump.near, '跳章後章節標題距容器頂端').toBeGreaterThanOrEqual(0)
    expect(jump.near, '跳章後章節標題距容器頂端').toBeLessThan(24)
    expect(jump.badge).toContain('第 4 /')
    // 主執行緒重排 ~90ms → ~10ms(分段容器);剩下的長幀是播放中捲動逼合成器等光柵化,
    // 改版面後停寫捲動 150ms(LAYOUT_SETTLE_HOLD_MS)後 box 上 83–100ms → 33–50ms。
    // Windows GPU 光柵化下的數字需使用者電腦量測。
    expect(maxFrame, '改字級前後 3 秒內最長一幀').toBeLessThan(80)
  } finally {
    await app.close()
  }
})
