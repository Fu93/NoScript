import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(n)) out.push(p)
  }
  return out
}

describe('已移除的「場景包 / 面試」遺跡不得回來', () => {
  it('assets/packs 已刪除(沒有任何程式讀它;原本還會被打包進安裝檔)', () => {
    expect(existsSync(join(root, 'assets/packs'))).toBe(false)
  })
  it('electron-builder.yml 不再把 packs 當 extraResources', () => {
    const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
    expect(yml).not.toMatch(/packs/)
  })
  it('src 內沒有任何程式讀取 resources/packs 或 import packs 模組', () => {
    for (const f of walk(join(root, 'src'))) {
      if (f.includes('__tests__')) continue
      const text = readFileSync(f, 'utf8')
      expect(text, f).not.toMatch(/resourcesPath[^\n]*packs|from ['"][^'"]*\/packs['"]/)
    }
  })
})