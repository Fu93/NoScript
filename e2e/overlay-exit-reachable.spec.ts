/**
 * overlay-exit-reachable.spec.ts — 預設尺寸(720×260)下,浮層**每一顆按鈕**都看得到、點得到。
 *
 * 症狀(使用者回報「點擊功能不是沒反應就是卡死」的可重現成因):
 *   展開態工具列內容 626px,捲動殼只有 507px;殼在視窗右緣被 overflow 切掉,
 *   「收合 / 貼鏡 / 擷取隱形 / 穿透 / 關閉」落在視窗外(x ≥ 711,視窗寬 720)。
 *   使用者看到被切一半的按鈕與一條細捲軸,點下去 = 點到視窗外 = 沒反應;
 *   「關閉」完全看不見。overlay-min-size 舊版把這個當成「full 級的現狀」放行。
 *
 * 現在的承諾(四種顯示模式 × 超長標題都成立):
 *   1. 工具列常駐的每一顆:完整在視窗內、命中測試通過;工具列沒有水平溢出(scrollW ≤ clientW)。
 *   2. 「更多」選單:觸發鈕常駐;開啟後每一項在視窗內且是命中目標;選單矩形整個在視窗內。
 *   3. 鍵盤可達:焦點在觸發鈕時 ArrowDown 開啟並聚焦第一項;方向鍵移動;Esc 關閉並把焦點還給觸發鈕;
 *      Tab 離開即關閉;點選單外面也關閉。
 *   4. 選單項真的有效果(鏡像);關閉鈕真的隱藏浮層。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const CONTENT = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 段:這一段用來確認捲動容器有實際高度。`).join('\n')
const LONG_TITLE = '這是一個非常非常長的講稿標題用來壓迫工具列的寬度預算'
const MODES = ['scroll', 'phrase', 'bullet', 'karaoke'] as const

/** 工具列上每顆按鈕(含選單項)的幾何:在視窗內?是命中目標? */
const geometry = (ov: Page) =>
  ov.evaluate(() => {
    const W = window.innerWidth
    const H = window.innerHeight
    const shell = document.querySelector('[data-toolbar-shell="1"]') as HTMLElement | null
    const rows = Array.from(document.querySelectorAll('[data-overlay-toolbar="1"] button')).map((b) => {
      const r = b.getBoundingClientRect()
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return {
        title: (b.getAttribute('title') || b.textContent || '').slice(0, 14),
        inside: r.width > 0 && r.left >= -0.5 && r.right <= W + 0.5 && r.top >= -0.5 && r.bottom <= H + 0.5,
        hit: !!t && (t === b || b.contains(t) || t.contains(b))
      }
    })
    return { W, H, shell: shell ? [shell.scrollWidth, shell.clientWidth] : null, rows }
  })

async function show(app: Parameters<typeof Promise.resolve>[0], main: Page, ov: Page, mode: string): Promise<void> {
  void app
  await main.evaluate(
    async ([m, c, title]) => {
      await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260 } })
      await window.api.overlayShow({ title, content: c })
    },
    [mode, CONTENT, LONG_TITLE] as const
  )
  await expect.poll(() => ov.evaluate(() => window.innerWidth), { timeout: 15_000 }).toBe(720)
  await ov.waitForTimeout(900)
}

