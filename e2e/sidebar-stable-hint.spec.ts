/**
 * sidebar-stable-hint.spec.ts — 第十五輪：浮層入口提示晚到時，不能把側欄往下推。
 *
 * 提示要等一次 IndexedDB 查詢才決定顯不顯示。原本它排在整個版面之上，晚到的那一刻把側欄
 * （含導覽按鈕）整個往下推約 40px —— 使用者（或 Playwright）剛瞄準的按鈕滑走、點空。
 * CI 上 scripts-import 偶發「點了提詞講稿、畫面還在總覽」就是這個。
 *
 * 這條不等結果：每一幀量側欄導覽按鈕的位置，提示出現前後必須完全不動。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

test('提示晚到出現：側欄導覽按鈕的位置從頭到尾不動', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    const tops = await main.evaluate(
      () =>
        new Promise<{ tops: number[]; hintSeen: boolean }>((resolve) => {
          const tops: number[] = []
          let hintSeen = false
          const t0 = performance.now()
          const tick = (): void => {
            const btn = document.querySelector('aside nav button') as HTMLElement | null
            if (btn) tops.push(Math.round(btn.getBoundingClientRect().top * 10) / 10)
            if (document.querySelector('[data-overlay-hint]')) hintSeen = true
            if (performance.now() - t0 < 2500) requestAnimationFrame(tick)
            else resolve({ tops, hintSeen })
          }
          tick()
        })
    )
    expect(tops.tops.length, '沒有量到側欄按鈕').toBeGreaterThan(5)
    expect(tops.hintSeen, '全新資料夾應該出現浮層入口提示（否則這條測不到東西）').toBe(true)
    const min = Math.min(...tops.tops)
    const max = Math.max(...tops.tops)
    expect(max - min, `側欄導覽按鈕位置在提示出現時移動了：${[...new Set(tops.tops)].join(' → ')}`).toBeLessThanOrEqual(0.5)
  } finally {
    await app.close().catch(() => undefined)
  }
})
