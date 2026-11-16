/**
 * measure-follow.mjs — 語音跟讀延遲(不進 CI)。
 *
 *   node scripts/measure-follow.mjs --audio=<wav> [--engine=local|cloud] [--speech-start=1.0 --speech-end=6.0]
 *
 * 做法:Chromium 的假麥克風循環播放指定 WAV(前 speech-start 秒靜音、speech-end 秒說完、之後靜音)。
 * 在浮層頁面包住 getUserMedia,記下「真正的錄音串流」開始的時間 t0;說完的時間 = t0 + speech-end。
 * 延遲 = 浮層「剛聽到」文字出現(辨識結果被拿去對位)的時間 − 說完的時間。
 * 包含:靜音切段(FOLLOW_MIN_SILENCE_MS)+ 辨識 + 對位 + 捲動。本地引擎的第一次另含模型載入,另外報。
 */
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_DISPLAY ??= 'external'
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1'
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1'
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d
const AUDIO = arg('audio'); const ENGINE = arg('engine', 'local'); const MODEL = arg('model', 'base')
const END = Number(arg('speech-end', '6'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ud = mkdtempSync(join(tmpdir(), 'ns-follow-'))
const app = await electron.launch({ args: ['.', ...(process.env.FOLLOW_PORT ? [`--remote-debugging-port=${process.env.FOLLOW_PORT}`] : []), ...(process.env.FOLLOW_ARGS ? process.env.FOLLOW_ARGS.split(' ') : []), ...(process.env.FOLLOW_DEBUG ? ['--enable-logging=stderr'] : []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${AUDIO}`], timeout: 90000, env: { ...process.env, AI_TP_E2E: '1', AI_TP_E2E_USERDATA: ud } })
try {
  let main, ov
  for (let i = 0; i < 160 && !(main && ov); i++) { main = app.windows().find((w) => !w.url().includes('overlay')); ov = app.windows().find((w) => w.url().includes('overlay')); await sleep(100) }
  await main.waitForSelector('aside')
  const content = Array.from({ length: 6 }, (_, i) => `# Part ${i + 1}\nToday we are going to talk about how a teleprompter stays steady during a long take.\nSecond line number ${i} comes after it.`).join('\n')
  await main.evaluate((o) => window.api.setSettings({ stt: { engine: 'local', localModel: o.m, language: 'en' }, overlay: { displayMode: 'scroll', compact: false, lensMode: false, width: 720, height: 260, playCountdown: 0 } }), { m: MODEL })
  await main.evaluate((c) => window.api.overlayShow({ scriptId: 5, title: 'follow', content: c }), content)
  await sleep(1500)
  await ov.evaluate(() => {
    window.__streams = []
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await orig(c); window.__streams.push({ t: performance.now(), ch: !!(c && c.audio && c.audio.channelCount) }); return s }
  })
  ov.on('console', (m) => { if (process.env.FOLLOW_DEBUG) console.error('[ov]', m.type(), m.text().slice(0, 200)) })
  if (process.env.FOLLOW_DEBUG) {
    const port = Number(process.env.FOLLOW_PORT)
    const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
    const ws = new WebSocket(ver.webSocketDebuggerUrl)
    await new Promise((r) => ws.addEventListener('open', r))
    let id = 0
    const send = (method, params = {}, sessionId) => ws.send(JSON.stringify({ id: ++id, method, params, sessionId }))
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data)
      if (m.method === 'Target.attachedToTarget') { console.error('[target]', m.params.targetInfo.type); send('Runtime.enable', {}, m.params.sessionId); send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, m.params.sessionId) }
      if (m.method === 'Runtime.consoleAPICalled') console.error('[w-console]', m.params.type, (m.params.args || []).map((a) => a.value ?? a.description).join(' ').slice(0, 300))
      if (m.method === 'Runtime.exceptionThrown') console.error('[w-exc]', JSON.stringify(m.params.exceptionDetails).slice(0, 500))
    })
    send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    send('Target.setDiscoverTargets', { discover: true })
  }
  const tClick = await ov.evaluate(() => performance.now())
  await ov.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.title.startsWith('語音跟讀'))?.click() })
  // 真正的錄音串流(第二次 getUserMedia,constraints 帶 channelCount)在模型載入完才開
  let t0 = null
  for (let i = 0; i < (Number(process.env.FOLLOW_WAIT_S ?? 300) * 10) && t0 == null; i++) { t0 = await ov.evaluate(() => window.__streams.find((s) => s.ch)?.t ?? null); if (t0 == null) await sleep(100) }
  const loadMs = t0 == null ? null : Math.round(t0 - tClick)
  const endAbs = (t0 ?? 0) + END * 1000
  let hit = null
  for (let i = 0; i < 400 && hit == null; i++) {
    const heard = await ov.evaluate(() => (!document.body.innerText.includes('聆聽中…') ? performance.now() : null))
    if (heard) hit = heard; else await sleep(50)
  }
  console.log(JSON.stringify({ engine: ENGINE, model: MODEL, loadMs, latencyAfterSpeechEndMs: hit == null ? null : Math.round(hit - endAbs), bodyTail: (await ov.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(-160) }))
} finally { await app.close().catch(() => {}); rmSync(ud, { recursive: true, force: true }) }
