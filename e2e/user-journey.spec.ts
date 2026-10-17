/**
 * user-journey.spec.ts — 第一次使用者的完整旅程回歸測試(離線提詞機)。
 *
 * 啟動 → 浮層空狀態 → 建講稿 → 開始提詞(自動播放) → 藥丸收合/展開 →
 * 穿透與隱藏重設 → 校準與設定可達。另一條路徑:總覽頁載入範例稿直接開浮層。
 *
 * 會後報告、搶話提示與錄音轉錄已隨「面試/會議」功能移除,不再有對應步驟。
 * 執行需先 `npm run build`;測試資料隔離(AI_TP_E2E,見 playwright.config)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { revealMore } from './helpers/overlayMenu'

async function launchApp(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
  await app.waitForEvent('window', { timeout: 30_000 })
  // firstWindow 不保證是主視窗,且載入早期 URL 是 about:blank → 輪詢到兩窗各就各位
  let main: Page | undefined
  let overlay: Page | undefined
  for (let i = 0; i < 60; i++) {
    const all = app.windows()
    main = all.find((w) => !w.url().includes('overlay'))
    overlay = all.find((w) => w.url().includes('overlay'))
    if (main && overlay) break
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!main || !overlay) throw new Error(`windows not ready: ${app.windows().length}`)
  await main.waitForLoadState('domcontentloaded')
  await overlay.waitForLoadState('domcontentloaded')
  return { app, main, overlay }
}

async function navTo(main: Page, label: string): Promise<void> {
  await main.evaluate((l) => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(l))
    btn?.click()
  }, label)
  await main.waitForTimeout(400)
}

test('第一次使用者的完整流程', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launchApp()
  try {
    // 1) 啟動:兩窗皆就緒。浮層沒有講稿時應引導使用者去建講稿
    await overlay.waitForTimeout(600)
    await expect(overlay.locator('text=尚未載入講稿')).toBeVisible({ timeout: 5_000 })

    // 2) 建講稿(照 UI 一路點)
    await navTo(main, '提詞講稿')
    await main.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('新講稿'))
      btn?.click()
    })
    await main.waitForTimeout(300)
    await main
      .locator('textarea')
      .fill(
        Array.from({ length: 10 }, (_, i) => `第${i + 1}點,我們的產品願景是幫助每個人在重要場合自信地表達自己並且建立長期信心。`).join('\n')
      )

    // 3) 開始提詞 → 浮層載入 + 自動播放
    await main.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('開始提詞'))
      btn?.click()
    })
    // 自動播放:暫停鈕出現 = 正在播(展開模式 title 為「暫停(空白鍵)」)
    // (診斷教訓:短講稿會很快播完轉 completed,斷言要緊跟載入,不能先等固定秒數)
    await expect(overlay.locator('[title^="暫停"]')).toHaveCount(1, { timeout: 5_000 })

    // 4) 收合成藥丸:靈動島驗證
    await overlay.locator('[title*="收合成藥丸"]').click()
    await overlay.waitForTimeout(1_200)
    const pill = overlay.locator('.dynamic-island-pill')
    await expect(pill).toHaveCount(1)
    // 反向錨定:舊的彩色呼吸光暈與游標 specular 不得回來(它們是白邊的元凶)
    await expect(pill).toHaveClass(/lg-rim/)
    const glassState = await pill.evaluate((el) => ({
      hasDiGlowVar: el.style.getPropertyValue('--di-glow').length > 0,
      borderTop: getComputedStyle(el).borderTopWidth,
      hasSpecular: !!el.querySelector('.glass-specular')
    }))
    expect(glassState.hasDiGlowVar).toBe(false)
    expect(glassState.borderTop).toBe('0px')
    expect(glassState.hasSpecular).toBe(false)
    // 藥丸收合態的固定控制項:播放/暫停 + 展開(穿透鈕在展開模式)。
    // 求救/coaching 鈕已隨功能移除,收合態就這2顆 no-drag 控制項(少於2顆代表控制項被版面吃掉)。
    const noDrag = await pill.evaluate((el) => el.querySelectorAll('[style*="no-drag"]').length)
    expect(noDrag).toBeGreaterThanOrEqual(2)
    // 藥丸的狀態點:常規內容(非事件)時必須渲染
    await expect(pill.locator('[data-pill-dot]')).toBeVisible({ timeout: 3_000 })

    // 5) 穿透單向門:展開 → 開穿透 → 畫面上必須有一句「怎麼出來」 → 隱藏 → 再顯示 → 已解除
    await pill.locator('[title="展開完整面板"]').click()
    await overlay.waitForTimeout(1_200)
    await revealMore(overlay)
    await overlay.locator('[title^="滑鼠穿透"]').click()
    await overlay.waitForTimeout(400)
    let st = await main.evaluate(() => window.api.getSettings())
    expect(st.overlay.clickThrough).toBe(true)
    /**
     * 穿透期間浮層收不到任何滑鼠事件 —— 工具列、狀態點的 title、底欄以外的每一句話
     * 都到不了,所以底欄這一行是使用者**唯一的出口**。2026-10-16 的回報是「開下去
     * 就卡死,只能強制結束程式」,而當時畫面上一個字都沒有。
     *
     * 刻意**不**斷言特定按鍵:被別的程式佔走的熱鍵不會出現在那句裡(見
     * lib/clickThroughCopy 的 usableEscapeKeys),而衝突與否是跑這條測試的機器
     * 的狀態,不是產品的行為。斷言的是「兩個誠實版本之一」。
     */
    const escape = overlay.locator('[data-click-through-bar]')
    await expect(escape).toBeVisible({ timeout: 3_000 })
    await expect(escape).toContainText('滑鼠穿透中')
    await expect(escape).toContainText(/取回滑鼠|主視窗/)

    // 隱藏浮層**本身就是出口**(一步):設定要跟著解除,否則下次顯示時工具列又不能點
    await main.evaluate(() => window.api.overlayHide())
    await overlay.waitForTimeout(400)
    st = await main.evaluate(() => window.api.getSettings())
    expect(st.overlay.clickThrough, '隱藏浮層之後設定裡仍然是穿透中').toBe(false)

    // 再顯示 → 恢復可點(原設計的出口,不能回歸),而「穿透中」那一行要跟著消失
    await main.evaluate(() => window.api.overlayToggle())
    await overlay.waitForTimeout(600)
    st = await main.evaluate(() => window.api.getSettings())
    expect(st.overlay.clickThrough).toBe(false)
    await expect(escape).toHaveCount(0)

    // 6) 校準與設定都要到得了(四個頁面裡的其中兩個,導航必須真的生效)
    await navTo(main, '個人化校準')
    await expect(main.locator('text=個人化校準').first()).toBeVisible({ timeout: 5_000 })
    await navTo(main, '設定')
    await expect(main.locator('[data-settings-section]').first()).toBeVisible({ timeout: 5_000 })
  } finally {
    await app.close()
  }
})

test('總覽頁載入範例稿 → 浮層直接開始播放', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launchApp()
  try {
    await overlay.waitForTimeout(600)
    // 總覽是首頁;沒有講稿時有「載入範例講稿」這顆鈕(data-effect-id="demo-script")
    const demo = main.locator('[data-effect-id="demo-script"]')
    await expect(demo).toBeVisible({ timeout: 10_000 })
    await demo.click()
    // 範例稿是真的稿子:浮層應該出現正在播放的暫停鈕,而不是空狀態
    await expect(overlay.locator('[title^="暫停"]')).toHaveCount(1, { timeout: 8_000 })
    await expect(overlay.locator('text=尚未載入講稿')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
