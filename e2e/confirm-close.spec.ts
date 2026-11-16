/**
 * confirm-close.spec.ts — App 內確認對話框與關閉視窗守衛的回歸測試。
 *
 * 這一組補的是兩個原本完全不存在的保護:
 *   1. 七處原生 window.confirm 換成 App 內對話框(風格一致、Esc 取消、
 *      預設焦點在取消、Tab 鎖在對話框內)。
 *   2. 關閉視窗時的守衛:在這之前側欄切頁有確認,關視窗沒有,而後者損失
 *      更徹底。
 *
 * 第十一輪之後,對話框的**觸發條件**收窄了(理由見 docs/UX_FINDINGS.md
 * 之十二與 lib/closeGuard.ts 檔頭):講稿的「未存變更」多半是一筆 pending
 * 自動存檔,能沖刷就直接放行 —— 對一個**真的會掉**的東西問「放棄?」才
 * 是誠實的。所以:
 *   - 對話框機械性質的測試(Esc/焦點/Tab)改用**匯入**觸發:它覆蓋的是
 *     「同一列被取代」,沖刷救不了,確認框永遠在這裡(規格見
 *     e2e/autosave-flush.spec.ts 的邊界那一條)。
 *   - 「關窗被擋下」的樣本是**錄影中**(沒有 flush 可言),由
 *     e2e/video-recording.spec.ts 那條守住;這裡的第三條改釘新契約:
 *     能沖刷的未存變更,關窗時不問、直接關。
 *
 * 全部走真實 UI 與真實 IPC(main 擋 close → 通知 renderer → 使用者回答 →
 * confirm/cancel IPC),不是單獨測元件。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await electron.launch({ args: ['.'], timeout: 60_000 })
  const first = await app.firstWindow()
  await first.waitForLoadState('domcontentloaded')
  let main = first
  for (let i = 0; i < 40; i++) {
    if (await main.evaluate(() => !!document.querySelector('aside')).catch(() => false)) break
    const cand = app.windows().find((w) => w !== main)
    if (cand && (await cand.evaluate(() => !!document.querySelector('aside')).catch(() => false))) main = cand
    await new Promise((r) => setTimeout(r, 250))
  }
  return { app, main }
}

/**
 * 兩個 helper 都從 evaluate + `btn?.click()` 改成 locator：按鈕還沒渲染時那是
 * **靜默 no-op**，症狀會在三十秒後以「下一個元素等不到」的形式指向錯誤的地方。
 * locator 自動等元素出現、可點，失敗時直接指著「按不到這顆按鈕」
 * （寫法同 blindspot.spec.ts 的 navTo）。
 */
const navTo = async (main: Page, label: string): Promise<void> => {
  await main.locator('button', { hasText: label }).first().click()
  await main.waitForTimeout(400)
}

const clickByText = async (main: Page, text: string): Promise<void> => {
  await main.locator('button', { hasText: text }).first().click()
  await main.waitForTimeout(300)
}

/** 建一份新講稿並打字,讓 dirty = true(未存變更的守衛來源) */
async function makeDirty(main: Page): Promise<void> {
  await navTo(main, '提詞講稿')
  // 全新 profile 沒有任何講稿 → 編輯器不會渲染(selectedId 為 null)。
  // 先建一份;此時還不 dirty,不會彈對話框。
  if ((await main.locator('textarea').count()) === 0) {
    await clickByText(main, '新講稿')
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
  }
  await main.locator('textarea').fill('第一段用來觸發未儲存狀態的文字。')
  await main.waitForTimeout(250)
}

/**
 * 用「匯入」觸發未存變更確認框。
 *
 * 為什麼改用它(第十一輪):原本這裡點「新講稿」就會彈框 —— 而那個框
 * 正是缺陷本身:pending 自動存檔沖刷得掉,卻問使用者要不要放棄。匯入不同:
 * 它要把**同一列**換掉,先沖刷也救不了那筆內容,所以確認框永遠在這裡。
 *
 * 每次呼叫前重新 fill:自動存檔 1500ms 後會把 dirty 清掉,而這個檔案的
 * 動作鏈會超過那個窗口 —— 不重填的話「第二次為什麼沒彈框」會變成計時問題。
 */
async function importOverwrite(main: Page, content: string): Promise<void> {
  await main.locator('textarea').fill('第一段用來觸發未儲存狀態的文字。')
  await main.locator('input[type=file]').setInputFiles({
    name: '匯入進來的稿.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(content)
  })
  // 匯入前預覽:確認後才會寫進編輯器
  await main.locator('[data-import-confirm]').click()
}

