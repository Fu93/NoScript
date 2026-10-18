import { describe, it, expect } from 'vitest'
import { scanText, shouldScan } from '../scan-secrets.mjs'

describe('scan-secrets', () => {
  it('偵測各類金鑰且回傳不含值', () => {
    const fake = 'sk-' + 'a'.repeat(30)
    const hits = scanText(`const k = "${fake}"`)
    expect(hits).toEqual([{ line: 1, type: 'openai-style-key' }])
    expect(JSON.stringify(hits)).not.toContain(fake)
  })
  it('偵測 GitHub token 與私鑰標頭', () => {
    expect(scanText('t=ghp_' + 'B'.repeat(30))[0].type).toBe('github-token')
    expect(scanText('-----BEGIN RSA PRIVATE KEY-----')[0].type).toBe('private-key-block')
  })
  it('偵測個人家目錄,但示範名稱不算', () => {
    expect(scanText('C:/Users/alice/Desktop/x')[0].type).toBe('personal-windows-path')
    expect(scanText('C:\\Users\\bob\\x')[0].type).toBe('personal-windows-path')
    expect(scanText('file:///C:/Users/someone/Downloads/a.html')).toEqual([])
  })
  it('一般文字不誤報', () => {
    expect(scanText('const task = "ask-me-anything"; // sk-short')).toEqual([])
  })
  it('二進位 / lock 檔與白名單不掃', () => {
    expect(shouldScan('a/b.wasm')).toBe(false)
    expect(shouldScan('package-lock.json')).toBe(false)
    expect(shouldScan('src/shared/observability.ts')).toBe(false)
    expect(shouldScan('src/main/index.ts')).toBe(true)
  })
})