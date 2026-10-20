/** shoot-bilingual.mjs — 隔離 userData 下,中文/英文/混排三份稿 × 四模式截圖 + 語速讀數 + 稽核。
 *  用法:npm run build && node scripts/shoot-bilingual.mjs --out=DIR */
import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'fs'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
process.env.AI_TP_E2E = '1'
const OUT = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=/tmp/shots').slice(6)
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SCRIPTS = {
  zh: '# 開場\n大家好,歡迎來到今天的分享。我們會用十分鐘,談談如何在鏡頭前自然地說話。\n先講結論:準備好稿子,但不要背稿。\n# 第二章 練習\n第一步,把稿子唸出聲音。第二步,錄下來回放。最後,謝謝大家。',
  en: '# Intro\nGood morning, everyone. Dr. Smith visited https://example.com on Jan. 5, 2026 and paid $3.50.\nLet us begin with the key point: prepare the script, but do not memorize it.\n# Practice\nFirst, read it aloud. Second, record and replay. Thank you.',
  mixed: '# 開場\n今天我們用 ChatGPT 和 Python 3.12 做 demo,網址是 https://ai.tw/x?a=1。\n價格 NT$1,299 元,約 15.5% 折扣。Questions? 歡迎提問!\n# 第二章\n最後,thank you for watching,我們下次見。'
}
const app = await electron.launch({ args: ['.', '--no-sandbox'], timeout: 60000 })
let main, overlay
for (let i = 0; i < 80 && !(main && overlay); i++) {
  const all = app.windows()
  main = all.find((w) => !w.url().includes('overlay'))
  overlay = all.find((w) => w.url().includes('overlay'))
  await sleep(250)
}
await main.waitForLoadState('domcontentloaded'); await overlay.waitForLoadState('domcontentloaded')
const set = (o) => main.evaluate((o) => window.api.setSettings({ overlay: o }), o)
const base = { compact: false, lensMode: false, mirror: false, guideLine: false, columnChars: 0, playCountdown: 0, fontSize: 30, lineHeight: 1.7, width: 720, height: 260, paceCpm: 240 }
const report = []
for (const [lang, content] of Object.entries(SCRIPTS)) {
  let n = 0
  for (const mode of ['scroll', 'phrase', 'karaoke', 'bullet']) {
    n++
    await set({ ...base, displayMode: mode })
    await main.evaluate((p) => window.api.overlayShow(p), { title: `bilingual-${lang}`, content: content + `\n(${mode})` })
    await sleep(mode === 'scroll' ? 1500 : 2200)
    const info = await overlay.evaluate(() => {
      const pace = document.querySelector('[data-overlay-pace]')?.textContent ?? null
      const big = (document.querySelector('.flex-wrap.font-semibold') ?? document.querySelector('[data-scroll-surface]'))?.textContent?.slice(0, 120) ?? ''
      const shadows = [...document.querySelectorAll('body *')].filter((el) => { const cs = getComputedStyle(el); return cs.boxShadow !== 'none' && !el.closest('button') && el.getBoundingClientRect().width > 0 }).length
      const overflowX = [...document.querySelectorAll('body *')].filter((el) => el.childElementCount === 0 && el.textContent.trim() && el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.textContent.trim().slice(0, 30))
      return { pace, big, shadows, overflowX }
    })
    const file = `${lang}-0${n}-${mode}.png`
    await overlay.screenshot({ path: `${OUT}/${file}` })
    report.push({ file, lang, mode, ...info })
  }
}
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 1))
await app.close()
