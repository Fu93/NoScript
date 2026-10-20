/** stress-resources.mjs — 資源量測 + 壓力測試(Windows 真機,2026-10-20;不進 CI)。
 *
 *  一律用 winscripts/safe-run.ps1 包著跑(Job Object:BelowNormal、記憶體/CPU 上限、看門狗):
 *    powershell -File winscripts\safe-run.ps1 -Name stress -Cmd "node scripts/stress-resources.mjs --out=%TEMP%\ns-safe\stress.json"
 *  隔離 userData(AI_TP_E2E=1)、假攝影機/麥克風、視窗開在外接螢幕且不搶焦點、不註冊全域熱鍵。
 *
 *  每個狀態取樣 app.getAppMetrics()(每秒一次):每種行程(Browser=main / Tab=renderer / GPU / Utility)
 *  的 CPU%(單核百分比)、private bytes、working set。狀態:
 *    idle-main / overlay-paused / play-scroll / play-scroll-max / rapid-changes / play-karaoke /
 *    paused-after-play(另量 CDP TaskDuration:暫停時 renderer 不該還有忙碌迴圈)/ churn(開關 30 次 + 換 30 份大稿,GC 後的 heap 差)/
 *    camera(校準頁臉部追蹤,假攝影機)/ follow(--follow 才跑;語音跟讀,假麥克風,首次會下載模型)
 *  自我預算:任何一個行程 private > 1200 MB 或總和 > 2000 MB 就中止(safe-run 的 job 上限另外兜底)。
 *  用法:npm run build && node scripts/stress-resources.mjs [--out=FILE] [--follow] [--short]
 */
import { _electron as electron } from 'playwright-core'
import { writeFileSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3)
const OUT = arg('out')
const SHORT = process.argv.includes('--short')
const FOLLOW = process.argv.includes('--follow')
const T = (s) => (SHORT ? Math.min(s, 6) : s) * 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定，不漂移也不卡頓。'
const longZh = (n) => { const o = []; for (let i = 0, c = 0; c < n; i++, c += ZH.length) { if (i % 40 === 0) o.push(`# 第${i / 40 + 1}章`); o.push(ZH) } return o.join('\n') }
const BUDGET_PROC_MB = 1200
const BUDGET_TOTAL_MB = 2000

