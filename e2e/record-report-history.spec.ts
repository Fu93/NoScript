/**
 * record-report-history.spec.ts — 關掉 App 之後,舊會議的會後報告還找得到。
 *
 * ── 這條守的是一個「資料還在、畫面沒有」的缺陷 ──
 *
 *   會後報告(時長 / 發言佔比 / 我的語速 / 語速穩定度 / coaching 計數 / 建議)
 *   原本只渲染在 `lastReport` 上,而那是**記憶體 state** —— 它只存在於剛存完
 *   那一場、而且下一場開始就被下架(見 Record.tsx 的 setLastReport(null))。
 *
 *   但同一份資料其實**有被持久化**:`MeetingSession.report`(quit-flush.spec.ts
 *   甚至特地驗過「會後報告要一起存」)。也就是說使用者關掉 App 之後,
 *   那些數字一直躺在 IndexedDB 裡,而歷史上沒有任何一列讀它 ——
 *   他看到的只有摘要與逐字稿,於是合理地下結論「資料丢了」。
 *
 * ── 為什麼要真的重啟一次 ──
 *
 *   用 AI_TP_E2E_USERDATA 把隔離根釘住(見 src/main/e2eIsolation.ts 的 pinned),
 *   同一個 userData 開兩次。**只有真的重啟**才會把 lastReport 歸零,
 *   在單一實例裡怎麼驗都驗不到這個缺陷(那正是它一直沒被發現的原因)。
 *
 * ── 負向對照 ──
 *   把歷史展開列裡的 `<SessionReportBody report={s.report} …/>` 拿掉,
 *   第二次啟動那一段會找不到 data-report-tile。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 與 src/main/e2eIsolation.ts 的 E2E_ROOT_PREFIX 同一個前綴 —— 回收器認的就是它 */
const ROOT_PREFIX = 'ai-teleprompter-e2e-'

/**
 * 雲端 STT 的 mock:收下音訊、回固定文字,讓 Record 頁真的產出逐字稿。
 * (與 quit-flush.spec.ts 同一手法:監聽 0 埠,不與別的測試搶固定埠。)
 */
async function startSttMock(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: '這個專案主要是我負責資料管線的設計' }))
    })
  })
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()))
  const addr = server.address()
  if (addr === null || typeof addr === 'string') throw new Error('mock STT 拿不到連接埠')
  return { port: addr.port, close: () => new Promise<void>((res) => server.close(() => res())) }
}

async function launchPinned(root: string): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000,
    // AI_TP_E2E_USERDATA 釘住隔離根:兩次啟動必須看到同一份 IndexedDB
    env: { ...process.env, AI_TP_E2E: '1', AI_TP_E2E_USERDATA: root } as Record<string, string>
  })
  await app.waitForEvent('window', { timeout: 30_000 })
  let main: Page | undefined
  for (let i = 0; i < 60 && !main; i++) {
    main = app.windows().find((w) => !w.url().includes('overlay'))
    if (!main) await new Promise((r) => setTimeout(r, 250))
  }
  if (!main) throw new Error('windows not ready')
  await main.waitForLoadState('domcontentloaded')
  return { app, main }
}

async function openRecordTab(main: Page): Promise<void> {
  await main.locator('aside button', { hasText: '錄音轉錄' }).first().click()
  await expect(main.locator('button', { hasText: '開始聆聽' })).toBeVisible({ timeout: 15_000 })
}

/** 四格量化數字(依 data-report-tile 的順序:時長 / 發言佔比 / 我的語速 / 語速穩定度) */
async function reportTiles(main: Page): Promise<string[]> {
  return (await main.locator('[data-report-tile]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
}

test('關掉 App 之後,歷史會議的會後報告還看得到(數字與當時一致)', async () => {
  test.setTimeout(180_000)
  const root = mkdtempSync(join(tmpdir(), ROOT_PREFIX))
  const stt = await startSttMock()
  let first: Awaited<ReturnType<typeof launchPinned>> | null = null
  try {
    // ── 第一次啟動:真的錄一段、真的存檔 ──
    first = await launchPinned(root)
    await openRecordTab(first.main)
    await first.main.evaluate(
      (port) => {
        void window.api.setSettings({
          stt: { engine: 'cloud', cloud: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'x', model: 'm' } }
        })
      },
      stt.port
    )
    // 這次錄音要留下「有內容可量」的資料:真的開麥克風跑 VAD + STT mock
    await first.main.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('input[type=checkbox]'))
      const mic = boxes.find((b) => b.closest('label')?.textContent?.includes('麥克風')) as HTMLInputElement | undefined
      if (mic && !mic.checked) mic.click()
    })
    await first.main.locator('button', { hasText: '開始聆聽' }).click()
    await expect(first.main.locator('text=聆聽中')).toBeVisible({ timeout: 15_000 })
    // 雙方都推一段:發言佔比與搶話計數才有東西可算(與 user-journey 同一手法)
    await first.main.waitForTimeout(2_000)
    await first.main.evaluate(() => {
      void window.api.pushTranscript({ text: '那我們請你說明一下這個案例的背景', speaker: 'them' })
      void window.api.pushTranscript({ text: '這個專案主要是我負責資料管線的設計', speaker: 'me' })
    })
    await first.main.waitForTimeout(4_000)
    await first.main.locator('button', { hasText: '停止並儲存' }).click()

    const card = first.main.locator('.card', { hasText: '會後報告' }).first()
    await expect(card, '存檔後必須先看到當場的報告,否則後面比對沒有基準').toBeVisible({ timeout: 20_000 })
    const before = await reportTiles(first.main)
    expect(before.length, '四格都要在:時長 / 發言佔比 / 我的語速 / 語速穩定度').toBe(4)
    // 「我的語速」必須真的算出來 —— 只有連 STT mock 一起壞掉時才會是 —
    expect(before[2], '我的語速不該是「—」,否則這一條沒有真的量到東西').not.toMatch(/—/)

    await first.app.close()
    first = null

    // ── 第二次啟動:同一個 userData,lastReport 一定是空的 ──
    const second = await launchPinned(root)
    try {
      await openRecordTab(second.main)
      // 舊會議必須在歷史裡(它就在 IndexedDB 裡,清單也讀同一份)
      const row = second.main.locator('[data-effect-id="session-row"]').first()
      await expect(row, '歷史列必須有那一場(不然就不是報告的問題,是資料沒存)').toBeVisible({
        timeout: 15_000
      })
      await row.click()

      await expect(
        second.main.locator('text=會後報告'),
        '展開歷史列就要看得到會後報告 —— 資料一直在 IndexedDB 裡,缺的是畫面'
      ).toBeVisible({ timeout: 10_000 })
      const after = await reportTiles(second.main)
      expect(after, '重啟後那四格必須與當時完全相同(同一份持久化報告)').toEqual(before)
    } finally {
      await second.app.close()
    }
  } finally {
    if (first) await first.app.close().catch(() => undefined)
    await stt.close()
    // 自己釘住的目錄自己收:回收器只認前綴,但讓它去猜不如這裡直接刪
    rmSync(root, { recursive: true, force: true })
  }
})
