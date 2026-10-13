/**
 * calibration-observability.spec.ts — 校準旅程的失敗必須在**診斷報告**裡看得到。
 *
 * ── 為什麼需要這一條 ──
 *   校準頁原本是五個主頁裡唯一完全沒接 reportError 的作業頁:相機啟動失敗、
 *   第一幀逾時、量測啟動失敗、轉錄失敗、儲存失敗 —— 五個失敗點全部只有
 *   toast 或 inline 文字。同一個操作(getUserMedia 被拒)在錄音頁會留下
 *   E_MIC_PERMISSION_DENIED 與 transcribe_failed,按到校準頁就從報告裡消失。
 *   使用者回報「校準失敗」時,那份他唯一會貼出來的報告寫的是錯誤統計 `(無)`
 *   —— 與「他從沒試過」長得一模一樣。
 *
 *   這條測試走一次真的失敗旅程,然後**讀 window.api.diagnosticsReport()**:
 *   「toast 有出現」與「報告裡查得到」是兩件事,後者才是回報者與開發者之間
 *   的那條線,也只有真畫面走得到(單元測試蓋的是 reportError 的分類與
 *   Calibration.tsx 的接線合約,中間「事件真的進了 main 的記憶體並組進報告」
 *   是接線)。
 *
 * ── 兩段之間為什麼要等 5.5 秒 ──
 *   events.ts 對相同 (name, code) 有 5 秒的抑制(一場會議 40 段麥克風全失敗
 *   不該寫 40 筆)。兩段 calibration_failed 的代碼不同(相機 → E_CAMERA_*、
 *   量測 → E_MIC_*,見 describeError 的 device 軸),所以被抑制的是**兩筆
 *   calibration_started** —— 那個事件不帶代碼,兩筆同一個 key,
 *   而下面的對帳要求它剛好有兩筆。間距 >5s 是**刻意的測試條件**,
 *   不是碰運氣的 sleep。
 *
 * 執行需先 `npm run build`;`e2eEnv({ audit: true })` 才會掛稽核橋。
 */
import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchApp as launchMain } from './helpers/launch'
import { e2eEnv, envSummary } from './helpers/env'
import './helpers/auditBridge'

async function launch(opts: Parameters<typeof e2eEnv>[0]): Promise<{
  app: ElectronApplication
  main: Page
}> {
  console.log(envSummary(opts))
  return launchMain(e2eEnv(opts))
}

/** 走 audit 橋的頁面導航(不用文字 regex 找側欄 —— 靜默 no-op 是記載過的坑)。 */
const nav = (main: Page, id: string): Promise<unknown> =>
  main.evaluate((x) => window.__auditForce?.('app.navigate', x), id)

/** 已注入的故障行(mic denied 會在 bootstrap 打 console,這裡直接讀陣列)。 */
const injectedFaults = (main: Page): Promise<string[]> =>
  main.evaluate(() => {
    const w = window as unknown as { __injectedFaults?: string[] }
    return w.__injectedFaults ?? []
  })

/** toast 文字(role=status):「錯誤有沒有被說出來」要與「報告查得到」分開驗。 */
const toastText = (main: Page): Promise<string> =>
  main.evaluate(() =>
    Array.from(document.querySelectorAll('[role="status"]'))
      .map((e) => e.textContent || '')
      .join('\n')
  )

/** 診斷報告的可斷言視圖。`fields` 刻意不在型別上 —— 報告契約只帶
 *  at/name/code/message/metrics,step 的線索只能走 message(見檔頭)。 */
interface ReportView {
  events: Array<{ name: string; code?: string; message?: string }>
  counts: Array<{ code: string; count: number }>
}
const report = (main: Page): Promise<ReportView> =>
  main.evaluate(async () => {
    const d = await window.api.diagnosticsReport()
    return {
      events: d.recentEvents.map((e) => ({ name: e.name, code: e.code, message: e.message })),
      counts: d.errorCounts.map((c) => ({ code: c.code, count: c.count }))
    }
  })

