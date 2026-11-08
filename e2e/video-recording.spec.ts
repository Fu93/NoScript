/**
 * video-recording.spec.ts — 錄影提詞的守衛。
 *
 * 這一條補的是一道**原本完全不存在**的防線:
 *
 *   錄影提詞是 App 現在唯一的長時擷取路徑,而它一道守衛都沒有:
 *   `useCloseGuard` 只吃 dirty、App 沒有把 onGuardChange 傳給 Scripts、
 *   `powerSaveStart` 全 repo 沒有第二個呼叫端。
 *
 *   症狀有兩種,而且都沒有任何畫面會說:
 *     1. 錄影中按 X → 主視窗銷毀 → renderer 跟著死 → `recorder.onstop` 根本
 *        不跑 → 存檔對話框不出現 → **整段錄影無聲消失**。
 *     2. 錄影中點側欄 → unmount 直接 `recorder.stop()` → 使用者只是想切個頁面,
 *        卻被丟一個存檔對話框,而且錄影已經結束了。
 *
 * 為什麼這條測試**必須存在**:整個 e2e 目錄原本 grep 不到「錄影」一次 ——
 * 最資料密集的功能剛好是唯一完全沒被測的那一個,而這個 repo 自己的結論是
 * 「元件內的接線,單元測試測不到」。
 *
 * 兩個刻意的設計決定:
 *   - 走**真實 UI**:點真的「錄影提詞」按鈕,讓真的 MediaRecorder 開起來。
 *     用稽核橋直接設狀態的話,驗到的是「對話框會顯示」而不是「錄影中的介面
 *     真的會擋住關窗」——後者才是使用者遇到的那件事。
 *   - **絕不讓原生存檔對話框出現**。Playwright 關不掉它,測試會掛在那裡。
 *     所以收尾一律先 abort(它把 isRecording 放下、刪掉暫存檔),之後錄音器
 *     停止時 `finish` 會回「沒有進行中的錄影」→ 走 toast 分支,不會彈對話框。
 *     這同時驗證了「收尾失敗不會去開對話框」這條路。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { launchApp } from './helpers/launch'

/**
 * 機器共用(非隔離)的錄影暫存目錄。
 *
 * 它以前是 **App 真正在用的那一個**(`app.getPath('temp')` 沒被隔離),所以
 * 「這一條測試不收尾乾淨,下一個完全不同的閘門就變紅」是真的發生過的事
 * (第十二輪)。現在 App 寫的是隔離根裡的那一份,而這裡仍然要斷言它一個檔都沒多。
 */
const machineRecDir = (): string => join(tmpdir(), 'ai-teleprompter-recordings')

/** 錄影分檔名。只看 rec-*.webm:同目錄裡其他東西不屬於這條測試的管轄範圍。 */
const listRecFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir)
      .filter((f) => f.startsWith('rec-') && f.endsWith('.webm'))
      .sort()
  } catch {
    return []
  }
}

const listFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

const dirBytes = (dir: string): number =>
  listFiles(dir).reduce((n, f) => {
    try {
      return n + statSync(join(dir, f)).size
    } catch {
      return n
    }
  }, 0)

async function launch(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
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
  const overlay = app.windows().find((w) => w !== main) ?? main
  return { app, main, overlay }
}

/**
 * 兩個 helper 都從 evaluate + `btn?.click()` 改成 locator：按鈕還沒渲染時那是
 * **靜默 no-op**，症狀會在三十秒後以「下一個元素等不到」的形式指向錯誤的地方
 * （錄影守衛的每一步都依賴前一顆按鈕真的被按下去）。locator 自動等元素出現、
 * 可點，失敗時直接指著「按不到這顆按鈕」。
 */
const navTo = async (main: Page, label: string): Promise<void> => {
  await main.locator('button', { hasText: label }).first().click()
  await main.waitForTimeout(400)
}

const clickByText = async (main: Page, text: string): Promise<void> => {
  await main.locator('button', { hasText: text }).first().click()
  await main.waitForTimeout(300)
}

