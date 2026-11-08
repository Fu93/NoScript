/**
 * e2e — 設定必須真的存下來，而且使用者關掉 App 不會遺失。
 *
 * 為什麼這條測試要用「固定 userData 重啟兩次」而不是一般 e2e 的做法:
 *   AI_TP_E2E=1 會讓 main 把 userData 重導到 `ai-teleprompter-e2e-${Date.now()}`
 *   （見 src/main/index.ts）—— 每個實例都是全新目錄。**那對隔離是對的，
 *   但它讓「跨啟動持久化」在這個 harness 底下原理上不可能被驗證。**
 *   而持久化正是這支測試的全部重點。所以這裡刻意不設 AI_TP_E2E，改用
 *   固定的 --user-data-dir，並在前後清乾淨。
 *
 * 它抓到過一個真缺陷（已修）：雲端辨識的 API Key 欄位是 onChange 更新本地 state、
 * **onBlur 才存檔**，而同一頁其他欄位都是 onChange 立刻存。
 * 使用者「打完金鑰 → 直接關視窗」時那個 blur 事件不一定發生，於是輸入的
 * 金鑰整個遺失、**沒有任何提示**，下次打開看到空白欄位只會以為自己記錯。
 * 負向驗證：還原成 onBlur-only 時本測試讀回 null。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const UD = join(tmpdir(), 'e2e-settings-persistence')

/**
 * 刻意**不**設 AI_TP_E2E。
 *
 * playwright.config.ts 會把 `process.env.AI_TP_E2E` 設成 '1'，而 main 看到它
 * 就執行 `app.setPath('userData', temp/ai-teleprompter-e2e-${Date.now()})`
 * （src/main/index.ts:21）—— **`--user-data-dir` 會被完全忽略**。
 *
 * 對隔離而言那是對的（測試資料不汙染真實使用者資料），但它讓這支測試要驗的
 * 「跨啟動持久化」**在原理上不可能成立**：每次啟動都是一個全新目錄。
 *
 * 我就是這樣誤判成「普通欄位也存不住」的：單獨用 `node` 跑探針時環境裡
 * 沒有 AI_TP_E2E，`--user-data-dir` 生效所以通過；用 Playwright 跑就必敗。
 * **同一段程式碼、同一個宣稱，只因為繼承了別人設的環境變量而有兩種結果。**
 *
 * 傳一份去掉 AI_TP_E2E 的 env 給子程序即可，只影響這個 Electron，不動共用
 * 的 process.env —— 同一個 worker 程序還會跑其他 spec。
 */
async function boot(): Promise<{ app: import('@playwright/test').ElectronApplication; main: Page }> {
  const env = { ...process.env }
  delete env.AI_TP_E2E
  const app = await electron.launch({ args: ['.', `--user-data-dir=${UD}`], env: env as Record<string, string>, timeout: 60_000 })
  let main: Page | undefined
  for (let i = 0; i < 60 && !main; i++) {
    for (const w of app.windows()) {
      if (await w.evaluate(() => !!document.querySelector('aside')).catch(() => false)) {
        main = w
        break
      }
    }
    if (!main) await new Promise((r) => setTimeout(r, 250))
  }
  if (!main) throw new Error('15 秒內沒有任何視窗渲染出側欄')
  // 守門:這支測試會改設定與金鑰。userData 若不是 UD(例如 main 蓋掉了 --user-data-dir),
  // 寫進去的就是**使用者真實的**設定 —— 2026-10-20 在 Windows 真機上真的發生過
  // (見 src/main/userDataPin.ts)。不是 UD 就立刻關掉、不做任何操作。
  const ud = await main.evaluate(async () => (await window.api.appInfo()).userDataPath)
  if (ud.toLowerCase() !== UD.toLowerCase()) {
    await app.close()
    throw new Error(`userData 不是測試目錄(${ud}),為了不污染真實資料而中止`)
  }
  return { app, main }
}

/**
 * 沒有 __auditForce（未開 AI_TP_AUDIT），所以走真實的側欄點擊。
 *
 * 原本是 `page.evaluate` + `b?.click()`：側欄還沒渲染時那是**靜默 no-op**，
 * 呼叫端不會知道任何事 —— 這條測試會接著在**錯的頁面上**量「有沒有存進去」，
 * 失敗指向完全錯誤的地方。用真的 locator 會自動等元素出現、可點，失敗時直接
 * 指著「按不到這顆按鈕」（寫法同 blindspot.spec.ts 的 navTo）；`aside` 限定
 * 側欄，避開頁面內容裡同名的按鈕。
 */
