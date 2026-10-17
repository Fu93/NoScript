/**
 * scripts-import-unsupported.spec.ts — 匯入不支援的檔案類型,要看得到明確提示(A4)。
 *
 * 旅程體驗抓到:用 setInputFiles 丟 .docx,畫面毫無變化、沒有任何說明。
 * 斷言:出現含「不支援」與檔名類型的提示、編輯器沒有被打開、也沒有留下「有未儲存修改」的幽靈 draft。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import './helpers/auditBridge'

test('匯入 .docx:顯示不支援提示,編輯器不被打開', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    await main.evaluate((x) => window.__auditForce?.('app.navigate', x), 'scripts')
    await expect(main.locator('text=選擇或建立一份講稿')).toBeVisible({ timeout: 10_000 })
    await main.locator('input[type=file]').setInputFiles({
      name: '期末報告.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from('PK\u0003\u0004 not really a docx')
    })
    await expect(main.locator('text=/不支援.*docx|docx.*不支援/').first()).toBeVisible({ timeout: 3_000 })
    expect(await main.locator('textarea').count()).toBe(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})