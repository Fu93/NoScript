/**
 * overlayMenu.ts — 浮層工具列的「更多」選單:把次要按鈕(字級、鏡像、置中、主視窗、
 * 貼鏡、擷取隱形、滑鼠穿透、回到開頭)帶到畫面上。
 *
 * 預設 720 寬時它們不在工具列上,而在選單裡;選單關著時 DOM 裡沒有這些按鈕。
 * 要按它們的測試先呼叫 revealMore(已經開著就不重複點,避免把它點關)。
 */
import type { Page } from '@playwright/test'

export async function revealMore(overlay: Page): Promise<void> {
  if ((await overlay.locator('[data-more-popover]').count()) > 0) return
  await overlay.locator('[data-more-trigger]').click()
  await overlay.locator('[data-more-popover]').waitFor({ state: 'visible', timeout: 5_000 })
}