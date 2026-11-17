import { describe, it, expect } from 'vitest'
import { inflateRawSync } from 'zlib'
import { spawnSync } from 'child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createZip, crc32 } from '../zip'

/** 獨立的解析器：從中央目錄讀出所有檔案（不用寫出器的任何資訊），逐位元組驗證。 */
function readZip(buf: Buffer): Map<string, Buffer> {
  const eocd = buf.length - 22
  expect(buf.readUInt32LE(eocd)).toBe(0x06054b50)
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50)
    const method = buf.readUInt16LE(p + 10)
    const crc = buf.readUInt32LE(p + 16)
    const csize = buf.readUInt32LE(p + 20)
    const usize = buf.readUInt32LE(p + 24)
    const nlen = buf.readUInt16LE(p + 28)
    const off = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8')
    expect(buf.readUInt32LE(off)).toBe(0x04034b50)
    const lnlen = buf.readUInt16LE(off + 26)
    const lelen = buf.readUInt16LE(off + 28)
    const body = buf.subarray(off + 30 + lnlen + lelen, off + 30 + lnlen + lelen + csize)
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body)
    expect(data.length).toBe(usize)
    expect(crc32(data)).toBe(crc)
    out.set(name, data)
    p += 46 + nlen
  }
  return out
}

describe('zip 寫出器', () => {
  it('crc32 與已知值一致', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    expect(crc32(Buffer.alloc(0))).toBe(0)
  })

  it('壓縮檔、空檔、不可壓縮檔、中文檔名都能被獨立解析器讀回一字不差', () => {
    const text = '真詞 ScriptZen 診斷包\n'.repeat(200)
    const rnd = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 97 + 13) % 256))
    const z = createZip([
      { name: 'a.txt', data: Buffer.from(text, 'utf8') },
      { name: 'empty.txt', data: Buffer.alloc(0) },
      { name: 'logs/隨機.bin', data: rnd }
    ])
    const m = readZip(z)
    expect([...m.keys()]).toEqual(['a.txt', 'empty.txt', 'logs/隨機.bin'])
    expect(m.get('a.txt')!.toString('utf8')).toBe(text)
    expect(m.get('empty.txt')!.length).toBe(0)
    expect(m.get('logs/隨機.bin')!.equals(rnd)).toBe(true)
    expect(z.length).toBeLessThan(text.length) // 文字真的被壓縮了
  })

  it('系統的 unzip／Python zipfile 也認得（有的話）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'))
    try {
      const f = join(dir, 't.zip')
      writeFileSync(f, createZip([{ name: 'x.txt', data: Buffer.from('hello 你好') }, { name: 'logs/y.log', data: Buffer.from('log') }]))
      const py = spawnSync('python3', ['-c', `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;sys.stdout.buffer.write(z.read('x.txt'))`, f])
      if (py.status === 0) expect(py.stdout.toString('utf8')).toBe('hello 你好') // 以位元組輸出：Windows 的 python 預設 stdout 是 cp1252
      else if (py.error) return // 沒有 python3 就略過（CI 的 Windows 可能沒有）
      else throw new Error(py.stderr.toString('utf8'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
