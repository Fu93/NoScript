import { describe, expect, it } from 'vitest'
import { isSafeExternalUrl, sanitizeFileName, clampMaxBytes, validateCloudTranscribeArgs, sanitizeSecureKeys, MAX_STT_AUDIO_BYTES } from '../ipcGuards'
import { isInsideDir } from '../pathGuard'

describe('isSafeExternalUrl:shell.openExternal 白名單', () => {
  it('只放行 http/https,回傳正規化後的網址', () => {
    expect(isSafeExternalUrl('https://github.com/Fu93/ai-teleprompter/issues/new?title=a')).toContain('https://github.com/')
    expect(isSafeExternalUrl('http://example.com/')).toBe('http://example.com/')
  })
  it('拒絕 file / javascript / data / vbscript / 自訂協定 / ms-msdt 類', () => {
    for (const u of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', 'ms-msdt:/id', 'smb://host/share', 'ftp://x/y', 'steam://run/1']) {
      expect(isSafeExternalUrl(u), u).toBeNull()
    }
  })
  it('拒絕內嵌帳密(釣魚常見手法)、非字串、空字串、超長網址', () => {
    expect(isSafeExternalUrl('https://github.com@evil.example/')).toBeNull()
    expect(isSafeExternalUrl('https://user:pw@example.com/')).toBeNull()
    for (const v of [undefined, null, 5, {}, '', '   ']) expect(isSafeExternalUrl(v)).toBeNull()
    expect(isSafeExternalUrl('https://example.com/' + 'a'.repeat(9000))).toBeNull()
  })
  it('含控制字元(換行)的網址拒絕', () => {
    expect(isSafeExternalUrl('https://example.com/\r\nHost: x')).toBeNull()
  })
})

describe('sanitizeFileName:對話框預設檔名只留 basename', () => {
  it('去掉路徑與保留字元,保留副檔名', () => {
    expect(sanitizeFileName('..\\..\\Windows\\evil.webm', 'x.webm')).toBe('evil.webm')
    expect(sanitizeFileName('../../etc/passwd', 'x.txt')).toBe('passwd')
    expect(sanitizeFileName('a<b>:c"d|e?f*.json', 'x.json')).toBe('a_b__c_d_e_f_.json')
  })
  it('非字串、空、全是點 → fallback;過長被截', () => {
    expect(sanitizeFileName(undefined, 'fb.txt')).toBe('fb.txt')
    expect(sanitizeFileName('', 'fb.txt')).toBe('fb.txt')
    expect(sanitizeFileName('..', 'fb.txt')).toBe('fb.txt')
    expect(sanitizeFileName('a'.repeat(500) + '.txt', 'fb.txt').length).toBeLessThanOrEqual(120)
  })
  it('Windows 保留名加底線', () => {
    expect(sanitizeFileName('CON.txt', 'fb.txt')).toBe('_CON.txt')
  })
})

describe('clampMaxBytes', () => {
  it('非數字/負數/NaN → 預設;過大 → 硬上限', () => {
    expect(clampMaxBytes(undefined, 100, 1000)).toBe(100)
    expect(clampMaxBytes(-5, 100, 1000)).toBe(100)
    expect(clampMaxBytes(NaN, 100, 1000)).toBe(100)
    expect(clampMaxBytes('9' as unknown, 100, 1000)).toBe(100)
    expect(clampMaxBytes(500, 100, 1000)).toBe(500)
    expect(clampMaxBytes(1e12, 100, 1000)).toBe(1000)
  })
})

