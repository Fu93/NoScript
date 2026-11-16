/**
 * follow-cloud.spec.ts — 設定選了「雲端 API」,語音跟讀就真的走雲端。
 *
 * 第十一輪實走發現:設定頁與 README 都說跟讀可以改接雲端,但跟讀永遠走本地
 * Whisper —— 選了雲端的人照樣先下載 ~145MB 模型(離線就卡在下載),雲端設定
 * 只有校準在用。這裡用一個本機的假 OpenAI 相容端點驗兩件事:
 *   1. 雲端但沒填 Base URL/模型:一按就說去哪補,不碰模型下載。
 *   2. 雲端且設定齊全:不出現「載入語音模型」,麥克風切出的段落真的送到端點
 *      (WAV、帶模型名),端點回的文字被拿去對位。
 *
 * 執行需先 `npm run build`;AI_TP_E2E 由 playwright.config 注入(userData 隔離)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 假麥克風的音檔:1 秒 440Hz 「講話」+ 1 秒靜音,循環播放。
 * Chromium 預設的假裝置只有很短的嗶聲,短於切段的最短語音長度(260ms),
 * 一段都切不出來 —— 用它驗「段落送到端點」會量到假的零。
 */
function speechLikeWav(): string {
  const sr = 16000
  const n = sr * 2
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    const v = i < sr ? Math.sin((2 * Math.PI * 440 * i) / sr) * 0.4 : 0
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  const file = join(mkdtempSync(join(tmpdir(), 'ns-follow-')), 'speech.wav')
  writeFileSync(file, buf)
  return file
}

const FOLLOW = '[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]'
const CONTENT = '各位好，今天要跟大家介紹三個重點。第一個重點是準備，第二個重點是練習，第三個重點是上台。'

async function launch(audioFile?: string): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: [
      '.',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(audioFile ? [`--use-file-for-fake-audio-capture=${audioFile}`] : [])
    ],
    timeout: 60_000
  })
  let main: Page | undefined
  let overlay: Page | undefined
  for (let i = 0; i < 60; i++) {
    const all = app.windows()
    main = all.find((w) => !w.url().includes('overlay'))
    overlay = all.find((w) => w.url().includes('overlay'))
    if (main && overlay) break
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!main || !overlay) throw new Error('windows not ready')
  await main.waitForLoadState('domcontentloaded')
  await overlay.waitForLoadState('domcontentloaded')
  return { app, main, overlay }
}

async function showExpanded(main: Page, overlay: Page): Promise<void> {
  await main.evaluate((content) => window.api.overlayShow({ title: '雲端跟讀測試', content }), CONTENT)
  await expect
    .poll(async () => (await overlay.locator(FOLLOW).count()) + (await overlay.locator('[title="展開完整面板"]').count()), { timeout: 5_000 })
    .toBeGreaterThan(0)
  if ((await overlay.locator(FOLLOW).count()) === 0) {
    await overlay.locator('[title="展開完整面板"]').click()
    await expect(overlay.locator(FOLLOW)).toBeVisible({ timeout: 5_000 })
  }
}

const bodyText = (p: Page): Promise<string> => p.evaluate(() => document.body.innerText)

test('雲端但設定沒填齊：一按就說去哪補，不下載本地模型', async () => {
  test.setTimeout(90_000)
  const { app, main, overlay } = await launch()
  try {
    await main.evaluate(() => window.api.setSettings({ stt: { engine: 'cloud', cloud: { baseUrl: '', apiKey: '', model: '' } } }))
    await showExpanded(main, overlay)
    await overlay.locator(FOLLOW).click()
    await expect.poll(() => bodyText(overlay), { timeout: 5_000 }).toContain('雲端語音辨識還沒設定好')
    expect(await bodyText(overlay)).toContain('設定 → 語音辨識')
    expect(await bodyText(overlay)).not.toContain('載入語音模型')
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('雲端且設定齊全：不載入本地模型，段落真的送到端點並拿回文字', async () => {
  test.setTimeout(120_000)
  const hits: { contentType: string; bytes: number; hasModel: boolean; hasWav: boolean }[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const s = body.toString('latin1')
      hits.push({
        contentType: String(req.headers['content-type'] ?? ''),
        bytes: body.length,
        hasModel: s.includes('fake-whisper'),
        hasWav: s.includes('RIFF') && s.includes('WAVE')
      })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ text: '今天要跟大家介紹三個重點' }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  const { app, main, overlay } = await launch(speechLikeWav())
  try {
    await main.evaluate(
      (baseUrl) => window.api.setSettings({ stt: { engine: 'cloud', language: 'zh', cloud: { baseUrl, apiKey: '', model: 'fake-whisper' } } }),
      `http://127.0.0.1:${port}/v1`
    )
    await showExpanded(main, overlay)
    await overlay.locator(FOLLOW).click()
    // 不下載模型,很快就進入聆聽
    await expect.poll(() => bodyText(overlay), { timeout: 8_000 }).toMatch(/聆聽中/)
    // 假麥克風(1 秒有聲、1 秒靜音)切出的段落送到端點
    await expect.poll(() => hits.length, { timeout: 30_000 }).toBeGreaterThan(0)
    expect(hits[0].contentType).toContain('multipart/form-data')
    expect(hits[0].hasModel).toBe(true)
    expect(hits[0].hasWav).toBe(true)
    // 端點回的文字被拿去對位(「剛聽到」那一行)
    await expect.poll(() => bodyText(overlay), { timeout: 10_000 }).toContain('今天要跟大家介紹三個重點')
    // 整個過程沒有任何「載入語音模型」
    expect(await bodyText(overlay)).not.toContain('載入語音模型')
  } finally {
    await app.close().catch(() => undefined)
    server.close()
  }
})
