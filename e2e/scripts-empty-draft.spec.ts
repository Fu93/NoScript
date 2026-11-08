/**
 * scripts-empty-draft.spec.ts — 全新使用者的第一個畫面:空的講稿。
 *
 * ── 這條守的是「新講稿之後,畫面上沒有人告訴他為什麼不能按」──
 *
 *   提詞講稿頁的兩顆主按鈕(「開始提詞」與「錄影提詞」)在空稿時是 disabled,
 *   而它們身上的 title 是**看不到的**:Chromium 不對 disabled 的表單控制項派送
 *   滑鼠事件,所以 tooltip 永遠不會出現。使用者按完「新講稿」看到的是兩顆灰掉
 *   的鈕加一片空白 —— 而畫面上一句話都沒有。所以現在有一條寫在畫面裡的說明列
 *   (data-scripts-empty-hint),這條測試就是量它:有沒有出現、寫了內容之後
 *   有沒有消失、按鈕有沒有真的解鎖。
 *
 * ── 同一條測試裡為什麼還有估時 ──
 *
 *   那兩顆鈕旁邊就是「約 N 分鐘」,而它原本是**固定的 240 字/分**,與浮層
 *   實際的節奏無關:預設的連續捲動是 60 px/s ÷ 30px = **120 字/分**,也就是
 *   上台前的估時只有真實時間的一半(480 字 → 畫面說 2 分鐘,實際 4 分鐘)。
 *   這裡讀**當下的設定**自己算一次期望值再比對,所以它同時是:
 *     - 接線測試(promptPace 有沒有真的接在標題列上)
 *     - 負向對照(把公式改回固定 240 → 這一格會紅在「約 2 分鐘」)
 *   lib/__tests__/promptPace.test.ts 蓋的是純函式,這條蓋的是它有沒有被接上去。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

/**
 * 側欄切頁。原本是 evaluate + `btn?.click()`：按鈕還沒渲染時那是**靜默 no-op**，
 * 後面的步驟會在錯的頁面上等不到元素。locator 自動等元素出現、可點，
 * 失敗時直接指著「按不到這顆按鈕」（寫法同 blindspot.spec.ts 的 navTo）。
 */
async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('button', { hasText: label }).first().click()
  await main.waitForTimeout(500)
}

/** 正好 480 個非空白字元:在 120 字/分 下是 4 分鐘、在舊的 240 字/分 下是 2 分鐘 */
const CHARS = 480

test('空稿時說明為什麼不能按；寫了內容之後解鎖，而且估時跟著浮層設定走', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '提詞講稿')
    // 全新 userData → 空狀態 → 建立第一份講稿(使用者實際走的那一步)
    await main.locator('button', { hasText: '建立第一份講稿' }).click()

    const hint = main.locator('[data-scripts-empty-hint="1"]')
    await expect(hint, '空稿時必須說明為什麼「開始提詞」不能按').toBeVisible({ timeout: 10_000 })
    await expect(hint).toContainText('還沒有內容')
    await expect(main.locator('button', { hasText: '開始提詞' })).toBeDisabled()

    // 估時:空稿不該報一個分鐘數
    const estimate = main.locator('[data-prompt-estimate="1"]')
    await expect(estimate).toHaveText('還沒有內容')

    await main.locator('textarea').fill('字'.repeat(CHARS))

    await expect(hint, '有內容之後說明就該收起來,不然它變成常駐噪音').toHaveCount(0)
    await expect(main.locator('button', { hasText: '開始提詞' })).toBeEnabled()

    // 期望值由**當下的設定**算出來,不是寫死的字串 —— 這正是被修掉的那個缺陷
    // (舊行為:不管設定是什麼都除以 240)
    const overlay = await main.evaluate(async () => {
      const s = await window.api.getSettings()
      return { displayMode: s.overlay.displayMode, paceCpm: s.overlay.paceCpm }
    })
    expect(overlay.displayMode, '這條測試預設值的前提：隔離的 userData 是預設的連續捲動').toBe('scroll')
    // 字速**就是**設定裡的字/分 —— 不再從 px/s 反推(那條換算少了行高與每行字數,
    // 在真實版面上差約 13 倍,見 shared/scrollPace.ts)。
    const charsPerMin = overlay.paceCpm
    const minutes = Math.max(1, Math.round(CHARS / charsPerMin))
    await expect(estimate).toHaveText(`約 ${minutes} 分鐘（${CHARS} 字）`)
    // 依據必須滑得到:沒有依據的數字,使用者無從判斷可不可信
    await expect(estimate).toHaveAttribute('title', /捲動速度/)
  } finally {
    await app.close()
  }
})

/**
 * 逐句/逐詞模式的估時 —— 上面那條走的是預設的連續捲動,而這條補的是同一輪
 * 自己寫下的量測邊界(UX_FINDINGS 之十八的限制 4):倍率模式的估時「只有單元
 * 層證據」。單元測試蓋純函式,蓋不到「畫面讀的是不是同一支」。
 *
 * 兩件事:模式真的換了(逐句 1× → 240 字/分,480 字 = 2 分鐘)、
 * 而且倍率真的乘進去了(2× → 一半時間)。
 * 為什麼需要切回 settings 再 reload:估時是從 settings store 讀的,
 * 而 store 只在掛載時載入 —— 不 reload 量到的會是舊設定。
 */
test('逐句/逐詞模式：估時跟著語速倍率走，而不是固定的 240 字/分', async () => {
  test.setTimeout(90_000)

  /** 切到指定模式/倍率後重新開一份有內容的稿,回傳估時那一行 */
  const withOverlay = async (main: Page, rate: number): Promise<ReturnType<Page['locator']>> => {
    await main.evaluate(
      (r) => window.api.setSettings({ overlay: { displayMode: 'phrase', rate: r } }),
      rate
    )
    await main.reload()
    await expect(main.locator('aside')).toBeVisible({ timeout: 20_000 })
    await navTo(main, '提詞講稿')
    const create = main.locator('button', { hasText: '建立第一份講稿' })
    if (await create.count()) await create.click()
    if ((await main.locator('textarea').count()) === 0) {
      await main.locator('[data-effect-id="script-row"]').first().click()
    }
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await main.locator('textarea').fill('字'.repeat(CHARS))
    return main.locator('[data-prompt-estimate="1"]')
  }

  const { app, main } = await launchMain()
  try {
    // 逐句 1× = 你自己的語速;未校準時以 120 WPM(約 240 字/分)為基準
    const at1 = await withOverlay(main, 1)
    await expect(at1).toHaveText(`約 2 分鐘（${CHARS} 字）`)
    await expect(at1).toHaveAttribute('title', /語速倍率/)

    // 2× → 十分鐘變五分鐘:倍率必須真的乘進去
    const at2 = await withOverlay(main, 2)
    await expect(at2).toHaveText(`約 1 分鐘（${CHARS} 字）`)
  } finally {
    await app.close()
  }
})
