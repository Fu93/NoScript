/**
 * playtest3.spec.ts — 第三輪真機 playtest:前兩輪未覆蓋的日常旅程
 * 1. 設定頁改熱鍵 → 衝突警告(熱鍵區從未有任何 e2e 觸碰)
 * 執行需先 npm run build;AI_TP_E2E=1 由 playwright.config 注入(資料隔離)。
 *
 * 註:「場景包 → Panic 救援卡」那段已隨求救功能移除(救援卡/場景包 UI 全數下架)一併刪除。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

async function launchApp(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
  await app.waitForEvent('window', { timeout: 30_000 })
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

/**
 * 側欄切頁。原本是 evaluate + `btn?.click()`：按鈕還沒渲染時那是**靜默 no-op**，
 * 後面的 selectOption 會在錯的頁面上失敗。locator 自動等元素出現、可點，
 * 失敗時直接指著「按不到這顆按鈕」（寫法同 blindspot.spec.ts 的 navTo）。
 */
async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('button', { hasText: label }).first().click()
  await main.waitForTimeout(400)
}

test('熱鍵設定 → 衝突警告 → 設定持久化', async () => {
  const { app, main } = await launchApp()
  test.setTimeout(60_000)
  try {
    await navTo(main, '設定')

    // 以選項值定位(設定頁 select 順序依 provider/engine 條件渲染,索引不可靠)
    const playPauseSelect = main.locator('select:has(option[value="Alt+K"])')
    await playPauseSelect.selectOption('Control+Alt+S')
    // 原本死等 400ms 後同步讀設定 → 改輪詢等 hotkeys.playPause 寫入生效(5s)
    await expect
      .poll(
        () => main.evaluate(() => window.api.getSettings()).then((s) => s.hotkeys.playPause),
        { timeout: 5_000 }
      )
      .toBe('Control+Alt+S')

    // 2) 製造衝突:各熱鍵 select 的選項集合刻意互斥(預防優於警告),UI 下拉無法做出衝突;
    //    衝突警告的實際防線是 settings.json 手改等路徑 → 用同條 IPC 鏈(setSettings)製造。對照鍵用已綁定的 speedDown(panicRescue 已隨求救功能移除,不再是註冊項目)。
    await main.evaluate(() => window.api.setSettings({ hotkeys: { speedDown: 'Control+Alt+S' } }))
    await expect(main.locator('text=熱鍵衝突')).toBeVisible({ timeout: 5_000 })

    // 3) 解除衝突:speedDown 改回預設 Alt+Down → 警告消失
    await main.evaluate(() => window.api.setSettings({ hotkeys: { speedDown: 'Alt+Down' } }))
    await expect(main.locator('text=熱鍵衝突')).toHaveCount(0, { timeout: 5_000 })

    // 4) 收尾還原預設(e2e 隔離 userData,但保持斷言可重複)
    await playPauseSelect.selectOption('Alt+K')
    // 原本死等 300ms 後同步讀設定 → 改輪詢等 hotkeys.playPause 還原生效(5s)
    await expect
      .poll(
        () => main.evaluate(() => window.api.getSettings()).then((s) => s.hotkeys.playPause),
        { timeout: 5_000 }
      )
      .toBe('Alt+K')
  } finally {
    await app.close()
  }
})