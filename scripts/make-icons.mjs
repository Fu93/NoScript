// 從品牌母稿(resources/brand/*.svg)產生全平台圖示,不放大點陣圖:
//   - Windows icon.ico:16/24/32/48 用逐尺寸調校過的 SVG(icon-<n>px.svg),20/40 取相鄰的調校稿,64–256 用母稿
//   - macOS build/icon.icns:icon-macos.svg(自帶留白與陰影,系統不會再遮罩)
//   - resources/icon.png、build/icon.png(1024,Linux / 通用)
//   - 匣圖示:tray-icon(.png/@2x,Linux 彩色)、trayTemplate(.png/@2x,macOS 黑色 + alpha Template)
// 品牌:筆刷 Z、深金色點(2026-10-20 使用者選定)。渲染用 Playwright 的 Chromium,透明背景。
// 用法:node scripts/make-icons.mjs(CHROMIUM_PATH 可指定現成的 chromium)
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const brand = (f) => readFileSync(`resources/brand/${f}`, 'utf8')
const MASTER = brand('icon.svg')
const TUNED = { 16: brand('icon-16px.svg'), 24: brand('icon-24px.svg'), 32: brand('icon-32px.svg'), 48: brand('icon-48px.svg') }
const MAC = brand('icon-macos.svg')
/** 某個像素尺寸該用哪一份稿:有調校稿用調校稿,20→24、40→48,其餘用母稿 */
const srcFor = (s) => TUNED[s] ?? (s === 20 ? TUNED[24] : s === 40 ? TUNED[48] : MASTER)
/** macOS Template:拿掉底板(rect),圖形一律黑色;系統依 alpha 自動上色(深/淺色選單列) */
const template = (svg) => svg.replace(/<rect\b[^>]*\/>/g, '').replace(/fill="#[0-9A-Fa-f]{3,8}"/g, 'fill="#000"')

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage()
async function png(svg, size) {
  const sized = svg.replace(/<svg\b([^>]*?)\swidth="[^"]*"\s+height="[^"]*"/, `<svg$1 width="${size}" height="${size}"`)
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`)
  return await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
}

mkdirSync('build', { recursive: true })

// ---- Windows .ico(PNG 內嵌;Electron nativeImage 文件建議的尺寸)----
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const icoPngs = []
for (const s of icoSizes) icoPngs.push(await png(srcFor(s), s))
const head = Buffer.alloc(6 + 16 * icoSizes.length)
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoSizes.length, 4)
let off = head.length
icoSizes.forEach((s, i) => {
  const o = 6 + i * 16
  head[o] = s === 256 ? 0 : s; head[o + 1] = s === 256 ? 0 : s
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6)
  head.writeUInt32LE(icoPngs[i].length, o + 8); head.writeUInt32LE(off, o + 12)
  off += icoPngs[i].length
})
writeFileSync('resources/icon.ico', Buffer.concat([head, ...icoPngs]))

// ---- macOS .icns ----
const macPx = {}
for (const s of [16, 32, 64, 128, 256, 512, 1024]) macPx[s] = await png(MAC, s)
const types = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]]
const els = types.map(([t, px]) => {
  const h = Buffer.alloc(8); h.write(t, 0, 'ascii'); h.writeUInt32BE(8 + macPx[px].length, 4)
  return Buffer.concat([h, macPx[px]])
})
const body = Buffer.concat(els)
const ih = Buffer.alloc(8); ih.write('icns', 0, 'ascii'); ih.writeUInt32BE(8 + body.length, 4)
writeFileSync('build/icon.icns', Buffer.concat([ih, body]))

// ---- Linux / 通用 PNG ----
writeFileSync('resources/icon.png', await png(MASTER, 1024))
writeFileSync('build/icon.png', await png(MASTER, 1024))

// ---- 匣圖示 ----
writeFileSync('resources/trayTemplate.svg', template(TUNED[16]))
writeFileSync('resources/trayTemplate.png', await png(template(TUNED[16]), 16))
writeFileSync('resources/trayTemplate@2x.png', await png(template(TUNED[32]), 32))
writeFileSync('resources/tray-icon.png', await png(TUNED[32], 32))
writeFileSync('resources/tray-icon@2x.png', await png(MASTER, 64))
await browser.close()
console.log('icons generated')
