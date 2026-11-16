/**
 * autosave-flush.spec.ts — 「停手 1.5 秒自動存檔」的 pending 寫入,在每一個
 * 判斷點都必須被**沖刷**,而不是被取消。
 *
 * ## 這組在守什麼
 *
 * 自動存檔的 debounce(1500ms)制造出一個窗口:使用者剛打的字**還在記憶體裡、
 * 還沒進 IndexedDB**。原本這個窗口裡的四條路徑全都把 pending 寫入取消掉:
 *
 *   1. 退出(`app.quit()` / OS 關機 / 自動更新):before-quit 無條件
 *      `markQuitting()` 繞過視窗守衛,renderer 跟著死,timer 連同進程消失 ——
 *      **靜默丟失,連一句提示都沒有**(與第十輪 settings 的退出吞檔同族,
 *      但 settings 已修、講稿沒有)。
 *   2. 按 X 關視窗:有守衛,但對話框只有「放棄並關閉」—— 自動存檔明明 1 秒後
 *      就會存,使用者卻要在「立刻丟掉」與「取消」之間選。
 *   3. 打完字立刻按「新講稿」/切換講稿:問「放棄變更?」,確認就把 pending
 *      寫入取消 —— 而 1.5 秒後才停手的話什麼都不會問。同一份內容,兩種命運
 *      取決於差 1 秒的時機。
 *   4. 打完字立刻點側欄切頁:同上(走 App.navigate 的 scriptsDirty 確認)。
 *
 * 共同形狀:app **有**自動存檔,卻在使用者最自然的操作(改完就走)上丟資料,
 * 而且丟法是「問一個只有犧牲選項的問題」或「根本沒問」。
 *
 * ## 修法與它的邊界
 *
 * 判斷點先跑一次 flush(persistQuietly,同一個寫入):成功 → 沒有東西會掉 →
 * **不問**;失敗(真的存不了)→ 才回到原本的確認對話框。
 * 邊界:**匯入**不在此列(見最後一條)—— 匯入是「同一列被取代」,先沖刷也
 * 救不了那筆內容,對話框必須留著。
 *
 * ## 斷言方式
 *
 * 每條都讀 IndexedDB(而不是 textarea 的值):React state 是它自己,讀哪都綠。
 * 「重啟/重導航之後位元組還在」才是存檔的定義。關窗前都先斷言內容**尚未**
 * 落盤 —— 否則這組測的會是「autosave 恰好跑完了」,而不是那個窗口。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, rmSync } from 'node:fs'
import { launchApp } from './helpers/launch'

const TXT = '停手不到 1.5 秒就離開:這段字必須被沖刷進 IndexedDB,而不是跟著計時器一起消失。'

interface StoredScript {
  title: string
  content: string
}

/** e2e 環境(釘住 userData 才能跨啟動驗證「重開還在」)。 */
function e2eEnv(pinned: string): Record<string, string> {
  return { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: pinned } as Record<string, string>
}

/** 進到提詞講稿頁,確保有一份**正在編輯**的空白講稿(全新 userData 是空狀態)。 */
async function openEditor(main: Page): Promise<void> {
  await main.locator('aside button', { hasText: '提詞講稿' }).first().click()
  await expect(main.getByRole('button', { name: '新講稿', exact: true })).toBeVisible({ timeout: 15_000 })
  // 清單是非同步載入的(載入中顯示「載入講稿中…」、空狀態按鈕尚未出現)。
  // 先等「編輯器或空狀態按鈕」其中之一出現,再決定要不要按 —— 瞬時的 isVisible
  // 會在載入途中讀到 false,於是跳過建立、編輯器永遠不出現。
  const title = main.locator('input[placeholder="講稿標題"]')
  const empty = main.getByRole('button', { name: '建立第一份講稿', exact: true })
  await expect(title.or(empty)).toBeVisible({ timeout: 15_000 })
  if (await empty.isVisible().catch(() => false)) await empty.click()
  await expect(title).toBeVisible({ timeout: 10_000 })
}