/** 有內容的講稿(錄影提詞在空稿上是 disabled),並且跳過 3-2-1 倒數 */
async function scriptReady(main: Page): Promise<void> {
  // 倒數會讓「按了之後什麼都還沒發生」多出 2.4 秒的空窗。跳過它不影響被測行為 ——
  // 被測的是「錄影中」的守衛,不是倒數本身。
  await main.evaluate(() => localStorage.setItem('rec-countdown-off', '1'))
  await navTo(main, '提詞講稿')
  if ((await main.locator('textarea').count()) === 0) {
    await clickByText(main, '新講稿')
    await expect(main.locator('textarea')).toBeVisible({ timeout: 10_000 })
  }
  await main.locator('textarea').fill('這是一段用來驗證錄影守衛的講稿內容。')
  await main.waitForTimeout(250)
}

/** 按「錄影提詞」並等到錄影真的在跑(rec-stop 出現) */
async function startRecording(main: Page): Promise<void> {
  await clickByText(main, '錄影提詞')
  // 開攝影機 + 開暫存檔 + 建 MediaRecorder:假裝置下這整條路是通的,
  // 但要給它時間。15 秒是實測值的三倍。
  await expect(main.locator('[data-effect-id="rec-stop"]')).toBeVisible({ timeout: 15_000 })
}

/**
 * 收尾:把錄影結掉,**不要**讓原生存檔對話框出現。
 * 先 abort(放下 isRecording + 刪暫存檔),再清 blocker,最後關 App。
 */
async function teardown(app: ElectronApplication, main: Page): Promise<void> {
  await main.evaluate(() => window.api.videoRecordingAbort().catch(() => undefined)).catch(() => undefined)
  await main.evaluate(() => window.api.setCloseBlocker(null)).catch(() => undefined)
  await app.close().catch(() => undefined)
}

const closeMainWindow = async (app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('overlay'))
    win?.close()
  })
}

test('錄影中關閉視窗會被擋下，取消後視窗與錄影都還在', async () => {
  const { app, main } = await launch()
  test.setTimeout(120_000)
  try {
    await scriptReady(main)
    await startRecording(main)

    await closeMainWindow(app)

    // 守衛的作用是「先說清楚會丟什麼」:訊息必須指名錄影,而不是泛泛的未存變更
    const dialog = main.locator('[role="dialog"]')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await expect(dialog).toContainText('正在錄影')

    // 取消 → 視窗還在,錄影計時器也還在(沒有任何東西被停掉)
    await main.locator('[data-confirm="cancel"]').click()
    await expect(dialog).toHaveCount(0)
    await expect(main.locator('[data-effect-id="rec-stop"]')).toBeVisible()
  } finally {
    await teardown(app, main)
  }
})

test('錄影中點側欄會先確認，取消後留在講稿頁且錄影沒停', async () => {
  const { app, main } = await launch()
  test.setTimeout(120_000)
  try {
    await scriptReady(main)
    await startRecording(main)

    // 這是原本**沒有**的那道:App.navigate 只帶了 scriptsDirty,錄影中的
    // 離頁等於 unmount 直接停掉錄影
    await main.locator('aside button', { hasText: '總覽' }).first().click()

    const dialog = main.locator('[role="dialog"]')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await expect(dialog).toContainText('正在錄影')

    await main.locator('[data-confirm="cancel"]').click()
    await expect(dialog).toHaveCount(0)

    // 留在原頁,而且錄影沒被停掉(按鈕還在、狀態沒變)
    await expect(main.locator('aside button', { hasText: '總覽' }).first()).toBeVisible()
    await expect(main.locator('[data-effect-id="rec-stop"]')).toBeVisible()
  } finally {
    await teardown(app, main)
  }
})

/**
 * 阻擋系統睡眠的**兩半**都要驗:錄影中擋住、結束後放開。
 *
 * 「放開」那一半原本沒辦法驗 —— 要觀察它得先停止錄影,而正常停止會開出
 * 一個 Playwright 關不掉的原生存檔對話框。這裡先從 main 把暫存檔 abort 掉,
 * 於是 onstop 的 `finish` 回「沒有進行中的錄影」→ 走 toast 分支、不開對話框,
 * 而 setRecording(false) 照樣觸發 powerSave 的 cleanup。順帶驗了
 * 「收尾失敗不會去開對話框」這條路。
 */
