/**
 * calibration-mic-first.spec.ts — 語速量測要「先確認有麥克風,再下載模型」(A2/B6)。
 *
 * 2026-10-18 旅程體驗抓到:沒有麥克風(或權限被拒)的人按「開始朗讀」,
 * App 先下載約 145MB 的語音模型、等完才告訴他「找不到麥克風」—— 白等一輪,
 * 而且被拒的文案寫成「麥克風或攝影機權限被拒絕」,把人帶去想錯的地方
 * (語速量測根本沒用到攝影機)。
 *
 * 斷言(用 e2eEnv 在 getUserMedia 邊界注入故障,產品程式碼不動):
 *   1. 按下「開始朗讀」後 3 秒內就出現麥克風錯誤(模型下載絕不可能這麼快做完)。
 *   2. 整個過程畫面上沒有出現「下載語音模型 N%」進度(步驟裡常駐的「首次朗讀前會先下載…」說明不算)。
 *   3. 錯誤文案提到麥克風、不提攝影機。
 *   4. 按鈕恢復可按(沒有卡在 transcribing)。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import './helpers/auditBridge'

for (const mic of ['denied', 'not-found'] as const) {
  test(`語速量測：麥克風 ${mic} → 立即報錯、不先下載模型、文案只提麥克風`, async () => {
    test.setTimeout(60_000)
    const { app, main } = await launchApp(e2eEnv({ mic, audit: true }))
    try {
      await main.evaluate((x) => window.__auditForce?.('app.navigate', x), 'calibration')
      await main.locator('input[placeholder="例如 60"]').fill('60')
      await main.locator('button', { hasText: '用手動距離繼續' }).click()
      await expect(main.locator('text=用自然語速朗讀下面這段文字')).toBeVisible({ timeout: 10_000 })

      // 本地引擎才會下載模型 —— 確認這個情境真的走本地路徑
      const engine = await main.evaluate(async () => (await window.api.getSettings()).stt.engine)
      expect(engine).toBe('local')

      await main.evaluate(() => {
        ;(window as unknown as { __sawDownload: boolean }).__sawDownload = false
        new MutationObserver(() => {
          if (/下載語音模型 \d+%/.test(document.body.innerText)) (window as unknown as { __sawDownload: boolean }).__sawDownload = true
        }).observe(document.body, { childList: true, subtree: true, characterData: true })
      })
      const t0 = Date.now()
      await main.locator('button', { hasText: '開始朗讀' }).click()
      const micMsg = main.locator(mic === 'denied' ? 'text=/麥克風權限被拒/' : 'text=/找不到可用的麥克風/').first()
      await expect(micMsg).toBeVisible({ timeout: 3_000 })
      expect(Date.now() - t0).toBeLessThan(3_000)

      expect(await main.evaluate(() => (window as unknown as { __sawDownload: boolean }).__sawDownload)).toBe(false)
      const body = await main.evaluate(() => document.body.innerText)
      expect(body, '語速量測的錯誤不該提到攝影機').not.toMatch(/麥克風或攝影機|麥克風或相機/)
      await expect(main.locator('button', { hasText: '開始朗讀' })).toBeEnabled()
    } finally {
      await app.close().catch(() => undefined)
    }
  })
}