/** 直接讀 IndexedDB —— 「有沒有真的寫進去」的唯一可信來源。 */
async function readScripts(main: Page): Promise<StoredScript[]> {
  return (await main.evaluate(async () => {
    const req = indexedDB.open('ai-teleprompter')
    const db = await new Promise<IDBDatabase>((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    return new Promise<StoredScript[]>((res) => {
      const r = db.transaction('scripts', 'readonly').objectStore('scripts').getAll()
      r.onsuccess = () => res(r.result as StoredScript[])
      r.onerror = () => res([])
    })
  })) as StoredScript[]
}

/**
 * 收尾的固定動作:解除守衛並關掉可能開著的確認框。
 *
 * 為什麼需要:app.close() 走的是**真的** close 流程,守衛還掛著就會永遠關不掉
 * (confirm-close.spec 記載過這個坑)。測試失敗時對話框還開著的情況必須涵蓋。
 */
async function cleanup(main: Page | undefined, app: { close: () => Promise<void> }): Promise<void> {
  if (main && !main.isClosed()) {
    await main.keyboard.press('Escape').catch(() => undefined)
    await main.evaluate(() => window.api?.setCloseBlocker?.(null)).catch(() => undefined)
  }
  await app.close().catch(() => undefined)
}

test('退出：pending 自動存檔先沖刷（改完立刻 app.quit()，重開內容還在）', async () => {
  test.setTimeout(180_000)
  const pinned = join(tmpdir(), `ai-tp-flushquit-${Date.now()}`)
  const env = e2eEnv(pinned)

  const first = await launchApp(env)
  try {
    await openEditor(first.main)
    await expect(first.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await first.main.locator('textarea').fill(TXT)

    // 停在 debounce 窗口內(1500ms 才自動存檔)就退出。600ms 同時足夠
    // 「dirty → setCloseBlocker」的 IPC 抵達 main(退出沖刷的觸發條件)。
    await first.main.waitForTimeout(600)
    const before = await readScripts(first.main)
    expect(before[0]?.content ?? '', '前提：退出那一刻內容還在 pending（否則這條測的不是那個窗口）').toBe('')

    const closed = first.app.waitForEvent('close').catch(() => undefined)
    await first.app.evaluate(({ app }) => {
      app.quit()
    })
    await closed
  } finally {
    await cleanup(first.main, first.app)
  }

  const second = await launchApp(env)
  try {
    await openEditor(second.main)
    const rows = await readScripts(second.main)
    expect(rows.length, '重開後必須還是同一份講稿').toBe(1)
    expect(rows[0].content, '退出前 900ms 打的字必須還在：before-quit 要先沖刷 pending 自動存檔').toBe(TXT)
  } finally {
    await cleanup(second.main, second.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

test('關窗：能沖刷就不再問「結束前確認」，而且內容已落盤', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushclose-${Date.now()}`)
  const env = e2eEnv(pinned)

  const first = await launchApp(env)
  try {
    await openEditor(first.main)
    await expect(first.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await first.main.locator('textarea').fill(TXT)
    await first.main.waitForTimeout(400)
    const before = await readScripts(first.main)
    expect(before[0]?.content ?? '', '前提：關窗那一刻內容還在 pending').toBe('')

    // 從 main 端關主視窗(走真的 close 事件 → 守衛 → AppCloseRequested 流程)
    await first.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('overlay'))
      win?.close()
    })

    // 給 close 來回一個窗口(1.2s)。修前:這段時間內「結束前確認」已經在螢幕上,
    // 而且它只有「放棄並關閉」—— 選下去 pending 寫入就沒了。
    // 手動輪詢而不是 waitForTimeout:修後視窗早就關了,對已關閉的 page
    // 呼叫 waitForTimeout 會直接丟 Target closed,那會把斷言變成雜訊。
    const deadline = Date.now() + 1_200
    while (Date.now() < deadline && !first.main.isClosed()) {
      await new Promise((r) => setTimeout(r, 100))
    }
    const sawDialog =
      !first.main.isClosed() && (await first.main.locator('[role="dialog"]').count().catch(() => 0)) > 0
    expect(sawDialog, 'pending 寫入沖刷得掉時不該再問：沒有東西會掉，就沒有東西需要「放棄」').toBe(false)
    // 沒有任何互動的情況下視窗自己關掉 = 使用者要的關閉發生了、內容已經沖刷
    await expect.poll(() => first.main.isClosed(), { timeout: 8_000 }).toBe(true)

    // 主視窗關掉後還有 10 秒寬限(浮層還在)。不主動退出的話,下一個實例會
    // 撞上 single-instance lock 直接自殺 —— 那會被讀成「重開後資料沒了」。
    await first.app.evaluate(({ app }) => {
      app.quit()
    }).catch(() => undefined)
    await first.app.waitForEvent('close', { timeout: 15_000 }).catch(() => undefined)
  } finally {
    await cleanup(first.main, first.app)
  }

  const second = await launchApp(env)
  try {
    await openEditor(second.main)
    const rows = await readScripts(second.main)
    expect(rows.length).toBe(1)
    expect(rows[0].content, '關窗前 400ms 打的字必須已經落盤（關窗請求先沖刷再放行）').toBe(TXT)
  } finally {
    await cleanup(second.main, second.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

test('新講稿：先沖刷再建立，不再要求「放棄變更並新增」', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushnew-${Date.now()}`)
  const env = e2eEnv(pinned)

  const launched = await launchApp(env)
  try {
    await openEditor(launched.main)
    await expect(launched.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await launched.main.locator('textarea').fill(TXT)
    await launched.main.waitForTimeout(300)
    const before = await readScripts(launched.main)
    expect(before[0]?.content ?? '', '前提：點按鈕那一刻內容還在 pending').toBe('')

    await launched.main.getByRole('button', { name: '新講稿', exact: true }).click()
    // 對話框若在場,接下來每件事都被它擋住 —— 先等夠再數
    await launched.main.waitForTimeout(800)
    expect(
      await launched.main.locator('[role="dialog"]').count().catch(() => 0),
      'pending 寫入沖刷得掉時不該問「放棄變更並新增」：舊稿已存，沒有東西會被丟掉'
    ).toBe(0)

    await expect(launched.main.locator('textarea')).toHaveValue('', { timeout: 5_000 })
    const rows = await readScripts(launched.main)
    expect(rows.length, '新講稿必須真的建立（而不是停在確認框後面）').toBe(2)
    const titled = rows.find((r) => r.content === TXT)
    expect(titled, '切走前的內容必須已經在某一列裡(pending 自動存檔被沖刷,不是被取消)').toBeTruthy()
  } finally {
    await cleanup(launched.main, launched.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

test('側欄切頁：先沖刷再導航，不再要求「放棄變更並離開」', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushnav-${Date.now()}`)
  const env = e2eEnv(pinned)

  const launched = await launchApp(env)
  try {
    await openEditor(launched.main)
    await expect(launched.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await launched.main.locator('textarea').fill(TXT)
    await launched.main.waitForTimeout(300)
    const before = await readScripts(launched.main)
    expect(before[0]?.content ?? '', '前提：點側欄那一刻內容還在 pending').toBe('')

    await launched.main.locator('aside button', { hasText: '總覽' }).first().click()
    await launched.main.waitForTimeout(800)
    expect(
      await launched.main.locator('[role="dialog"]').count().catch(() => 0),
      'pending 寫入沖刷得掉時不該問「離開會遺失這些變更」：內容已經落盤'
    ).toBe(0)

    // 真的導航過去了(沒有被對話框擋住)
    expect(await launched.main.locator('textarea').count(), '導航要真的發生').toBe(0)

    // 回來:內容在 DB 裡(即使 draft 已隨 unmount 消失)
    await launched.main.locator('aside button', { hasText: '提詞講稿' }).first().click()
    await expect(launched.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    const rows = await readScripts(launched.main)
    expect(rows.length).toBe(1)
    expect(rows[0].content, '切頁前 300ms 打的字必須已經落盤（導航前先沖刷）').toBe(TXT)
  } finally {
    await cleanup(launched.main, launched.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

test('邊界：匯入要覆蓋同一列時仍然先問（沖刷救不了被取代的內容）', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushimp-${Date.now()}`)
  const env = e2eEnv(pinned)

  const launched = await launchApp(env)
  try {
    await openEditor(launched.main)
    await expect(launched.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await launched.main.locator('textarea').fill(TXT)
    await launched.main.waitForTimeout(300)

    // 匯入 = 同一列被取代:先沖刷也只會把內容寫進馬上要被覆蓋的列,
    // 所以這條路徑**刻意不沖刷、照樣要問**。這條是「對話框沒有被拿光」的反面把。
    await launched.main.locator('input[type=file]').setInputFiles({
      name: '別人的稿.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# 匯入進來的內容')
    })
    // 匯入前預覽:確認後才會進到「覆蓋未存修改」的確認
    await launched.main.locator('[data-import-confirm]').click()
    // 注意:匯入預覽的 dialog 在確認後仍掛在 DOM(work commit 加了 role="dialog"),
    // 裸的 [role="dialog"] 會 strict-mode 撞到兩個 —— 指名確認對話框本身。
    const dialog = launched.main.locator('[role="dialog"][aria-labelledby="confirm-title"]')
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await expect(dialog).toContainText('未儲存的修改')

    // 取消:目前的修改原封不動
    await launched.main.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect((await readScripts(launched.main))[0]?.content ?? '').not.toBe('# 匯入進來的內容')
  } finally {
    await cleanup(launched.main, launched.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

/**
 * 讓 IndexedDB 的**寫入**失敗(讀取照常)。
 *
 * 為什麼需要:第十一輪限制 2 是「flush 失敗(磁碟滿)→ 仍會問」只有單元覆蓋,
 * 而本機沒有 ENOSPC 重現手段。這裡不假裝磁碟滿,而是在最容易失敗的那一步
 * (IndexedDB 的寫入 request)注入一個 `QuotaExceededError`,而讀取(`getAll`)
 * 不受影響,測試才讀得到結果。這是把「失敗路徑」變成可重現的輸入,不是改產品行為。
 *
 * 只擋 `put`(不是猜的):實測把注入改到 `IDBCursor.prototype.update`
 * 上,兩條探針都會紅 —— 那代表 flush 真的成功了,也就代表這個 Dexie 版本
 * 的 `Table.update` 走的是 `put`。多擋一條不會增加保護,只會讓人以為兩條都是必要的。
 */
async function injectWriteFailure(main: Page): Promise<void> {
  await main.evaluate(() => {
    const boom = (): never => {
      throw new DOMException('e2e 注入的寫入失敗(模擬磁碟滿)', 'QuotaExceededError')
    }
    IDBObjectStore.prototype.put = boom as unknown as typeof IDBObjectStore.prototype.put
  })
}

/**
 * 第十一輪留下的四個限制裡的第二個:
 * **flush 失敗(磁碟滿)→ 仍要問**只有單元覆蓋(flush 回 false → 對話框)。
 *
 * 單元測試證明的是「宣告的契約」;這一條證明的是**真的寫不進去的那一刻**,
 * 關窗流程會不會照著那個契約走:沖刷失敗 → 沒有東西被封成「已存」→
 * 對話框必須留著(它此刻說的「會遺失」是真的)。
 *
 * 反過來的那一半也一起驗:內容不得被誤記成已存 —— 否則對話框是在說謊,
 * 而下一次開啟會發現字不見了。
 */
test('邊界：沖刷失敗（寫不進去）時仍然要問，而且內容不會被誤記成已存', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushfail-${Date.now()}`)
  const env = e2eEnv(pinned)

  const launched = await launchApp(env)
  try {
    await openEditor(launched.main)
    await expect(launched.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await launched.main.locator('textarea').fill(TXT)
    await launched.main.waitForTimeout(300)
    expect((await readScripts(launched.main))[0]?.content ?? '', '前提：內容還在 pending').toBe('')

    await injectWriteFailure(launched.main)

    // 從 main 端關主視窗:走真的 close 事件 → 守衛 → 先沖刷 → 沖刷失敗 → 問
    await launched.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('overlay'))
      win?.close()
    })

    // 注意:匯入預覽的 dialog 在確認後仍掛在 DOM(work commit 加了 role="dialog"),
    // 裸的 [role="dialog"] 會 strict-mode 撞到兩個 —— 指名確認對話框本身。
    const dialog = launched.main.locator('[role="dialog"][aria-labelledby="confirm-title"]')
    await expect(dialog, '沖刷失敗時「會遺失」是真的,對話框必須留著').toBeVisible({ timeout: 10_000 })
    await expect(dialog).toContainText('未儲存的修改')
    expect(
      (await readScripts(launched.main))[0]?.content ?? '',
      '沖刷失敗時內容不得被當成已存（否則對話框是在說謊）'
    ).toBe('')

    // 取消 → 留在原地,內容還在編輯器裡(沒有被靜默吃掉)
    await launched.main.locator('[data-confirm="cancel"]').click()
    await expect(dialog).toHaveCount(0)
    await expect(launched.main.locator('textarea')).toHaveValue(TXT)
  } finally {
    await cleanup(launched.main, launched.app)
    rmSync(pinned, { recursive: true, force: true })
  }
})

/**
 * 限制 2 的另一半:**退出**那條路徑的失敗痕跡。
 *
 * 關窗可以問使用者(上一條);退出不行 —— OS 關機時沒有人能回答對話框。
 * 所以退出路徑的誠實只有一個出口:**留下「失敗」而不是「成功」的痕跡**。
 * 第十一輪的修法刻意讓 `__aiTpFlushPending` 失敗時丟錯(而不是回 false),
 * 就是為了讓 quitGuard 走得進那條 WARN —— 這一條把那個契約拉到端到端:
 * 真的寫不進去 → 真的退出 → main.log 記的是失敗。
 */
test('退出：沖刷失敗要留下「失敗」，不能記成「成功」', async () => {
  test.setTimeout(120_000)
  const pinned = join(tmpdir(), `ai-tp-flushfailquit-${Date.now()}`)
  const env = e2eEnv(pinned)

  const first = await launchApp(env)
  try {
    await openEditor(first.main)
    await expect(first.main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    await first.main.locator('textarea').fill(TXT)
    await first.main.waitForTimeout(400)
    expect((await readScripts(first.main))[0]?.content ?? '', '前提：內容還在 pending').toBe('')

    await injectWriteFailure(first.main)

    const closed = first.app.waitForEvent('close').catch(() => undefined)
    await first.app.evaluate(({ app }) => {
      app.quit()
    })
    await closed
  } finally {
    await first.app.close().catch(() => undefined)
  }

  // main.log 是這條路徑唯一的痕跡(退出時沒有人看得到畫面)。
  const log = readFileSync(join(pinned, 'logs', 'main.log'), 'utf-8')
  expect(log, '沖刷失敗必須被記成失敗').toContain('退出前存檔失敗')
  expect(log, '成、敗都寫成「完成（成功）」就是靜默失敗').toContain('退出前存檔完成（失敗）')
  expect(log, '這一輪從來沒有成功過，不該出現「完成（成功）」').not.toContain('退出前存檔完成（成功）')

  rmSync(pinned, { recursive: true, force: true })
})
