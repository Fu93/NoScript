/**
 * glass-diff.spec.ts — 玻璃折射(overlay.glass)開/關的像素差異。
 * 限制(誠實):Playwright 的頁面截圖只含頁面自己的內容,**看不到視窗後面的桌面**,
 * 而折射/模糊作用的正是視窗後面的內容。所以這裡量到的只是「頁面內可見的差異」
 * (邊緣、rim、class),不是使用者肉眼看到的折射。結果寫進 test-results/glass-diff.json。
 */
import { test, expect } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { launchApp } from './helpers/launch'

test('glass 開/關:頁面內像素差異與 class', async () => {
  test.setTimeout(80_000)
  const { app, main } = await launchApp()
  try {
    await main.evaluate(() => {
      const nav = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('提詞講稿'))
      nav?.click()
    })
    await main.waitForTimeout(500)
    await main.evaluate(() => {
      Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('新講稿') || b.textContent?.includes('建立第一份講稿'))?.click()
    })
    await main.waitForTimeout(300)
    await main.locator('textarea').fill('大家好,今天想跟大家分享三個重點。第一是我們的進度。')
    await main.evaluate(() => {
      Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('開始提詞'))?.click()
    })
    await main.waitForTimeout(2000)
    const overlay = app.windows().find((w) => w !== main)
    expect(overlay).toBeTruthy()
    if (!overlay) return
    await overlay.waitForLoadState('domcontentloaded')

    const shot = async (glass: boolean): Promise<{ b64: string; cls: boolean }> => {
      await main.evaluate((g) => (window as unknown as { api: { setSettings: (p: unknown) => Promise<unknown> } }).api.setSettings({ overlay: { glass: g } }), glass)
      await overlay.waitForTimeout(1200)
      const cls = await overlay.evaluate(() => !!document.querySelector('.glass-refract'))
      const buf = await overlay.screenshot()
      return { b64: buf.toString('base64'), cls }
    }
    const on = await shot(true)
    const off = await shot(false)

    const diff = await main.evaluate(async ([a, b]) => {
      const load = async (s: string): Promise<ImageData> => {
        const blob = await (await fetch(`data:image/png;base64,${s}`)).blob()
        const bmp = await createImageBitmap(blob)
        const c = new OffscreenCanvas(bmp.width, bmp.height)
        const ctx = c.getContext('2d')!
        ctx.drawImage(bmp, 0, 0)
        return ctx.getImageData(0, 0, bmp.width, bmp.height)
      }
      const A = await load(a)
      const B = await load(b)
      if (A.width !== B.width || A.height !== B.height) return { sizeMismatch: true, total: 0, changed: 0, maxDelta: 0 }
      let changed = 0
      let maxDelta = 0
      for (let i = 0; i < A.data.length; i += 4) {
        const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]), Math.abs(A.data[i + 3] - B.data[i + 3]))
        if (d > 8) changed++
        if (d > maxDelta) maxDelta = d
      }
      return { sizeMismatch: false, total: A.width * A.height, changed, maxDelta }
    }, [on.b64, off.b64])

    mkdirSync('test-results', { recursive: true })
    writeFileSync('test-results/glass-diff.json', JSON.stringify({ classOn: on.cls, classOff: off.cls, ...diff, pct: diff.total ? (100 * diff.changed) / diff.total : 0 }, null, 2))
    expect(off.cls).toBe(false)
  } finally {
    await app.close()
  }
})