const userData = mkdtempSync(join(tmpdir(), 'ns-stress-'))
const env = { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: userData }
const report = { startedAt: new Date().toISOString(), budget: { procMB: BUDGET_PROC_MB, totalMB: BUDGET_TOTAL_MB }, phases: [], checks: {} }
const t0 = Date.now()
const app = await electron.launch({ args: ['.'], timeout: 90000, env })
let aborted = null
try {
  let main, ov
  for (let i = 0; i < 120 && !(main && ov); i++) {
    const all = app.windows()
    main = all.find((w) => !w.url().includes('overlay'))
    ov = all.find((w) => w.url().includes('overlay'))
    await sleep(250)
  }
  await main.waitForSelector('aside', { timeout: 60000 })
  report.startupMs = Date.now() - t0
  const metrics = () => app.evaluate(({ app }) => app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: p.name ?? p.serviceName ?? '', cpu: p.cpu.percentCPUUsage, priv: (p.memory.privateBytes ?? 0) / 1024, ws: p.memory.workingSetSize / 1024 })))
  const ovCdp = await ov.context().newCDPSession(ov)
  const mainCdp = await main.context().newCDPSession(main)
  await ovCdp.send('Performance.enable'); await mainCdp.send('Performance.enable')
  const perf = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  // 每種行程類型彙總;renderer 依 pid 對到 main/overlay
  const ovPid = await ov.evaluate(() => 0).then(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ pid: w.webContents.getOSProcessId(), url: w.webContents.getURL() }))))
  const label = (p) => {
    if (p.type !== 'Tab') return p.type === 'Browser' ? 'main' : p.type === 'GPU' ? 'gpu' : `${p.type.toLowerCase()}${p.name ? ':' + p.name : ''}`
    const w = ovPid.find((x) => x.pid === p.pid)
    return w ? (w.url.includes('overlay') ? 'renderer:overlay' : 'renderer:main') : 'renderer:other'
  }
  async function sample(name, ms, during) {
    await metrics() // 重設 percentCPUUsage 的基準
    const per = {}; const totals = []
    const pTask0 = { ov: await perf(ovCdp), main: await perf(mainCdp) }
    const end = Date.now() + ms
    const bg = during ? during() : null
    while (Date.now() < end) {
      await sleep(1000)
      const m = await metrics()
      let tot = 0
      for (const p of m) {
        const k = label(p); const e = (per[k] ??= { cpu: [], priv: [], ws: [] })
        e.cpu.push(p.cpu); e.priv.push(p.priv); e.ws.push(p.ws); tot += p.priv
        if (p.priv > BUDGET_PROC_MB) aborted = `${k} private ${p.priv.toFixed(0)} MB > ${BUDGET_PROC_MB}`
      }
      totals.push(tot)
      if (tot > BUDGET_TOTAL_MB) aborted = `total private ${tot.toFixed(0)} MB > ${BUDGET_TOTAL_MB}`
      if (aborted) break
    }
    const extra = bg ? await bg : undefined
    const pTask1 = { ov: await perf(ovCdp), main: await perf(mainCdp) }
    const secs = ms / 1000
    const avg = (a) => +(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1)
    const max = (a) => +Math.max(...a).toFixed(1)
    const procs = Object.fromEntries(Object.entries(per).map(([k, e]) => [k, { cpuAvg: avg(e.cpu), cpuMax: max(e.cpu), privAvgMB: avg(e.priv), privMaxMB: max(e.priv), wsMaxMB: max(e.ws) }]))
    const busy = (k) => +(((pTask1[k].TaskDuration ?? 0) - (pTask0[k].TaskDuration ?? 0)) / secs * 100).toFixed(1)
    const phase = { name, secs, totalPrivAvgMB: avg(totals), totalPrivMaxMB: max(totals), rendererBusyPct: { overlay: busy('ov'), main: busy('main') }, procs, ...(extra ? { extra } : {}) }
    report.phases.push(phase)
    console.log(JSON.stringify({ name, totalPrivAvgMB: phase.totalPrivAvgMB, busy: phase.rendererBusyPct, cpu: Object.fromEntries(Object.entries(procs).map(([k, v]) => [k, v.cpuAvg])) }))
    if (aborted) throw new Error(`自我預算中止:${aborted}`)
    return phase
  }
  const frames = (n) => ov.evaluate((n) => new Promise((res) => { const d = []; let last = 0; let i = 0; const f = (t) => { if (last) d.push(t - last); last = t; if (++i < n) requestAnimationFrame(f); else { const s = [...d].sort((a, b) => a - b); res({ maxMs: +Math.max(...d).toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1), over50: d.filter((x) => x > 50).length }) } }; requestAnimationFrame(f) }), n)
  const status = () => ov.evaluate(() => document.body.dataset.engineStatus)
  const clickTitle = (page, prefix) => page.evaluate((p) => { const b = [...document.querySelectorAll('button')].find((x) => x.title.startsWith(p)); b?.click(); return !!b }, prefix)
  await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
  await main.evaluate(() => window.api.overlayHide())
  await sleep(3000)

  await sample('idle-main', T(20))
  await main.evaluate(() => window.api.overlayShow({ scriptId: 1, title: '量測', content: '# 開場\n大家好，歡迎來到今天的分享。' }))
  await sleep(1500)
  await clickTitle(ov, '暫停')
  await sample('overlay-paused', T(20))

  const big = longZh(100_000)
  const tl = Date.now()
  await main.evaluate((c) => window.api.overlayShow({ scriptId: 2, title: '十萬字', content: c }), big)
  for (let i = 0; i < 80 && (await status()) !== 'playing'; i++) await sleep(250)
  report.checks.load100kMs = Date.now() - tl
  if ((await status()) !== 'playing') await clickTitle(ov, '播放')
  await sample('play-scroll', T(30), () => frames(SHORT ? 120 : 600))

  for (let i = 0; i < 60; i++) await ov.evaluate(() => window.__auditForce?.('overlay.speedStep', 1))
  report.checks.maxPace = await main.evaluate(async () => (await window.api.getSettings()).overlay.paceCpm)
  await sample('play-scroll-max', T(30), () => frames(SHORT ? 120 : 600))

  // 快速變更:播放中 100 次字級 + 100 次語速,間隔 50ms
  await sample('rapid-changes', T(15), async () => {
    const fr = frames(SHORT ? 120 : 400)
    for (let i = 0; i < 100; i++) {
      await main.evaluate((fs) => window.api.setSettings({ overlay: { fontSize: fs } }), 24 + (i % 10) * 4)
      await ov.evaluate((d) => window.__auditForce?.('overlay.speedStep', d), i % 2 ? 1 : -1)
      await sleep(50)
    }
    return { frames: await fr, statusAfter: await status() }
  })

  await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'karaoke', fontSize: 30 } }))
  await main.evaluate((c) => window.api.overlayShow({ scriptId: 3, title: '十萬字 karaoke', content: c }), big)
  for (let i = 0; i < 80 && (await status()) !== 'playing'; i++) await sleep(250)
  await sample('play-karaoke', T(20), () => frames(SHORT ? 120 : 400))

  await clickTitle(ov, '暫停')
  await sleep(1000)
  report.checks.statusPaused = await status()
  await sample('paused-after-play', T(15))

  // churn:浮層開關 30 次 + 換 30 份大稿;GC 後量 heap / DOM / listener
  const heap = async () => { await Promise.race([ovCdp.send('HeapProfiler.collectGarbage'), sleep(5000)]); const p = await perf(ovCdp); return { heapMB: +(p.JSHeapUsedSize / 1048576).toFixed(1), nodes: p.Nodes, listeners: p.JSEventListeners } }
  await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'scroll' } }))
  const h0 = await heap()
  await sample('churn', T(5), async () => {
    for (let i = 0; i < 30; i++) {
      await main.evaluate(() => window.api.overlayToggle())
      await main.evaluate(() => window.api.overlayToggle())
      await main.evaluate((a) => window.api.overlayShow({ scriptId: 100 + a.i, title: `s${a.i}`, content: a.c }), { i, c: longZh(20_000 + (i % 5) * 10_000) })
    }
  })
  await sleep(1500)
  const h1 = await heap()
  report.checks.churn = { before: h0, after: h1 }
  await clickTitle(ov, '暫停')
  await main.evaluate(() => window.api.overlayHide())

  // 攝影機:校準頁臉部追蹤(假攝影機)
  await main.evaluate(() => window.__auditForce?.('app.navigate', 'calibration'))
  await sleep(1000)
  const camBtn = main.locator('button', { hasText: '開啟攝影機偵測' })
  if (await camBtn.isVisible().catch(() => false)) {
    await camBtn.click()
    const opened = await main.locator('button', { hasText: '等待距離穩定' }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
    report.checks.cameraOpened = opened
    await sample('camera', T(30))
  } else report.checks.cameraOpened = 'button-not-found'
  await main.evaluate(() => window.__auditForce?.('app.navigate', 'dashboard'))
  await sleep(2000)
  await sample('after-camera-idle', T(10))

  if (FOLLOW) {
    await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'scroll' } }))
    await main.evaluate((c) => window.api.overlayShow({ scriptId: 4, title: '跟讀', content: c }), longZh(5000))
    await sleep(1500)
    report.checks.followClicked = await clickTitle(ov, '語音跟讀')
    await sample('follow', T(45))
    report.checks.followMsg = await ov.evaluate(() => document.body.innerText.match(/(載入語音模型[^\n]*|聆聽中[^\n]*|跟讀[^\n]{0,30})/)?.[0] ?? null)
  }
} catch (e) {
  report.error = String(e?.message ?? e)
  console.error(report.error)
} finally {
  report.aborted = aborted
  await app.close().catch(() => {})
  rmSync(userData, { recursive: true, force: true })
  if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 2))
}
if (report.error) process.exitCode = 1
