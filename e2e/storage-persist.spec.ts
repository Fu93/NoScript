/**
 * storage-persist.spec.ts — 第十四輪：講稿所在的 IndexedDB 要真的拿到「持久儲存」。
 *
 * bootstrap.ts 啟動時呼叫 navigator.storage.persist()，目的是防止磁碟壓力下 Chromium 的 LRU
 * 靜默撤除只存在本機的講稿。但 main 的權限白名單以前沒有 persistent-storage，申請永遠被我們自己
 * 拒絕（每次啟動主日誌一行 WARN），保護從來沒生效。這條驗 persisted() 為 true、日誌乾淨。
 */
import { test, expect } from '@playwright/test'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { launchApp } from './helpers/launch'

test('啟動後 navigator.storage.persisted() 為 true，主日誌沒有 persistent-storage 被拒', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp()
  try {
    await expect.poll(() => main.evaluate(() => navigator.storage.persisted()), { timeout: 10_000 }).toBe(true)
    const ud = await app.evaluate(({ app: a }) => a.getPath('userData'))
    const log = join(ud, 'logs', 'main.log')
    const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
    expect(text).not.toContain('persistent-storage')
  } finally {
    await app.close().catch(() => undefined)
  }
})
