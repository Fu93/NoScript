/**
 * unfinished-session.spec.ts — 錄音中把 App 殺掉,那場會議仍然拿得回來(P0-13)。
 *
 * ── 這條守的是什麼 ──
 *
 *   逐字稿原本只在兩個「結束」時機寫進 IndexedDB:按停止、以及 App 正常退出前的
 *   沖刷。錄音中它只活在 renderer 的 React state 裡,所以程式崩潰、斷電、
 *   工作管理員砍掉進程 = **整場會議消失且不留痕跡**。
 *   錄影那一側早就有分片落盤與開機救援(見 e2e/video-recording.spec.ts),
 *   逐字稿沒有等價物 —— 這條就是那個等價物的證據。
 *
 * ── 為什麼要真的殺掉進程 ──
 *
 *   單元測試(sessionPersist.test.ts)證明的是寫入器本身:同一列、排序、標記。
 *   它們**看不到接線** —— 負向驗證量過:把 Record 頁的 30 秒排程整條拿掉,
 *   單元測試仍然 19/19 全綠。所以「這條路徑真的會在錄音中被觸發」只能這樣量:
 *   真的錄音、真的等快照自己出現、真的把進程殺掉、真的用同一個 userData 再開一次。
 *
 *   `app.close()` 不行:那會走正常退出流程(before-quit → quitGuard → 沖刷),
 *   而這一條要驗的正是「沒有那個流程的時候,資料還在不在」。所以用
 *   `app.process().kill()` —— 那一條路徑沒有任何東西會被執行。
 *
 * ── 負向對照 ──
 *   把 Record.tsx 的 `setInterval(() => snapshotNowRef.current(), SNAPSHOT_INTERVAL_MS)`
 *   換成空函式,第一個 expect.poll 就會逾時(沒有快照);把
 *   `<div data-unfinished-banner>` 拿掉,第二次啟動那段會找不到它。
 *   把錄音中那一行 `[data-autosave-note]` 拿掉,下面的第一個 toHaveText 找不到它;
 *   把畫面渲染的那一份改成常數 `autoSaveNotice(0)`(一開始就宣告已保存),
 *   它會在「還沒有任何快照時不准說已保存」那一句紅 —— 實測的訊息是
 *   `Received string: "逐字稿已自動保存（錄音 0:00）"`。
 *
 * ── 兩個**量過**、但這支 spec 守不住的突變(如實記下,不要以為它們被守著)──
 *   1. 把 Record 頁的 `if (saved)` 拿掉(沒寫進去也宣告已保存):**仍然全綠**。
 *      那個情境下快照本來就會成功,所以「有沒有證據」在畫面上沒有差異 ——
 *      要量到它需要一次失敗的 IndexedDB 寫入,而這裡沒有那個注入點。
 *      守著它的是那個 if 的**輸入契約**:sessionPersist.test.ts 的「沒有段落時
 *      快照不寫入」釘住 write() 在沒東西可寫時回 null。
 *   2. 把 lastSnapshotSec 的初始值從 null 換成 0:**仍然全綠**。錄音開始那個 effect
 *      會把它重設成 null(「上一場的證據不能留到這一場」的守衛),所以初始值在
 *      這一支單場的 spec 裡永遠看不到。那個守衛自己的缺陷只在**同一支 App 裡的
 *      第二場**才會顯現(第二場開頭帶著第一場的錄音長度)—— 而這一支沒有第二場。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 與 src/main/e2eIsolation.ts 的 E2E_ROOT_PREFIX 同一個前綴 —— 回收器認的就是它 */
const ROOT_PREFIX = 'ai-teleprompter-e2e-'

/**
 * 等快照出現的上限。
 *
 * 常數本身在 lib/sessionPersist.ts(SNAPSHOT_INTERVAL_MS = 30 秒),但 e2e 不能
 * import 它(那會把 renderer 的模組拉進 Playwright 的進程)。所以這裡是**故意的
 * 第二份**:45 秒 = 30 秒的排程 + 一次 VAD 切段 + 餘裕。改動排程時兩個數字要
 * 一起想,而這條測試會在忘記時逾時(比默默變成永遠綠的空測試好)。
 */
