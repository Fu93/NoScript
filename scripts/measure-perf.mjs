/**
 * measure-perf.mjs — 第十二輪效能量測(不進 CI;box 在 xvfb 下、Windows 在 safe-run 下都能跑)。
 *
 *   npm run build && node scripts/measure-perf.mjs --out=perf.json [--only=startup,pacing] [--short]
 *
 * 量什麼:
 *   startup  冷啟動:launch → 主視窗第一次繪製(FCP)→ 主視窗可用(側欄出現)→ 浮層視窗可用。
 *            每次都是全新的臨時 userData,跑 N 次取中位數。
 *   pacing   長稿播放的畫格節奏:2 萬中文字 / 1 萬英文字 × 四種模式(scroll / phrase / karaoke / bullet)
 *            在浮層裡以 rAF 取 15 秒的畫格間隔(p50 / p95 / p99 / max、>33 ms 與 >50 ms 的畫格數)、
 *            longtask 數與總時間、載入稿子到進入播放的毫秒數。
 *
 * 隔離:AI_TP_E2E=1(臨時 userData)、AI_TP_E2E_DISPLAY=external、假裝置、不註冊全域熱鍵。
 */
import { _electron as electron } from 'playwright-core'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_DISPLAY ??= 'external'
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1'
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1'
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const OUT = arg('out')
const ONLY = (arg('only') ?? 'startup,pacing').split(',')
const SHORT = process.argv.includes('--short')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null }
const report = { when: new Date().toISOString(), platform: process.platform, startup: null, pacing: [] }

const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定，不漂移也不卡頓。'
const EN = 'Today we are going to talk about how a teleprompter stays steady during a long take without drifting or stuttering.'
const longZh = (n) => { const o = []; for (let i = 0, c = 0; c < n; i++, c += ZH.length) { if (i % 40 === 0) o.push(`# 第${i / 40 + 1}章`); o.push(ZH) } return o.join('\n') }
const longEn = (words) => { const per = EN.split(' ').length; const o = []; for (let i = 0, c = 0; c < words; i++, c += per) { if (i % 40 === 0) o.push(`# Chapter ${i / 40 + 1}`); o.push(EN) } return o.join('\n') }

async function launch() {
  const userData = mkdtempSync(join(tmpdir(), 'ns-perf-'))
  const env = { ...process.env, AI_TP_E2E: '1', AI_TP_E2E_USERDATA: userData }
  const t0 = Date.now()
  const app = await electron.launch({ args: ['.'], timeout: 90000, env })
  return { app, userData, t0 }
}
async function windows(app) {
  let main, ov
  for (let i = 0; i < 160 && !(main && ov); i++) {
    const all = app.windows()
    main = all.find((w) => !w.url().includes('overlay'))
    ov = all.find((w) => w.url().includes('overlay'))
    if (!(main && ov)) await sleep(100)
  }
  return { main, ov }
}

async function startup(n) {
  const runs = []
  for (let i = 0; i < n; i++) {
    const { app, userData, t0 } = await launch()
    try {
      const tLaunched = Date.now() - t0
      let main = null
      for (let k = 0; k < 600 && !main; k++) { main = app.windows().find((w) => !w.url().includes('overlay')); if (!main) await sleep(20) }
      await main.waitForSelector('aside', { timeout: 60000 })
      const tMainReady = Date.now() - t0
      const fcp = await main.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null)
      const tOverlay0 = Date.now()
      let ov = null
      for (let k = 0; k < 600 && !ov; k++) { ov = app.windows().find((w) => w.url().includes('overlay')); if (!ov) await sleep(20) }
      await ov.waitForSelector('#root *', { timeout: 60000 })
      const tOverlayReady = Date.now() - t0
      void tOverlay0
      runs.push({ launchedMs: tLaunched, mainFcpMs: fcp, mainReadyMs: tMainReady, overlayReadyMs: tOverlayReady })
    } finally { await app.close().catch(() => {}); rmSync(userData, { recursive: true, force: true }) }
  }
  const k = (f) => median(runs.map((r) => r[f]).filter((x) => x != null))
  return { n, runs, median: { launchedMs: k('launchedMs'), mainFcpMs: k('mainFcpMs'), mainReadyMs: k('mainReadyMs'), overlayReadyMs: k('overlayReadyMs') } }
}

