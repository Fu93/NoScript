/**
 * e2e 煙霧測試 — 以真實 Electron 進程啟動 app,走真 IPC 鏈
 * (v3 e2e/teleprompter-flow.spec.js 的精神,配新專案架構)
 *
 * 執行前需先 `npm run build`(測試載入 out/ 產物)。
 */
import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { revealMore } from './helpers/overlayMenu'
import { launchApp as launchMain } from './helpers/launch'

/**
 * 用共用 helper 啟動,而不是自己寫 `app.firstWindow()`。
 *
 * 這不是重構洁癖 —— 是因為 `firstWindow()` **不保證是主視窗**:主視窗與浮層都
 * loadFile 同一個 index.html(浮層只多一個 `#/overlay` hash),而浮層可能先完成 load。
 * 本檔案原本自己寫 firstWindow(),於是「浮層 = windows().find(w => w !== main)」
 * 會在 firstWindow() 拿到浮層時**指向主視窗**。症狀是浮層提示怎麼等都不出現
 * (因為那個「浮層」其實是 dashboard),而錯誤訊息完全看不出真正原因。
 *
 * helpers/launch.ts 以 `aside`(側欄)辨識主視窗 —— 只有主視窗有。
 * 完整說明見那份檔案的註解。
 */
async function launchApp(): Promise<{ app: ElectronApplication; main: Page }> {
  const { app, main } = await launchMain()
  return { app, main }
}

test('啟動後有主視窗 + 浮層視窗,標題正確', async () => {
  const { app, main } = await launchApp()
  try {
    // renderer 側標題
    expect(await main.title()).toBe('真詞 ScriptZen')
    // 浮層視窗與主視窗同時建立,但載入完成有先後 → 輪詢等待
    await expect
      .poll(() => app.windows().length, { timeout: 15_000, intervals: [500, 1_000, 2_000] })
      .toBeGreaterThanOrEqual(2)
  } finally {
    await app.close()
  }
})

test('preload 橋接可用:appInfo 回傳版本與平台', async () => {
  const { app, main } = await launchApp()
  try {
    const info = await main.evaluate(() => window.api.appInfo())
    expect(info.version).toBeTruthy()
    expect(info.platform).toBe('win32')
    expect(info.userDataPath).toContain('ai-teleprompter')
    // e2e 進程以 AI_TP_E2E=1 啟動,除錯能力必須是關的:否則除錯面板會出現在
    // 每一張稽核截圖與 DOM 稽核裡,量到的就不是使用者所見(見 src/main/debug.ts)
    expect(info.debug).toBe(false)
  } finally {
    await app.close()
  }
})

test('設定頁「疑難排解」顯示產品名與版本(關於)', async () => {
  const { app, main } = await launchApp()
  try {
    const info = await main.evaluate(() => window.api.appInfo())
    await main.evaluate(() => {
      const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent?.includes('設定')) as HTMLElement | undefined
      b?.click()
    })
    const about = main.locator('[data-testid="about-version"]')
    await expect(about).toContainText('真詞 ScriptZen', { timeout: 10_000 })
    await expect(about).toContainText(`版本 ${info.version}`)
  } finally {
    await app.close()
  }
})

test('設定讀寫經 IPC 生效', async () => {
  const { app, main } = await launchApp()
  try {
    const settings = await main.evaluate(() => window.api.getSettings())
    // 持久化設定可能被使用者改過 → 驗證結構與合法值域,不假設具體值
    expect(['scroll', 'phrase', 'bullet', 'karaoke']).toContain(settings.overlay.displayMode)
    expect(['local', 'cloud']).toContain(settings.stt.engine)
    // 寫入→讀回往返
    const roundTrip = await main.evaluate(async () => {
      const prev = (await window.api.getSettings()).overlay.rate
      await window.api.setSettings({ overlay: { rate: 1.5 } })
      const after = (await window.api.getSettings()).overlay.rate
      await window.api.setSettings({ overlay: { rate: prev } })
      return after
    })
    expect(roundTrip).toBe(1.5)
  } finally {
    await app.close()
  }
})

