/**
 * 錯誤恢復(2026-10-20):
 *   1. 設定檔損毀(半截 JSON / 非 UTF-8)→ 不崩潰、用預設值、原檔備份、主視窗明確提示。
 *   2. userData 不可寫 → 改設定時主視窗提示「無法存檔、關閉後會遺失」,App 不崩潰。
 */
import { test, expect } from '@playwright/test'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './helpers/launch'

const env = (dir: string): Record<string, string> =>
  ({ ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: dir }) as Record<string, string>

for (const [name, bytes] of [
  ['半截 JSON', Buffer.from('{ "overlay": { "fontSize": 3', 'utf-8')],
  ['非 UTF-8', Buffer.from([0xff, 0xfe, 0x00, 0x7b, 0x80, 0x81, 0x22])]
] as const) {
  test(`設定檔損毀(${name}):啟動不崩潰、用預設值、原檔備份、有提示`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ns-corrupt-'))
    writeFileSync(join(dir, 'settings.json'), bytes)
    const { app, main } = await launchApp(env(dir))
    try {
      await expect(main.locator('body')).toContainText('設定檔損毀,已改用預設設定', { timeout: 15_000 })
      const backups = readdirSync(dir).filter((f) => f.startsWith('settings.corrupt-'))
      expect(backups).toHaveLength(1)
      expect(readFileSync(join(dir, backups[0]!)).equals(bytes)).toBe(true)
      const s = await main.evaluate(() => window.api.getSettings())
      expect(s.overlay.fontSize).toBeGreaterThan(10)
    } finally {
      await app.close()
    }
  })
}

test('userData 不可寫:改設定 → 主視窗提示無法存檔,App 不崩潰', async () => {
  test.skip(process.platform === 'win32' || process.getuid?.() === 0, 'chmod 唯讀只在非 root 的 POSIX 有效')
  const dir = mkdtempSync(join(tmpdir(), 'ns-ro-'))
  const { app, main } = await launchApp(env(dir))
  try {
    await expect(main.locator('aside')).toBeVisible({ timeout: 15_000 })
    chmodSync(dir, 0o500)
    await main.evaluate(() => window.api.setSettings({ overlay: { fontSize: 37 } }))
    await expect(main.locator('body')).toContainText('設定無法存檔', { timeout: 5_000 })
    // 記憶體中的設定仍有效(這次 session 不受影響)
    expect((await main.evaluate(() => window.api.getSettings())).overlay.fontSize).toBe(37)
  } finally {
    chmodSync(dir, 0o700)
    await app.close()
  }
})
