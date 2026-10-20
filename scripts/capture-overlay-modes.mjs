/**
 * capture-overlay-modes.mjs — 720×260 下四種顯示模式的浮層截圖(前後對比用)。
 * 執行:npm run build && node scripts/capture-overlay-modes.mjs --tag=before|after [--out=DIR]
 * after 另外截「更多」選單開啟的畫面。
 */
import { _electron as electron } from 'playwright-core'
import { mkdirSync } from 'fs'
import { join } from 'path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

process.env.AI_TP_E2E = '1'
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const TAG = arg('tag', 'after')
const FONT = Number(arg('font', 0))
const OUT = arg('out', process.env.NOSCRIPT_EVIDENCE_DIR || join(tmpdir(), 'noscript-evidence'))
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const content = Array.from({ length: 40 }, (_, i) => `第${i + 1}段,我們的產品願景是幫助每個人在重要場合自信表達。`).join('\n')

const app = await electron.launch({ args: ['.'], timeout: 60000 })
let main, overlay
for (let i = 0; i < 60; i++) {
  const all = app.windows()
  main = all.find((w) => !w.url().includes('overlay'))
  overlay = all.find((w) => w.url().includes('overlay'))
  if (main && overlay) break
  await sleep(250)
}
await overlay.waitForLoadState('domcontentloaded')
for (const mode of ['scroll', 'phrase', 'bullet', 'karaoke']) {
  await main.evaluate(async ([m, c, F]) => {
    await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m, width: 720, height: 260, ...(F ? { fontSize: F } : {}) } })
    await window.api.overlayShow({ title: '這是一個很長的講稿標題用來壓版面', content: c })
  }, [mode, content, FONT])
  await sleep(1500)
  await overlay.screenshot({ path: join(OUT, `modes-720-${mode}${FONT ? '-f' + FONT : ''}-${TAG}.png`) })
  if (TAG === 'after') {
    await overlay.locator('[data-more-trigger]').click().catch(() => {})
    await sleep(300)
    await overlay.screenshot({ path: join(OUT, `modes-720-${mode}-${TAG}-menu.png`) })
    await overlay.keyboard.press('Escape')
  }
}
await app.close().catch(() => {})