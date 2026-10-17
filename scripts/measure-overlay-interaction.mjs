/**
 * measure-overlay-interaction.mjs — 浮層按鈕「點擊 → 狀態變化」延遲與事件迴圈卡頓量測。
 * 執行:npm run build && node scripts/measure-overlay-interaction.mjs [--os] [--chars=10000] [--out=DIR]
 *   預設用 CDP 派送的滑鼠事件(Playwright);--os 另以 Win32 SendInput 做**真實 OS 滑鼠點擊**
 *   (會移動實體游標,量測期間請勿碰滑鼠)。
 */
import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { spawnSync } from 'child_process'

process.env.AI_TP_E2E = '1'
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const OS = process.argv.includes('--os')
const CHARS = Number(arg('chars', 10000))
const OUT = arg('out', 'C:/Users/nn201/Desktop/NoScript_evidence')
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const content = Array.from({ length: Math.ceil(CHARS / 30) }, (_, i) => `第${i + 1}段,我們的產品願景是幫助每個人在重要場合自信表達。`).join('\n')

const app = await electron.launch({ args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], timeout: 60000 })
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
await main.evaluate((p) => window.api.overlayShow(p), { title: `長稿${CHARS}`, content })
await sleep(1500)
// 觀測:事件迴圈延遲(50ms 計時器漂移)+ long task
await overlay.evaluate(() => {
  window.__lag = { max: 0, over200: 0, longTasks: [], clicks: [] }
  let last = performance.now()
  setInterval(() => {
    const n = performance.now()
    const d = n - last - 50
    last = n
    if (d > window.__lag.max) window.__lag.max = d
    if (d > 200) window.__lag.over200++
  }, 50)
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lag.longTasks.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] })
  addEventListener('pointerdown', (e) => window.__lag.clicks.push({ t: performance.now(), tgt: (e.target.closest('button')?.title ?? e.target.tagName).slice(0, 20) }), true)
})
const results = []
// 簽章:狀態點 + 形態 + 尺寸 + 所有按鈕的 title/class(排除捲動位置與計時器,避免播放中的連續變動被誤判成「有反應」)
const sig = () => overlay.evaluate(() => JSON.stringify({
  state: document.querySelector('[data-overlay-state]')?.getAttribute('data-overlay-state'),
  pill: !!document.querySelector('[data-overlay-surface="pill"]'),
  w: innerWidth, h: innerHeight,
  b: Array.from(document.querySelectorAll('button')).map((b) => b.title.slice(0, 14) + '#' + b.className.length + (b.getAttribute('aria-pressed') ?? '')).join('|')
}))
const find = (re) => overlay.evaluate((src) => {
  const r = new RegExp(src)
  const b = Array.from(document.querySelectorAll('button')).find((b) => r.test(b.title || b.textContent || ''))
  if (!b) return null
  const rc = b.getBoundingClientRect()
  return { title: b.title.slice(0, 24), x: rc.x + rc.width / 2, y: rc.y + rc.height / 2 }
}, re.source)

async function clickOS(x, y) {
  const pt = await app.evaluate(async ({ BrowserWindow, screen }, { x, y }) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay'))
    const b = w.getContentBounds()
    return screen.dipToScreenPoint({ x: Math.round(b.x + x), y: Math.round(b.y + y) })
  }, { x, y })
  spawnSync('powershell', ['-NoProfile', '-File', 'scripts/attic/os-click.ps1', '-X', String(pt.x), '-Y', String(pt.y)])
}
const click = (b) => (OS ? clickOS(b.x, b.y) : overlay.mouse.click(b.x, b.y))
const ensure = async () => { // 讓浮層回到「展開 + 連續捲動」
  for (let k = 0; k < 3; k++) {
    const ex = await find(/展開完整面板/)
    if (ex) { await click(ex); await sleep(900); continue }
    const m = await find(/模式:連續捲動/)
    if (m) { await click(m); await sleep(250) }
    return
  }
}
const CASES = [
  /模式:逐句短語/, /模式:重點要點/, /模式:逐詞卡拉OK/, /模式:連續捲動/,
  /語音跟讀/, /^暫停|^播放/, /回到開頭/, /速度 -/, /速度 \+/, /字體縮小/, /字體放大/, /鏡像/, /浮層置中/,
  /收合成藥丸/, /螢幕擷取隱形/, /貼鏡模式/
]
for (const re of CASES) {
  await ensure()
  const b = await find(re)
  if (!b) { results.push({ re: String(re), found: false }); continue }
  const before = await sig()
  const pd0 = await overlay.evaluate(() => window.__lag.clicks.length)
  const t0 = Date.now()
  await click(b)
  let dt = -1
  for (let k = 0; k < 60; k++) { await sleep(25); if ((await sig()) !== before) { dt = Date.now() - t0; break } }
  const pd1 = await overlay.evaluate(() => window.__lag.clicks.length)
  results.push({ title: b.title, mode: OS ? 'os' : 'cdp', stateChangeMs: dt, domChanged: dt >= 0, pointerdownReceived: pd1 > pd0, inWindow: b.x >= 0 && b.x <= (await overlay.evaluate(() => innerWidth)) })
  await sleep(400)
}
await ensure()
const lag = await overlay.evaluate(() => window.__lag)
const report = { mode: OS ? 'os' : 'cdp', chars: CHARS, lagMaxMs: Math.round(lag.max), lagOver200: lag.over200, longTasks: lag.longTasks, pointerdowns: lag.clicks.length, results }
writeFileSync(join(OUT, `overlay-interaction-${OS ? 'os' : 'cdp'}-${CHARS}.json`), JSON.stringify(report, null, 2))
await overlay.screenshot({ path: join(OUT, `overlay-${OS ? 'os' : 'cdp'}-${CHARS}.png`) }).catch(() => {})
console.log(JSON.stringify(report))
await app.close().catch(() => {})