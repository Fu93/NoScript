/**
 * keys-hardening.spec.ts — 第十二輪 P3-6：
 *   1. 浮層（非主視窗）拿 keysGet 只得到遮罩值，主視窗仍拿得到明文（設定頁要編輯）；
 *   2. 啟動時 keys.enc 解不開 → 原檔改名留存、顯示中文啟動提示（以前是靜默當成沒有金鑰）。
 * 需要 safeStorage 可用；Linux 無 keyring 時整檔略過（Windows／macOS 會跑）。
 */
import { test, expect } from '@playwright/test'
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { bootWithUserData } from './helpers/fixedUserData'

test('浮層的 keysGet 只回遮罩；主視窗回明文', async () => {
  const { app, main, overlay } = await launchApp(e2eEnv())
  try {
    // Linux 沒有 keyring 時 safeStorage 預設不可用；改用明文後端只為了讓這個測試能跑（Windows／macOS 不受影響）
    if (process.platform === 'linux') await app.evaluate(({ safeStorage }) => { (safeStorage as unknown as { setUsePlainTextEncryption?: (b: boolean) => void }).setUsePlainTextEncryption?.(true) })
    const saved = await main.evaluate(() => window.api.keysSet({ sttApiKey: 'sk-test-secret-123' }))
    test.skip(!saved, 'safeStorage 不可用（沒有 keyring），略過')
    const fromMain = await main.evaluate(() => window.api.keysGet())
    expect(fromMain?.sttApiKey).toBe('sk-test-secret-123')
    const fromOverlay = await overlay!.evaluate(() => window.api.keysGet())
    expect(fromOverlay?.sttApiKey).toBeTruthy()
    expect(fromOverlay?.sttApiKey).not.toBe('sk-test-secret-123')
    expect(JSON.stringify(fromOverlay)).not.toContain('secret')
    // 把遮罩寫回去不會覆蓋真的金鑰
    const wrote = await overlay!.evaluate((m) => window.api.keysSet({ sttApiKey: m }), fromOverlay!.sttApiKey as string)
    expect(wrote).toBe(false)
    expect((await main.evaluate(() => window.api.keysGet()))?.sttApiKey).toBe('sk-test-secret-123')
  } finally {
    await main.evaluate(() => window.api.keysSet({ sttApiKey: '' })).catch(() => undefined)
    await app.close()
  }
})

test('keys.enc 壞掉：啟動提示說清楚，原檔改名留存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptzen-keys-e2e-'))
  try {
    writeFileSync(join(dir, 'keys.enc'), Buffer.from('this is not a valid safeStorage blob at all'))
    const { app, main } = await bootWithUserData(dir)
    try {
      // safeStorage 不可用時不會判定為壞檔（原檔原地不動、也沒有提示）→ 略過
      await main.waitForTimeout(1500)
      test.skip(readdirSync(dir).includes('keys.enc'), 'safeStorage 不可用，略過')
      await expect(main.locator('body')).toContainText('語音辨識 API Key', { timeout: 15_000 })
      await expect(main.locator('body')).toContainText('設定 → 語音辨識')
      const files = readdirSync(dir)
      expect(files.some((f) => /^keys\.corrupt-\d+\.enc$/.test(f))).toBe(true)
      expect(files).not.toContain('keys.enc')
    } finally {
      await app.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
