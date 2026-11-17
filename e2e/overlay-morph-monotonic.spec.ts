/**
 * overlay-morph-monotonic.spec.ts — 第十四輪：收合／展開的視窗尺寸必須單調變化。
 *
 * 根因（第十三輪 pill-scale 偶發紅燈挖到的）：形態旗標（compact）一寫入，main 就立刻把視窗
 * setSize 到新形態的設計尺寸（320×48），而 renderer 的彈簧還從 720×260 出發 ——
 * 於是視窗先縮成藥丸、馬上被每幀的 overlaySetSizeLive 拉回 ~650 寬、最後才真的收合。
 * 使用者看到的是約 0.7 秒的閃跳，測試看到的是「尺寸一度到位後又彈開」。
 *
 * 這條不看最終值，看**整條過程**：收合期間寬度只能一路變小、展開期間只能一路變大。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { Page } from '@playwright/test'

test('收合成精簡列、再展開：視窗寬度全程單調，不會先跳到終點又彈回', async () => {
  test.setTimeout(90_000)
  const app = await electron.launch({ args: ['.'], timeout: 60_000 })
  try {
    let main: Page | undefined
    let overlay: Page | undefined
    for (let i = 0; i < 60; i++) {
      const all = app.windows()
      main = all.find((w) => !w.url().includes('overlay'))
      overlay = all.find((w) => w.url().includes('overlay'))
      if (main && overlay) break
      await new Promise((r) => setTimeout(r, 250))
    }
    if (!main || !overlay) throw new Error('windows not ready')
    await overlay.waitForLoadState('domcontentloaded')
    await main.evaluate((content) => window.api.overlayShow({ title: '單調', content }), '各位好，今天要跟大家介紹我們最新的產品，以及接下來三個月的計畫。')
    await overlay.waitForTimeout(1_500)

    await overlay.evaluate(() => {
      const w = window as unknown as { __widths: number[] }
      w.__widths = []
      window.addEventListener('resize', () => w.__widths.push(window.innerWidth))
    })
    const settle = async (): Promise<void> => {
      let last = -1
      let stable = 0
      for (let i = 0; i < 100 && stable < 6; i++) {
        const cur = await overlay!.evaluate(() => window.innerWidth)
        stable = cur === last ? stable + 1 : 0
        last = cur
        await new Promise((r) => setTimeout(r, 60))
      }
    }
    const take = (): Promise<number[]> =>
      overlay!.evaluate(() => {
        const w = window as unknown as { __widths: number[] }
        const out = w.__widths.slice()
        w.__widths.length = 0
        return out
      })

    for (let round = 0; round < 3; round++) {
      await overlay.locator('[title*="收合成精簡列"]').click()
      await settle()
      const down = await take()
      expect(down.length, '收合期間沒有收到任何 resize').toBeGreaterThan(2)
      for (let i = 1; i < down.length; i++) {
        expect(down[i], `第 ${round + 1} 輪收合：寬度序列 ${down.join(',')} 中第 ${i} 格變大了`).toBeLessThanOrEqual(down[i - 1] + 1)
      }
      expect(Math.abs(down[down.length - 1] - 320)).toBeLessThanOrEqual(1)

      await overlay.locator('[title="展開完整面板"]').first().click()
      await settle()
      const up = await take()
      expect(up.length, '展開期間沒有收到任何 resize').toBeGreaterThan(2)
      for (let i = 1; i < up.length; i++) {
        expect(up[i], `第 ${round + 1} 輪展開：寬度序列 ${up.join(',')} 中第 ${i} 格變小了`).toBeGreaterThanOrEqual(up[i - 1] - 1)
      }
    }
  } finally {
    await app.close().catch(() => undefined)
  }
})
