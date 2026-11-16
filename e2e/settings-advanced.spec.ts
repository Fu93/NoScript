/**
 * settings-advanced.spec.ts — 提詞浮層區塊的「進階設定」折疊。
 *
 * 守四件事:
 *   1. 預設收合:常用項(顯示模式、字體大小、滾動速度、行距、鏡像)看得到,
 *      罕用項(精簡列大小、字間距、定時捲動、欄寬、滑鼠穿透、永遠置頂)看不到。
 *   2. 用鍵盤就能展開(summary 可聚焦,Enter 展開) —— 不能只有滑鼠才開得了。
 *   3. 展開後罕用項全部可見,而且在收合時它們不佔版面(頁面比展開後短)。
 *   4. 展開狀態會記住:重新載入後仍是展開。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'

const BASIC = ['input[aria-label="字體大小"]', 'input[aria-label="滾動速度"]', 'input[aria-label="行距"]']
const ADVANCED = [
  'input[aria-label="精簡列大小"]',
  'input[aria-label="字間距"]',
  'input[aria-label^="定時捲動"]',
  'input[aria-label^="欄寬"]',
  '[data-testid=gaze-lock-controls]'
]

test('進階設定預設收合、可用鍵盤展開、展開狀態會記住', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchMain()
  try {
    await main.locator('aside button', { hasText: '設定' }).first().click()
    const group = main.locator('details[data-settings-advanced="overlay"]')
    await expect(group).toHaveCount(1)
    await expect(main.getByRole('button', { name: /鏡像模式/ }).or(main.getByRole('switch', { name: /鏡像模式/ })).first()).toBeVisible()

    // 1) 預設收合
    expect(await group.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false)
    for (const sel of BASIC) await expect(main.locator(sel).first(), `常用項 ${sel} 應該直接看得到`).toBeVisible()
    for (const sel of ADVANCED) await expect(main.locator(sel).first(), `罕用項 ${sel} 預設不該出現`).toBeHidden()
    const collapsedHeight = await main.evaluate(() => document.querySelector('main')!.scrollHeight)

    // 2) 鍵盤展開
    await group.locator('summary').focus()
    await main.keyboard.press('Enter')
    await expect.poll(() => group.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true)

    // 3) 展開後都看得到,而且頁面變長
    for (const sel of ADVANCED) await expect(main.locator(sel).first(), `展開後 ${sel} 應該可見`).toBeVisible()
    const openHeight = await main.evaluate(() => document.querySelector('main')!.scrollHeight)
    expect(openHeight).toBeGreaterThan(collapsedHeight + 300)

    // 4) 記住:重新載入仍展開
    await main.reload()
    await main.locator('aside button', { hasText: '設定' }).first().click()
    await expect
      .poll(() => main.locator('details[data-settings-advanced="overlay"]').evaluate((el) => (el as HTMLDetailsElement).open))
      .toBe(true)
  } finally {
    await app.close()
  }
})
