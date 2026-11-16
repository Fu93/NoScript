/**
 * settings.ts — 設定頁的共用步驟。
 *
 * 提詞浮層區塊的「進階設定」預設收合(第十一輪)。要碰裡面的控制項(精簡列大小、
 * 貼鏡錨點、字間距、定時捲動、欄寬、滑鼠穿透、永遠置頂)的測試,先走這一步 ——
 * 與使用者實際要做的事一樣:找到「進階設定」,點開。
 */
import type { Page } from '@playwright/test'

export async function openOverlayAdvanced(main: Page): Promise<void> {
  const group = main.locator('details[data-settings-advanced="overlay"]')
  await group.scrollIntoViewIfNeeded()
  if (!(await group.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await group.locator('summary').click()
  }
  await group.locator('> div').waitFor({ state: 'visible' })
}
