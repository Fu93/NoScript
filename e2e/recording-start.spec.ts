/**
 * recording-start.spec.ts — 按下「錄影提詞」到真的開錄之間(第十一輪)。
 *
 * 走一遍錄影旅程抓到的三件事,這裡各釘一條:
 *   1. 裝置拿不到(權限被拒/沒有麥克風)時,原本要等 3-2-1 倒數跑完才說 ——
 *      現在倒數之前就說,而且倒數根本不出現。
 *   2. 錯誤文案原本借用校準頁的(「開啟攝影機偵測」「手動填觀看距離」),
 *      講稿頁根本沒有那些東西。
 *   3. 相機在倒數**之前**就開好(倒數結束就真的在錄,開頭的字不會被吃掉);
 *      取消倒數時,已經打開的相機與麥克風必須關掉,指示燈不能留著亮。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    timeout: 60_000
  })
  const first = await app.firstWindow()
  await first.waitForLoadState('domcontentloaded')
  let main = first
  for (let i = 0; i < 40; i++) {
    if (await main.evaluate(() => !!document.querySelector('aside')).catch(() => false)) break
    const cand = app.windows().find((w) => w !== main)
    if (cand && (await cand.evaluate(() => !!document.querySelector('aside')).catch(() => false))) main = cand
    await new Promise((r) => setTimeout(r, 250))
  }
  return { app, main }
}

async function scriptReady(main: Page): Promise<void> {
  await main.evaluate(() => localStorage.removeItem('rec-countdown-off'))
  await main.locator('aside button', { hasText: '提詞講稿' }).first().click()
  if ((await main.locator('textarea').count()) === 0) {
    await main.locator('button', { hasText: '新講稿' }).first().click()
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
  }
  await main.locator('textarea').fill('這是一段用來驗證錄影開始流程的講稿內容。')
  await main.waitForTimeout(250)
}

const toastText = (main: Page): Promise<string> =>
  main.evaluate(() => [...document.querySelectorAll('.toast-item')].map((e) => e.textContent ?? '').join('\n'))

test('沒有麥克風:倒數之前就說,講清楚缺的是麥克風,不出現校準頁的文案', async () => {
  const { app, main } = await launch()
  test.setTimeout(90_000)
  try {
    await scriptReady(main)
    await main.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Requested device not found', 'NotFoundError')
      }
      navigator.mediaDevices.enumerateDevices = async () =>
        [{ kind: 'videoinput', deviceId: 'cam', groupId: 'g', label: 'cam', toJSON: () => ({}) }] as MediaDeviceInfo[]
    })
    const t0 = Date.now()
    await main.locator('button', { hasText: '錄影提詞' }).first().click()
    await expect.poll(() => toastText(main), { timeout: 2000 }).toContain('找不到可用的麥克風')
    expect(Date.now() - t0, '錯誤要在倒數(約 2.4 秒)之前出現').toBeLessThan(2000)
    await expect(main.locator('button', { hasText: '取消倒數' })).toHaveCount(0)
    const text = await toastText(main)
    expect(text).not.toContain('攝影機偵測')
    expect(text).not.toContain('觀看距離')
    await expect(main.locator('[data-effect-id="rec-stop"]')).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('相機在倒數前就開好;取消倒數會把相機與麥克風關掉', async () => {
  const { app, main } = await launch()
  test.setTimeout(90_000)
  try {
    await scriptReady(main)
    await main.evaluate(() => {
      const w = window as unknown as { __streams: MediaStream[] }
      w.__streams = []
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await orig(c)
        w.__streams.push(s)
        return s
      }
    })
    await main.locator('button', { hasText: '錄影提詞' }).first().click()
    await expect(main.locator('button', { hasText: '取消倒數' })).toBeVisible({ timeout: 5000 })
    const live = await main.evaluate(() =>
      (window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) => s.getTracks().map((t) => t.readyState))
    )
    expect(live.length, '倒數時相機與麥克風已經拿到').toBeGreaterThanOrEqual(2)
    expect(live.every((s) => s === 'live')).toBe(true)

    await main.locator('button', { hasText: '取消倒數' }).click()
    await expect
      .poll(
        () =>
          main.evaluate(() =>
            (window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) => s.getTracks().map((t) => t.readyState))
          ),
        { timeout: 3000 }
      )
      .toEqual(live.map(() => 'ended'))
    await main.waitForTimeout(2600)
    await expect(main.locator('[data-effect-id="rec-stop"]'), '取消之後不能自己開錄').toHaveCount(0)
  } finally {
    await main.evaluate(() => window.api.videoRecordingAbort().catch(() => undefined)).catch(() => undefined)
    await app.close().catch(() => undefined)
  }
})