/**
 * 現在有幾個電源阻擋。
 *
 * Electron 的 powerSaveBlocker **沒有 getIds()** —— 它只提供 `isStarted(id)`。
 * id 是從 0 開始遞增的小整數,所以掃前 32 個就夠(而且這是測試端的實作
 * 細節,不影響被測行為)。
 */
const readPowerBlockers = async (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ powerSaveBlocker }) => {
    let n = 0
    for (let id = 0; id < 32; id++) {
      try {
        if (powerSaveBlocker.isStarted(id)) n++
      } catch {
        // id 不存在或已釋放:繼續
      }
    }
    return n
  })

test('錄影中阻擋系統睡眠，結束後釋放', async () => {
  const { app, main } = await launch()
  test.setTimeout(120_000)
  try {
    await scriptReady(main)
    expect(await readPowerBlockers(app), '還沒開錄就該沒有電源阻擋').toBe(0)

    await startRecording(main)
    expect(await readPowerBlockers(app), '錄影中必須阻擋系統睡眠').toBeGreaterThan(0)

    // 先放掉暫存檔(見上方註解),再按「停止錄影」
    await main.evaluate(() => window.api.videoRecordingAbort().catch(() => undefined))
    await main.locator('[data-effect-id="rec-stop"]').click()
    await expect(main.locator('[data-effect-id="rec-stop"]')).toHaveCount(0, { timeout: 15_000 })

    expect(await readPowerBlockers(app), '錄影結束後必須釋放電源阻擋').toBe(0)
  } finally {
    await teardown(app, main)
  }
})

/**
 * 退出前 flush 的**負向驗證**。
 *
 * main 端 quitGuard 的呼叫點對「掛鉤不存在」是**靜默放行**:
 *   `window.__aiTpFlushRecording ? window.__aiTpFlushRecording() : false`
 * 所以 Scripts.tsx 那個掛鉤 effect 若被誤刪,quit 流程不會出任何錯 ——
 * 症狀會退回「錄影中關機,整段錄影無聲消失」的原始問題,只靠下次啟動的
 * 孤兒檔復原兜底。這一條是「拿掉掛鉤時唯一會紅的地方」。
 *
 * 順帶正向驗證 flush 本身:呼叫掛鉤要回 true(videoRecordingFinish 真的關檔),
 * 而且錄影介面回到停止態。quittingRef 讓這條路**不彈**存檔對話框 ——
 * 關機時沒有人能回答對話框,這正是掛鉤存在的理由。
 */
test('退出前 flush 的掛鉤存在，而且真的能收尾錄影', async () => {
  const { app, main } = await launch()
  test.setTimeout(120_000)
  try {
    await scriptReady(main)
    await startRecording(main)

    const hasHook = await main.evaluate(
      () => typeof (window as Window & { __aiTpFlushRecording?: unknown }).__aiTpFlushRecording === 'function'
    )
    expect(
      hasHook,
      '退出前收尾錄影的掛鉤必須掛在 window 上（main 的 quitGuard 以 executeJavaScript 呼叫它；拿掉 Scripts.tsx 的掛鉤 effect，這一行就會紅）'
    ).toBe(true)

    // 切片是 500ms 一片:等第一片真的有位元組再 flush。剛開錄就 flush 的話,
    // 0-byte 的暫存檔被 finish 如實判成 'empty' 丟棄 —— 那是產品的正確
    // 契約(不值得存的東西不留),不是這條要量的行為。
    // 原本死等 2_000ms → 改輪詢等錄影目錄出現有位元組的分片(10s)
    const recDir = join(await app.evaluate(({ app: a }) => a.getPath('temp')), 'ai-teleprompter-recordings')
    await expect
      .poll(() => listRecFiles(recDir).some((f) => statSync(join(recDir, f)).size > 0), { timeout: 10_000 })
      .toBe(true)

    const flushed = await main.evaluate(
      () => (window as Window & { __aiTpFlushRecording?: () => Promise<boolean> }).__aiTpFlushRecording!()
    )
    expect(flushed, '退出前 flush 必須真的收尾錄影（videoRecordingFinish 回 ok）').toBe(true)

    // 收尾後與按「停止錄影」同一個終態:錄影按鈕消失
    await expect(main.locator('[data-effect-id="rec-stop"]')).toHaveCount(0, { timeout: 15_000 })
  } finally {
    await teardown(app, main)
  }
})

