/**
 * 連續捲動保留作者的換行與段落(2026-11-16 深度打磨)。
 *
 * 修正前:捲動表面沒有 white-space 設定,換行全被折成空白 —— 一行一句寫好的稿變成一整片
 * 字牆,中文句與句之間還多出一個半形空格;編輯器卻寫著「空行會作為段落分隔」。
 *
 * 這條測的是使用者看得到的版面,不是 CSS 屬性:
 *   1. 單一換行 = 下一行從新的一行開始;
 *   2. 空行 = 段落間距,比一整行空白小(260px 高的浮層裡一整行空白讀起來像斷掉);
 *   3. 章節標題後面不多出一行空白;
 *   4. 原文的每一個字元都還在 DOM 裡(跳章與跟讀以字元位置換算 DOM 位置,少一個字全錯)。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const CONTENT = '# 開場\n第一行台詞。\n第二行台詞。\n\n第二段開頭。\n# 結尾\n謝謝大家。'

test('連續捲動：換行換行、空行是段落間距、標題後不空一行、字元一個不少', async () => {
  test.setTimeout(90_000)
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(async () => {
      await window.api.setSettings({
        overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, lineHeight: 1.5 }
      })
    })
    await main.evaluate((c) => window.api.overlayShow({ title: '換行', content: c }), CONTENT)
    await expect.poll(() => ov.locator('[data-scroll-surface]').innerText(), { timeout: 10_000 }).toContain('第二段開頭')
    // 暫停,版面不再動
    const pauseBtn = ov.locator('[data-toolbar-shell] button[title^="暫停"]')
    if (await pauseBtn.count()) await pauseBtn.first().click()
    await ov.evaluate(() => {
      const el = document.querySelector('[data-scroll-surface]') as HTMLElement
      el.scrollTop = 0
    })

    const m = await ov.evaluate((content) => {
      const root = document.querySelector('[data-scroll-surface] .tp-text') as HTMLElement
      const rectOf = (needle: string): DOMRect => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = (n.textContent ?? '').indexOf(needle)
          if (i >= 0) {
            const r = document.createRange()
            r.setStart(n, i)
            r.setEnd(n, i + needle.length)
            return r.getBoundingClientRect()
          }
        }
        throw new Error('找不到:' + needle)
      }
      const lineH = parseFloat(getComputedStyle(root).lineHeight)
      const heading = (root.querySelector('[data-chapter-heading]') as HTMLElement).getBoundingClientRect()
      const l1 = rectOf('第一行')
      const l2 = rectOf('第二行')
      const p2 = rectOf('第二段')
      return {
        text: root.textContent,
        content,
        lineH,
        l1Top: l1.top,
        l2Top: l2.top,
        p2Top: p2.top,
        headingBottom: heading.bottom
      }
    }, CONTENT)

    expect(m.text, '原文字元必須一個不少地留在 DOM 裡').toBe(m.content)
    const step = m.l2Top - m.l1Top
    expect(step, '單一換行:第二行要從新的一行開始(約一個行高)').toBeGreaterThan(m.lineH * 0.9)
    expect(step).toBeLessThan(m.lineH * 1.1)
    const para = m.p2Top - m.l2Top
    expect(para, '空行要比單一換行多出段落間距').toBeGreaterThan(step + 4)
    expect(para, '段落間距不能是一整行空白').toBeLessThan(step + m.lineH * 0.9)
    expect(m.l1Top - m.headingBottom, '章節標題後不能多空一行').toBeLessThan(m.lineH * 0.6)
  } finally {
    await app.close().catch(() => undefined)
  }
})
