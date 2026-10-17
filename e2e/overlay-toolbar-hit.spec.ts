/**
 * overlay-toolbar-hit.spec.ts — 各顯示模式 × 各字級,工具列按鈕命中率必須 100%。
 *
 * 2026-10-18 旅程體驗抓到:預設 720×260、字級 30 的「逐句短語」,正文用 justify-center
 * 置中,內容比容器高時往上溢出,蓋住頂部工具列 —— 10 顆按鈕 9 顆被文字蓋住(elementFromPoint 命中的是
 * 文字 span),真實滑鼠點「重點要點」也只點到文字,使用者出不了這個模式。
 * 之前的 e2e 只在連續捲動、預設字級下量按鈕,從沒量過其他模式。
 *
 * 斷言:每個模式、每個字級,工具列每顆按鈕的中心點 elementFromPoint 都命中按鈕自己;
 * 而且正文內容不得超出正文區(上緣不得進入工具列)。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const LONG = [
  '大家好，今天我想跟各位分享一個關於螢幕錄製與簡報表達的小故事。很多人在錄影的時候，眼睛會不自覺地往下看或往旁邊飄，觀眾一眼就能看出你在讀稿，信任感瞬間就掉了一半。',
  '第一個重點是視線。把提詞內容放在鏡頭正下方，字級調到你坐在一臂距離外也能輕鬆閱讀的大小，這樣眼睛幾乎不需要移動，看起來就像是在跟觀眾直接對話。',
  '第二個重點是節奏。每分鐘兩百四十字大約是一般人自然朗讀的速度，如果你的內容比較專業，建議再放慢一點。'
].join('\n\n')

const MODES = ['scroll', 'phrase', 'bullet', 'karaoke'] as const
const FONTS = [30, 48, 72] as const

test('各模式 × 字級(720×260):工具列按鈕命中率 100%,正文不蓋住工具列', async () => {
  test.setTimeout(180_000)
  const { app, main, overlay } = await launchApp(e2eEnv())
  try {
    const ov = overlay!
    const bad: string[] = []
    for (const mode of MODES) {
      for (const fontSize of FONTS) {
        await main.evaluate(
          async ([m, f, c]) => {
            await window.api.setSettings({
              overlay: { compact: false, lensMode: false, displayMode: m, fontSize: f, width: 720, height: 260 }
            })
            await window.api.overlayShow({ title: '錄影表達三重點', content: c })
          },
          [mode, fontSize, LONG] as const
        )
        await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBe(720)
        await ov.waitForTimeout(700)
        const r = await ov.evaluate(() => {
          const tb = document.querySelector('[data-overlay-toolbar="1"]') as HTMLElement
          const tbBottom = tb.getBoundingClientRect().bottom
          const buttons = Array.from(tb.querySelectorAll('button'))
          const covered = buttons
            .filter((b) => {
              const r = b.getBoundingClientRect()
              const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
              return !(t === b || b.contains(t))
            })
            .map((b) => b.title.slice(0, 8))
          // 正文區內所有文字節點的最上緣不得高於工具列下緣
          const body = tb.nextElementSibling as HTMLElement | null
          let minTop = Infinity
          if (body) {
            const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              if (!n.textContent?.trim()) continue
              const range = document.createRange()
              range.selectNodeContents(n)
              for (const rect of Array.from(range.getClientRects())) if (rect.height > 0) minTop = Math.min(minTop, rect.top)
            }
          }
          return { n: buttons.length, covered, minTop, tbBottom }
        })
        if (r.covered.length) bad.push(`${mode}@${fontSize}px:${r.n} 顆裡 ${r.covered.length} 顆被蓋住(${r.covered.join('/')})`)
        if (mode !== 'scroll' && r.minTop < r.tbBottom - 0.5) bad.push(`${mode}@${fontSize}px:文字上緣 ${r.minTop} 進入工具列(下緣 ${r.tbBottom})`)
      }
    }
    expect(bad, bad.join('\n')).toEqual([])
  } finally {
    await app.close().catch(() => undefined)
  }
})