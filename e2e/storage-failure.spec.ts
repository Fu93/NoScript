/**
 * storage-failure.spec.ts — 磁碟滿／資料庫打不開時，使用者要看得到、看得懂（第十二輪 P2-2、P2-3）。
 *
 * 真實的磁碟滿要掛載小容量檔案系統（需要 root），e2e 做不到；所以在**瀏覽器邊界**注入
 * Chromium 磁碟滿時真的會丟的那兩種錯誤：
 *   - 寫入：`IDBDatabase.transaction('readwrite')` 丟 QuotaExceededError；
 *   - 開啟：`indexedDB.open` 以 UnknownError「Internal error opening backing store」失敗。
 * 其餘（Dexie、Scripts 頁、toast、重試計時器）全是真的。
 *
 * 守的事：
 *   P2-2 自動存檔失敗 → 有中文 toast＋紅字「還沒存進去」；編輯器內容留在畫面；空間恢復後自動重試成功，
 *        並明講「剛才的修改沒有遺失」。（原本：只有一行日誌，畫面與「還沒到點」一模一樣。）
 *   P2-3 資料庫打不開 → 「講稿庫暫時讀不出來」中文說明＋「沒有被刪除」；不出現「尚未建立講稿／
 *        建立第一份講稿」，也沒有英文原文。（原本：看起來像講稿全沒了。）
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from './helpers/launch'

async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('aside button', { hasText: label }).first().click()
  await main.waitForTimeout(400)
}

async function readContent(main: Page, title: string): Promise<string | undefined> {
  return main.evaluate(async (t) => {
    return new Promise<string | undefined>((resolve, reject) => {
      const open = indexedDB.open('ai-teleprompter')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const idb = open.result
        const req = idb.transaction('scripts').objectStore('scripts').getAll()
        req.onsuccess = () => {
          idb.close()
          resolve((req.result as Array<{ title: string; content: string }>).find((s) => s.title === t)?.content)
        }
        req.onerror = () => reject(req.error)
      }
    })
  }, title)
}

test('P2-2 磁碟滿:自動存檔失敗有中文提示、內容留著、空間恢復後自動重試成功', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp()
  try {
    // 在頁面載入前就裝好「可開關的磁碟滿」:Dexie 在載入時就綁定了底層交易函式,
    // 載入後才換掉 prototype 是攔不到的(實測)。
    await main.addInitScript(() => {
      const w = window as unknown as { __diskFull: boolean }
      w.__diskFull = false
      const orig = IDBDatabase.prototype.transaction
      IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        if (w.__diskFull && args[1] === 'readwrite') throw new DOMException('The current transaction exceeded its quota limitations.', 'QuotaExceededError')
        return orig.apply(this, args)
      } as IDBDatabase['transaction']
    })
    await main.reload()
    await main.locator('aside').waitFor({ timeout: 15_000 })
    await navTo(main, '提詞講稿')
    await main.locator('button', { hasText: '建立第一份講稿' }).click()
    await main.getByPlaceholder('講稿標題').fill('磁碟滿測試')
    await main.locator('textarea').fill('舊內容。')
    await main.locator('button', { hasText: '已儲存' }).waitFor({ timeout: 10_000 })

    // 之後所有寫入交易都以 QuotaExceededError 失敗
    await main.evaluate(() => { (window as unknown as { __diskFull: boolean }).__diskFull = true })

    const newText = '舊內容。\n磁碟滿的時候打的新句子。'
    await main.locator('textarea').fill(newText)

    // 自動存檔 1.5 秒後失敗 → 中文 toast + 紅字
    const toastEl = main.locator('.toast-item').filter({ hasText: '自動儲存失敗' })
    await expect(toastEl).toBeVisible({ timeout: 10_000 })
    await expect(toastEl).toContainText('磁碟空間不足')
    await expect(toastEl).toContainText('不會遺失')
    await expect(toastEl).not.toContainText(/Quota|backing store|語音/)
    await expect(main.locator('[data-save-failed]')).toBeVisible()
    // 按鈕沒有騙人說「已儲存」,內容也還在
    await expect(main.locator('button', { hasText: '已儲存' })).toHaveCount(0)
    await expect(main.locator('textarea')).toHaveValue(newText)
    expect(await readContent(main, '磁碟滿測試')).toBe('舊內容。')

    // 清出空間 → 自動重試(第一次退避 5 秒)→ 寫進去
    await main.evaluate(() => { (window as unknown as { __diskFull: boolean }).__diskFull = false })
    await expect.poll(async () => readContent(main, '磁碟滿測試'), { timeout: 20_000 }).toBe(newText)
    await expect(main.locator('.toast-item').filter({ hasText: '剛才的修改沒有遺失' })).toBeVisible({ timeout: 5_000 })
    await expect(main.locator('[data-save-failed]')).toHaveCount(0)
    await expect(main.locator('button', { hasText: '已儲存' })).toBeVisible()
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('P2-3 資料庫打不開:說「講稿庫讀不出來、沒有被刪除」,不是「尚未建立講稿」,也沒有英文原文', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp()
  try {
    // 重新載入前先注入「打開失敗」(Chromium 磁碟滿時 indexedDB.open 的真實失敗樣子)
    await main.addInitScript(() => {
      const realOpen = indexedDB.open.bind(indexedDB)
      indexedDB.open = ((name: string, version?: number) => {
        if (name !== 'ai-teleprompter') return realOpen(name, version)
        const req = new EventTarget() as unknown as IDBOpenDBRequest & EventTarget
        const err = new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError')
        Object.defineProperty(req, 'error', { value: err })
        Object.defineProperty(req, 'readyState', { value: 'done' })
        setTimeout(() => {
          const ev = new Event('error', { cancelable: true })
          req.dispatchEvent(ev)
          ;(req as unknown as { onerror?: (e: Event) => void }).onerror?.(ev)
        }, 0)
        return req
      }) as typeof indexedDB.open
    })
    await main.reload()
    await main.locator('aside').waitFor({ timeout: 15_000 })
    await navTo(main, '提詞講稿')
    const panel = main.locator('[data-load-error="panel"]')
    await expect(panel).toBeVisible({ timeout: 10_000 })
    await expect(panel).toContainText('講稿庫暫時讀不出來')
    await expect(panel).toContainText('沒有被刪除')
    const body = await main.evaluate(() => document.body.innerText)
    expect(body).not.toContain('尚未建立講稿')
    expect(body).not.toContain('建立第一份講稿')
    expect(body).not.toMatch(/backing store|UnknownError/)
    await expect(main.locator('button', { hasText: '新講稿' })).toBeDisabled()

    await navTo(main, '總覽')
    await expect(main.locator('[data-load-error="dashboard"]')).toContainText('沒有被刪除')
    expect(await main.evaluate(() => document.body.innerText)).not.toContain('還沒有講稿')
  } finally {
    await app.close().catch(() => undefined)
  }
})
