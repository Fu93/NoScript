/** measure-installed.mjs — 已安裝/Portable 版的冒煙 + 量測(Windows),不安裝也不解除安裝任何東西。
 *  - 用 --user-data-dir 隔離(不碰真實資料;main 會尊重這個開關,見 src/main/userDataPin.ts)
 *  - 視窗一出現就搬到 --display=x,y 指定的螢幕(打包版沒有 AI_TP_E2E_DISPLAY,只能事後搬)
 *  - 量:啟動到主視窗有側欄的時間、閒置 3 秒後各行程 working set / private bytes、標題、版本、「關於」字樣
 *  用法:node scripts/measure-installed.mjs <exe> [--display=1490,100] [--runs=3] [--out=FILE] */
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const exe = process.argv[2]
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).slice(k.length + 3)
const [dx, dy] = arg('display', '').split(',').map(Number)
const runs = Number(arg('runs', '3'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
for (let i = 0; i < runs; i++) {
  const ud = mkdtempSync(join(tmpdir(), 'ns-installed-'))
  const t0 = Date.now()
  const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${ud}`], timeout: 60000 })
  try {
    if (Number.isFinite(dx)) {
      for (let k = 0; k < 40; k++) {
        const n = await app.evaluate(({ BrowserWindow }, p) => {
          const ws = BrowserWindow.getAllWindows()
          ws.forEach((w, j) => { const b = w.getBounds(); if (b.x > -3000) w.setPosition(p.x + j * 40, p.y + j * 40) })
          return ws.length
        }, { x: dx, y: dy })
        if (n >= 2) break
        await sleep(100)
      }
    }
    let main
    for (let k = 0; k < 120 && !main; k++) {
      for (const w of app.windows()) if (await w.evaluate(() => !!document.querySelector('aside')).catch(() => false)) main = w
      if (!main) await sleep(100)
    }
    const startupMs = Date.now() - t0
    await sleep(3000)
    const mem = await app.evaluate(({ app }) => {
      const m = app.getAppMetrics()
      const sum = (f) => Math.round(m.reduce((a, p) => a + (p.memory[f] ?? 0), 0) / 1024)
      return { workingSetMB: sum('workingSetSize'), privateMB: sum('privateBytes'), procs: m.map((p) => `${p.type}${p.serviceName ? '/' + p.serviceName : ''}:${Math.round((p.memory.privateBytes ?? 0) / 1024)}`) }
    })
    const info = await main.evaluate(() => window.api.appInfo())
    const meta = await app.evaluate(({ app, BrowserWindow }) => ({ name: app.getName(), packaged: app.isPackaged, userData: app.getPath('userData'), titles: BrowserWindow.getAllWindows().map((w) => w.getTitle()), bounds: BrowserWindow.getAllWindows().map((w) => w.getBounds()) }))
    await main.evaluate(() => { const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent?.includes('設定')); b?.click() })
    const about = await main.locator('[data-testid="about-version"]').textContent({ timeout: 10000 }).catch(() => null)
    results.push({ run: i + 1, startupMs, ...mem, version: info.version, ...meta, about, userDataIsolated: meta.userData === ud })
    console.log(JSON.stringify(results.at(-1)))
  } finally {
    await app.close().catch(() => {})
    await sleep(500)
    rmSync(ud, { recursive: true, force: true })
  }
}
const out = arg('out', '')
if (out) writeFileSync(out, JSON.stringify(results, null, 2))
