/**
 * clipboard-copy.spec.ts — 「複製」必須真的把字放進剪貼簿。
 *
 * ## 這條測試為什麼存在(實測的缺陷,不是理論)
 *
 * `src/main/permissions.ts` 的白名單只有 `media`,而**兩個**權限 handler 共用
 * 同一份判斷。Chromium 把 `navigator.clipboard.writeText` 掛在
 * `clipboard-sanitized-write` 這個權限底下 —— 於是那兩個 handler 一起把它拒絕掉,
 * App 裡每一顆「複製」都靜默失效。在真實 App 上量到的原文:
 *
 *   navigator.permissions.query({name:'clipboard-write'}) → "denied"
 *   navigator.clipboard.writeText(...) → NotAllowedError: Write permission denied.
 *   main.log → [WARN] 權限請求被拒絕(clipboard-sanitized-write):不在白名單:clipboard-sanitized-write
 *
 * 受害者是三顆使用者看得到的控制項:設定頁的「複製診斷報告」、崩潰畫面的
 * 「複製錯誤詳細資料」,以及「回報問題」的剪貼簿那一半(它同時會開瀏覽器,
 * headless 攔不到,所以本檔不驅動它;它呼叫的是同一個 API)。
 *
 * ## 為什麼在此之前全綠
 *
 * `grep -rl clipboard e2e/` 是 **0 個檔案**:沒有任何一條 e2e 讀回剪貼簿。
 * audit:effects 有一條崩潰複製的探針,但它用 `el.click()`(合成事件,沒有
 * 使用者啟用)而且在修好白名單之前也不可能過 —— 量測層與產品層同時壞掉時,
 * 報告只會說「這顆鈕沒有效果」,不會說「所有複製都失效」。
 *
 * ## 這條斷言的是「內容」,不是「沒有丟錯」
 *
 * `writeText` 被拒絕時會丟錯,而 App 兩處都**誠實地**接住它(ErrorBoundary 走
 * catch、設定頁換一句 toast)—— 所以「按了沒有紅色錯誤」在修好之前與之後
 * 長得一模一樣。唯一分得出差別的證據是**讀回來的那段文字**:報告的固定標頭
 * (`=== 真詞 ScriptZen 診斷報告 ===`)與崩潰畫面的 stack 區塊。
 *
 * 執行需先 `npm run build`。
 */
import './helpers/auditBridge' // 宣告 window.__auditForce 的型別(audit bridge 只在 AI_TP_AUDIT=1 時掛上)
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

const CLIPBOARD_TIMEOUT = 5_000

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000,
    env: { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1' }
  })
  const first = await app.firstWindow()
  await first.waitForLoadState('domcontentloaded')
  let main = first
  for (let i = 0; i < 60; i++) {
    if (await main.evaluate(() => !!document.querySelector('aside')).catch(() => false)) break
    const cand = app.windows().find((w) => w !== main)
    if (cand && (await cand.evaluate(() => !!document.querySelector('aside')).catch(() => false))) main = cand
    await new Promise((r) => setTimeout(r, 250))
  }
  return { app, main }
}

/**
 * 把主視窗叫到前景並等到它真的有焦點。
 *
 * 為什麼非做不可:`clipboard.writeText` 在 Chromium 裡要求**文件有焦點**,而
 * Playwright 啟動的 Electron 視窗不保證是前景視窗。少了這一步,測試會量到
 * 「Document is not focused」而把它記成產品缺陷 —— 那是量測端的錯,不是 App 的。
 * 真實使用者點那顆鈕的時候視窗一定是有焦點的,所以這裡是在**重現**使用者的處境。
 */
async function focusMain(app: ElectronApplication, main: Page): Promise<boolean> {
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue
      w.show()
      if (!/#overlay/.test(w.webContents.getURL())) w.focus()
    }
  })
  for (let i = 0; i < 20; i++) {
    if (await main.evaluate(() => document.hasFocus()).catch(() => false)) return true
    await main.waitForTimeout(250)
  }
  return false
}

const readClipboard = (app: ElectronApplication): Promise<string> =>
  app.evaluate(({ clipboard }) => clipboard.readText())

const clearClipboard = async (app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ clipboard }) => clipboard.writeText('')).catch(() => {})
}

test.describe('剪貼簿複製', () => {
  test('設定頁「複製診斷報告」：剪貼簿真的拿到報告', async () => {
    const { app, main } = await launch()
    try {
      expect(await focusMain(app, main), '這一條需要有焦點的主視窗才量得到剪貼簿').toBe(true)

      await main.locator('aside button', { hasText: '設定' }).first().click()
      const button = main.locator('[data-effect-id="copy-diagnostics"]')
      await expect(button).toBeVisible({ timeout: 10_000 })
      await button.scrollIntoViewIfNeeded()

      await clearClipboard(app)
      await button.click()
      await expect
        .poll(() => readClipboard(app), {
          timeout: CLIPBOARD_TIMEOUT,
          message:
            '按了「複製診斷報告」之後剪貼簿必須有內容 —— 白名單少了 clipboard-sanitized-write 時，writeText 會以 NotAllowedError 被拒，而畫面只會換一句 toast'
        })
        .toContain('=== 真詞 ScriptZen 診斷報告 ===')
    } finally {
      await app.close()
    }
  })

  test('崩潰畫面「複製錯誤詳細資料」：剪貼簿真的拿到堆疊，按鈕說「已複製」', async () => {
    const { app, main } = await launch()
    try {
      const forced = await main.evaluate(() => window.__auditForce?.('crash.render', true))
      expect(forced?.ok, `強制橋應該可用: ${JSON.stringify(forced)}`).toBe(true)

      const screen = main.locator('[data-testid="crash-screen"]')
      await expect(screen).toBeVisible({ timeout: 5_000 })
      expect(await focusMain(app, main), '這一條需要有焦點的主視窗才量得到剪貼簿').toBe(true)

      const copy = screen.getByRole('button', { name: /複製錯誤詳細資料/ })
      await clearClipboard(app)
      await copy.click()

      await expect
        .poll(() => readClipboard(app), {
          timeout: CLIPBOARD_TIMEOUT,
          message: '按了複製之後剪貼簿必須有崩潰內容（stack 區塊）'
        })
        .toContain('--- JS stack ---')
      // 畫面自己也要說它成功了:只有剪貼簿有內容而按鈕沒反應,是另一種失效
      await expect(screen.getByRole('button', { name: /已複製/ })).toBeVisible()
    } finally {
      await app.close()
    }
  })
})
