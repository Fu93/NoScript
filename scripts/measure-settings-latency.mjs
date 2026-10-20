/** measure-settings-latency.mjs — 量「速度 +」從點擊到 DOM 數字改變、以及 setSettings IPC 往返的延遲(隔離 userData)。 */
import { _electron as electron } from 'playwright-core'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
process.env.AI_TP_E2E = '1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const CHARS = Number(process.argv[2] ?? 10000)
const content = Array.from({ length: Math.ceil(CHARS / 30) }, (_, i) => `第${i + 1}段,我們的故事一直是幫助個人在鏡頭前建立自信。`).join('\n')
const app = await electron.launch({ args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], timeout: 60000 })
let main, overlay
for (let i = 0; i < 60; i++) {
  const all = app.windows()
  main = all.find((w) => !w.url().includes('overlay'))
  overlay = all.find((w) => w.url().includes('overlay'))
  if (main && overlay) break
  await sleep(250)
}
await main.waitForLoadState('domcontentloaded')
await overlay.waitForLoadState('domcontentloaded')
await main.evaluate((p) => window.api.overlayShow(p), { title: 'lat', content })
await sleep(1500)
const out = { chars: CHARS, ipc: [], click: [] }
for (let i = 0; i < 8; i++) {
  const t = await overlay.evaluate(async (v) => { const a = performance.now(); await window.api.setSettings({ overlay: { paceCpm: v } }); return performance.now() - a }, 200 + i * 20)
  out.ipc.push(Math.round(t))
}
const read = () => overlay.evaluate(() => document.querySelector('[data-overlay-pace]')?.textContent)
for (let i = 0; i < 8; i++) {
  const before = await read()
  const t0 = Date.now()
  await overlay.locator('button[aria-label="加速"], button[title^="速度 +"]').first().click()
  let dt = -1
  for (let k = 0; k < 120; k++) { if ((await read()) !== before) { dt = Date.now() - t0; break }; await sleep(25) }
  out.click.push(dt)
}
console.log(JSON.stringify(out))
await app.close()
