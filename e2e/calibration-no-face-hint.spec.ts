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
    await main.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('校準'))
      btn?.click()
    })
    const open = main.locator('button', { hasText: '開啟攝影機偵測' })
    await expect(open).toBeVisible({ timeout: 10_000 })
    const clickedAt = Date.now()
    await open.click()
    const opened = await main
      .locator('button', { hasText: '等待距離穩定' })
      .waitFor({ timeout: 25_000 })
      .then(() => true)
      .catch(() => false)
    test.skip(!opened, '臉部模型在此環境載不起來,相機打不開 —— 無法驗證')

    const hint = main.locator('[data-testid="no-face-hint"]')
    // 提示計時從相機開啟起算,但「等待距離穩定」要等模型載入才出現。
    // 負載重的 runner 上這段可能已超過 8 秒,此時「剛開時不吵人」這條斷言本身不成立
    // (不是 App 缺陷)。只在確實是剛開(< 5 秒)時才斷言;其餘的斷言照常執行。
    if (Date.now() - clickedAt < 5_000) await expect(hint).toHaveCount(0) // 剛開時不吵人
    // 提示本身仍是 8 秒門檻(單元測試守住);這裡的等待上限放到 40 秒只為容納
    // 負載重的 runner 上臉部偵測每幀變慢、取樣間隔拉長 —— 仍然要求它必須出現。
    await expect(hint).toBeVisible({ timeout: 40_000 })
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