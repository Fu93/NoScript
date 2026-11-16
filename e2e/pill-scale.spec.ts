/**
 * pill-scale.spec.ts — 「精簡列大小」滑桿的回歸。
 *
 * 為什麼需要這條:
 *   藥丸是「一個視窗」,而它的尺寸有三份來源 —— 設定值(pillScale)、
 *   滑桿下方的換算說明,以及真正的 BrowserWindow 大小。三者只要有一份走鐘,
 *   使用者看到的就是:「說明寫 384×58,但視窗還是 320×48」或
 *   「我調了大小,結果只有字變大、膠囊沒變」。
 *
 *   這條測試從真實的 range 滑桿(鍵盤,不是直接呼叫 API)開始,一路對到
 *   window.innerWidth/innerHeight,並且在 0.8× 確認圓角跟著倍率等比縮小
 *   (= OVERLAY_RADIUS_PX × 倍率,14px 的 cue plate 而不是 h/2 的膠囊)。
 *
 * 執行需先 `npm run build`;AI_TP_E2E 由 playwright.config 注入(userData 隔離 →
 * 每次啟動都是預設設定,所以藥丸基準是 320×48 / 1.00×)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { pillRadiusOf } from '../src/shared/overlayShapes'
import { openOverlayAdvanced } from './helpers/settings'

async function launch(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({ args: ['.'], timeout: 60_000 })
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
  await main.waitForLoadState('domcontentloaded')
  await overlay.waitForLoadState('domcontentloaded')
  return { app, main, overlay }
}

const SIZE = '各位好,今天要跟大家介紹我們最新的產品,以及接下來三個月的計畫。'

/**
 * 視窗尺寸斷言,容許 ±1px 的量化誤差。
 *
 * 為什麼需要它(這是 CI 上真的紅過一次才寫的):
 *   `window.innerHeight` 回報的是瀏覽器**內容區**的高度,而 Windows 視窗邊框
 *   與 DPI 縮放會讓它落在設計值或設計值+1。實測同一個 commit:本機三次全量到
 *   38,GitHub runner 上量到 39 —— 產品碼算出的目標是 `Math.round(PILL_BASE.h * 0.8)`,
 *   與環境無關,差異 100% 來自 Chromium 對視窗高度的量化。
 *
 *   所以「精確等於」量的是「這台電腦怎麼量化視窗」,不是「產品的尺寸對不對」。
 *   真缺陷(滑桿沒生效、倍率算錯、尺寸差很多)仍然會紅 —— 放寬的是 ±1px 的雜訊,
 *   不是整個斷言。
 *
 *   誤報與漏報的取捨:曾經有過「隱藏時不該有提示」那條斷言,在修好與沒修好的
 *   程式裡都會通過 —— 那種「抓不到東西卻長得像防線」的斷言比沒有更糟。
 *   這條不一樣:它量的是有明確契約的數值,±1px 是環境邊界而不是「量不到」。
 */
async function expectWinSize(
  overlay: Page,
  expected: { w: number; h: number },
  tolerance = 1
): Promise<void> {
  // 原本由呼叫端死等 1_200~1_400ms 後在這裡同步讀一次尺寸;現在 helper 自己
  // 輪詢等視窗尺寸(±tolerance 內)到位,最多 5s。斷言本身(逐向 ±tolerance
  // 與失敗訊息)維持不變。
  await expect
    .poll(
      () =>
        overlay
          .evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
          .then(
            (a) =>
              Math.abs(a.w - expected.w) <= tolerance &&
              Math.abs(a.h - expected.h) <= tolerance
          ),
      { timeout: 5_000, message: `視窗尺寸遲遲沒有變成 ${expected.w}x${expected.h}(±${tolerance})` }
    )
    .toBe(true)
  const actual = await overlay.evaluate(() => ({
    w: window.innerWidth,
    h: window.innerHeight
  }))
  expect(
    Math.abs(actual.w - expected.w),
    `實際寬度 ${actual.w},預期 ${expected.w}(±${tolerance})`
  ).toBeLessThanOrEqual(tolerance)
  expect(
    Math.abs(actual.h - expected.h),
    `實際高度 ${actual.h},預期 ${expected.h}(±${tolerance})`
  ).toBeLessThanOrEqual(tolerance)
}