const SNAPSHOT_WAIT_MS = 45_000

/** 雲端 STT 的 mock:收下音訊、回固定文字,讓 Record 頁真的產出逐字稿。 */
async function startSttMock(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ text: '這是崩潰前寫進磁碟的那一段逐字稿' }))
    })
  })
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()))
  const addr = server.address()
  if (addr === null || typeof addr === 'string') throw new Error('mock STT 拿不到連接埠')
  return { port: addr.port, close: () => new Promise<void>((res) => server.close(() => res())) }
}

/** 同一個隔離根 = 同一份 IndexedDB(見 src/main/e2eIsolation.ts 的 pinned)。 */
async function launchPinned(root: string): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000,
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

/**
 * 真的把 App 殺掉。
 *
 * 刻意用 `taskkill /F /T`(Windows)而不是 `ChildProcess.kill()`:後者只殺主進程,
 * renderer / GPU 子進程會活下來,而且**仍然抓著 userData 裡的檔案** —— 實測到的
 * 症狀是測試結束時清不掉隔離根(EBUSY 在 declarative_performance_observer.db,
 * 連 10 次重試都一樣),而更糟的是那些孤兒會繼續佔著記憶體與麥克風。
 * 對這一條的語意也更正確:使用者按「結束工作」時死掉的是整棵樹。
 */
function killTree(app: ElectronApplication): void {
  const pid = app.process().pid
  if (pid === undefined) return
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' })
      return
    } catch {
      /* 已經死了(或權限不足):下一行的 fallback 再試一次 */
    }
  }
  try {
    app.process().kill()
  } catch {
    /* 已經死了 */
  }
}

async function setCloudStt(main: Page, port: number): Promise<void> {
  await main.evaluate((p) => {
    void window.api.setSettings({
      stt: { engine: 'cloud', cloud: { baseUrl: `http://127.0.0.1:${p}/v1`, apiKey: 'x', model: 'm' } }
    })
  }, port)
}

