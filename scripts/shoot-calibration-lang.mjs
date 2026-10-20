/** shoot-calibration-lang.mjs — 校準頁語速步驟:中文 / English / 混排朗讀文 + 量測結果顯示單位。隔離 userData。 */
import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'fs'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
process.env.AI_TP_E2E = '1'
process.env.AI_TP_AUDIT = '1'
const OUT = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=/tmp/shots').slice(6)
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: ['.', '--no-sandbox'], timeout: 60000 })
let main
for (let i = 0; i < 80 && !main; i++) { main = app.windows().find((w) => !w.url().includes('overlay')); await sleep(250) }
await main.waitForLoadState('domcontentloaded'); await sleep(1200)
await main.getByText('個人化校準', { exact: true }).first().click(); await sleep(800)
await main.evaluate(() => window.__auditForce?.('calibration.step', 1)); await sleep(500)
const report = []
for (const [label, lang] of [['中文', 'zh'], ['English', 'en'], ['中英混排', 'mixed']]) {
  await main.getByRole('button', { name: label, exact: true }).click(); await sleep(300)
  await main.evaluate(() => window.__auditForce?.('calibration.branchState', 'rate-plausible')); await sleep(300)
  await main.screenshot({ path: `${OUT}/calib-${lang}.png` })
  report.push({ lang, rate: await main.locator('[data-calib-rate]').textContent().catch(() => null) })
}
writeFileSync(`${OUT}/calibration-report.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report))
await app.close()
