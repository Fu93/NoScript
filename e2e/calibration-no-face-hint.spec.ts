/**
 * calibration-no-face-hint.spec.ts — 相機有影像卻 8 秒找不到人臉,要有提示(A3)。
 *
 * fake camera 送的是綠色測試圖(有影、無臉),正好重現旅程體驗裡的卡住:
 * 預覽沒有標記、按鈕永遠寫「等待距離穩定…」。
 * 首幀逾時(CAMERA_FIRST_FRAME_TIMEOUT_MS)不會觸發 —— 因為影像一直有送,見 lib/calibration.ts 的說明。
 *
 * 臉部模型(mediapipe wasm)載不出來時相機打不開,此時明確跳過而不是留假斷言
 * (與 calibration-escape.spec.ts 同一做法)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import { join } from 'path'
import { evidenceDir } from './helpers/evidence'

test('有影無臉 8 秒 → 顯示提示並凸顯手動輸入距離', async () => {
  test.setTimeout(90_000)
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
  try {
    const first = await app.firstWindow()
    await first.waitForLoadState('domcontentloaded')
    let main = first
    for (let i = 0; i < 40; i++) {
      if (await main.evaluate(() => !!document.querySelector('aside')).catch(() => false)) break
      const cand = app.windows().find((w) => w !== main)
      if (cand && (await cand.evaluate(() => !!document.querySelector('aside')).catch(() => false))) main = cand
      await new Promise((r) => setTimeout(r, 250))
    }
    // 原本是 evaluate + `btn?.click()`：按鈕還沒渲染時那是**靜默 no-op**，後面的
    // expect 會在錯的頁面上等不到「開啟攝影機偵測」。locator 自動等待、失敗會報。
    await main.locator('button', { hasText: '校準' }).first().click()
    const open = main.locator('button', { hasText: '開啟攝影機偵測' })
    await expect(open).toBeVisible({ timeout: 10_000 })
    await open.click()
    const opened = await main
      .locator('button', { hasText: '等待距離穩定' })
      .waitFor({ timeout: 25_000 })
      .then(() => true)
      .catch(() => false)
    test.skip(!opened, '臉部模型在此環境載不起來,相機打不開 —— 無法驗證')

    const hint = main.locator('[data-testid="no-face-hint"]')
    // 時序去隨機化:提示是「相機開啟後 8 秒仍無人臉」(單元測試 noFaceHint.test.ts 守住 8000ms 門檻),
    // 這裡不靠 runner 速度真的等 8 秒,而是用 Playwright 的假時鐘推進頁面時間。
    // 時鐘安裝點之後 performance.now/setInterval 都由我們推進,所以結果與機器快慢無關。
    await main.clock.install()
    await main.clock.pauseAt(Date.now() + 1_000) // 暫停:之後頁面時間只由 runFor 推進,不隨真實時間流動
    await main.clock.runFor(3_000)
    await expect(hint).toHaveCount(0) // 剛開(約 3 秒)時不吵人
    await main.clock.runFor(10_000)
    await expect(hint).toBeVisible({ timeout: 5_000 })
    await expect(hint).toContainText('正對鏡頭')
    await expect(hint).toContainText('光線')
    await expect(hint).toContainText('手動輸入距離')
    // 退路被凸顯:手動輸入區塊多了外框
    await expect(main.locator('[data-testid="manual-distance-block"]')).toHaveClass(/rounded-lg/)
    const evid = evidenceDir('polish')
    await main.screenshot({ path: join(evid, 'A3-no-face-hint.png') }).catch(() => undefined)
  } finally {
    await app.close().catch(() => undefined)
  }
})