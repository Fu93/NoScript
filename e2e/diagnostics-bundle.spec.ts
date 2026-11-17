/**
 * diagnostics-bundle.spec.ts — 第十五輪：實機測試用的「匯出診斷包」。
 *
 * 走真實的 IPC → main 組裝 → 寫檔（只把原生儲存對話框換成固定路徑），再用獨立的解壓程式讀回，
 * 驗證：(1) 有 README／診斷報告／系統資訊／日誌，(2) 日誌有「app start ... build」，
 * (3) **使用者資料夾路徑與設定頁填的 API 金鑰不在任何檔案裡**，(4) 設定頁的「關於」顯示建置編號。
 */
import { test, expect } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

function unzip(buf: Buffer): Map<string, string> {
  const eocd = buf.length - 22
  if (buf.readUInt32LE(eocd) !== 0x06054b50) throw new Error('不是 zip')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, string>()
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const off = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8')
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28)
    const body = buf.subarray(start, start + csize)
    out.set(name, (method === 8 ? inflateRawSync(body) : body).toString('utf8'))
    p += 46 + nlen
  }
  return out
}

test('匯出診斷包：內容齊全、沒有金鑰與使用者路徑、關於顯示建置編號', async () => {
  test.setTimeout(90_000)
  const dir = mkdtempSync(join(tmpdir(), 'diag-bundle-'))
  const target = join(dir, 'bundle.zip')
  const { app, main } = await launchApp(e2eEnv())
  try {
    const SECRET = 'sk-e2e-secret-key-1234567890'
    await main.evaluate(async (k) => {
      await window.api.keysSet({ sttApiKey: k })
    }, SECRET)
    // 日誌裡故意放一條帶金鑰與路徑的訊息（模擬舊版會寫出的內容）
    const userData = await main.evaluate(async () => (await window.api.appInfo()).userDataPath)
    await main.evaluate(
      async ([ud, k]) => {
        await window.api.logFromRenderer('ERROR', `fail at ${ud}\\x.js apiKey=${k}`)
      },
      [userData, SECRET] as const
    )
    // 原生儲存對話框換成固定路徑
    await app.evaluate(({ dialog }, t) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: t })) as typeof dialog.showSaveDialog
    }, target)
    const r = await main.evaluate(() => window.api.diagnosticsExportBundle())
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const files = unzip(readFileSync(target))
    expect([...files.keys()]).toEqual(expect.arrayContaining(['README.txt', 'diagnostics.txt', 'system.txt', 'logs/main.log']))
    expect(files.get('diagnostics.txt')).toContain('=== 真詞 ScriptZen 診斷報告 ===')
    expect(files.get('diagnostics.txt')).toMatch(/建置 \S+/)
    expect(files.get('system.txt')).toContain('顯示器')
    expect(files.get('logs/main.log')).toMatch(/--- app start v\S+ build \S+/)
    const all = [...files.values()].join('\n')
    expect(all).not.toContain(SECRET)
    expect(all.toLowerCase()).not.toContain(userData.toLowerCase())

    // 設定頁「關於」要看得到建置編號
    await main.locator('aside button', { hasText: '設定' }).first().click()
    await expect(main.getByTestId('about-version')).toContainText(/版本 \S+（建置 \S+）/, { timeout: 10_000 })
    await expect(main.getByRole('button', { name: '匯出診斷包' })).toBeVisible()
  } finally {
    await app.close().catch(() => undefined)
    rmSync(dir, { recursive: true, force: true })
  }
})
