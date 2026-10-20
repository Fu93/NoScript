import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

/**
 * 圖示資產契約。規格來源見 docs/research/polish-best-practices.md:
 *  - electron-builder:macOS 來源 ≥512(建議 1024);.icns 含 16–1024 全尺寸
 *  - Electron NativeImage:Windows .ico 建議 16/20/24/32/40/48/64/256
 *  - Electron Tray:macOS 用 xxxTemplate.png(16)+ xxxTemplate@2x.png(32)
 * 資產由 scripts/make-icons.mjs 自向量產生;這裡確保「尺寸齊全、不是放大品」。
 */
const root = join(__dirname, '..', '..', '..')
const buf = (p: string): Buffer => readFileSync(join(root, p))
const PNG_SIG = '89504e470d0a1a0a'
function pngInfo(b: Buffer): { w: number; h: number; colorType: number } {
  expect(b.subarray(0, 8).toString('hex')).toBe(PNG_SIG)
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] }
}

describe('icon.ico', () => {
  const b = buf('resources/icon.ico')
  const n = b.readUInt16LE(4)
  const entries = Array.from({ length: n }, (_, i) => {
    const o = 6 + i * 16
    const w = b[o] === 0 ? 256 : b[o]
    const size = b.readUInt32LE(o + 8)
    const off = b.readUInt32LE(o + 12)
    return { w, data: b.subarray(off, off + size) }
  })
  it('含 16/20/24/32/40/48/64/128/256 全部尺寸', () => {
    expect(entries.map((e) => e.w).sort((a, c) => a - c)).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256])
  })
  it('每個尺寸都是該尺寸的真實 PNG(不是同一張縮放)', () => {
    for (const e of entries) {
      const i = pngInfo(Buffer.from(e.data))
      expect([i.w, i.h]).toEqual([e.w, e.w])
    }
    const uniq = new Set(entries.map((e) => e.data.toString('hex')))
    expect(uniq.size).toBe(entries.length)
  })
})

describe('icon.icns', () => {
  const b = buf('build/icon.icns')
  it('檔頭與總長度正確', () => {
    expect(b.subarray(0, 4).toString('ascii')).toBe('icns')
    expect(b.readUInt32BE(4)).toBe(b.length)
  })
  const els: Record<string, number> = {}
  for (let o = 8; o < b.length; ) {
    const t = b.subarray(o, o + 4).toString('ascii')
    const len = b.readUInt32BE(o + 4)
    els[t] = pngInfo(Buffer.from(b.subarray(o + 8, o + len))).w
    o += len
  }
  it('含 16–1024 與 @2x 的全部元素,且像素尺寸正確', () => {
    expect(els).toMatchObject({
      icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
      ic11: 32, ic12: 64, ic13: 256, ic14: 512
    })
  })
})

describe('PNG 與匣圖示', () => {
  it('icon.png 為 1024×1024 RGBA(electron-builder 建議來源)', () => {
    for (const p of ['resources/icon.png', 'build/icon.png']) {
      expect(pngInfo(buf(p))).toMatchObject({ w: 1024, h: 1024, colorType: 6 })
    }
  })
  it('macOS Template:16 與 @2x 32,RGBA,檔名以 Template 結尾', () => {
    expect(pngInfo(buf('resources/trayTemplate.png'))).toMatchObject({ w: 16, h: 16, colorType: 6 })
    expect(pngInfo(buf('resources/trayTemplate@2x.png'))).toMatchObject({ w: 32, h: 32, colorType: 6 })
  })
  it('Linux 匣圖示 32 與 @2x 64', () => {
    expect(pngInfo(buf('resources/tray-icon.png'))).toMatchObject({ w: 32, h: 32 })
    expect(pngInfo(buf('resources/tray-icon@2x.png'))).toMatchObject({ w: 64, h: 64 })
  })
  it('品牌母稿 SVG 存在(可重新產生):筆刷 Z 深金色', () => {
    for (const p of ['resources/brand/icon.svg', 'resources/brand/icon-16px.svg', 'resources/brand/icon-24px.svg', 'resources/brand/icon-32px.svg', 'resources/brand/icon-48px.svg', 'resources/brand/icon-macos.svg', 'resources/trayTemplate.svg']) {
      expect(buf(p).toString('utf8')).toContain('<svg')
    }
    expect(buf('resources/brand/icon.svg').toString('utf8')).toContain('brush-Z')
  })
  it('舊圖示(lucide scroll-text 母稿)已移除,產生器不再引用', () => {
    const gen = buf('scripts/make-icons.mjs').toString('utf8')
    expect(gen).not.toContain('scroll-text')
    expect(gen).toContain('resources/brand/')
    expect(() => buf('resources/icon-mac.svg')).toThrow()
  })
  it('renderer 用的品牌圖檔存在', () => {
    for (const p of ['src/renderer/src/assets/brand/app-icon.svg', 'src/renderer/src/assets/brand/wordmark-primary.png', 'src/renderer/src/assets/brand/wordmark-reverse.png']) {
      expect(buf(p).length).toBeGreaterThan(1000)
    }
  })
})