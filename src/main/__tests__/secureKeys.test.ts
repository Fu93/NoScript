import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({
  app: { getPath: () => '' },
  safeStorage: { isEncryptionAvailable: () => true }
}))

import { writeSecureKeysAtomic } from '../secureKeys'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

it('加密金鑰寫到一半失敗時舊檔不被截斷，且清掉半成品', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptzen-keys-'))
  dirs.push(dir)
  const target = join(dir, 'keys.enc')
  writeFileSync(target, Buffer.from('old encrypted key'))
  const partialWrite = vi.fn((filePath: Parameters<typeof writeFileSync>[0]) => {
    writeFileSync(filePath, Buffer.from('partial'))
    throw new Error('ENOSPC: no space left on device')
  }) as unknown as typeof writeFileSync

  expect(() => writeSecureKeysAtomic(target, Buffer.from('new encrypted key'), {
    writeFileSync: partialWrite,
    renameSync,
    unlinkSync
  })).toThrow('ENOSPC')
  expect(readFileSync(target, 'utf-8')).toBe('old encrypted key')
  expect(readdirSync(dir)).toEqual(['keys.enc'])
})

it('完整加密資料寫好後才替換舊金鑰', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptzen-keys-'))
  dirs.push(dir)
  const target = join(dir, 'keys.enc')
  writeFileSync(target, Buffer.from('old encrypted key'))
  writeSecureKeysAtomic(target, Buffer.from('new encrypted key'))
  expect(readFileSync(target, 'utf-8')).toBe('new encrypted key')
  expect(readdirSync(dir)).toEqual(['keys.enc'])
})

it('替換檔案被系統拒絕時舊金鑰與暫存清理都正確', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptzen-keys-'))
  dirs.push(dir)
  const target = join(dir, 'keys.enc')
  writeFileSync(target, Buffer.from('old encrypted key'))
  const failRename = vi.fn(() => { throw new Error('EPERM: file is locked') }) as typeof renameSync

  expect(() => writeSecureKeysAtomic(target, Buffer.from('new encrypted key'), {
    writeFileSync,
    renameSync: failRename,
    unlinkSync
  })).toThrow('EPERM')
  expect(readFileSync(target, 'utf-8')).toBe('old encrypted key')
  expect(readdirSync(dir)).toEqual(['keys.enc'])
})

import { checkKeysFile, KEYS_CORRUPT_NOTICE, type KeysFileDeps } from '../secureKeys'
import { MASKED_KEY, maskSecureKeys, sanitizeSecureKeys } from '../ipcGuards'

function deps(over: Partial<KeysFileDeps> & { files?: Record<string, Buffer> }): { d: KeysFileDeps; files: Record<string, Buffer> } {
  const files = over.files ?? { '/ud/keys.enc': Buffer.from('x') }
  const d: KeysFileDeps = {
    filePath: '/ud/keys.enc',
    encryptionAvailable: () => true,
    decrypt: (b) => b.toString(),
    exists: (p) => p in files,
    read: (p) => files[p]!,
    rename: (from, to) => { files[to] = files[from]!; delete files[from] },
    now: () => 1234,
    ...over
  }
  return { d, files }
}

it('keys.enc：不存在 → none；能解且是物件 → ok；safeStorage 不可用 → unavailable（不動檔案）', () => {
  expect(checkKeysFile(deps({ files: {} }).d).status).toBe('none')
  expect(checkKeysFile(deps({ files: { '/ud/keys.enc': Buffer.from('{"sttApiKey":"a"}') } }).d).status).toBe('ok')
  const u = deps({ encryptionAvailable: () => false })
  expect(checkKeysFile(u.d).status).toBe('unavailable')
  expect(Object.keys(u.files)).toEqual(['/ud/keys.enc'])
})

it('keys.enc 解密失敗／不是 JSON／不是物件 → corrupt，原檔改名留存（第十二輪 P3-6）', () => {
  for (const bad of [
    deps({ decrypt: () => { throw new Error('Error while decrypting the ciphertext') } }),
    deps({ files: { '/ud/keys.enc': Buffer.from('not json') } }),
    deps({ files: { '/ud/keys.enc': Buffer.from('[1,2]') } })
  ]) {
    const r = checkKeysFile(bad.d)
    expect(r.status).toBe('corrupt')
    if (r.status === 'corrupt') {
      expect(r.backupPath).toMatch(/keys\.corrupt-1234\.enc$/)
      expect(Object.keys(bad.files)).toEqual([r.backupPath])
      expect(KEYS_CORRUPT_NOTICE(r.backupPath)).toContain('設定 → 語音辨識')
    }
  }
})

it('改名失敗也不丟錯，只是沒有備份路徑', () => {
  const r = checkKeysFile(deps({ decrypt: () => { throw new Error('bad') }, rename: () => { throw new Error('EPERM') } }).d)
  expect(r).toMatchObject({ status: 'corrupt', backupPath: null })
})

it('keysGet 給浮層的版本：有值的字串被遮罩，空值與非字串照舊；遮罩值不能被寫回', () => {
  expect(maskSecureKeys({ sttApiKey: 'sk-secret', other: 5, empty: '' })).toEqual({ sttApiKey: MASKED_KEY, other: 5, empty: '' })
  expect(maskSecureKeys(null)).toBeNull()
  expect(JSON.stringify(maskSecureKeys({ sttApiKey: 'sk-secret' }))).not.toContain('secret')
  expect(sanitizeSecureKeys({ sttApiKey: MASKED_KEY })).toBeNull()
  expect(sanitizeSecureKeys({ sttApiKey: 'sk-real' })).toEqual({ sttApiKey: 'sk-real' })
})
