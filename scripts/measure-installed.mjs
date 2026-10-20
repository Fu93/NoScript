/** measure-installed.mjs — 已安裝/Portable 版的冒煙 + 量測(Windows),不安裝也不解除安裝任何東西。
 *  - 用 --user-data-dir 隔離(不碰真實資料;main 會尊重這個開關,見 src/main/userDataPin.ts)
 *  - 視窗在建立時就放在外接螢幕(AI_TP_E2E_DISPLAY,打包版同樣生效;沒設的一般使用者不受影響),
 *    並回報每個可見視窗是否完全落在非主螢幕上(onExternal)
 *  - 量:啟動到主視窗有側欄的時間、閒置 3 秒後各行程 working set / private bytes、標題、版本、「關於」字樣
 *  用法:node scripts/measure-installed.mjs <exe> [--runs=3] [--out=FILE] [--shot=DIR] */
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
const exe = process.argv[2]
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).slice(k.length + 3)
const runs = Number(arg('runs', '3'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
for (let i = 0; i < runs; i++) {
  const ud = mkdtempSync(join(tmpdir(), 'ns-installed-'))
  const t0 = Date.now()
  const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${ud}`], timeout: 60000 })
  try {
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
    const onExternal = await app.evaluate(({ BrowserWindow, screen }) => {
      const prim = screen.getPrimaryDisplay().id
      return BrowserWindow.getAllWindows().filter((w) => w.isVisible() || w.getBounds().x > -3000).map((w) => {
        const b = w.getBounds()
        const d = screen.getDisplayMatching(b)
        return d.id !== prim && b.x >= d.bounds.x && b.y >= d.bounds.y && b.x + b.width <= d.bounds.x + d.bounds.width && b.y + b.height <= d.bounds.y + d.bounds.height
      })
    })
    await main.evaluate(() => { const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent?.includes('設定')); b?.click() })
    const about = await main.locator('[data-testid="about-version"]').textContent({ timeout: 10000 }).catch(() => null)
    const shot = arg('shot', '')
    if (shot && i === 0) {
      // 證據截圖(只截本 App 的視窗內容,不截桌面):設定頁「關於」+ 側欄品牌圖示
      await main.locator('[data-testid="about-version"]').scrollIntoViewIfNeeded().catch(() => {})
      await sleep(400)
      await main.screenshot({ path: join(shot, 'installed-about.png') })
      await main.evaluate(() => document.querySelector('main, [data-scroll-root]')?.scrollTo?.(0, 0))
      const brandOk = await main.evaluate(() => [...document.querySelectorAll('img[data-brand]')].map((im) => `${im.getAttribute('data-brand')}:${im.naturalWidth}x${im.naturalHeight}`))
      results.brand = brandOk
    }
    results.push({ run: i + 1, startupMs, onExternal, ...mem, version: info.version, ...meta, about, userDataIsolated: meta.userData === ud })
    console.log(JSON.stringify(results.at(-1)))
  } finally {
    await app.close().catch(() => {})
    await sleep(500)
    rmSync(ud, { recursive: true, force: true })
  }
}
const out = arg('out', '')
if (out) writeFileSync(out, JSON.stringify({ runs: results, brand: results.brand ?? null }, null, 2))