describe('validateCloudTranscribeArgs:IPC 輸入驗證', () => {
  const good = { baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k', model: 'whisper-large-v3', audio: new Uint8Array([1, 2]) }
  it('正常輸入通過', () => {
    const r = validateCloudTranscribeArgs(good)
    expect(r.ok).toBe(true)
  })
  it('非物件/缺欄位/型別錯 → 拒絕', () => {
    for (const v of [null, undefined, 'x', 5, {}, { ...good, baseUrl: 5 }, { ...good, model: '' }, { ...good, model: 5 }, { ...good, audio: 'abc' }, { ...good, apiKey: {} }, { ...good, language: 5 }]) {
      expect(validateCloudTranscribeArgs(v).ok).toBe(false)
    }
  })
  it('音訊超過上限、model/語言過長 → 拒絕', () => {
    expect(validateCloudTranscribeArgs({ ...good, audio: new Uint8Array(MAX_STT_AUDIO_BYTES + 1) }).ok).toBe(false)
    expect(validateCloudTranscribeArgs({ ...good, model: 'm'.repeat(300) }).ok).toBe(false)
    expect(validateCloudTranscribeArgs({ ...good, language: 'x'.repeat(50) }).ok).toBe(false)
  })
  it('model 含換行/控制字元 → 拒絕', () => {
    expect(validateCloudTranscribeArgs({ ...good, model: 'a\nb' }).ok).toBe(false)
  })
  it('ArrayBuffer 形式的音訊也接受(IPC 結構化複製可能給 Uint8Array 或 ArrayBuffer)', () => {
    expect(validateCloudTranscribeArgs({ ...good, audio: new ArrayBuffer(4) }).ok).toBe(true)
  })
})

describe('sanitizeSecureKeys:KeysSet 只收已知欄位', () => {
  it('只留 sttApiKey 字串;丟掉未知欄位;非物件 → null', () => {
    expect(sanitizeSecureKeys({ sttApiKey: 'abc', evil: { a: 1 } })).toEqual({ sttApiKey: 'abc' })
    expect(sanitizeSecureKeys({ sttApiKey: 5 })).toEqual({})
    expect(sanitizeSecureKeys(null)).toBeNull()
    expect(sanitizeSecureKeys('x')).toBeNull()
    expect(sanitizeSecureKeys([1])).toBeNull()
  })
  it('金鑰過長 → null(避免把巨量資料塞進加密檔)', () => {
    expect(sanitizeSecureKeys({ sttApiKey: 'k'.repeat(10000) })).toBeNull()
  })
})

describe('isInsideDir:路徑包含判斷(防前綴字串誤判與 ..)', () => {
  const root = process.platform === 'win32' ? 'C:\\data\\root' : '/data/root'
  const sep = process.platform === 'win32' ? '\\' : '/'
  it('子路徑為真,自己為真', () => {
    expect(isInsideDir(root, root + sep + 'a' + sep + 'b.txt')).toBe(true)
    expect(isInsideDir(root, root)).toBe(true)
  })
  it('同前綴的兄弟目錄為假(startsWith 的經典漏洞)', () => {
    expect(isInsideDir(root, root + '-evil' + sep + 'x')).toBe(false)
    expect(isInsideDir(root, root + 'X' + sep + 'x')).toBe(false)
  })
  it('.. 逃出為假', () => {
    expect(isInsideDir(root, root + sep + '..' + sep + 'other')).toBe(false)
  })
})
describe('sanitizeFileName 長檔名截斷(碼點安全)', () => {
  it('70 個 emoji + .txt:不重複副檔名、不超過 120 個 UTF-16 單位、不切壞代理對', () => {
    const name = sanitizeFileName('😀'.repeat(70) + '.txt', 'x.txt')
    expect(name.endsWith('.txt')).toBe(true)
    expect(name.endsWith('.txt.txt')).toBe(false)
    expect(name.length).toBeLessThanOrEqual(120)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(name)).toBe(false)
  })
  it('很長的 emoji 檔名仍保留副檔名且在上限內', () => {
    const name = sanitizeFileName('講'.repeat(50) + '😀'.repeat(200) + '.md', 'x.md')
    expect(name.endsWith('.md')).toBe(true)
    expect(name.length).toBeLessThanOrEqual(120)
  })
})