/** 直接讀 IndexedDB:這一條要驗的是「磁碟上真的有一列」,不是畫面有沒有渲染。 */
async function sessions(main: Page): Promise<Array<{ segments: unknown[]; unfinished?: boolean }>> {
  return (await main.evaluate(async () => {
    const req = indexedDB.open('ai-teleprompter')
    const db = await new Promise<IDBDatabase>((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    const tx = db.transaction('sessions', 'readonly')
    return new Promise<Array<{ segments: unknown[]; unfinished?: boolean }>>((res) => {
      const r = tx.objectStore('sessions').getAll()
      r.onsuccess = () => res(r.result)
      r.onerror = () => res([])
    })
  })) as Array<{ segments: unknown[]; unfinished?: boolean }>
}

test('錄音中殺掉進程:下一次啟動仍然拿得回那場會議,而且看得出來它沒正常結束', async () => {
  test.setTimeout(240_000)
  const root = mkdtempSync(join(tmpdir(), ROOT_PREFIX))
  const stt = await startSttMock()
  let crashed: Awaited<ReturnType<typeof launchPinned>> | null = null
  try {
    // ── 第一次啟動:真的錄音,等快照自己出現 ──
    const first = await launchPinned(root)
    crashed = first
    await openRecordTab(first.main)
    await setCloudStt(first.main, stt.port)
    await first.main.locator('button', { hasText: '開始聆聽' }).click()
    await expect(first.main.locator('text=聆聽中')).toBeVisible({ timeout: 15_000 })

    // ── U-4:那一行字必須先說機制,再在快照真的落盤之後換成證據 ──
    //
    // 為什麼要在這裡讀、而不是等快照出現之後一起讀:第一段的證據是**時間點** ——
    // 錄音剛開始(尚未滿一個排程週期)時它只能說機制。若那一行一開始就寫「已自動保存」,
    // 它就是在無憑無據地做承諾,而那種說謊沒有任何規則會抓到。
    const note = first.main.locator('[data-autosave-note]')
    await expect(note, '錄音中必須說出逐字稿會被保存(P0-13 原本是隱形的)').toBeVisible({
      timeout: 10_000
    })
    await expect(note, '還沒有任何快照時不准說已保存').toHaveText(/每 \d+ 秒自動保存/)

    // VAD 要先切出一段,否則「沒有快照」會與「根本沒東西可存」混在一起。
    await expect(first.main.locator('text=等待說話')).toBeHidden({ timeout: 45_000 })

    // 快照是**排程自己**寫的:呼叫任何掛鉤都會讓這條測試失去意義。
    await expect
      .poll(async () => (await sessions(first.main))[0]?.unfinished === true, {
        message: '錄音中的 30 秒快照排程必須留下一筆未完成的會議',
        timeout: SNAPSHOT_WAIT_MS,
        intervals: [1_000]
      })
      .toBe(true)

    // 同一行字必須**已經換成證據**(保存到錄音的哪一刻)。這一句是接線的證明:
    // 第二段的數字來自那一份真的寫進去的快照,所以沒有接線的實作只會停在第一段。
    await expect(
      note,
      '快照落盤之後那一行要換成「已自動保存」並說出保存到哪裡'
    ).toHaveText(/已自動保存（錄音 \d+:\d{2}）/, { timeout: 20_000 })

    const beforeCrash = (await sessions(first.main))[0]
    expect(beforeCrash.segments.length, '快照不可以是空的').toBeGreaterThan(0)

    // ── 模擬崩潰:殺掉整棵進程樹(不是 close()) ──
    killTree(first.app)
    crashed = null // 已經死了,不要再去 close 它
    await new Promise((r) => setTimeout(r, 2_000))

    // ── 第二次啟動:同一個 userData ──
    const second = await launchPinned(root)
    try {
      await openRecordTab(second.main)
      const rows = await sessions(second.main)
      expect(rows, '崩潰前那一場必須還在').toHaveLength(1)
      expect(rows[0].unfinished, '它必須被標成未正常結束').toBe(true)
      expect(
        rows[0].segments.length,
        '救回來的逐字稿不能比崩潰前那一刻少'
      ).toBeGreaterThanOrEqual(beforeCrash.segments.length)

      // 只留資料不夠 —— 使用者要知道它為什麼在那裡
      const banner = second.main.locator('[data-unfinished-banner]')
      await expect(banner, '畫面上必須說明有一場沒有正常結束').toBeVisible({ timeout: 10_000 })
      await expect(second.main.locator('text=未正常結束').first()).toBeVisible()

      // 展開 = 使用者已經看到 → 標記收起來(它是告知,不是一個要維護的狀態)
      await second.main.locator('button[data-effect-id="session-row"]').first().click()
      await expect(banner, '看過之後提示就該消失').toBeHidden({ timeout: 10_000 })
      const after = await sessions(second.main)
      expect(after[0].unfinished, '標記應該被移除,而不是變成 false').toBeUndefined()
      expect(after[0].segments.length, '收掉標記不可以動到逐字稿').toBeGreaterThanOrEqual(
        beforeCrash.segments.length
      )
    } finally {
      await second.app.close().catch(() => {})
    }
  } finally {
    if (crashed) await crashed.app.close().catch(() => {})
    await stt.close()
    /**
     * 清掉隔離根。
     *
     * **這一行與其他 spec 不一樣是必要的**:被殺掉的進程留著 Chromium 的檔案
     * 控制權(實測會 EBUSY 在 `declarative_performance_observer.db`),
     * 而 Windows 放棄它們要幾百毫秒。刻意不 swallow 例外:逾時重試用 node 內建的
     * maxRetries(它只在 EBUSY/EPERM 這類可重試的碼上重試),真的刪不掉就讓它紅 ——
     * 殘骸會有 scripts/reap-e2e-tmp.mjs 接手,但「測試自己收不干淨」值得看得見。
     */
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})
