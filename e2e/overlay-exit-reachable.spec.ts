/**
 * overlay-exit-reachable.spec.ts — 預設尺寸(720×260)下,浮層的「出口」必須點得到。
 *
 * 症狀(使用者回報「點擊功能不是沒反應就是卡死」的一個可重現成因):
 *   展開態工具列內容 626px,捲動壳只有 507px;壳在視窗右緣被 overflow 切掉,
 *   「收合 / 貼鏡 / 擷取隱形 / 穿透 / 關閉」落在視窗外(x ≥ 711,視窗寬 720)。
 *   使用者看到的是被切一半的按鈕與一條細捲軸,點下去 = 點到視窗外 = 沒反應;
 *   「關閉」更是完全看不見。overlay-min-size 把這個當成「full 級的現狀」放行。
 *
 * 承諾:收合與關閉(每一級的出口)在預設尺寸下完整在視窗內且是命中目標;
 *   其餘尾端按鈕可用滑鼠滾輪(垂直滾輪 → 水平捲動)到達。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const CONTENT = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段:這一段用來確認捲動容器有實際高度。`).join('\n')

test('預設 720×260:收合與關閉在視窗內且點得到;滾輪可捲到尾端', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    let overlay = app.windows().find((w) => w !== main)
    for (let i = 0; i < 40 && !overlay; i++) {
      await new Promise((r) => setTimeout(r, 250))
      overlay = app.windows().find((w) => w !== main)
    }
    expect(overlay, '應該要有浮層視窗').toBeTruthy()
    const ov = overlay!
    await main.evaluate(
      async ([content]) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260 } })
        await window.api.overlayShow({ title: '出口可達', content })
      },
      [CONTENT]
    )
    await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBe(720)
    await ov.waitForTimeout(900)

    const probe = (prefix: string) =>
      ov.evaluate((p) => {
        const b = Array.from(document.querySelectorAll('[data-overlay-toolbar="1"] button')).find((x) =>
          (x.getAttribute('title') || '').startsWith(p)
        )
        if (!b) return { found: false, inside: false, hit: false }
        const r = b.getBoundingClientRect()
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const t = document.elementFromPoint(cx, cy)
        return {
          found: true,
          inside: r.left >= 0 && r.right <= window.innerWidth + 0.5 && cy >= 0 && cy <= window.innerHeight,
          hit: !!t && (t === b || b.contains(t) || t.contains(b))
        }
      }, prefix)

    for (const p of ['收合成藥丸', '關閉']) {
      const r = await probe(p)
      expect(r.found, `找不到「${p}」`).toBe(true)
      expect(r.inside, `「${p}」不在 720×260 的可見區內(被工具列的 overflow 切掉)`).toBe(true)
      expect(r.hit, `「${p}」不是命中目標`).toBe(true)
    }

    // 垂直滾輪 → 水平捲動:尾端的貼鏡/擷取/穿透可達
    const before = await ov.evaluate(() => document.querySelector('[data-toolbar-shell="1"]')!.scrollLeft)
    const box = await ov.evaluate(() => {
      const r = document.querySelector('[data-toolbar-shell="1"]')!.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    await ov.mouse.move(box.x, box.y)
    await ov.mouse.wheel(0, 300)
    await expect
      .poll(() => ov.evaluate(() => document.querySelector('[data-toolbar-shell="1"]')!.scrollLeft), {
        message: '垂直滾輪沒有帶動工具列水平捲動(尾端按鈕只能靠看不見的捲軸)'
      })
      .toBeGreaterThan(before)
    const tail = await probe('貼鏡模式')
    expect(tail.inside, '滾輪捲到尾端後,「貼鏡模式」仍不在可見區內').toBe(true)

    // 真的按「關閉」:浮層隱藏
    await ov.locator('[data-overlay-toolbar="1"] button[title^="關閉"]').click()
    await expect
      .poll(() => main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null), { timeout: 10_000 })
      .toBe(false)
  } finally {
    await app.close().catch(() => undefined)
  }
})