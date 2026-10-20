/** measure-windows.mjs — Windows 真機量測(2026-10-20,隔離 userData;不進 CI)。
 *  每個縮放(1 / 1.25 / 1.5,以 --force-device-scale-factor 模擬)量:
 *   - devicePixelRatio、實際字體(Segoe UI 是否可用)與英文/中文參考字串寬度(Segoe UI vs 實際 body 字體)
 *   - 浮層工具列/狀態列是否有元素溢出(scrollWidth > clientWidth)
 *   - 10 萬字稿播放中改字級 30→34:3 秒內最長幀、p95
 *  用法:npm run build && node scripts/measure-windows.mjs [--out=FILE]
 *  AI_TP_E2E_DISPLAY=external 時視窗開在外接螢幕(見 src/main/testDisplay.ts)。 */
import { _electron as electron } from 'playwright-core'
import { writeFileSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置
const OUT = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=').slice(6)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ZH = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
const zh100k = () => { const o = []; for (let i = 0, n = 0; n < 100_000; i++, n += ZH.length) { if (i % 40 === 0) o.push(`# 第${i / 40 + 1}章`); o.push(ZH) } return o.join('\n') }
const results = []
for (const scale of [1, 1.25, 1.5]) {
  const env = { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: mkdtempSync(join(tmpdir(), 'ns-measure-')) }
  const t0 = Date.now()
  const app = await electron.launch({ args: ['.', `--force-device-scale-factor=${scale}`], timeout: 60000, env })
  try {
    let main, ov
    for (let i = 0; i < 80 && !(main && ov); i++) {
      const all = app.windows()
      main = all.find((w) => !w.url().includes('overlay'))
      ov = all.find((w) => w.url().includes('overlay'))
      await sleep(250)
    }
    await main.waitForLoadState('domcontentloaded'); await ov.waitForLoadState('domcontentloaded')
    await main.waitForSelector('aside', { timeout: 30000 })
    const startupMs = Date.now() - t0
    await sleep(3000)
    const idleMem = await app.evaluate(({ app }) => {
      const m = app.getAppMetrics()
      return { totalWorkingSetMB: +(m.reduce((a, p) => a + p.memory.workingSetSize, 0) / 1024).toFixed(0), byType: m.map((p) => `${p.type}:${(p.memory.workingSetSize / 1024).toFixed(0)}`) }
    })
    await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } }))
    await main.evaluate(() => window.api.overlayShow({ title: '量測', content: '# 開場\n大家好,歡迎來到今天的分享。Dr. Smith visited https://example.com/a/very/long/path/that/should/wrap?x=1 today.' }))
    await sleep(1500)
    const fonts = await ov.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d')
      const w = (font, s) => { c.font = font; return +c.measureText(s).width.toFixed(1) }
      const EN = 'The quick brown fox jumps over the lazy dog 0123456789'
      const ZHs = '我們今天要談的是如何讓提詞機保持穩定'
      const body = getComputedStyle(document.body).fontFamily
      const textEl = document.querySelector('[data-scroll-surface]')?.firstElementChild
      const tfam = textEl ? getComputedStyle(textEl).fontFamily : body
      return {
        dpr: window.devicePixelRatio,
        segoeAvailable: document.fonts.check('30px "Segoe UI"'),
        segoeVariableAvailable: document.fonts.check('30px "Segoe UI Variable Text"'),
        textFontFamily: tfam.slice(0, 120),
        enWidth: { segoeUI: w('30px "Segoe UI"', EN), segoeVariable: w('30px "Segoe UI Variable Text"', EN), actual: w(`30px ${tfam}`, EN), arial: w('30px Arial', EN) },
        zhWidth: { msjh: w('30px "Microsoft JhengHei UI"', ZHs), actual: w(`30px ${tfam}`, ZHs) }
      }
    })
    const overflow = await ov.evaluate(() => [...document.querySelectorAll('[data-toolbar-shell] *, [data-overlay-state]')]
      .filter((e) => e instanceof HTMLElement && e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible')
      .map((e) => `${e.tagName}.${(e.getAttribute('title') ?? e.textContent ?? '').slice(0, 20)}`))
    const shot = OUT ? OUT.replace(/\.json$/, '') + `-overlay-${scale}.png` : null
    if (shot) await ov.screenshot({ path: shot })
    // 長稿改字級
    await main.evaluate((c) => window.api.overlayShow({ title: 'long', content: c }), zh100k())
    await sleep(4000)
    const frame = await ov.evaluate(async () => {
      const dts = []
      await new Promise((res) => { let last = 0; let n = 0; const f = (t) => { if (last) dts.push(t - last); last = t; if (++n === 60) void window.api.setSettings({ overlay: { fontSize: 34 } }); if (n < 180) requestAnimationFrame(f); else res() }; requestAnimationFrame(f) })
      const s = [...dts].sort((a, b) => a - b)
      return { maxFrameMs: +Math.max(...dts).toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1) }
    })
    const mem = await ov.evaluate(() => ({ nodes: document.getElementsByTagName('*').length }))
    results.push({ scale, startupMs, idleMem, ...fonts, overflow, fontChangeWhilePlaying: frame, ...mem, screenshot: shot })
    console.log(JSON.stringify(results[results.length - 1]))
  } finally {
    await app.close()
  }
}
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2))
