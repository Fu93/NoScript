/**
 * pill-notice.spec.ts — 藥丸的「島上才看得到」的回歸。
 *
 * 結構性原因:**島(藥丸)上只有一條訊息通道**,而展開面板底部那一區在藥丸模式
 * 根本沒有渲染 —— 跟讀訊息(載入模型 X% / 聆聽中 / 跟讀啟動失敗)只長在展開面板
 * 底部,用藥丸的人完全靜默:他按了跟讀,麥克風有沒有開、失敗沒失敗,畫面上一句話
 * 都沒有。這正是前一輪修隱私問題要解掉的狀況,卻只在藥丸下復發。
 *
 * 執行需先 `npm run build`;AI_TP_E2E 由 playwright.config 注入。
 *
 * 註:「Panic 出卡時藥丸自動展開」那段已隨求救功能移除(救援卡/熱鍵全數下架)一併刪除。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

async function launch(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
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

test('藥丸不會吞掉跟讀訊息', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launch()
  try {
    await main.evaluate(() =>
      window.api.overlayShow({
        title: '通知回歸',
        content: '各位好,今天要跟大家介紹三個重點。這是用來測試跟讀提示的講稿內容。'
      })
    )
    // ── 跟讀訊息必須在藥丸上補位 ──
    const followBtn = overlay.locator('[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]')
    // 原本死等 1_500ms 後才數跟讀鈕(count() 不等待)→ 改由 toHaveCount 輪詢等它出現(5s)
    await expect(followBtn).toHaveCount(1, { timeout: 5_000 })
    await followBtn.click()
    await overlay.waitForTimeout(400)
    // 收合成精簡列(藥丸才是被驗的對象;展開面板底部的狀態條不在藥丸上)。
    // 原本死等 1_500ms 後用 count()>0 判斷要不要收合(不等待,按鈕未渲染會靜默跳過):
    // 上面已等跟讀鈕出現(=已展開、收合鈕必在場)→ 改成等收合鈕出現後無條件點擊(5s)
    const collapseBtn = overlay.locator('[title*="收合成精簡列"]')
    await expect(collapseBtn).toHaveCount(1, { timeout: 5_000 })
    await collapseBtn.click()
    const pill = overlay.locator('.dynamic-island-pill')
    // 原本死等 1_500ms 等藥丸出現 → 改由 toHaveCount 輪詢等待(5s)
    await expect(pill).toHaveCount(1, { timeout: 5_000 })
    // 三種狀態都算通過(哪一種取決於此環境能不能載入 Whisper 模型):
    // 重點是「藥丸上有訊息」而不是「訊息內容是什麼」——修正前這裡恆為空白。
    await expect(pill.locator('text=/跟讀啟動失敗|載入(語音)?模型|聆聽中/').first()).toBeVisible({
      timeout: 20_000
    })
  } finally {
    await app.close().catch(() => undefined)
  }
})