async function gotoSettings(main: Page): Promise<void> {
  await main.locator('aside button', { hasText: '設定' }).first().click()
  await main.waitForTimeout(1500)
}

/**
 * 切到「雲端 API」那一支。
 *
 * 為什麼是它:雲端辨識的 Base URL 與 API Key 是**同一區**裡唯一的兩個輸入欄,
 * 而它們必須一起活過一次重啟 —— 一個普通欄位(onChange 立刻存)與一個金鑰
 * (走 secure store)各驗一次,這條測試的價值才完整。
 */
async function switchToCloud(main: Page): Promise<void> {
  // 原本是 evaluate + `b?.click()`：按鈕還沒渲染時那是**靜默 no-op**，後面的
  // fill 會在錯的頁面上等不到欄位。locator 自動等待、失敗指著正確的地方。
  await main.locator('button', { hasText: '雲端 API' }).first().click()
  await main.waitForTimeout(900)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(() => rmSync(UD, { recursive: true, force: true }))
test.afterAll(() => rmSync(UD, { recursive: true, force: true }))

test('改設定 → 關掉 App → 重開，值還在（普通欄位與 API Key 都要在）', async () => {
  test.setTimeout(120_000)
  const BASE_URL = 'https://api.groq.com/openai/v1'
  const KEY = 'sk-persistence-regression-1'

  // ── 第一次啟動:改兩個值 ──
  {
    const { app, main } = await boot()
    await gotoSettings(main)
    await switchToCloud(main)

    // 普通欄位:onChange 立刻存（原本就正確，這裡當對照組）
    const baseUrl = main.locator('input[data-effect-id="stt-base-url"]').first()
    await baseUrl.waitFor({ state: 'visible', timeout: 15_000 })
    await baseUrl.click()
    await baseUrl.fill(BASE_URL)
    await main.waitForTimeout(800)

    // 金鑰:這一條就是回歸本身 —— **逐字輸入,不點任何東西**,
    // 模擬使用者打完就去關視窗
    const key = main.locator('input[aria-label="API Key"]').first()
    await key.waitFor({ state: 'visible', timeout: 15_000 })
    await key.click()
    await key.type(KEY, { delay: 15 })
    await main.waitForTimeout(1300) // 等 debounce(600ms)

    // 不 blur、不切頁、不點任何東西,直接關
    await app.close()
  }

  await new Promise((r) => setTimeout(r, 1500))

  // ── 第二次啟動:兩個值都要讀得回來 ──
  {
    const { app, main } = await boot()
    await gotoSettings(main)

    // **用 IPC 讀,不從 DOM 讀。**
    // 「雲端」那一支的欄位只有在 engine==='cloud' 時才渲染,而從 DOM 讀還要
    // 先確定那一支有沒有展開 —— 讀不到會與「沒存到」混在一起,分不出是哪一種。
    // **證據要取自資料層,不是畫面。**
    const persisted = await main.evaluate(async () => {
      const st = await window.api.getSettings()
      return { engine: st.stt.engine, baseUrl: st.stt.cloud.baseUrl }
    })
    expect(persisted.engine, '選了哪一個引擎必須跨啟動保留').toBe('cloud')
    expect(persisted.baseUrl, '普通欄位必須跨啟動保留').toBe(BASE_URL)

    // 直接問 IPC,不繞 DOM:金鑰的真實來源是 safeStorage(keys.enc),
    // settings 裡的明文欄位只是遷移期的備援。
    const keys = await main.evaluate(async () => (await window.api.keysGet?.()) ?? null)
    expect(keys, 'API Key 必須跨啟動保留（打完直接關視窗也算）').not.toBeNull()
    expect(keys?.sttApiKey).toBe(KEY)

    await app.close()
  }
})

test('切回本地引擎也會跨啟動保留', async () => {
  test.setTimeout(120_000)
  {
    const { app, main } = await boot()
    await gotoSettings(main)
    await switchToCloud(main)
    // 再切回本地:驗的是「最後一次選擇」留下來,而不是只有某一邊寫得進去
    // (locator 自動等待:evaluate + `b?.click()` 在按鈕未渲染時是靜默 no-op)
    await main.locator('button', { hasText: '本地 Whisper' }).first().click()
    await main.waitForTimeout(900)
    await app.close()
  }
  await new Promise((r) => setTimeout(r, 1500))
  {
    const { app, main } = await boot()
    await gotoSettings(main)
    const engine = await main.evaluate(async () => (await window.api.getSettings()).stt.engine)
    expect(engine, 'engine 必須跨啟動保留').toBe('local')
    await app.close()
  }
})