/**
 * P2:執行中拔螢幕 / 改解析度會讓浮層座標失效而「靜默消失」——
 * 使用者在台上沒有任何錯誤提示,只能靠盲按熱鍵猜。
 * 這支測試兩個出口:重新顯示時的自動拉回,與工具列的「置中」按鈕。
 */
test('浮層掉出畫面:自動拉回 + 工具列「置中」按鈕', async () => {
  const { app, main } = await launchApp()
  test.setTimeout(60_000)
  try {
    await expect
      .poll(() => app.windows().length, { timeout: 15_000, intervals: [500, 1_000, 2_000] })
      .toBeGreaterThanOrEqual(2)
    const overlayPage = app.windows().find((w) => w !== main)!
    await overlayPage.waitForLoadState('domcontentloaded')
    await main.evaluate(() => window.api.overlayShow({ title: '置中測試', content: '測試內容' }))

    // 浮層與主視窗共用同一份 index.html,標題都是「真詞 ScriptZen」,
    // 只能用 URL hash(#/overlay)區分 —— 這也是先前測試抓錯視窗的原因。
    const overlayId = await app.evaluate(({ BrowserWindow }) => {
      // dev 是 #/overlay、packaged 是 #overlay(win.loadFile 的 hash 會吃掉斜線),兩種都收
      const isOverlay = (u: string): boolean => u.endsWith('#overlay') || u.endsWith('#/overlay')
      const w = BrowserWindow.getAllWindows().find((x) => isOverlay(x.webContents.getURL()))
      return w ? w.id : -1
    })
    expect(overlayId).toBeGreaterThan(0)

    const posOf = (): Promise<number> =>
      app.evaluate(({ BrowserWindow }, id) => {
        const w = BrowserWindow.fromId(id)
        return w && !w.isDestroyed() ? w.getPosition()[0] : Number.POSITIVE_INFINITY
      }, overlayId)
    const shoveOffscreen = (): Promise<void> =>
      app.evaluate(({ BrowserWindow }, id) => {
        BrowserWindow.fromId(id)?.setPosition(-4000, -4000)
      }, overlayId)

    // 模擬「執行中拔掉螢幕」:推到遠離任何螢幕的座標
    await shoveOffscreen()
    // 先確認前提成立,避免測試在「其實沒推出去」的假前提下通過
    expect(await posOf()).toBeLessThan(-3000)

    // 出口 1:自動防護 —— 重新顯示時 setOverlayVisible 會先 ensureOverlayOnScreen
    await main.evaluate(() => window.api.overlayShow({ title: '置中測試', content: '測試內容' }))
    await expect.poll(posOf).toBeGreaterThan(-3000)

    // 出口 2:使用者手動 —— 工具列「置中」按鈕
    await shoveOffscreen()
    expect(await posOf()).toBeLessThan(-3000)

    const workArea = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)
    // 用 DOM click 而非真實指標點擊:浮層是 transparent + alwaysOnTop 的無邊框視窗,
    // 真實點擊還要過 Playwright 的 actionability(命中測試)檢查,在滿載時會不穩。
    // 而這裡要驗證的是「按鈕 → preload → IPC → 視窗移動」這條鏈,不是浮層的點擊穿透
    // ——穿透由 setOverlayVisible 處理,另有測試涵蓋。
    await revealMore(overlayPage)
    await overlayPage.locator('button[title^="浮層置頂置中"]').dispatchEvent('click')
    // 落在工作區內,而不只是「x 座標變正」
    await expect.poll(posOf).toBeGreaterThan(workArea.x - 10)
    await expect.poll(posOf).toBeLessThan(workArea.x + workArea.width)
  } finally {
    await app.close()
  }
})