test('預設 720×260：四種模式的每一顆按鈕都在視窗內且點得到；「更多」選單鍵盤可達', async () => {
  test.setTimeout(180_000)
  const { app, main } = await launchApp(e2eEnv())
  try {
    let overlay = app.windows().find((w) => w !== main)
    for (let i = 0; i < 40 && !overlay; i++) {
      await new Promise((r) => setTimeout(r, 250))
      overlay = app.windows().find((w) => w !== main)
    }
    expect(overlay, '應該要有浮層視窗').toBeTruthy()
    const ov = overlay!

    for (const mode of MODES) {
      await show(app, main, ov, mode)

      // 1. 常駐按鈕
      const g = await geometry(ov)
      expect(g.shell, `${mode}:找不到工具列殼`).not.toBeNull()
      expect(g.shell![0], `${mode}:工具列水平溢出 ${g.shell![0]} > ${g.shell![1]} —— 右側按鈕會被切到視窗外`).toBeLessThanOrEqual(
        g.shell![1] + 1
      )
      const bad = g.rows.filter((r) => !r.inside || !r.hit).map((r) => `${r.title}(inside=${r.inside},hit=${r.hit})`)
      expect(bad, `${mode}：常駐按鈕有不在視窗內/被蓋住的`).toEqual([])
      for (const p of ['收合成精簡列', '關閉', '更多']) {
        expect(g.rows.some((r) => r.title.startsWith(p)), `${mode}：找不到「${p}」`).toBe(true)
      }
      if (mode === 'phrase' || mode === 'karaoke') {
        // 計時模式的語速 ± 也是常駐
        for (const p of ['語速 -', '語速 +']) {
          expect(g.rows.some((r) => r.title.startsWith(p)), `${mode}：找不到「${p}」`).toBe(true)
        }
      }

      // 2. 選單
      await ov.locator('[data-more-trigger]').click()
      await expect(ov.locator('[data-more-popover]')).toBeVisible()
      const o = await geometry(ov)
      const menuBad = o.rows.filter((r) => !r.inside || !r.hit).map((r) => `${r.title}(inside=${r.inside},hit=${r.hit})`)
      expect(menuBad, `${mode}：選單打開後有按鈕不在視窗內/被蓋住`).toEqual([])
      for (const p of ['字體縮小', '字體放大', '鏡像', '浮層置頂置中', '開啟主視窗', '貼鏡模式', '螢幕擷取隱形', '滑鼠穿透']) {
        expect(o.rows.some((r) => r.title.startsWith(p)), `選單裡找不到「${p}」`).toBe(true)
      }
      const pop = await ov.locator('[data-more-popover]').evaluate((e) => {
        const r = e.getBoundingClientRect()
        return { l: r.left, t: r.top, r: r.right, b: r.bottom, W: innerWidth, H: innerHeight }
      })
      expect(pop.l >= 0 && pop.t >= 0 && pop.r <= pop.W + 0.5 && pop.b <= pop.H + 0.5, `${mode}：選單矩形被視窗切掉 ${JSON.stringify(pop)}`).toBe(true)
      await ov.keyboard.press('Escape')
      await expect(ov.locator('[data-more-popover]')).toHaveCount(0)
    }

    // 3. 鍵盤與點外面關閉
    await show(app, main, ov, 'scroll')
    await ov.locator('[data-more-trigger]').focus()
    await ov.keyboard.press('ArrowDown')
    await expect(ov.locator('[data-more-popover]')).toBeVisible()
    const firstFocused = await ov.evaluate(() => document.activeElement?.getAttribute('data-more-item'))
    expect(firstFocused, '開啟後焦點應在第一項').toBe('restart')
    await ov.keyboard.press('ArrowRight')
    expect(await ov.evaluate(() => document.activeElement?.getAttribute('data-more-item'))).toBe('font-down')
    await ov.keyboard.press('ArrowDown')
    expect(await ov.evaluate(() => document.activeElement?.getAttribute('data-more-item'))).toBe('mirror')
    await ov.keyboard.press('Escape')
    await expect(ov.locator('[data-more-popover]')).toHaveCount(0)
    expect(await ov.evaluate(() => document.activeElement?.hasAttribute('data-more-trigger')), 'Esc 後焦點應回到觸發鈕').toBe(true)

    await ov.locator('[data-more-trigger]').click()
    await expect(ov.locator('[data-more-popover]')).toBeVisible()
    await ov.mouse.click(40, 200) // 正文區:選單外
    await expect(ov.locator('[data-more-popover]')).toHaveCount(0)

    // 4. 選單項有效果:鏡像翻轉並寫入設定;選完選單關閉
    const mirrorBefore = await main.evaluate(async () => (await window.api.getSettings()).overlay.mirror)
    await ov.locator('[data-more-trigger]').click()
    await ov.locator('[data-more-item="mirror"]').click()
    await expect(ov.locator('[data-more-popover]')).toHaveCount(0)
    await expect
      .poll(() => main.evaluate(async () => (await window.api.getSettings()).overlay.mirror), { timeout: 10_000 })
      .toBe(!mirrorBefore)
    await ov.locator('[data-more-trigger]').click()
    await ov.locator('[data-more-item="mirror"]').click() // 還原

    // 關閉鈕真的隱藏浮層
    await ov.locator('[data-overlay-toolbar="1"] button[title^="關閉"]').click()
    await expect
      .poll(() => main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null), { timeout: 10_000 })
      .toBe(false)
  } finally {
    await app.close().catch(() => undefined)
  }
})