test('校準旅程的兩段失敗都進得了診斷報告,而且報告不把未完成說成完成', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launch({ mic: 'denied', audit: true })
  try {
    // ── 注入真的到位(等到注入行,不等固定秒數 —— mic-denied 的同一個理由)──
    await expect
      .poll(() => injectedFaults(main).then((a) => a.join('\n')), {
        timeout: 15_000,
        intervals: [200, 400, 800]
      })
      .toMatch(/NotAllowedError/)

    await nav(main, 'calibration')

    // ── 第一段:眼距校準,相機 getUserMedia 被拒 → calibration_failed(step=camera)──
    const camBtn = main.locator('button', { hasText: '開啟攝影機偵測' })
    await expect(camBtn).toBeVisible({ timeout: 10_000 })
    await camBtn.click()
    await expect
      .poll(async () => (await report(main)).events.some((e) => e.name === 'calibration_failed'), {
        timeout: 15_000,
        intervals: [300, 600]
      })
      .toBe(true)

    const afterCam = await report(main)
    const camFail = afterCam.events.find((e) => e.name === 'calibration_failed')
    expect(camFail?.message, `相機段失敗事件的 message 不對:${JSON.stringify(camFail)}`).toContain('眼距校準失敗')
    // step 的結構化值只進 fields(本機日誌檔),報告的通道是 message ——
    // buildDiagnosticsReport 刻意只帶 at/name/code/message/metrics(型別契約也是),
    // 而純文字格式連 metrics 之外都不印。所以「哪一步」在報告裡只能靠 message 前綴。
    expect(camFail?.message, 'message 必須是「前綴: 錯誤原文」—— 前綴辨識步驟,原文可與使用者描述對照').toMatch(
      /^眼距校準失敗: .*NotAllowedError/
    )

    // ── 間距 >5s:見檔頭 —— 兩筆 calibration_started 同 key(不帶代碼),
    //    不足 5 秒第二筆會被抑制,而下面要求它剛好兩筆 ──
    await main.waitForTimeout(5_500)

    // ── 第二段:語速量測,雲端 dead-endpoint(跳過模型下載,calibration-escape 同法)──
    await main.evaluate(() =>
      window.api.setSettings({
        stt: { engine: 'cloud', cloud: { baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'x', model: 'm' } }
      })
    )
    // 手動距離離開 step 0(真旅程路徑,不走稽核跳步)
    await main.locator('input[placeholder="例如 60"]').fill('60')
    await main.locator('button', { hasText: '用手動距離繼續' }).click()
    await expect(main.locator('text=用自然語速朗讀下面這段文字')).toBeVisible({ timeout: 10_000 })

    await main.locator('button', { hasText: '開始朗讀' }).click()

    // UI 那半:失敗有被說出來(reportError 的 toast,前綴是新增的)
    await expect
      .poll(() => toastText(main), { timeout: 15_000, intervals: [300, 600, 1_000] })
      .toMatch(/開始語速量測失敗/)

    // 報告那半:量測段的 failed 也進了報告(5.5 秒間距之後,不該被抑制)
    await expect
      .poll(
        async () =>
          (await report(main)).events.some(
            (e) => e.name === 'calibration_failed' && (e.message ?? '').startsWith('開始語速量測失敗')
          ),
        { timeout: 15_000, intervals: [300, 600] }
      )
      .toBe(true)

    // ── 全份報告的對帳 ──
    const final = await report(main)

    // 嘗試要有痕跡:兩個入口各一筆(間距已 >5s,兩筆都該在)
    const started = final.events.filter((e) => e.name === 'calibration_started')
    expect(started.length, `calibration_started 應有兩筆,實收:${JSON.stringify(started)}`).toBe(2)
    expect(started.map((e) => e.message).join(' | ')).toContain('開啟攝影機偵測')
    expect(started.map((e) => e.message).join(' | ')).toContain('開始朗讀')

    // 失敗兩段都在,且帶錯誤碼(沒有 code 的失敗進不了錯誤統計)
    const failed = final.events.filter((e) => e.name === 'calibration_failed')
    expect(failed.length, `calibration_failed 應有兩筆,實收:${JSON.stringify(failed)}`).toBe(2)
    expect(failed.map((e) => e.message).join(' | ')).toContain('眼距校準失敗')
    const readFail = failed.find((e) => (e.message ?? '').startsWith('開始語速量測失敗'))
    expect(readFail?.code, '量測段是 NotAllowedError → 必須帶 E_MIC_PERMISSION_DENIED').toBe(
      'E_MIC_PERMISSION_DENIED'
    )

    const denied = final.counts.find((c) => c.code === 'E_MIC_PERMISSION_DENIED')
    expect(denied?.count, '錯誤統計裡必須有權限被拒(這是回報率最高的第一道牆)').toBeGreaterThanOrEqual(1)

    // 報告不得說謊:旅程沒有走完(沒套用成功),就不能出現 succeeded
    expect(
      final.events.some((e) => e.name === 'calibration_succeeded'),
      '沒有完成的旅程被報告說成完成'
    ).toBe(false)
  } finally {
    await app.close().catch(() => undefined)
  }
})