const RECORDER = (ms) => new Promise((res) => {
  const d = []; let last = 0; const longs = []
  // 連續捲動的實際位移:每個畫格讀一次 scrollTop;「停格」= 連續兩格沒動(畫面凍住;位置含子像素 transform,不只看 scrollTop),「抖動」= 位移與中位數差超過 3 倍
  const el = document.querySelector('[data-scroll-surface]'); const moves = []; const posOf = () => (el && el.firstElementChild ? -el.firstElementChild.getBoundingClientRect().top : 0); let lastTop = posOf()
  let po = null
  try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(e.duration) }); po.observe({ entryTypes: ['longtask'] }) } catch { /* 無 longtask */ }
  const end = performance.now() + ms
  const f = (t) => {
    if (last) d.push(t - last); last = t
    if (el) { const p = posOf(); moves.push(p - lastTop); lastTop = p }
    if (t < end) requestAnimationFrame(f)
    else {
      po?.disconnect()
      const s = [...d].sort((a, b) => a - b); const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))]
      const mv = moves.filter((x) => x >= 0); const nz = mv.filter((x) => x > 0.001).sort((a, b) => a - b); const med = nz.length ? nz[Math.floor(nz.length / 2)] : 0
      let stalls = 0; for (let i = 1; i < mv.length; i++) if (Math.abs(mv[i]) < 0.001 && Math.abs(mv[i - 1]) < 0.001) stalls++
      const scroll = el && med > 0 ? { scrolledPx: +moves.reduce((a, b) => a + b, 0).toFixed(0), medStepPx: +med.toFixed(2), stallFrames: stalls, jitterFrames: mv.filter((x) => x > 0.001 && (x > med * 3 || x < med / 3)).length } : null
      res({ scroll, frames: d.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), p99: +q(0.99).toFixed(2), max: +s[s.length - 1].toFixed(1), over33: d.filter((x) => x > 33.4).length, over50: d.filter((x) => x > 50).length, longTasks: longs.length, longTaskMs: +longs.reduce((a, b) => a + b, 0).toFixed(0) })
    }
  }
  requestAnimationFrame(f)
})

async function pacing() {
  const { app, userData } = await launch()
  const out = []
  try {
    const { main, ov } = await windows(app)
    await main.waitForSelector('aside', { timeout: 60000 })
    const status = () => ov.evaluate(() => document.body.dataset.engineStatus)
    const base = { compact: false, lensMode: false, width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 }
    const dur = (SHORT ? 6 : 15) * 1000
    const cases = [['zh', longZh(20_000)], ['en', longEn(10_000)]]
    let id = 10
    for (const [lang, text] of cases) for (const mode of ['scroll', 'phrase', 'karaoke', 'bullet']) {
      await main.evaluate((o) => window.api.setSettings({ overlay: o }), { ...base, displayMode: mode })
      await main.evaluate(() => window.api.overlayHide()); await sleep(400)
      const tl = Date.now()
      await main.evaluate((a) => window.api.overlayShow(a), { scriptId: ++id, title: `perf-${lang}-${mode}`, content: text })
      // 先等浮層真的換成這份稿(標題出現在工具列),再等進入播放;不然會讀到上一份稿殘留的狀態
      for (let i = 0; i < 200 && !(await ov.evaluate((t) => document.body.innerText.includes(t), `perf-${lang}-${mode}`)); i++) await sleep(50)
      let playing = false
      if (mode !== 'bullet') for (let i = 0; i < 160 && !playing; i++) { playing = (await status()) === 'playing'; if (!playing) await sleep(100) }
      const loadMs = Date.now() - tl
      if (!playing && mode !== 'bullet') await ov.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.title.startsWith('播放'))?.click() })
      await sleep(800)
      // bullet 是手動推進:播放期間每 400 ms 送一次「下一個重點」(Space)
      const driver = mode === 'bullet' ? (async () => { const end = Date.now() + dur; while (Date.now() < end) { await ov.keyboard.press('ArrowDown').catch(() => {}); await sleep(400) } })() : null
      const m = await ov.evaluate(RECORDER, dur)
      await driver
      out.push({ lang, mode, chars: text.length, loadMs, playing, ...m })
      console.log(JSON.stringify(out.at(-1)))
    }
  } finally { await app.close().catch(() => {}); rmSync(userData, { recursive: true, force: true }) }
  return out
}

try {
  if (ONLY.includes('startup')) { report.startup = await startup(SHORT ? 2 : 5); console.log('startup', JSON.stringify(report.startup.median)) }
  if (ONLY.includes('pacing')) report.pacing = await pacing()
} catch (e) { report.error = String(e?.stack ?? e); console.error(report.error); process.exitCode = 1 }
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2))
