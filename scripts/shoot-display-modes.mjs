/** shoot-display-modes.mjs — 隔離 userData 下截四個顯示模式 + 閱讀線/欄寬/倒數/設定頁新 UI。用法:npm run build && node scripts/shoot-display-modes.mjs --out=DIR */
import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'fs'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
process.env.AI_TP_E2E = '1'
const OUT = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=/tmp/shots').slice(6)
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const content = ['# 開場', '大家好,歡迎來到今天的分享。我們會用十分鐘,談談如何在鏡頭前自然地說話。', '先講結論:準備好稿子,但不要背稿。', '# 第二章 練習', '第一步,把稿子唸出聲音。第二步,錄下來回放。第三步,只修一個地方。', '最後,謝謝大家的收看,我們下次見。'].join('\n')
const app = await electron.launch({ args: ['.', '--no-sandbox'], timeout: 60000 })
let main, overlay
for (let i = 0; i < 80 && !(main && overlay); i++) {
  const all = app.windows()
  main = all.find((w) => !w.url().includes('overlay'))
  overlay = all.find((w) => w.url().includes('overlay'))
  await sleep(250)
}
await main.waitForLoadState('domcontentloaded'); await overlay.waitForLoadState('domcontentloaded')
await main.evaluate((p) => window.api.overlayShow(p), { title: '截圖稿', content })
await sleep(1500)
const set = (o) => main.evaluate((o) => window.api.setSettings({ overlay: o }), o)
const report = []
const audit = () => overlay.evaluate(() => {
  const issues = []
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden') continue
    if (cs.boxShadow && cs.boxShadow !== 'none' && !el.closest('button')) issues.push({ kind: 'box-shadow', tag: el.tagName, cls: String(el.className).slice(0, 60), v: cs.boxShadow.slice(0, 60) })
    if (el.childElementCount === 0 && el.textContent.trim() && (r.right > innerWidth + 1 || r.left < -1)) issues.push({ kind: 'overflow-x', text: el.textContent.trim().slice(0, 20) })
    if (el.childElementCount === 0 && el.textContent.trim() && parseFloat(cs.fontSize) < 10) issues.push({ kind: 'tiny', text: el.textContent.trim().slice(0, 20), fs: cs.fontSize })
  }
  return issues.slice(0, 20)
})
async function shot(name, o, after) {
  await set(o); await sleep(700)
  if (after) await after()
  await overlay.screenshot({ path: `${OUT}/${name}.png` })
  report.push({ name, issues: await audit() })
}
const base = { compact: false, lensMode: false, mirror: false, guideLine: false, columnChars: 0, playCountdown: 0, fontSize: 30, lineHeight: 1.7 }
await shot('01-scroll', { ...base, displayMode: 'scroll' })
await shot('02-phrase', { ...base, displayMode: 'phrase' })
await shot('03-bullet', { ...base, displayMode: 'bullet' })
await shot('04-karaoke', { ...base, displayMode: 'karaoke' })
await shot('05-scroll-guideline', { ...base, displayMode: 'scroll', guideLine: true, guideLinePos: 0.33, guideLineWidth: 3 })
await shot('06-scroll-column14', { ...base, displayMode: 'scroll', columnChars: 14 })
await shot('07-phrase-guideline-ignored', { ...base, displayMode: 'phrase', guideLine: true })
await set({ ...base, displayMode: 'scroll', playCountdown: 3 }); await sleep(600)
// 主視窗「開始提詞」換稿會自動播放 → 走同一個倒數入口(換一份稿才會觸發)
await main.evaluate((p) => window.api.overlayShow(p), { title: '截圖稿2', content: content + '\n(倒數測試)' })
await sleep(900)
await overlay.screenshot({ path: `${OUT}/08-play-countdown.png` })
const cdSeen = await overlay.evaluate(() => document.querySelector('[data-play-countdown]')?.getAttribute('data-play-countdown') ?? null)
report.push({ name: '08-play-countdown', countdownVisible: cdSeen })
await sleep(3000)
report.push({ name: 'after-countdown', countdownGone: await overlay.evaluate(() => !document.querySelector('[data-play-countdown]')) })
await set({ ...base, displayMode: 'scroll' })
// 設定頁新 UI
await main.getByText('設定', { exact: true }).first().click(); await sleep(1200)
await main.evaluate(() => window.api.setSettings({ overlay: { guideLine: true } })); await sleep(500)
const box = main.locator('[data-settings="display-layout"]')
report.push({ name: 'settings-layout-present', count: await box.count() })
await main.evaluate(() => document.querySelector('[data-settings="display-layout"]')?.scrollIntoView({ block: 'start' }))
await sleep(400)
await main.screenshot({ path: `${OUT}/09-settings-display-layout.png` })
report.push({ name: 'settings-chars-per-line', text: await main.locator('[data-settings="chars-per-line"]').textContent().catch(() => null) })
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report))
await app.close()
