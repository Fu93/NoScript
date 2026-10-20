/**
 * 播放中改稿存檔(同一份稿 → OverlaySync)不能讓提詞機跳回開頭、也不能自己開始播。
 * 2026-10-20 使用者角度審計抓到:同步與「開始提詞」共用 OverlayLoadScript,浮層一律
 * 重建引擎 + scrollTop=0 + 自動播放 —— 台上修一個錯字(或自動存檔)就從頭再來。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const LINE = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const body = (n: number, tag = ''): string => Array.from({ length: n }, () => `${tag}${LINE}`).join('\n')

for (const mode of ['scroll', 'phrase', 'karaoke'] as const) {
  test(`同稿同步(${mode}):播放中保持播放與位置;暫停中保持暫停與位置`, async () => {
    test.setTimeout(60_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate((m) => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260, fontSize: 30, paceCpm: 900, playCountdown: 0 } }), mode)
      await main.evaluate((c) => window.api.overlayShow({ scriptId: 7, title: 't', content: c }), body(60))
      const pos = (): Promise<number> =>
        ov.evaluate((m) => {
          if (m === 'scroll') return (document.querySelector('[data-scroll-surface]') as HTMLElement).scrollTop
          return Number(document.body.dataset.engineIndex ?? -1)
        }, mode)
      const status = (): Promise<string> => ov.evaluate(() => document.body.dataset.engineStatus ?? '')
      await expect.poll(status, { timeout: 15_000 }).toBe('playing')
      await expect.poll(pos, { timeout: 20_000 }).toBeGreaterThan(mode === 'scroll' ? 200 : mode === 'phrase' ? 100 : 1000)
      const before = await pos()
      await main.evaluate((c) => window.api.overlaySync({ scriptId: 7, title: 't', content: c }), body(60, '(修正)'))
      await expect.poll(() => ov.locator('body').innerText(), { timeout: 5_000 }).toContain('修正')
      expect(await status(), '播放中同步後仍在播放').toBe('playing')
      expect(await pos(), '同步後不跳回開頭').toBeGreaterThanOrEqual(before)
      // 暫停中同步
      await ov.locator('[data-toolbar-shell] button[title^="暫停"]').first().click()
      await expect.poll(status).toBe('paused')
      const p2 = await pos()
      await main.evaluate((c) => window.api.overlaySync({ scriptId: 7, title: 't', content: c }), body(60, '(再修)'))
      await expect.poll(() => ov.locator('body').innerText(), { timeout: 5_000 }).toContain('再修')
      await ov.waitForTimeout(600)
      expect(await status(), '暫停中同步後仍暫停(不自動播放)').toBe('paused')
      expect(Math.abs((await pos()) - p2), '暫停中同步後位置不動').toBeLessThanOrEqual(mode === 'scroll' ? 2 : 0)
      // 「開始提詞」(overlayShow)仍是從頭播
      await main.evaluate((c) => window.api.overlayShow({ scriptId: 7, title: 't', content: c }), body(60, '(三版)'))
      await expect.poll(status, { timeout: 5_000 }).toBe('playing')
    } finally {
      await app.close()
    }
  })
}
