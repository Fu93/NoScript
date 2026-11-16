/**
 * capture-ui.mjs — 啟動 app 並擷取各頁面截圖,供 UI/UX 評估
 * 執行:node scripts/capture-ui.mjs(需先 npm run build)
 */
import { _electron as electron } from 'playwright-core'
import { mkdirSync } from 'fs'

const OUT = 'docs/screenshots'
mkdirSync(OUT, { recursive: true })

// 範例稿內容:與除錯面板及使用者首用的「載入範例講稿」共用同一份
// (見 src/renderer/src/lib/demoScript.ts)。標題留在這裡 —— 截圖要的是
// 一個示範用的場合名,而使用者自己的第一份稿不該被那個名字綁住。
// Node 直接匯入 .ts:與 audit-ui.mjs 匯入 domAudit.ts 同一條路。
import { DEMO_SCRIPT_CONTENT as DEMO_SCRIPT } from '../src/renderer/src/lib/demoScript.ts'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

// 隔離 userData:否則截圖用的範例稿與設定會寫進使用者真實資料(%APPDATA%\ai-teleprompter)
process.env.AI_TP_E2E = '1'
const app = await electron.launch({ args: ['.'], timeout: 60_000 })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 視窗載入順序隨機,以 DOM 特徵辨識:主視窗有 <aside>,浮層有 .glass-overlay/.glass-pill
const isMainPage = (p) => p.evaluate(() => !!document.querySelector('aside')).catch(() => false)

let main = await app.firstWindow()
await main.waitForLoadState('domcontentloaded')
for (let i = 0; i < 15 && !(await isMainPage(main)); i++) {
  await sleep(700)
  const cand = app.windows().find((w) => w !== main)
  if (cand && (await isMainPage(cand))) main = cand
}
let overlay = app.windows().find((w) => w !== main && true)
for (let i = 0; i < 15 && !overlay; i++) {
  await sleep(700)
  overlay = app.windows().find((w) => w !== main)
}
console.log('windows resolved:', app.windows().length, 'main ok:', await isMainPage(main))
await main.waitForTimeout(600)

// 防呆:重置浮層狀態(前次執行可能留下 compact/lensMode/奇尺寸)
await main.evaluate(() =>
  window.api.setSettings({
    overlay: { compact: false, lensMode: false, width: 720, height: 260, displayMode: 'scroll' }
  })
)
await main.waitForTimeout(600)

// 1-5: 主視窗各頁
await main.screenshot({ path: `${OUT}/01-dashboard.png` })
// 側欄現在只有四頁(錄音轉錄與面試練習已整條移除),這裡因此少了兩個標籤。
// 編號 05 空著:後面的浮層截圖(06-11)是既有的檔名,不動它們才不會讓既有
// 文件裡的引用失效;空一格比錯位好認。
const nav = [
  ['提詞講稿', '02-scripts'],
  ['個人化校準', '03-calibration'],
  ['設定', '04-settings']
]
for (const [label, name] of nav) {
  await main.click(`aside button:has-text("${label}")`)
  await main.waitForTimeout(700)
  await main.screenshot({ path: `${OUT}/${name}.png` })
}

// 6: 載入講稿 → 浮層
await main.evaluate((content) => window.api.overlayShow({ title: '產品發表 · 開場', content }), DEMO_SCRIPT)
await main.waitForTimeout(1500)
for (let i = 0; i < 15 && !overlay; i++) {
  await sleep(700)
  overlay = app.windows().find((w) => w !== main)
}
if (!overlay) {
  console.error('overlay window not found; windows:', app.windows().length)
  await app.close()
  process.exit(1)
}
await overlay.waitForLoadState('domcontentloaded')
await overlay.screenshot({ path: `${OUT}/06-overlay-scroll.png` })

// 播放 2 秒讓模式畫面有推進感
const play = overlay.locator('[title*="播放"]').first()
if (await play.count()) {
  await play.click().catch(() => {})
  await main.waitForTimeout(2000)
}

// 7-9: phrase / bullet / karaoke 模式
const modes = [
  ['phrase', '07-overlay-phrase'],
  ['bullet', '08-overlay-bullet'],
  ['karaoke', '09-overlay-karaoke']
]
for (const [mode, name] of modes) {
  await main.evaluate((m) => window.api.setSettings({ overlay: { displayMode: m } }), mode)
  await main.waitForTimeout(900)
  await overlay.screenshot({ path: `${OUT}/${name}.png` })
}

// 10: 藥丸模式 — 走真實點擊流程(收合會縮放視窗,展開會還原)
await overlay.locator('[title*="收合成精簡列"]').click()
await overlay.waitForTimeout(1500)
await overlay.screenshot({ path: `${OUT}/10-overlay-pill.png` })
await overlay.locator('[title*="展開完整面板"]').click()
await overlay.waitForTimeout(1500)

// 11: 貼鏡模式 — 窄條 + camera band
// 貼鏡鈕可能收在「更多」選單裡(依寬度);找不到就略過這張,不讓整支腳本失敗
// 720 寬時它在「更多」選單裡:先打開選單再找
let lensBtn = overlay.locator('[title*="貼鏡模式"]').first()
if (!(await lensBtn.isVisible().catch(() => false))) {
  await overlay.locator('[data-more-trigger]').click().catch(() => {})
  await overlay.locator('[data-more-popover]').waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
  lensBtn = overlay.locator('[data-more-popover] [title*="貼鏡模式"]').first()
}
if (await lensBtn.isVisible().catch(() => false)) {
  await lensBtn.click()
  await overlay.waitForTimeout(1500)
  await overlay.screenshot({ path: `${OUT}/11-overlay-lens.png` })
  await overlay.locator('[title*="退出貼鏡模式"]').first().click({ timeout: 5000 }).catch(() => {})
} else console.log('(貼鏡鈕不在工具列上,略過 11-overlay-lens)')
await main.waitForTimeout(800)
// 收尾:確保狀態沖刷(demo 留下 scroll 模式、正常尺寸)
await main.evaluate(() =>
  window.api.setSettings({
    overlay: { compact: false, lensMode: false, width: 720, height: 260, displayMode: 'scroll' }
  })
)
await main.waitForTimeout(1200)

console.log('captured:', OUT)
await app.close()
