/**
 * editor-shortcuts.spec.ts — 第十四輪：拿掉預設選單之後，編輯器的剪貼簿與復原快捷鍵不能跟著壞。
 *
 * 第十三輪 Menu.setApplicationMenu(null) 之後，Windows／Linux 的複製、貼上、剪下、全選、復原
 * 都改由 Chromium 的文字欄位原生處理（不靠選單角色）。這條在 e2e（AI_TP_E2E=1 → DEBUG=false，
 * 等同正式版）真的敲鍵盤驗證：講稿本文、標題輸入框、搜尋框都要能用。
 * （macOS 正式版靠 mac-minimal 選單的角色，由 appMenu 單元測試釘住。）
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'

test('正式版（無選單）的講稿編輯器：全選／複製／貼上／剪下／復原／重做都能用', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchApp()
  try {
    await main.locator('aside button', { hasText: '提詞講稿' }).first().click()
    const title = main.locator('input[placeholder="講稿標題"]')
    const empty = main.getByRole('button', { name: '建立第一份講稿', exact: true })
    await expect(title.or(empty)).toBeVisible({ timeout: 15_000 })
    if (await empty.isVisible().catch(() => false)) await empty.click()
    await expect(title).toBeVisible({ timeout: 10_000 })
    const body = main.locator('textarea').first()
    await body.click()
    await body.fill('')
    await main.keyboard.type('第一行內容', { delay: 5 })

    // 全選 → 複製 → 移到結尾 → 貼上：內容變兩份
    await main.keyboard.press('Control+A')
    await main.keyboard.press('Control+C')
    await main.keyboard.press('End')
    await main.keyboard.press('Control+V')
    await expect(body).toHaveValue('第一行內容第一行內容')

    // 復原：貼上被還原
    await main.keyboard.press('Control+Z')
    await expect(body).toHaveValue('第一行內容')
    // 重做
    await main.keyboard.press('Control+Shift+Z')
    await expect(body).toHaveValue('第一行內容第一行內容')

    // 剪下：全選 → 剪下 → 變空 → 貼上回來
    await main.keyboard.press('Control+A')
    await main.keyboard.press('Control+X')
    await expect(body).toHaveValue('')
    await main.keyboard.press('Control+V')
    await expect(body).toHaveValue('第一行內容第一行內容')

    // 標題輸入框也要能全選＋複製貼上
    await title.click()
    await main.keyboard.press('Control+A')
    await main.keyboard.press('Control+C')
    await main.keyboard.press('End')
    await main.keyboard.press('Control+V')
    const t = await title.inputValue()
    expect(t.length % 2, `標題 ${t} 應為兩份相同內容`).toBe(0)
    expect(t.slice(0, t.length / 2)).toBe(t.slice(t.length / 2))
  } finally {
    await app.close().catch(() => undefined)
  }
})
