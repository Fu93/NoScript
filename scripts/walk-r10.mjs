// temporary journey walk (not committed). usage: node scripts/walk-r10.mjs <outdir> <journey>
import { _electron as electron } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS = '1'; process.env.AI_TP_E2E_FAKE_MEDIA = '1'; process.env.AI_TP_E2E_DISPLAY ??= 'external'
const OUT = process.argv[2]; const J = process.argv[3] ?? 'first'; mkdirSync(OUT, { recursive: true })
const ud = mkdtempSync(join(tmpdir(), 'ns-walk-'))
const app = await electron.launch({ args: ['.', `--user-data-dir=${ud}`], timeout: 60_000 })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let main
for (let i = 0; i < 60 && !main; i++) { for (const w of app.windows()) if (await w.evaluate(() => !!document.querySelector('aside')).catch(() => false)) main = w; if (!main) await sleep(300) }
await sleep(1200)
const shot = async (name, p = main) => { await p.screenshot({ path: `${OUT}/${J}-${name}.png` }); console.log('shot', name) }
const text = () => main.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400))
const nav = async (label) => { await main.locator('aside button', { hasText: label }).first().click(); await sleep(700) }
const J_ = { main, shot, text, nav, sleep, app, OUT, ud }
const mod = await import(`./walk-r10-${J}.mjs`)
await mod.default(J_)
await app.close()
