/**
 * countdown-preference.spec.ts — 錄影前 3-2-1 倒數的「不再顯示」勾選框。
 *
 * 真的走一次 3-2-1 倒數、真的勾/取消勾那顆框,讀 localStorage('rec-countdown-off')。
 * 不需要攝影機 —— 倒數跑在錄影開始之前,測試在倒數期間取消,不會有原生存檔對話框。
 * (設定頁沒有重設入口;取消勾選的框就長在倒數浮層上。)
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

const REC_COUNTDOWN_OFF_KEY = 'rec-countdown-off'

/** 側欄導航(不靠文字 regex 找元素的地方只有側欄這一顆,它每一頁都在) */
async function navTo(main: Page, label: string): Promise<void> {
  await main.evaluate((l) => {
    const btn = Array.from(document.querySelectorAll<HTMLElement>('aside button')).find((b) =>
      (b.textContent ?? '').includes(l)
    )
    btn?.click()
  }, label)
  await main.waitForTimeout(600)
}

/**
 * 倒數偏好的**寫入端** —— 上面那條測試自己寫下的量測邊界,在同一天補上。
 *
 * 為什麼可行(當初以為不行):把倒數偏好設起來的 checkbox 長在 3-2-1 倒數浮層裡,
 * 而那個浮層跑在**錄影開始之前**。所以在倒數期間取消就結束了 —— 攝影機不會開、
 * 不會有原生存檔對話框(那個才是 video-recording.spec.ts 說的「不適合 headless」)。
 *
 * 兩件事一次釘住:
 *   1. 乾淨 profile 上按「錄影提詞」真的會跑倒數(偏好不存在 → 浮層出現);
 *   2. 那顆框**兩個方向都寫**(勾 → '1'、取消勾 → 清掉)。第二個方向原本是壞的:
 *      它是非受控 checkbox,DOM 會乖乖變回未勾選,而偏好還留著 —— 使用者看到
 *      一個沒勾的框,下一次錄影照樣不倒數。
 */
test('倒數偏好的勾選框：乾淨 profile 會跑倒數，兩個方向都真的寫進 localStorage', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '提詞講稿')
    // 空稿時「錄影提詞」是 disabled,先建立一份有內容的稿
    const create = main.locator('button', { hasText: '建立第一份講稿' })
    if (await create.count()) await create.click()
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await main.locator('textarea').fill('用來驗證倒數偏好寫入端的講稿內容。')
    await main.waitForTimeout(400)

    // 前提:這個 profile 沒有偏好 → 按下去就**一定**會跑倒數浮層
    expect(
      await main.evaluate((k) => localStorage.getItem(k), REC_COUNTDOWN_OFF_KEY),
      '前提:乾淨的 profile 不該有倒數偏好'
    ).toBeNull()
    // 3-2-1 倒數只有 3 秒:runner 慢時真實時間會讓倒數在斷言前就跑完、浮層消失。
    // 按下前把頁面時鐘凍住,倒數便停在 3,勾選的前後都不會被真實時間推走。
    await main.clock.install()
    await main.clock.pauseAt(Date.now() + 1_000)
    await main.locator('button', { hasText: '錄影提詞' }).first().click()

    const box = main
      .locator('label', { hasText: '這次之後不再顯示倒數' })
      .locator('input[type="checkbox"]')
    await expect(box, '沒有偏好時,按錄影必須先出現 3-2-1 倒數浮層').toBeVisible({ timeout: 10_000 })

    await box.check()
    expect(
      await main.evaluate((k) => localStorage.getItem(k), REC_COUNTDOWN_OFF_KEY),
      '勾選必須真的寫入偏好（這是唯一會寫入它的地方）'
    ).toBe('1')

    await box.uncheck()
    expect(
      await main.evaluate((k) => localStorage.getItem(k), REC_COUNTDOWN_OFF_KEY),
      '取消勾選必須真的清掉偏好,而不是只讓 DOM 看起來沒勾'
    ).toBeNull()

    // 收尾:取消倒數 —— 待啟動的錄影因此不會啟動(不會有原生存檔對話框)
    await main.locator('button', { hasText: '取消倒數' }).click()
    await expect(box).toHaveCount(0, { timeout: 10_000 })
  } finally {
    await app.close().catch(() => undefined)
  }
})
