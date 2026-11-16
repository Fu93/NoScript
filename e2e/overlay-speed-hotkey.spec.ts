/**
 * overlay-speed-hotkey.spec.ts — 驗證速度熱鍵進入浮層後的處理函式，
 * 與工具列上對應按鈕的行為一致；OS 熱鍵註冊與回調另由 main 單元測試覆蓋。
 *
 * ── 為什麼需要這條 ──
 *   浮層工具列的 title 會把捷徑寫進括號裡(`速度 +(Alt+Up)`、
 *   `上一個重點(Alt+Down;浮層有焦點時可用 ←)`)。那是**對使用者的承諾**:
 *   他站在台上、滑鼠不在浮層上,照著那行字按下去,畫面要動。
 *
 *   實測(修正前):預設的連續捲動模式下按下去 **什麼都不會動** ——
 *   全域熱鍵一律改 `overlay.rate`,而 `tickScroll` 從頭到尾只讀 `scrollSpeed`。
 *   使用者看到的是「按了沒反應」,而且語速被悄悄累加(最多 3×),
 *   等他換到逐句/卡拉OK模式才被那個突然跑起來的 3 倍速打到。
 *   重點模式同樣沒反應(stepDuration = Infinity,rate 無意義),
 *   而它的 title 明寫著 ←/→ 與那兩顆鍵。
 *
 *   修正把「熱鍵做的事」對齊「畫面上那顆 ± 鈕做的事」,於是三種模式的
 *   title 全部同時成立。這條測試守的就是那個對齊。
 *
 * ── 為什麼不直接按鍵 ──
 *   Windows 的 `globalShortcut` 走 `RegisterHotKey`,只有真的經過 OS 輸入佇列的
 *   按鍵才觸發;Playwright 的 CDP 按鍵事件進了 renderer 就停了。所以這裡呼叫
 *   `overlay.speedStep` 稽核橋 —— 它接的是 main 廣播進來之後的**同一個處理函式**,
 *   量的是產品路徑,只是入口從 OS 換成橋(見 OverlayApp 該控制項的註解)。
 *
 * 執行需先 `npm run build`;`e2eEnv({ audit: true })` 才會掛 `window.__auditForce`。
 */
import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import type { OverlayDisplayMode } from '../src/shared/types'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { auditForce } from './helpers/auditBridge'

/** 連續捲動要一頁放不下的內容;重點模式要 Markdown 標題(bulletGenerator 切的)。 */
const SCROLL_CONTENT = Array.from(
  { length: 40 },
  (_, i) => `第 ${i + 1} 段:這一段用來確認捲動容器有實際高度,長到足以超出可視區。`
).join('\n')
const BULLET_CONTENT = Array.from(
  { length: 5 },
  (_, i) => `# 重點${i + 1}\n這一頁是重點${i + 1}的說明,內容夠長才看得出本來在講哪一段。`
).join('\n')

