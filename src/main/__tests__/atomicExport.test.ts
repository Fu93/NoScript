import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { writeTextFileAtomically } from '../atomicExport'

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('既有備份遇到半途寫入失敗仍完整，且暫存檔會被清除', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scriptzen-export-'))
  dirs.push(dir)
  const target = join(dir, 'backup.json')
  await writeFile(target, '{"old":true}')
  const partialWrite = vi.fn(async (path: Parameters<typeof writeFile>[0]) => {
    await writeFile(path, '{"new":')
    throw new Error('ENOSPC: no space left on device')
  }) as unknown as typeof writeFile

  await expect(writeTextFileAtomically(target, '{"new":true}', {
    writeFile: partialWrite,
    rename,
    unlink
  })).rejects.toThrow('ENOSPC')
  expect(await readFile(target, 'utf-8')).toBe('{"old":true}')
  expect(await readdir(dir)).toEqual(['backup.json'])
})

it('完整寫入後才替換既有備份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scriptzen-export-'))
  dirs.push(dir)
  const target = join(dir, 'backup.json')
  await writeFile(target, '{"old":true}')
  await writeTextFileAtomically(target, '{"new":true}')
  expect(await readFile(target, 'utf-8')).toBe('{"new":true}')
  expect(await readdir(dir)).toEqual(['backup.json'])
})
