/**
 * calibration-manual-distance.spec.ts — 手動觀看距離那一欄,值要可信。
 *
 * ── 為什麼需要這一條 ──
 *   校準頁的兩半不一致:瞳距那一欄有 `clampIpdMm`(那段註解自己寫著
 *   「type=number 的 min/max 擋不住手打」),手動觀看距離那一欄沒有 ——
 *   而它的值會以「已校正」的身分寫進 `personal.profile.viewingDistanceCm`,
 *   設定頁的「視距」與貼鏡的「視線偏角 ≈ N°」都讀它(gazeOffsetDeg)。
 *
 *   兩件事只有真畫面量得到,純函式一個都蓋不到:
 *     1. 輸入框 → 草稿 → 夾限 → 提交這條接線(601 進、150 出)。單元測試只證明
 *        clampViewingDistanceCm 會夾,證明不了它有被接上。
 *     2. **按鈕宣告什麼就存什麼**。原本 goToStep 的優先序是
 *        `manualDistance ?? (stable ? distanceCm : null)` —— 只要使用者先打過
 *        手動值,相機那顆「距離 60 cm，確認」按下去存進 profile 的其實是手動的
 *        數字。這裡用真旅程走完,讀的是 profile 的實際值,不是畫面上的文字。
 *
 *   刻意**不**用相機:這一條要驗的是值,而 headless 沒有相機。相機那顆鈕的
 *   優先序由 goToStep 的參數保證(見該處註解),不在這裡假裝量到了。
 *
 *   同一條旅程的第二半(這一輪補上):那個「自動滾動速度」的**來源必須誠實**。
 *   按「跳過語速量測」時,字/分退回程式裡的假設值,而畫面先前無條件寫
 *   「由 240 字/分 語速推導」—— 一句把自己的預設講成使用者實測的話,
 *   而那個值真的會寫進 profile 與 overlay.paceCpm(字/分)。
 *
 * 執行需先 `npm run build`;`e2eEnv({ audit: true })` 才會掛稽核橋。
 */
import { test, expect } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'
import { e2eEnv, envSummary } from './helpers/env'
import './helpers/auditBridge'
import { dumpFailure } from './helpers/diagnose'

test('手動觀看距離:打錯的數字被夾限,而且存進 profile 的是欄位裡的那個值', async () => {
  test.setTimeout(90_000)
  console.log(envSummary({ audit: true }))
  const { app, main } = await launchMain(e2eEnv({ audit: true }))
  try {
    // 走稽核橋的頁面導航(不用文字 regex 找側欄 —— 靜默 no-op 是記載過的坑)
    await main.evaluate((x) => window.__auditForce?.('app.navigate', x), 'calibration')

    const input = main.locator('input[placeholder="例如 60"]')
    await expect(input).toBeVisible({ timeout: 10_000 })

    // ── 1. 範圍外被夾限:601 = 想打 60、多按了一個 1(type=number 的
    //      min/max 只擋 spinner,鍵盤照樣打得進去)──
    await input.fill('601')
    await input.blur()
    await expect(input).toHaveValue('150')

    await input.fill('3')
    await input.blur()
    await expect(input).toHaveValue('25')

    // ── 2. 清空 ≠ 邊界值:未填的語意是「不知道」,不是「25」。
    //      繼續鈕必須回到不可按,否則使用者會用一個他沒選過的距離完成校準。 ──
    await input.fill('')
    await input.blur()
    await expect(main.locator('button', { hasText: '用手動距離繼續' })).toBeDisabled()

    // ── 3. 走完一次真旅程,讀 profile 的實際值 ──
    await input.fill('60')
    await main.locator('button', { hasText: '用手動距離繼續' }).click()
    await expect(main.locator('text=用自然語速朗讀下面這段文字')).toBeVisible({ timeout: 10_000 })

    // 跳過語速量測(沒有麥克風的機器唯一的活路,也是這條路徑最短路徑)
    await main.locator('button', { hasText: '跳過語速量測' }).click()
    // 步驟 2 先是「螢幕尺寸」、再是「凝視錨點」兩張單一焦點卡,各按一次下一步才到摘要
    await expect(main.locator('[data-testid=cal-screen-card]')).toBeVisible()
    await main.locator('[data-testid=cal-screen-card] button', { hasText: '下一步' }).click()
    await expect(main.locator('[data-testid=cal-gaze-card]')).toBeVisible()
    await main.locator('[data-testid=cal-gaze-card] button', { hasText: '下一步' }).click()
    await expect(main.locator('[data-testid=cal-summary]')).toBeVisible()
    // 套用頁那行寫的視距必須就是欄位裡的值
    await expect(main.locator('text=視距 60cm')).toBeVisible({ timeout: 10_000 })

    /**
     * 而「自動滾動速度」那一格必須說清楚它的來源。
     *
     * 跳過量測時,那個字/分是**程式裡的假設值**,不是這個人量到的任何東西 ——
     * 而它會真的寫進 profile 並換算成 overlay.paceCpm。先前那一行無條件寫
     * 「由 240 字/分 語速推導」,把我們的預設講成他的實測,而他沒有任何線索
     * 可以發現那個數字不是他的。負向對照:把 step 2 那行改回固定文案,這一格紅。
     */
    await expect(
      main.locator('text=尚未量測語速'),
      '沒量到語速時必須說它是假設值,不能寫成「由 240 字/分 語速推導」'
    ).toBeVisible({ timeout: 5_000 })
    await expect(main.locator('text=由量測到的')).toHaveCount(0)
    await main.locator('button', { hasText: '套用個人化設定' }).click()

    // finish() 是非同步的(onClick 不 await),所以用 poll 而不是單次讀取 ——
    // 單次讀取會變成一個「有時剛好過」的假綠燈。
    await expect
      .poll(
        async () =>
          main.evaluate(async () => (await window.api.getSettings()).personal.profile?.viewingDistanceCm ?? null),
        { timeout: 10_000, intervals: [200, 400] }
      )
      .toBe(60)
  } catch (e) {
    await dumpFailure(main, 'calibration-manual-distance', '用手動距離繼續')
    throw e
  } finally {
    await app.close().catch(() => undefined)
  }
})
