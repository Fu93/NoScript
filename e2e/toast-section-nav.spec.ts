/**
 * toast-section-nav.spec.ts — 錯誤 toast 的「前往設定」必須到**訊息指名的那一區**。
 *
 * ── 這條補的是一個真實的、而且被兩條既有測試夾在中間的缺陷 ──
 *
 *   錯誤碼表(`shared/errorCodes.ts`)為連線類錯誤指定了區塊:
 *     E_NETWORK_AI_API   → section: 'ai'
 *     E_NETWORK_CLOUD_STT→ section: 'stt'
 *   ToastHost 會把 `action.section` 傳給 nav、nav 傳給 App、App 捲過去。
 *   **而中間的 `reportError.firstActionToToast` 只複製了 page/url,section 被
 *   安靜地丟掉。** 症狀是每一顆錯誤 toast 的「前往設定」都只到設定頁最頂端
 *   (1300+ 行、九個區塊),而訊息本身明寫著「檢查『設定 → AI 助理』的
 *   Base URL」——按鈕與訊息指向不同地方。使用者照著做還是找不到。
 *
 *   為什麼既有測試抓不到:`errorActionSections.test.ts` 量的是錯誤碼表本身
 *   (每個 goto 的 section 都合法)、`nav.test.ts` 量的是 navigateTo 的參數傳遞
 *   —— 兩端都對,而中間那一層誰都沒問。這正是本專案反覆記載的形狀:
 *   各段都綠,接起來是錯的。
 *
 * ── 為什麼走**真**旅程而不是稽核橋 ──
 *
 *   稽核橋(`window.__auditToast`)是「造出一則帶按鈕的 toast」的正式入口,
 *   但它把 action 直接送進 toast store —— 它**繞過 reportError**,所以用橋
 *   永遠量不到這條缺陷(這也是為什麼上一輪這條路只有單元層證據)。
 *   這裡刻意走使用者真的走的那條路:把 AI 指向一個沒有人聽的 loopback 埠
 *   → 練習頁按「開始練習」→ 真的 fetch 失敗 → describeError 分類 →
 *   reportError → toast → 按鈕 → 換頁。全程沒有 mock,只有一個壞掉的位址。
 *
 *   127.0.0.1:1 是刻意選的:loopback(過得了 outbound 政策)、而且第 1 埠
 *   沒有人會監聽 → ECONNREFUSED 立刻回來(不會等到 180 秒逾時)。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'
import { e2eEnv } from './helpers/env'

/** 某個區塊距離捲動容器頂端還有幾 px(與 settings-section-nav.spec.ts 同一個量法)。 */
async function sectionOffset(main: Page, id: string): Promise<number | null> {
  return main.evaluate((sid) => {
    const el = document.getElementById(sid)
    const scroller = document.querySelector('main')
    if (!el || !scroller) return null
    return Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top)
  }, id)
}

/** 目錄上「現在位置」是哪一區(aria-current)。 */
async function currentSection(main: Page): Promise<string | null> {
  return main.evaluate(
    () =>
      document.querySelector('[data-settings-toc-link][aria-current="true"]')?.getAttribute(
        'data-settings-toc-link'
      ) ?? null
  )
}

test('錯誤 toast 的「前往設定」落到訊息指名的那一區,而不是頁首', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchMain(e2eEnv())
  try {
    /**
     * 把 AI 指到一個沒有人聽的 loopback 埠(見檔頭為什麼是第 1 埠)。
     * 先寫設定再 reload:練習頁的 provider 是在**按下去的那一刻**從 settings
     * store 讀的,而 store 只在掛載時載入一次 —— 不 reload 的話它還是舊的
     * ollama 設定,量到的是另一條路。
     */
    await main.evaluate(async () => {
      await window.api.setSettings({
        ai: {
          provider: 'openai-compatible',
          openaiCompatible: { baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'sk-e2e', model: 'gpt-4o-mini' }
        }
      })
    })
    await main.reload()
    await expect(main.locator('aside'), 'reload 之後側欄要回來').toBeVisible({ timeout: 20_000 })

    // ── 練習頁:填職位 → 開始練習(真的打 AI) ──
    await main.locator('aside button', { hasText: '面試練習' }).first().click()
    await main.locator('input[placeholder*="產品經理"]').fill('產品經理')
    await main.locator('button', { hasText: '開始練習' }).first().click()

    // ── 錯誤 toast:訊息指名 AI 助理那一區,按鈕的標籤也必須指向那裡 ──
    const toast = main.locator('.toast-item').first()
    await expect(toast, '打不通的 AI 必須留下一則可行動的錯誤').toBeVisible({ timeout: 30_000 })
    // 這一句是分類是否正確的證明:落到 E_UNKNOWN 的話訊息裡不會有「設定 → AI 助理」
    await expect(toast).toContainText('設定 → AI 助理')

    const action = main.locator('[data-effect-id="toast-action"]').first()
    await expect(action, '連線類錯誤必須帶一顆可行動的按鈕').toBeVisible({ timeout: 10_000 })
    await expect(action).toContainText('前往 AI 助理設定')

    // ── 按下去:人要真的到 AI 助理那一區(位置 + 目錄的現在位置) ──
    await action.click()
    await expect(main.locator('h1', { hasText: '設定' })).toBeVisible({ timeout: 10_000 })
    await expect
      .poll(async () => await sectionOffset(main, 'ai'), {
        message: 'AI 助理那一區必須被捲到容器頂端附近(修正前:停在頁首 ~1000+px)',
        timeout: 10_000
      })
      .toBeLessThan(120)
    await expect.poll(async () => await currentSection(main), { timeout: 10_000 }).toBe('ai')
  } finally {
    await app.close().catch(() => undefined)
  }
})
