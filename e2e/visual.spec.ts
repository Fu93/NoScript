/**
 * 視覺驗證 — 啟動真實 app,逐一觸發本輪 Polish 的功能並截圖存檔。
 * 執行:npx playwright test e2e/visual.spec.ts(需先 npm run build)
 *
 * 觸發路徑皆為真實使用者操作(可重現):
 * - 浮層:開浮層 → 收合成精簡列(折射功能已移除)
 *
 * 產出(test-results/screenshots/,gitignored;刻意刷新文件截圖用 scripts/capture-ui.mjs):
 * - 14-pill-refraction.png    藥丸折射 + specular(CSS 變數注入後)
 * - 15-overlay-refraction.png 展開浮層狀態
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

/**
 * 用共用 helper 而不是自己寫 firstWindow()。
 * 理由見 helpers/launch.ts:主視窗與浮層同一個檔案,firstWindow() 拿到浮層
 * 是真的會發生,而浮層裡沒有側欄也沒有 `.toast-item` —— 於是這支測試會在
 * 30 秒後以「Timeout exceeded while waiting on the predicate」失敗,看不出原因。
 * 本檔案是全量跑時偶發失敗、單獨跑必綠的其中一個。
 */
async function launchApp(): Promise<{ app: Awaited<ReturnType<typeof launchMain>>['app']; main: Page }> {
  const { app, main } = await launchMain()
  return { app, main }
}

/**
 * 側欄切頁。原本是 `void main.evaluate` + `nav?.click()`：不 await、按鈕還沒
 * 渲染時靜默 no-op，雙重問題 —— 點擊可能整個沒發生，後面的步驟全在錯的頁面上。
 * 用真的 locator 會自動等元素出現、可點，失敗時直接指著「按不到這顆按鈕」。
 */
async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('button', { hasText: label }).first().click()
}

test('藥丸折射 + 輪廓光截圖', async () => {
  const { app, main } = await launchApp()
  test.setTimeout(60_000)
  try {
    await navTo(main, '提詞講稿')
    await main.waitForTimeout(500)
    // locator 自動等待:evaluate + `btn?.click()` 在按鈕未渲染時是靜默 no-op
    await main.locator('button', { hasText: '新講稿' }).first().click()
    await main.waitForTimeout(300)
    await main.locator('textarea').fill('大家好,今天想跟大家分享三個重點。第一是我們的進度,第二是遇到的挑戰,第三是接下來的計畫。')
    await main.waitForTimeout(200)
    // locator 自動等待:evaluate + `btn?.click()` 在按鈕未渲染時是靜默 no-op
    await main.locator('button', { hasText: '開始提詞' }).first().click()
    await main.waitForTimeout(2000)

    const overlay = app.windows().find((w) => w !== main)
    expect(overlay).toBeTruthy()
    if (!overlay) return
    await overlay.waitForLoadState('domcontentloaded')
    await overlay.waitForTimeout(800)

    // **這條斷言是補上一個真正的量測缺口,不是錦上添花。**
    //
    // 這支測試原本只驗浮層的**外觀**(hasFilter / filterId / hasRefractClass),
    // 所以「浮層開了但沒帶到講稿內容」這種狀態一直是全綠 —— 而那就是使用者
    // 對著一片空白講整場會議。scripts/audit-journey.mjs 這一輪才把它補上,
    // 證據取自**另一個視窗的實際文字**,不是主視窗按鈕的狀態。
    //
    // 為什麼值得寫進 e2e:稽核是「每次發布跑一次」,而這是使用者 100% 會走
    // 的主流程 —— 它值得有一條每次都跑的回歸。
    const SENTINEL = '大家好,今天想跟大家分享三個重點'
    const overlayText = await overlay.evaluate(() => document.body?.innerText || '')
    expect(
      overlayText,
      '浮層必須真的帶到剛剛輸入的講稿內容 —— 只驗外觀會讓「空白浮層」一直通過'
    ).toContain(SENTINEL)

    // 15:展開浮層整體狀態
    await overlay.screenshot({ path: 'test-results/screenshots/15-overlay-refraction.png' })

    // 收合成精簡列
    await overlay.locator('[title*="收合成精簡列"]').click()
    await overlay.waitForTimeout(1200) // 等 morph 彈簧收斂

    const info = await overlay.evaluate(() => ({
      hasRim: !!document.querySelector('.lg-rim')
    }))

    // 輪廓改由 CSS 的方向性 rim light 表達;游標 specular 與彩色呼吸光暈
    // 都已移除(見 CHANGELOG 的 Liquid Glass 改版),這裡確保它們不會回來。
    expect(info.hasRim).toBe(true)
    const removed = await overlay.evaluate(() => ({
      spec: !!document.querySelector('.glass-specular'),
      glow: getComputedStyle(document.querySelector('.dynamic-island-pill')!, '::before').content
    }))
    expect(removed.spec).toBe(false)
    expect(removed.glow).not.toContain('""') // 舊的呼吸光暈 ::before 已不存在

    // 藥丸幾何的兩條反向錨定:
    //  1. 藥丸是真膠囊(rounded-full,半徑 = 高/2,與 pillRadiusOf 同源):computed 半徑是夾限前的
    //     巨大數值,所以量實際繪製的半徑 min(radius, h/2),它必須等於 h/2;
    //     radius 本身不得小於 h/2(小於就是直邊上浮出假白邊的那種形狀)。
    //  2. 藥丸 root **不能**有任何動畫:舊版的 content-morph-in(delay 120ms +
    //     fill both)讓 morph 的前 120ms 整顆膠囊是空白的,那是量得到的缺陷。
    const island = await overlay.evaluate(() => {
      const el = document.querySelector('.dynamic-island-pill')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
        h: r.height,
        w: r.width,
        animations: el.getAnimations().length
      }
    })
    expect(island).not.toBeNull()
    expect(island!.radius, 'rounded-full 的半徑不得小於高度的一半').toBeGreaterThanOrEqual(island!.h / 2)
    expect(Math.abs(Math.min(island!.radius, island!.h / 2) - island!.h / 2)).toBeLessThanOrEqual(1)
    expect(island!.w / island!.h).toBeLessThan(7) // 比例:不再是 8:1 的狀態列
    expect(island!.animations).toBe(0)

    await overlay.waitForTimeout(400)
    await overlay.screenshot({ path: 'test-results/screenshots/14-pill-refraction.png' })
  } finally {
    await app.close()
  }
})
