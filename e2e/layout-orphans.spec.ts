/**
 * layout-orphans.spec.ts — 各頁的說明文字不能留「孤字行」(最後一行只剩 1–2 個字)。
 *
 * 第十一輪 UI/UX 審查發現校準頁有兩處:「…可以跳\n過或改手動。」「…是兩回\n事。」。
 * 這種斷行不影響功能,卻是最容易讓人覺得「這個產品沒打磨過」的細節。
 * 瀏覽器的 `text-wrap: pretty` 對 CJK 幾乎沒有作用,所以不能指望 CSS 自己處理 ——
 * 只能量:逐字取 Range 的矩形,依 top 分行,最後一行 ≤ 2 個字且整段 ≥ 2 行就是孤字行。
 *
 * 量的是真實排版(1280×800 與最小視窗 960×640),所以文案或容器寬度改動後
 * 新出現的孤字行會在這裡被抓到,而不是等使用者截圖來問。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

async function findOrphans(main: Page, label: string): Promise<string[]> {
  return main.evaluate((label) => {
    const out: string[] = []
    const els = Array.from(
      document.querySelectorAll('main p, main div, main span, main li, main label, main dd, main h1, main h2, main h3')
    )
    for (const el of els) {
      // 只量「內容全是文字或行內元素」的區塊,避免把容器與子元素重複算
      const flat = Array.from(el.childNodes).every(
        (n) => n.nodeType === 3 || (n.nodeType === 1 && getComputedStyle(n as Element).display.startsWith('inline'))
      )
      if (!flat) continue
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text.length < 14) continue
      const nodes: Text[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) nodes.push(walker.currentNode as Text)
      const lines: Array<{ top: number; n: number }> = []
      for (const t of nodes) {
        for (let i = 0; i < t.data.length; i++) {
          if (/\s/.test(t.data[i])) continue
          const r = document.createRange()
          r.setStart(t, i)
          r.setEnd(t, i + 1)
          const b = r.getBoundingClientRect()
          if (!b.width) continue
          const top = Math.round(b.top)
          const line = lines.find((l) => Math.abs(l.top - top) < 6)
          if (line) line.n++
          else lines.push({ top, n: 1 })
        }
      }
      const last = lines[lines.length - 1]
      if (lines.length >= 2 && last.n <= 2) out.push(`${label}:「…${text.slice(-24)}」(${lines.length} 行,末行 ${last.n} 字)`)
    }
    return Array.from(new Set(out))
  }, label)
}

test('四個主頁在 1280×800 與 960×640 都沒有孤字行', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchMain()
  try {
    await main.evaluate(() => localStorage.setItem('overlay-hint-off', '1'))
    const found: string[] = []
    for (const [tag, w, h] of [
      ['1280', 1280, 800],
      ['960', 960, 640]
    ] as const) {
      await app.evaluate(({ BrowserWindow }, [ww, hh]) => {
        const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('overlay'))
        win?.setSize(ww, hh)
      }, [w, h])
      for (const page of ['總覽', '提詞講稿', '個人化校準', '設定']) {
        await main.locator('aside button', { hasText: page }).first().click()
        await main.waitForTimeout(900)
        found.push(...(await findOrphans(main, `${page}@${tag}`)))
      }
    }
    expect(found, `孤字行:\n${found.join('\n')}`).toEqual([])
  } finally {
    await app.close()
  }
})