test('未存變更的確認（匯入覆蓋）用 App 內對話框，且 Esc 等於取消', async () => {
  const { app, main } = await launch()
  test.setTimeout(60_000)
  try {
    await makeDirty(main)

    // 用「匯入覆蓋同一列」觸發 → 應該被對話框攔下來,而不是原生 confirm
    await importOverwrite(main, '# 匯入進來的內容')
    // 注意:匯入預覽的 dialog 在確認後仍掛在 DOM(work commit 加了 role="dialog"),
    // 裸的 [role="dialog"] 會 strict-mode 撞到兩個 —— 指名確認對話框本身。
    const dialog = main.locator('[role="dialog"][aria-labelledby="confirm-title"]')
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await expect(dialog).toContainText('未儲存的修改')

    // 預設焦點在「取消」:破壞性操作不該讓 Enter 直接生效
    // ConfirmDialog 在下一個 animation frame 才把焦點放到「取消」(見 ConfirmDialog.tsx),
    // 對話框可見與焦點到位之間隔一幀 —— 輪詢而不是單次讀取。
    await expect
      .poll(() => main.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-confirm') ?? null), { timeout: 2_000 })
      .toBe('cancel')

    // Esc = 取消:對話框消失,而且內容還在(匯入沒有真的發生)
    await main.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(main.locator('textarea')).toHaveValue('第一段用來觸發未儲存狀態的文字。')

    // 再觸發一次並確認 → 這次真的匯入(同一列被取代,確認過才換)
    await importOverwrite(main, '# 匯入進來的內容')
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await main.locator('[data-confirm="ok"]').click()
    await expect(dialog).toHaveCount(0)
    await expect(main.locator('textarea')).toHaveValue('# 匯入進來的內容')
  } finally {
    await app.close()
  }
})

test('Tab 焦點鎖在對話框內，不會跑到背後的側欄', async () => {
  const { app, main } = await launch()
  test.setTimeout(60_000)
  try {
    await makeDirty(main)
    await importOverwrite(main, '# 匯入進來的內容')
    // 注意:匯入預覽的 dialog 在確認後仍掛在 DOM(work commit 加了 role="dialog"),
    // 裸的 [role="dialog"] 會 strict-mode 撞到兩個 —— 指名確認對話框本身。
    const dialog = main.locator('[role="dialog"][aria-labelledby="confirm-title"]')
    await expect(dialog).toBeVisible({ timeout: 5_000 })

    // 對話框裡的兩個按鈕來回循環:連按三次 Tab 應該還是在對話框內
    for (let i = 0; i < 3; i++) await main.keyboard.press('Tab')
    const inside = await main.evaluate(() => {
      const el = document.activeElement
      return !!el?.closest('[role="dialog"]')
    })
    expect(inside).toBe(true)

    // 收尾:先解除守衛再關閉。講稿仍然是 dirty 的,直接 app.close() 會撞上
    // 我們自己的關閉守衛而永遠關不掉(這正是上一版測試卡住的原因)。
    await main.evaluate(() => window.api.setCloseBlocker(null)).catch(() => undefined)
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('未存變更時關窗：pending 寫入沖刷得掉就不問，直接關', async () => {
  const { app, main } = await launch()
  test.setTimeout(60_000)
  try {
    await makeDirty(main)
    expect(main.isClosed()).toBe(false)

    // 從 main 端呼叫 close(),走真實的 close 事件處理
    // (main 擋 close → AppCloseRequested → renderer 沖刷 → confirmClose)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('overlay'))
      win?.close()
    })

    // 給 close 來回一個窗口(1.2s,手動輪詢:修後視窗可能早就關了,
    // 對已關閉的 page 呼叫 waitForTimeout 會丟 Target closed)。
    // 舊契約在這裡彈「結束前確認」且只有「放棄並關閉」—— 而 pending 寫入
    // 本來就不會掉,那個二選一是缺陷(第十一輪,之十二)。
    const deadline = Date.now() + 1_200
    while (Date.now() < deadline && !main.isClosed()) {
      await new Promise((r) => setTimeout(r, 100))
    }
    const sawDialog = !main.isClosed() && (await main.locator('[role="dialog"]').count().catch(() => 0)) > 0
    expect(sawDialog, '能沖刷的未存變更不該再問「結束前確認」').toBe(false)
    // 視窗關掉之後 page 就不能再操作了,所以用 poll 而不是 waitForTimeout
    await expect.poll(() => main.isClosed(), { timeout: 8_000 }).toBe(true)
  } finally {
    await app.close().catch(() => undefined)
  }
})