/** 浮層是選用視窗(launchApp 只保證主視窗),這裡輪詢到它真的出現。 */
async function waitForOverlay(app: ElectronApplication, main: Page): Promise<Page> {
  for (let i = 0; i < 60; i++) {
    const win = app.windows().find((w) => w !== main)
    if (win) {
      const hasApi = await win
        .evaluate(() => typeof window.__auditForce === 'function')
        .catch(() => false)
      if (hasApi) return win
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('浮層視窗(或稽核橋)沒有出現')
}

test('速度熱鍵的浮層處理函式在各顯示模式下執行對應操作', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    const overlay = await waitForOverlay(app, main)

    /** 換模式 + 送講稿。每次都重設是因為前一段可能把它留在別的形態上。 */
    const show = async (mode: OverlayDisplayMode, content: string): Promise<void> => {
      await main.evaluate(
        async ([m, c]) => {
          await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m } })
          await window.api.overlayShow({ title: '熱鍵契約', content: c })
        },
        [mode, content] as [string, string]
      )
      // 顯示是 IPC:等到真的可見,而不是賭一個固定秒數。
      for (let i = 0; i < 25; i++) {
        const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
        if (v === true) break
        await new Promise((r) => setTimeout(r, 200))
      }
      await overlay.waitForTimeout(800)
    }

    const read = async (): Promise<{ paceCpm: number; rate: number }> => {
      const s = await main.evaluate(() => window.api.getSettings())
      return { paceCpm: s.overlay.paceCpm, rate: s.overlay.rate }
    }

    /** 走產品路徑按一次熱鍵,再等 `changed` 成立(設定落地或頁碼翻過去)。 */
    const press = async (dir: 1 | -1, changed: () => Promise<boolean>): Promise<void> => {
      const r = await auditForce(overlay, 'overlay.speedStep', dir)
      expect(r.ok, `稽核橋呼叫 overlay.speedStep(${dir}) 失敗：${r.error ?? '(無訊息)'}`).toBe(true)
      for (let i = 0; i < 25; i++) {
        if (await changed()) return
        await overlay.waitForTimeout(200)
      }
    }

    // ── 1. 連續捲動(預設):畫面上是「速度 ±」,而它調的是**語速(字/分)** ──
    await show('scroll', SCROLL_CONTENT)
    const scrollBefore = await read()
    const speedTitle = await overlay.locator('button[title^="速度 +"]').getAttribute('title')
    expect(speedTitle, '捲動模式的「速度 +」必須存在，而且 title 要宣告它對應的熱鍵').toContain('Alt+Up')
    // 單位必須在畫面上:這一欄以前是 px/s,而 px/s 在不同字級下是不同的字速
    // (3.5 倍差),使用者調的其實是「他的語速」—— 那是他唯一能判斷對不對的數字。
    expect(speedTitle, '「速度 +」必須說出它的單位是字/分').toContain('字/分')

    await press(1, async () => (await read()).paceCpm !== scrollBefore.paceCpm)
    const scrollAfter = await read()
    expect(
      scrollAfter.paceCpm,
      `按「速度 +」宣告的全域熱鍵後，畫面上的字/分讀數沒動(${scrollBefore.paceCpm} → ${scrollAfter.paceCpm})` +
        ` —— 使用者照著 title 按，看到的是「按了沒反應」`
    ).toBe(scrollBefore.paceCpm + 20)
    expect(
      scrollAfter.rate,
      `同一顆熱鍵不該去改捲動模式用不到的語速(${scrollBefore.rate} → ${scrollAfter.rate})` +
        ' —— 那是看不見的狀態累加，換到逐句模式才會爆出 3 倍速'
    ).toBe(scrollBefore.rate)

    // ── 2. 逐句短語:畫面上是「語速 ±」,讀數是倍率 ──
    await show('phrase', SCROLL_CONTENT)
    const phraseBefore = await read()
    const rateTitle = await overlay.locator('button[title^="語速 -"]').getAttribute('title')
    expect(rateTitle, '逐句模式的「語速 -」必須存在，而且 title 要宣告它對應的熱鍵').toContain('Alt+Down')

    await press(-1, async () => (await read()).rate !== phraseBefore.rate)
    const phraseAfter = await read()
    expect(
      phraseAfter.rate,
      `按「語速 -」宣告的全域熱鍵後倍率沒動(${phraseBefore.rate} → ${phraseAfter.rate})`
    ).toBe(Math.round((phraseBefore.rate - 0.1) * 10) / 10)
    expect(phraseAfter.paceCpm, '逐句模式不該動到捲動的語速').toBe(phraseBefore.paceCpm)

    // ── 3. 重點要點:畫面上沒有 ±,那兩顆 title 宣告的就是前後切換 ──
    await show('bullet', BULLET_CONTENT)
    const bulletBefore = await read()
    const nextTitle = await overlay.locator('button[title^="下一個重點"]').getAttribute('title')
    expect(nextTitle, '重點模式的「下一個重點」必須存在，而且 title 要宣告它對應的熱鍵').toContain('Alt+Up')

    const pageOf = (): Promise<{ index: number; total: number } | null> =>
      overlay.evaluate(() => {
        const m = document.querySelector('[data-bullet-page]')?.textContent?.match(/(\d+)\s*\/\s*(\d+)\s*・/)
        return m ? { index: Number(m[1]), total: Number(m[2]) } : null
      })
    const p0 = await pageOf()
    expect(p0, '重點模式必須真的切出多頁重點(切不出來就量不到這條)').not.toBeNull()
    expect(p0!.total, '重點內容至少要有兩頁才量得到「翻頁」').toBeGreaterThan(1)

    await press(1, async () => ((await pageOf())?.index ?? 0) !== p0!.index)
    const p1 = await pageOf()
    expect(
      p1?.index,
      `按「下一個重點」宣告的全域熱鍵後頁碼沒動(${JSON.stringify(p0)} → ${JSON.stringify(p1)})`
    ).toBe(p0!.index + 1)
    const bulletAfter = await read()
    expect(bulletAfter.rate, '重點模式是手動翻頁（stepDuration = Infinity），熱鍵不該改倍率').toBe(bulletBefore.rate)
    expect(bulletAfter.paceCpm, '重點模式不該動到捲動的語速').toBe(bulletBefore.paceCpm)
  } finally {
    await app.close().catch(() => undefined)
  }
})