/** 錄影中臨時補的一句話:用來讓第二個退出鉤子(__aiTpFlushPending)有東西可沖刷。 */
const LATE_TXT = '錄影中臨時補上的一句,退出前必須和錄影一起落盤。'

/** 直接讀 IndexedDB 的講稿內容 —— 「有沒有真的寫進去」的唯一可信來源。 */
async function readScriptContents(main: Page): Promise<string[]> {
  return (await main.evaluate(async () => {
    const req = indexedDB.open('ai-teleprompter')
    const db = await new Promise<IDBDatabase>((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    return new Promise<string[]>((res) => {
      const r = db.transaction('scripts', 'readonly').objectStore('scripts').getAll()
      r.onsuccess = () => res((r.result as Array<{ content: string }>).map((s) => s.content))
      r.onerror = () => res([])
    })
  })) as string[]
}

/**
 * 第十一輪留下的四個限制裡的第一個,補上端到端證據:
 * **「錄影中真的退出」的組合路徑**。
 *
 * 前面兩條各驗一半 —— quitGuard 的 pending 分支有單元測試,錄影的收尾鉤子有
 * e2e(直接呼叫)。但真實世界發生的事情是**兩者同時成立**:使用者一邊在錄影,
 * 一邊臨時補了一句話(還在 1.5 秒的 pending 窗口內),然後按了關機。
 * 那一刻 quitGuard 的 flush 組合必須把 `__aiTpFlushRecording` 與
 * `__aiTpFlushPending` **都**叫到:錄影要乾淨收尾(下次啟動撿得回來),
 * 補的那句話也要落盤。這一條是這條組合路徑唯一會真的走一遍的地方。
 */
test('錄影中真的退出：錄影乾淨收尾，而且同一刻的 pending 講稿一起落盤', async () => {
  test.setTimeout(180_000)
  // 兩個實例必須共用同一個 userData,否則第二次讀到的是另一個資料庫
  const pinned = join(tmpdir(), `ai-tp-recquit-${Date.now()}`)
  const env = { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: pinned }

  const first = await launchApp(env)
  try {
    await scriptReady(first.main)
    await startRecording(first.main)
    // 原本死等 2_000ms 等第一片 WebM header 落地(start(500))→ 改輪詢等隔離根的
    // 錄影目錄出現有位元組的分片(10s)
    const recDir = join(pinned, 'temp', 'ai-teleprompter-recordings')
    await expect
      .poll(() => listRecFiles(recDir).some((f) => statSync(join(recDir, f)).size > 0), { timeout: 10_000 })
      .toBe(true)

    // 錄影中再補一句:讓**第二個**鉤子有東西可沖刷 —— 這條測的就是同時成立。
    await first.main.locator('textarea').fill(LATE_TXT)
    await first.main.waitForTimeout(400)
    expect(
      await readScriptContents(first.main),
      '前提：退出那一刻補的字還在 pending（否則這條測的不是那個窗口）'
    ).not.toContain(LATE_TXT)

    // 真的退出:quitGuard 應該在 before-quit 擋一次,把兩個鉤子都跑完再退。
    const closed = first.app.waitForEvent('close').catch(() => undefined)
    await first.app.evaluate(({ app }) => {
      app.quit()
    })
    await closed
  } finally {
    await first.main
      .evaluate(() => window.api.videoRecordingAbort().catch(() => undefined))
      .catch(() => undefined)
    await first.app.close().catch(() => undefined)
  }

  // 重開:進程已經死過一次,才驗得到「退出前收尾」這條路。
  const second = await launchApp(env)
  try {
    // 錄影那半(第一層):分片本來就直接寫磁碟,所以孤兒清單撿得回來、
    // 畫面上真的出現「保留 / 丟棄」的橫幅(使用者到得了的復原出口)。
    //
    // ⚠️ 這一條**不敏感於「有沒有乾淨收尾」**:負向驗證拿掉退出時的錄影鉤子,
    // 它照樣綠 —— 因為分片落盤與 onstop 關檔是兩件事(見下方那條日誌斷言)。
    await second.main.locator('aside button', { hasText: '提詞講稿' }).first().click()
    await expect(
      second.main.locator('[data-orphan-banner="1"]'),
      '退出前寫到磁碟的錄影必須在下次啟動被撿回來(使用者到得了的復原出口)'
    ).toBeVisible({ timeout: 15_000 })

    // 錄影那半(第二層,敏感的那一條):鉤子真的被叫到、而且回報收尾成功。
    // main.log 是唯一看得到「兩個鉤子各自回報了什麼」的地方;拿掉退出時的
    // 錄影鉤子,這一行會變成 "recording":false,而它上面那條 WARN 不會變。
    const log = readFileSync(join(pinned, 'logs', 'main.log'), 'utf-8')
    expect(
      log,
      '退出前 flush 必須回報錄影鉤子收尾成功（錄影中退出時 __aiTpFlushRecording 真的被叫到）'
    ).toContain('"recording":true')

    // pending 那半:第二個鉤子也沖刷了,補的那句話必須在 IndexedDB 裡。
    expect(
      await readScriptContents(second.main),
      '錄影中補的那句話必須一起落盤（退出時 __aiTpFlushPending 也被叫到）'
    ).toContain(LATE_TXT)
  } finally {
    // 收尾(第十三輪之後簡化了):這條測試**刻意**留下的那一份暫存錄影現在
    // 落在 `pinned/temp/ai-teleprompter-recordings` —— 錄影的 temp/videos
    // 已經跟 userData 一起收進隔離根(src/main/e2eIsolation.ts),所以
    // `rmSync(pinned)` 就是完整的收尾,不需要再走一次「丟棄」流程。
    //
    // 第十二輪那時不是這樣:暫存目錄是 `app.getPath('temp')`,**機器層級共用**,
    // 留下的 > 0 位元組檔案會讓**下一個啟動(包括完全不同的閘門)**在講稿頁看到
    // 「找到 N 段未完成的錄影」橫幅,而那兩顆鈕不在 effect-inventory 裡 ——
    // 實測 audit:effects 因此以 `no-effect-probe×2` 變紅(十個殘檔就是證據)。
    //    「機器層級一個檔都不能多」現在由下面那條隔離測試直接釘住,而不是靠這裡
    // 記得清。
    await second.main.evaluate(() => window.api.setCloseBlocker(null)).catch(() => undefined)
    await second.app.close().catch(() => undefined)
    rmSync(pinned, { recursive: true, force: true })
  }
})

/**
 * 隔離:e2e 的錄影暫存檔**必須**落在隔離根裡。
 *
 * 為什麼這條擋 merge:第十二輪的教訓是「一個探針留下的錄影殘檔讓完全不同的
 * 閘門變紅」—— 錄影檔當時寫在 `%TEMP%\ai-teleprompter-recordings`,那是
 * **機器層級共用**的目錄(AI_TP_E2E_USERDATA 只換 userData,換不到 temp),
 * 實測累積十個殘檔,audit:effects 因此以 no-effect-probe×2 變紅。當時的修法是
 * 「測試自己記得清」,而這條把它變成「根本不會寫到那裡去」。
 *
 * 兩個斷言,缺一不可:
 *   1. 隔離根裡的錄影目錄**真的長出一個 > 0 位元組的分片**(遞迴式真的跑了)
 *   2. 機器層級的那個目錄**一個檔都沒多**
 *
 * 第 1 條是第 2 條的前提:少了它,一台「錄影根本沒動」的機器會讓這條測試
 * 全綠(兩個目錄都沒變)—— 那正是這個專案反覆吃虧的假綠燈形狀。
 *
 * 負向驗證:拿掉 index.ts 的 `app.setPath('temp', …)` → 兩條都紅(檔案跑去
 * 機器目錄、隔離根的那個目錄空著)。
 */
test('隔離：錄影暫存檔只落在隔離根內，機器共用的 %TEMP% 目錄不會多出任何東西', async () => {
  test.setTimeout(150_000)
  const pinned = join(tmpdir(), `ai-tp-isolation-${Date.now()}`)
  const env = { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: pinned }
  // 先拍下機器層級那個目錄的現況:它可能本來就有舊版留下的檔(不屬於這條測試),
  // 要看的是「這條測試有沒有讓它多東西」,而不是「它是空的」。
  const machineBefore = listRecFiles(machineRecDir())

  const { app, main } = await launchApp(env)
  try {
    // 三個路徑的實際值:隔離有沒有生效唯一可信的來源(不是讀原始碼)
    const paths = await app.evaluate(({ app: a }) => ({
      userData: a.getPath('userData'),
      temp: a.getPath('temp'),
      videos: a.getPath('videos')
    }))
    expect(paths.userData, 'userData 必須是釘住的那個').toBe(pinned)
    expect(paths.temp, 'temp 必須被收進隔離根（第十二輪的殘檔就是沒收它）').toBe(join(pinned, 'temp'))
    expect(paths.videos, 'videos 也必須在隔離根裡（否則「保留」會寫進使用者的影片夾）').toBe(
      join(pinned, 'videos')
    )

    await scriptReady(main)
    await startRecording(main)
    // 原本死等 2_500ms(start(500):第一片帶 WebM header 到達需要時間)→ 改輪詢等
    // 隔離根的錄影目錄出現有位元組的分片(10s);下一行的硬斷言保持原樣,只把
    // 「等分片落地」從死等換成訊號,紅的時候訊息不會失真。
    const inRoot = join(pinned, 'temp', 'ai-teleprompter-recordings')
    await expect
      .poll(() => listRecFiles(inRoot).some((f) => statSync(join(inRoot, f)).size > 0), { timeout: 10_000 })
      .toBe(true)

    // 順序是刻意的:三條斷言各自對應一種損壞,而每一種都會紅在**自己那一條**:
    //   上面的 paths  → app.setPath('temp') 被拿掉
    //   下面這條       → 錄影模組還是寫機器共用的目錄(即路徑重導了、寫入點沒跟)
    //   最後那條       → 遞迴根本沒跑(否則前兩條會一起變綠)
    expect(listRecFiles(machineRecDir()), '錄影檔不得落在機器共用的 %TEMP% 目錄').toEqual(machineBefore)

    const shards = listRecFiles(inRoot)
    expect(shards.length, `隔離根的錄影目錄應該有分片:${inRoot}`).toBeGreaterThan(0)
    expect(statSync(join(inRoot, shards[0])).size, '分片必須真的有位元組').toBeGreaterThan(0)
  } finally {
    await teardown(app, main)
    rmSync(pinned, { recursive: true, force: true })
  }
})

/**
 * 造一份「上次錄影中斷」留下的暫存檔 —— 用**產品自己的 API**,不需要攝影機,
 * 也不需要真的讓進程死掉。
 *
 * 為什麼可以這樣造:`videoRecordingFinish()` 的語意是「關檔但**不刪檔**」
 * (刪檔是 abort / discard 的事),留下來的 > 0 位元組檔案正是孤兒清單認得的形狀。
 */
async function mkOrphan(main: Page, bytes: number): Promise<void> {
  await main.evaluate(async (n) => {
    const begun = await window.api.videoRecordingBegin()
    if (!begun.ok) throw new Error(`videoRecordingBegin 失敗:${begun.error ?? '未知'}`)
    await window.api.videoRecordingChunk(new Uint8Array(n).fill(7))
    const fin = await window.api.videoRecordingFinish()
    if (!fin.ok) throw new Error(`videoRecordingFinish 失敗:${fin.error ?? '未知'}`)
  }, bytes)
}

/**
 * 孤兒橫幅的兩顆鈕:**第一次真的被按下去**。
 *
 * 「找到 N 段未完成的錄影(上次錄影中斷)」那條橫幅是資料救回的出口,而它的
 * 兩顆鈕在此之前沒有任何探針:它們不在 effect-inventory 的登記表裡,唯一的觸發
 * 條件是「暫存目錄剛好有殘檔」,所以平常不出現在任何被宣告的稽核狀態裡、量不到
 * —— 卻會在某台留有殘檔的機器上讓 audit:effects 以 no-effect-probe 變紅
 * (第十二輪真的發生過,而紅的原因與被測的產品無關)。
 *
 * 這一條把兩顆鈕各自的效果釘在硬碟上(不是看 toast):
 *   保留 → 檔案被搬到 videos 隔離根的「ScriptZen」,而且位元組數不變
 *   清除 → 檔案真的從磁碟消失,而且沒有被搬到別的地方
 *
 * 為什麼值得擋 merge:這是**資料救回**路徑。一顆「按了沒反應」的鈕在這裡的
 * 意義是「使用者以為自己保住了那段錄影,而它其實沒了」—— 而在這條測試之前,
 * 這條路徑從來沒有被走過一次。
 */
test('孤兒橫幅：保留真的把檔案搬進隔離的影片夾、清除真的刪掉', async () => {
  test.setTimeout(150_000)
  const pinned = join(tmpdir(), `ai-tp-orphan-${Date.now()}`)
  const env = { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: pinned }
  const recDir = join(pinned, 'temp', 'ai-teleprompter-recordings')
  const outDir = join(pinned, 'videos', 'ScriptZen')

  const { app, main } = await launchApp(env)
  try {
    // 孤兒要在講稿頁**掛載之前**存在:那個清單只在 mount 時掃一次。
    await mkOrphan(main, 4096)
    await mkOrphan(main, 4096)

    const banner = main.locator('[data-orphan-banner="1"]')
    await main.locator('aside button', { hasText: '提詞講稿' }).first().click()
    await expect(banner, '孤兒檔存在時必須出現復原出口').toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText('找到 2 段')

    // 前提:兩份檔案真的在磁碟上(否則量到的是「兩個空目錄的移動」)
    expect(listRecFiles(recDir).length, '前提：兩份暫存檔').toBe(2)
    expect(dirBytes(recDir)).toBe(8192)

    // ── 保留 ──
    await main.locator('[data-effect-id="rec-orphans-keep"]').click()
    await expect
      .poll(() => listRecFiles(recDir).length, { timeout: 10_000 })
      .toBe(0) // 來源清空
    await expect.poll(() => listFiles(outDir).length, { timeout: 10_000 }).toBe(2) // 目的地真的有東西
    expect(
      listFiles(outDir).every((f) => f.startsWith('未完成錄影-') && f.endsWith('.webm')),
      `搬過去的檔名必須是可辨識的未完成錄影：${listFiles(outDir).join(', ')}`
    ).toBe(true)
    expect(dirBytes(outDir), '搬移不得改變內容（位元組數要一樣）').toBe(8192)
    await expect(banner, '處理完就不能再掛著').toHaveCount(0)

    // ── 清除 ──
    // 重新掛載才會重掃(清單只在 mount 時讀一次),所以先造檔再 reload。
    await mkOrphan(main, 2048)
    await main.reload()
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText('找到 1 段')
    await main.locator('[data-effect-id="rec-orphans-discard"]').click()
    await expect(main.getByRole('dialog')).toContainText('永久刪除')
    await main.locator('[data-confirm="cancel"]').click()
    expect(listRecFiles(recDir).length, '取消清除後暫存檔必須仍在').toBe(1)
    await main.locator('[data-effect-id="rec-orphans-discard"]').click()
    await main.locator('[data-confirm="ok"]').click()
    await expect.poll(() => listRecFiles(recDir).length, { timeout: 10_000 }).toBe(0)
    expect(listFiles(outDir).length, '清除不得把檔案搬到別的地方').toBe(2)
  } finally {
    // abort 同時把 state.isRecording 放下(造孤兒用的 begin 讓它站著),關窗才不會
    // 走 quitGuard 的 flush 分支。
    await teardown(app, main)
    rmSync(pinned, { recursive: true, force: true })
  }
})
