/**
 * measure-overlay-interaction.mjs — 浮層按鈕「點擊 → 狀態變化」延遲與事件迴圈卡頓量測。
 * 執行:npm run build && node scripts/measure-overlay-interaction.mjs [--os] [--chars=10000] [--out=DIR]
 *   預設用 CDP 派送的滑鼠事件(Playwright);--os 另以 Win32 SendInput 做**真實 OS 滑鼠點擊**
 *   (會移動實體游標,量測期間請勿碰滑鼠)。
 */
import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { spawnSync } from 'child_process'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

process.env.AI_TP_E2E = '1'
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1]
const OS = process.argv.includes('--os')
const CHARS = Number(arg('chars', 10000))
const OUT = arg('out', process.env.NOSCRIPT_EVIDENCE_DIR || join(tmpdir(), 'noscript-evidence'))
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
const menuOpen = () => overlay.evaluate(() => !!document.querySelector('[data-more-popover]'))
/** 讓浮層回到「展開 + 連續捲動 + 選單關閉 + 可見」 */
const ensure = async () => {
  const vis = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? true)
  if (!vis) { await main.evaluate((p) => window.api.overlayShow(p), { title: `長稿${CHARS}`, content }); await sleep(1200) }
  if ((await main.evaluate(async () => (await window.api.getSettings()).overlay.clickThrough))) {
    await main.evaluate(() => window.api.overlaySetClickThrough(false)); await sleep(300)
  }
  // 形態轉換(藥丸/貼鏡 → 展開)有 morph 動畫,座標會動:等穩定後再點,沒回來就重試
  for (let k = 0; k < 6; k++) {
    if (await find(/模式：連續捲動/)) break
    await sleep(700)
    for (const re of [/展開完整面板/, /退出貼鏡模式/]) { const b = await find(re); if (b) { console.log('ENSURE click', String(re), JSON.stringify(b), JSON.stringify(await overlay.evaluate(() => [innerWidth, innerHeight]))); await click(b); await sleep(1200); break } }
  }
  if (await menuOpen()) { await overlay.keyboard.press('Escape'); await sleep(200) }
  let m = null
  for (let k = 0; k < 20 && !m; k++) { m = await find(/模式：連續捲動/); if (!m) await sleep(250) }
  if (m) { await click(m); await sleep(250) }
}
// via: 'menu' = 先點「更多」再點項目(預設 720 寬時這些不在工具列上)
const CASES = [
  { re: /模式：逐句短語/ }, { re: /模式：重點要點/ }, { re: /模式：逐詞高亮/ }, { re: /模式：連續捲動/ },
  { re: /語音跟讀/ }, { re: /^暫停|^播放/ }, { re: /速度 -/ }, { re: /速度 \+/ },
  { re: /^回到開頭/, via: 'menu' }, { re: /^字體縮小/, via: 'menu' }, { re: /^字體放大/, via: 'menu' }, { re: /^鏡像/, via: 'menu' },
  { re: /^浮層置頂置中/, via: 'menu' }, { re: /^開啟主視窗/, via: 'menu' }, { re: /^螢幕擷取隱形/, via: 'menu' }, { re: /^螢幕擷取隱形/, via: 'menu' },
  { re: /^貼鏡模式/, via: 'menu' }, { re: /^滑鼠穿透/, via: 'menu' },
  { re: /^收合成精簡列/, then: [/^暫停|^播放/, /^展開完整面板/] }, { re: /^關閉/ }
]
const pdCount = () => overlay.evaluate(() => window.__lag.clicks.length)
for (const c of CASES) {
  await ensure()
  if (c.via === 'menu') {
    const t = await find(/^更多/)
    if (!t) { results.push({ re: String(c.re), found: false, note: '找不到「更多」' }); continue }
    await click(t); await sleep(250)
  }
  const b = await find(c.re)
  if (!b) { console.log('NOTFOUND', String(c.re), JSON.stringify(await overlay.evaluate(() => ({w: innerWidth, h: innerHeight, t: [...document.querySelectorAll('button')].map((x) => x.title.slice(0, 8))})))); results.push({ re: String(c.re), found: false }); continue }
  const inWin = await overlay.evaluate(({ x, y }) => x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight, b)
  const before = await sig()
  const pd0 = await pdCount()
  const t0 = Date.now()
  await click(b)
  let dt = -1
  for (let k = 0; k < 60; k++) { await sleep(25); if ((await sig().catch(() => before)) !== before) { dt = Date.now() - t0; break } }
  results.push({ title: b.title, via: c.via ?? 'toolbar', mode: OS ? 'os' : 'cdp', inWindow: inWin, pointerdownReceived: (await pdCount().catch(() => pd0)) > pd0, domChanged: dt >= 0, stateChangeMs: dt })
  // 藥丸態的按鈕:收合之後再用真實滑鼠點(2026-10-17 抓到的 bug:.lg-rim::after 讓藥丸上的任何點擊都被當成拖曳)
  for (const re of c.then ?? []) {
    let pb = null
    for (let k = 0; k < 12 && !pb; k++) { await sleep(300); pb = await find(re) }
    if (!pb) { results.push({ re: String(re), found: false, note: '藥丸態找不到' }); continue }
    const pdb = await pdCount()
    const sb = await sig()
    await click(pb)
    await sleep(900)
    results.push({ title: pb.title, via: 'pill', mode: OS ? 'os' : 'cdp', inWindow: true, pointerdownReceived: (await pdCount()) > pdb, domChanged: (await sig().catch(() => sb)) !== sb })
  }
  await sleep(400)
}
// 各顯示模式 × 大字級:真實滑鼠點工具列上的「連續捲動」鈕,pointerdown 必須落在那顆鈕上
// (2026-10-18 旅程抓到:逐句短語的正文蓋住工具列,真實點擊只點到文字)
await ensure()
await overlay.evaluate(() => { window.__pdt = []; addEventListener('pointerdown', (e) => window.__pdt.push(e.target.closest('button')?.title ?? e.target.tagName), true) })
for (const mode of ['phrase', 'bullet', 'karaoke']) {
  for (const fs of [30, 72]) {
    await main.evaluate(async ([m, f]) => { await window.api.setSettings({ overlay: { displayMode: m, fontSize: f } }) }, [mode, fs])
    await sleep(1200)
    const b = await find(/^模式：連續捲動/)
    if (!b) { results.push({ re: `stress ${mode}@${fs}`, found: false }); continue }
    await overlay.evaluate(() => { window.__pdt.length = 0 })
    await click(b); await sleep(600)
    const hit = await overlay.evaluate(() => window.__pdt.slice())
    results.push({ title: `stress ${mode}@${fs}px → 點「連續捲動」`, via: 'stress', mode: OS ? 'os' : 'cdp', inWindow: true, pointerdownReceived: hit.some((t) => t.startsWith('模式：連續捲動')), hitTargets: hit })
  }
}
await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'scroll', fontSize: 30 } }))
await ensure()
const lag = await overlay.evaluate(() => window.__lag)
const missed = results.filter((r) => r.found === false || r.pointerdownReceived === false || r.inWindow === false)
const report = { mode: OS ? 'os' : 'cdp', chars: CHARS, lagMaxMs: Math.round(lag.max), lagOver200: lag.over200, longTasks: lag.longTasks, pointerdowns: lag.clicks.length, missed: missed.map((r) => r.title ?? r.re), results }
writeFileSync(join(OUT, `overlay-interaction-${OS ? 'os' : 'cdp'}-${CHARS}.json`), JSON.stringify(report, null, 2))
await overlay.screenshot({ path: join(OUT, `overlay-${OS ? 'os' : 'cdp'}-${CHARS}.png`) }).catch(() => {})
console.log(JSON.stringify(report))
console.log(missed.length === 0 ? `OK: ${results.length} 顆按鈕全部收到 pointerdown` : `FAIL: ${missed.length} 顆沒收到:${JSON.stringify(missed)}`)
await app.close().catch(() => {})
process.exit(missed.length === 0 ? 0 : 1)