/**
 * settings-section-nav.spec.ts — 「去設定改」必須真的把人帶到**那一區**。
 *
 * ── 這條守的是什麼 ──
 *
 *   設定頁是九個區塊、1300+ 行的單一長捲動頁。先前每一句「前往設定」都只把人送到
 *   頁首:側欄的熱鍵衝突鈕、檢查卡的每一項、錯誤 toast 的按鈕、總覽頁的摘要列。
 *   使用者照著畫面做的下一步是「自己往下找」—— 而找了 1300 行沒找到的人,得到的
 *   結論是自己看錯了。
 *
 *   單元測試蓋得到「區塊 id 存不存在」與「參數有沒有被傳到」,蓋不到的是**接線**:
 *   `focusSection` 有沒有真的捲過去、同頁導航有沒有被 App.navigate 的
 *   `target === page` 早退吃掉(那一行本來就直接 return —— 檢查卡的「去設定頁」
 *   就長在設定頁上,所以那是一顆按了完全沒反應的鈕)。
 *
 * ── 為什麼用 ollama:'down' 固定環境 ──
 *
 *   「摘要列按下去該去哪一區」取決於卡片的第一項,而第一項取決於這台機器的
 *   Ollama 狀態(裝了/沒裝/沒模型)。固定在「沒裝」之後,第一項一定是
 *   `ai-ollama-down`(它的 settingsSection 是 'ai'),斷言才有意義。
 *   不固定的話,這條測試會在開發機與 CI 上驗不同的區塊。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'
import { e2eEnv, envSummary } from './helpers/env'

/**
 * 某個區塊距離**捲動容器頂端**還有幾 px。
 *
 * 用容器而不是 viewport:設定頁的捲動在 `<main className="flex-1 overflow-y-auto">`
 * 裡(側欄不跟著動),所以 `getBoundingClientRect().top` 的絕對值沒有意義。
 * 捲到定位時這個值會落在 0 附近(區塊有 `scroll-mt-6` = 24px)。
 */
async function sectionOffset(main: Page, id: string): Promise<number | null> {
  return main.evaluate((sid) => {
    const el = document.getElementById(sid)
    const scroller = document.querySelector('main')
    if (!el || !scroller) return null
    return Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top)
  }, id)
}

/** 目錄上「現在位置」是哪一區(aria-current) */
async function currentSection(main: Page): Promise<string | null> {
  return main.evaluate(
    () =>
      document.querySelector('[data-settings-toc-link][aria-current="true"]')?.getAttribute(
        'data-settings-toc-link'
      ) ?? null
  )
}

/**
 * 目錄 chip 的**底色**(「現在位置」看得見的那一半)。
 *
 * aria-current 是給輔助技術的,而底色與它是兩個**獨立的 className 分支** ——
 * 上面那條 poll 綠了不代表這一條綠。先前這一半只有人工看過(見 UX_FINDINGS
 * 之十八的限制 3),而「現在位置」只有 aria 沒有底色,對看得見的人等於不存在。
 */
async function tocChipBackground(main: Page, id: string): Promise<string> {
  return main.evaluate((sid) => {
    const el = document.querySelector(`[data-settings-toc-link="${sid}"]`)
    return el ? getComputedStyle(el).backgroundColor : '(找不到 chip)'
  }, id)
}

test.describe('帶區塊的導航', () => {
  test('總覽頁的摘要列:按下去落到那一項的區塊,而不是頁首', async () => {
    test.setTimeout(90_000)
    console.log(envSummary({ ollama: 'down' }))
    const { app, main } = await launchMain(e2eEnv({ ollama: 'down' }))
    try {
      const banner = main.locator('[data-preflight="compact"]')
      await expect(banner, '沒裝 Ollama 時總覽頁必須有準備度摘要列').toBeVisible({ timeout: 20_000 })
      await banner.click()

      await expect(main.locator('h1', { hasText: '設定' })).toBeVisible({ timeout: 10_000 })

      // 位置有兩半,缺一不可:真的捲過去了 + 目錄的「現在位置」指對了
      await expect
        .poll(async () => await sectionOffset(main, 'ai'), {
          message: 'AI 助理那一區必須被捲到容器頂端附近(smooth 捲動需要幾幀)',
          timeout: 10_000
        })
        .toBeLessThan(120)
      await expect.poll(async () => await currentSection(main), { timeout: 10_000 }).toBe('ai')

      // 「現在位置」的另一半:看得見的底色必須真的與其他 chip 不同。
      // 只有 aria 而沒有底色時,這一條會紅,而上面那條是綠的。
      const activeBg = await tocChipBackground(main, 'ai')
      const idleBg = await tocChipBackground(main, 'hotkeys')
      expect(activeBg, '現在位置不能沒有底色').not.toBe('rgba(0, 0, 0, 0)')
      expect(activeBg, '現在位置的底色必須與其他 chip 不同,否則它看不出來').not.toBe(idleBg)
    } finally {
      await app.close().catch(() => undefined)
    }
  })

  test('設定頁上的「前往設定」不是 no-op:它會捲到那一項的區塊', async () => {
    test.setTimeout(90_000)
    const { app, main } = await launchMain(e2eEnv({ ollama: 'down' }))
    try {
      // 先用總覽頁的摘要列進設定頁,而且停在**AI 助理**那一區(它是第五區,
      // 而語音辨識是第三區 —— 所以下面的捲動方向是往上,不是順著進場方向)。
      await main.locator('[data-preflight="compact"]').click()
      await expect(main.locator('h1', { hasText: '設定' })).toBeVisible({ timeout: 10_000 })
      await expect.poll(async () => await currentSection(main), { timeout: 10_000 }).toBe('ai')

      // 本地語音模型的下載提示是 goto 型(「前往設定」),而且它永遠存在
      const item = main.locator('[data-preflight-item="stt-local-download"]')
      await expect(item).toBeVisible({ timeout: 15_000 })
      const goBtn = item.locator('[data-effect-id="preflight-action"]')
      await expect(goBtn, 'goto 型項目必須有「前往設定」').toBeVisible()
      await goBtn.click()

      // 同頁點擊在修正前是 `if (target === page) return true` —— 什麼都不會發生。
      await expect
        .poll(async () => await sectionOffset(main, 'stt'), {
          message: '按了「前往設定」之後,語音辨識那一區必須被捲到容器頂端附近',
          timeout: 10_000
        })
        .toBeLessThan(120)
      await expect.poll(async () => await currentSection(main), { timeout: 10_000 }).toBe('stt')
    } finally {
      await app.close().catch(() => undefined)
    }
  })
})
