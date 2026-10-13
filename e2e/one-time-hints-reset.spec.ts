/**
 * one-time-hints-reset.spec.ts — 「不要再提醒我」不該是一道單向門。
 *
 * ── 這條守的是什麼 ──
 *
 *   這個 App 有兩個提示的**關閉點長在提示自己身上**:
 *     1. 錄影前的 3-2-1 倒數:「這次之後不再顯示倒數」那顆 checkbox 在倒數浮層裡;
 *     2. 開始前檢查卡的「知道了,不用再提醒」——把項目 id 寫進 localStorage。
 *
 *   兩者都會讓使用者在做了當下正確的決定之後**再也回不去**:倒數浮層不再出現,
 *   於是那顆唯一的取消勾選框也不再出現;被忽略的提醒沒有任何地方可以叫回來
 *   (除非自己開 DevTools 或重裝)。修法是設定頁疑難排解的一顆「重設一次性提示」
 *   (見 lib/oneTimeHints.ts 的檔頭)。
 *
 * ── 為什麼這條必須走真畫面而不是單元測試 ──
 *
 *   三個接線各自都能單獨壞掉,而單元測試碰不到任何一個:
 *     - 設定頁那顆鈕呼叫的是不是同一組 localStorage 鍵(鍵是字串,漂移不會報錯);
 *     - 按下去之後**同一個畫面上**的那張檢查卡會不會當場更新
 *       (卡片讀 dismissed 進 state,沒有事件通知就要切頁才看得到變化 ——
 *        那會讓使用者以為重設沒用,然後放棄);
 *     - 「目前有 N 項被你關掉了」那一行會不會跟著變。
 *
 * ── 一條已知的量測邊界(如實記下)──
 *
 *   倒數那一項是用 localStorage 直接寫入模擬的:真的把倒數勾掉需要跑一次**錄影**
 *   (攝影機 + 磁盤寫入),而 e2e/video-recording.spec.ts 已經記過那條路為什麼
 *   不適合在 headless 驗。所以這裡驗的是「重設會把它一起清掉」,不是
 *   「勾選框會把它寫進去」——後者的寫入端在 Scripts.tsx,由 typecheck 與
 *   人工複查覆蓋,沒有自動化證據。不假裝有。
 *
 *   ⚠️ 上面那條限制**已經閉合**(2026-10-08,同日):檔案後面那條「倒數偏好的
 *   勾選框」真的走一次 3-2-1 倒數、真的勾/取消勾那顆框,讀 localStorage。
 *   它不需要攝影機 —— 倒數跑在錄影**開始之前**,而測試在倒數期間取消,
 *   於是根本不會有原生存檔對話框。當時以為「需要錄影」是把兩件事混在一起。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

const REC_COUNTDOWN_OFF_KEY = 'rec-countdown-off'
const PREFLIGHT_DISMISSED_KEY = 'ai-tp.preflight.dismissed'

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

test('被關掉的一次性提示可以從設定頁叫回來,而且卡片當場就變', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '設定')

    // ── 1. 用**產品自己的鈕**關掉一項提醒:檢查卡的「知道了,不用再提醒」 ──
    //    只有非擋路項目有這顆鈕;本地語音模型的下載提示永遠存在,所以它一定在。
    const item = main.locator('[data-preflight-item="stt-local-download"]')
    await expect(item, '本地 STT 的下載提示必須存在(這是本條測試的前提)').toBeVisible({
      timeout: 15_000
    })
    const dismiss = item.locator('[data-effect-id="preflight-dismiss"]')
    await expect(dismiss, '非擋路項目必須有「知道了,不用再提醒」').toBeVisible()
    await dismiss.click()

    await expect(item, '按了「知道了」之後,這一項就該從卡片上消失').toHaveCount(0)
    const dismissed = await main.evaluate((k) => localStorage.getItem(k), PREFLIGHT_DISMISSED_KEY)
    expect(JSON.parse(dismissed ?? '[]'), '忽略紀錄必須真的寫進 localStorage').toContain(
      'stt-local-download'
    )

    // 那行狀態必須**當場**反映剛剛的忽略(它讀的是同一份 localStorage,而設定頁
    // 上的卡片就是同一張卡)。少了事件通知,這裡會停在「沒有任何提示被你關掉」——
    // 那比沒有這顆鈕更早:使用者會先看到它說沒東西可重設。
    await expect(main.locator('text=目前有 1 項被你關掉了')).toBeVisible({ timeout: 10_000 })

    // 倒數那一項以 localStorage 模擬(理由見檔頭的量測邊界)。直接寫 localStorage
    // 不會走產品的事件 —— 它本來就是「另一個世界留下的紀錄」,所以下面那行狀態
    // 不重算它不是缺陷;重設鈕該不該認它才是這一條要量的。
    await main.evaluate((k) => localStorage.setItem(k, '1'), REC_COUNTDOWN_OFF_KEY)

    // ── 2. 重設 ──
    const reset = main.locator('[data-effect-id="reset-one-time-hints"]')
    await expect(reset, '疑難排解區必須有「重設一次性提示」').toBeVisible({ timeout: 10_000 })
    await reset.click()

    // 回饋必須點出**哪些**被清掉:只說「已重設」會讓使用者不確定倒數有沒有回來
    await expect(main.locator('.toast-item'), '重設結果必須點出被清掉的項目').toContainText(
      '錄影前的倒數',
      { timeout: 10_000 }
    )
    await expect(main.locator('.toast-item')).toContainText('開始前的提醒')

    const after = await main.evaluate(
      (keys) => ({
        countdown: localStorage.getItem(keys.countdown),
        dismissed: localStorage.getItem(keys.dismissed)
      }),
      { countdown: REC_COUNTDOWN_OFF_KEY, dismissed: PREFLIGHT_DISMISSED_KEY }
    )
    expect(after.countdown, '倒數偏好必須被清掉,否則倒數永遠不會回來').toBeNull()
    expect(after.dismissed, '忽略清單必須被清掉').toBeNull()

    // ── 3. 最重要的一格:同一個畫面上的卡片要當場把項目收回來 ──
    //    沒有事件通知的話,這裡會停在 0 項 —— 使用者按了重設,而他眼前那張卡片
    //    一動也不動(那比沒有這顆鈕更糟:它讓人以為功能壞了)。
    await expect(item, '重設之後被忽略的提醒必須立刻回到卡片上').toBeVisible({ timeout: 10_000 })
    await expect(main.locator('text=目前沒有任何提示被你關掉')).toBeVisible({ timeout: 10_000 })

    // ── 4. 誠實的第二面:沒有東西可重設時不能謊報成功 ──
    await reset.click()
    await expect(main.locator('text=沒有東西需要重設')).toBeVisible({ timeout: 10_000 })
  } finally {
    await app.close().catch(() => undefined)
  }
})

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
test('倒數偏好的勾選框:乾淨 profile 會跑倒數,兩個方向都真的寫進 localStorage', async () => {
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
    await main.locator('button', { hasText: '錄影提詞' }).first().click()

    const box = main
      .locator('label', { hasText: '這次之後不再顯示倒數' })
      .locator('input[type="checkbox"]')
    await expect(box, '沒有偏好時,按錄影必須先出現 3-2-1 倒數浮層').toBeVisible({ timeout: 10_000 })

    await box.check()
    expect(
      await main.evaluate((k) => localStorage.getItem(k), REC_COUNTDOWN_OFF_KEY),
      '勾選必須真的寫入偏好(這是唯一會寫入它的地方)'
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
