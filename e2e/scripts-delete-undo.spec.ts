/**
 * scripts-delete-undo.spec.ts — 刪除講稿:立刻刪、十秒內可復原。
 *
 * 守三件事(單元測試蓋得到 toast 倒數,蓋不到「按下去真的把資料放回 IndexedDB」):
 *   1. 刪除不再跳確認框,而是出現帶「復原」的 toast;IndexedDB 裡那一列真的不見了。
 *   2. 按「復原」→ 同一個 id、同樣的標題與內容回到 IndexedDB 與清單,而且是打開的狀態;
 *      **包含尚未存檔的修改**(復原回到「刪掉前一秒看到的樣子」)。
 *   3. 沒按復原 → 那一列確實就是沒了(不是被藏起來)。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('button', { hasText: label }).first().click()
  await main.waitForTimeout(500)
}

/** 直接讀 IndexedDB(Dexie 資料庫名見 src/renderer/src/lib/db.ts) */
async function readScripts(main: Page): Promise<Array<{ id: number; title: string; content: string }>> {
  return main.evaluate(async () => {
    const name = 'ai-teleprompter'
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const idb = open.result
        const req = idb.transaction('scripts').objectStore('scripts').getAll()
        req.onsuccess = () => {
          idb.close()
          resolve(req.result as Array<{ id: number; title: string; content: string }>)
        }
        req.onerror = () => reject(req.error)
      }
    })
  })
}

test('刪除講稿:不跳確認框,出現「復原」;復原後同一份稿子(含未存修改)回來', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '提詞講稿')
    await main.locator('button', { hasText: '建立第一份講稿' }).click()
    await main.getByPlaceholder('講稿標題').fill('復原測試稿')
    await main.locator('textarea').fill('第一行內容。\n第二行內容。')
    await main.locator('button', { hasText: '已儲存' }).waitFor({ timeout: 10_000 })
    // 再改一點但**不等自動存檔**:復原必須保住這一筆
    await main.locator('textarea').fill('第一行內容。\n第二行內容。\n尚未存檔的第三行。')

    const before = await readScripts(main)
    expect(before.map((s) => s.title)).toContain('復原測試稿')
    const id = before.find((s) => s.title === '復原測試稿')!.id

    await main.locator('button[aria-label="刪除這份講稿"]').click()

    // 1) 沒有確認框;有帶「復原」的 toast
    await expect(main.getByRole('dialog')).toHaveCount(0)
    const undoBtn = main.locator('[data-effect-id="toast-action"]', { hasText: '復原' })
    await expect(undoBtn).toBeVisible({ timeout: 5_000 })
    await expect(main.locator('.toast-item')).toContainText('已刪除「復原測試稿」')
    await expect.poll(async () => (await readScripts(main)).some((s) => s.id === id)).toBe(false)

    // 2) 復原
    await undoBtn.click()
    await expect.poll(async () => (await readScripts(main)).find((s) => s.id === id)?.content ?? '')
      .toContain('尚未存檔的第三行。')
    const restored = (await readScripts(main)).find((s) => s.id === id)!
    expect(restored.title).toBe('復原測試稿')
    await expect(main.locator('textarea')).toHaveValue(/尚未存檔的第三行。/)
    await expect(main.getByPlaceholder('講稿標題')).toHaveValue('復原測試稿')
  } finally {
    await app.close()
  }
})

test('刪除講稿後不按復原:那一列就是沒了', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '提詞講稿')
    await main.locator('button', { hasText: '建立第一份講稿' }).click()
    await main.getByPlaceholder('講稿標題').fill('不復原的稿')
    await main.locator('textarea').fill('這份會被刪掉。')
    await main.locator('button', { hasText: '已儲存' }).waitFor({ timeout: 10_000 })
    await main.locator('button[aria-label="刪除這份講稿"]').click()
    await expect(main.locator('.toast-item')).toContainText('已刪除「不復原的稿」')
    // 關掉 toast(等於放棄復原)之後資料仍然是空的
    await main.locator('.toast-item').getByRole('button', { name: '關閉通知' }).click()
    await main.waitForTimeout(500)
    expect((await readScripts(main)).some((s) => s.title === '不復原的稿')).toBe(false)
    await expect(main.locator('textarea')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

/** 直接寫 IndexedDB(模擬已有多份講稿) */
async function seedScripts(main: Page, rows: Array<{ id: number; title: string; content: string }>): Promise<void> {
  await main.evaluate(async (rs) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('ai-teleprompter')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const idb = open.result
        const tx = idb.transaction('scripts', 'readwrite')
        const st = tx.objectStore('scripts')
        const now = Date.now()
        rs.forEach((r, i) => st.put({ ...r, createdAt: now - i * 1000, updatedAt: now - i * 1000 }))
        tx.oncomplete = () => { idb.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    })
  }, rows)
}

test('垃圾桶連點兩下只刪一份(第十二輪 P1-2:原本一次刪兩份)', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await navTo(main, '提詞講稿')
    await seedScripts(main, [
      { id: 9001, title: '甲稿', content: '甲的內容。' },
      { id: 9002, title: '乙稿', content: '乙的內容。' },
      { id: 9003, title: '丙稿', content: '丙的內容。' }
    ])
    await navTo(main, '總覽')
    await navTo(main, '提詞講稿')
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
    expect((await readScripts(main)).length).toBe(3)

    await main.locator('button[aria-label="刪除這份講稿"]').dblclick({ delay: 30 })
    await main.waitForTimeout(1200)
    expect((await readScripts(main)).length, '連點兩下只能刪一份').toBe(2)
    // 隔了一段時間再按,仍然可以刪(守衛只是短暫時間窗,不是鎖死)
    await main.locator('button[aria-label="刪除這份講稿"]').click()
    await expect.poll(async () => (await readScripts(main)).length).toBe(1)
  } finally {
    await app.close()
  }
})