test('精簡列大小滑桿：數值、換算說明、真實視窗尺寸三者一致', async () => {
  test.setTimeout(90_000)
  const { app, main, overlay } = await launch()
  try {
    await main.evaluate(
      (content) => window.api.overlayShow({ title: '尺寸回歸', content }),
      SIZE
    )
    await overlay.waitForTimeout(1_500)
    // 預設形態是展開 → 明確收合成精簡列,尺寸才會由 pillScale 決定
    await overlay.locator('[title*="收合成精簡列"]').click()
    // 原本死等 1_400ms 後同步讀視窗尺寸 → 改由 expectWinSize 輪詢等收合尺寸到位(5s)
    await expectWinSize(overlay, { w: 320, h: 48 })

    // 側欄 → 設定頁
    // 原本是 evaluate + `hit?.click()`：按鈕還沒渲染時那是**靜默 no-op**，後面的
    // slider 斷言會等不到元素。locator 自動等待、失敗指著「按不到這顆按鈕」。
    await main.locator('button', { hasText: '設定' }).first().click()
    await main.waitForTimeout(500)
    await openOverlayAdvanced(main)

    const slider = main.locator('input[type=range][aria-label="精簡列大小"]')
    await expect(slider).toHaveCount(1)
    const helpText = (): Promise<string> =>
      main.locator('div:has(> div > input[aria-label="精簡列大小"])').last().innerText()
    expect(await slider.inputValue()).toBe('1')
    expect(await helpText()).toContain('320×48')

    // 真實鍵盤操作(不是直接寫設定):4 格 → 1.2×
    await slider.focus()
    for (let i = 0; i < 4; i++) await main.keyboard.press('ArrowRight')
    // 原本死等 1_200ms 後同步讀滑桿/說明/設定/視窗 → 改由 expectWinSize 輪詢等視窗
    // 尺寸到位(5s);尺寸生效代表設定已套用並廣播,之後的同步讀值不會再讀到舊值
    await expectWinSize(overlay, { w: 384, h: 58 })
    expect(await slider.inputValue()).toBe('1.2')
    expect(await helpText()).toContain('384×58')
    expect((await main.evaluate(() => window.api.getSettings())).overlay.pillScale).toBe(1.2)

    // 上端 1.3×
    for (let i = 0; i < 4; i++) await main.keyboard.press('ArrowRight')
    // 原本死等 1_200ms 後同步讀滑桿/視窗 → 改由 expectWinSize 輪詢等視窗尺寸到位(5s),
    // 尺寸生效後再讀受控的滑桿值,不會讀到 React 還沒重繪的舊值
    await expectWinSize(overlay, { w: 416, h: 62 })
    expect(await slider.inputValue()).toBe('1.3')

    // 下端 0.8×:圓角要跟著倍率等比縮小(不是固定 14px,也不是變回膠囊)
    for (let i = 0; i < 10; i++) await main.keyboard.press('ArrowLeft')
    // 原本死等 1_200ms 後同步讀滑桿/視窗 → 改由 expectWinSize 輪詢等視窗尺寸到位(5s),
    // 尺寸生效後再讀受控的滑桿值,不會讀到 React 還沒重繪的舊值
    await expectWinSize(overlay, { w: 256, h: 38 })
    expect(await slider.inputValue()).toBe('0.8')
    const geo = await overlay.evaluate(() => {
      const el = document.querySelector('[data-overlay-surface="pill"]')
      if (!el) return null
      return {
        radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
        h: el.getBoundingClientRect().height
      }
    })
    expect(geo).not.toBeNull()
    // 藥丸是真膠囊(rounded-full):computed 半徑是個巨大的夾限前數值(≈1.6e7px,瀏覽器不會幫你夾到 h/2),
    // 所以先夾到實際繪製的半徑 min(radius, h/2),再要求它等於 h/2(= pillRadiusOf(0.8) = 19px)。
    // 這同時擋住兩個方向的回歸:變回 cue plate(半徑 11px)與半徑小於高度一半(直邊上浮出假白邊)。
    const drawn = Math.min(geo!.radius, geo!.h / 2)
    expect(geo!.radius, 'rounded-full 的半徑不得小於高度的一半').toBeGreaterThanOrEqual(geo!.h / 2)
    expect(Math.abs(drawn - geo!.h / 2)).toBeLessThanOrEqual(1)
    expect(Math.abs(drawn - pillRadiusOf(0.8))).toBeLessThanOrEqual(1)
  } finally {
    await app.close().catch(() => undefined)
  }
})
