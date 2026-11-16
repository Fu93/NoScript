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
