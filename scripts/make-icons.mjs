// 從向量重繪並產生全平台圖示(不放大點陣圖):
//   resources/icon.svg(母稿)→ 各尺寸 PNG → icon.ico(多尺寸)、build/icon.icns(16–1024)、resources/icon.png(1024)、
//   匣圖示 trayTemplate(.png/@2x,macOS 黑色+alpha Template)、tray-icon(.png/@2x,Linux 彩色)。
// 渲染用 Playwright 的 Chromium(devDependency 已有),透明背景。用法:node scripts/make-icons.mjs
// 圖形:app 側欄同一個品牌元素 —— 深色圓角方塊 + lucide「scroll-text」(ISC)。
import { chromium } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

const GLYPH = `<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>`
const BG = '#17171a'
const FG = '#f4f2ec'

/** pad:四周透明留白比例(macOS 的 .icns 不會被系統遮罩,需自帶 824/1024 的圓角方塊,見 docs/research)。 */
function appSvg(size, { pad, sw }) {
  const art = size * (1 - 2 * pad)
  const r = art * 0.2237 // Apple 圓角方塊近似比例
  const g = art * 0.56
  const gx = size / 2 - g / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<rect x="${size * pad}" y="${size * pad}" width="${art}" height="${art}" rx="${r}" fill="${BG}"/>
<g transform="translate(${gx} ${gx}) scale(${g / 24})" fill="none" stroke="${FG}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${GLYPH}</g></svg>`
}
function trayTemplateSvg(size) {
  const sw = size <= 20 ? 2.2 : 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${GLYPH}</svg>`
}

// CHROMIUM_PATH:本機 Playwright 瀏覽器版本與套件不一致時可指定現成的 chromium/headless-shell
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const page = await browser.newPage()
async function png(svg, size) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)
  return await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
}
const swFor = (s) => (s <= 32 ? 2.6 : s <= 64 ? 2.2 : 2)

mkdirSync('resources', { recursive: true })
mkdirSync('build', { recursive: true })
writeFileSync('resources/icon.svg', appSvg(1024, { pad: 0, sw: 2 }))
writeFileSync('resources/icon-mac.svg', appSvg(1024, { pad: 100 / 1024, sw: 2 }))
writeFileSync('resources/trayTemplate.svg', trayTemplateSvg(16))

// ---- Windows .ico:PNG 內嵌,16/20/24/32/40/48/64/128/256(Electron nativeImage 文件建議的尺寸)----
const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const icoPngs = []
for (const s of icoSizes) icoPngs.push(await png(appSvg(s, { pad: 0, sw: swFor(s) }), s))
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

// ---- macOS .icns:每個像素尺寸自向量渲染(留白版)----
const macPx = {}
for (const s of [16, 32, 64, 128, 256, 512, 1024]) macPx[s] = await png(appSvg(s, { pad: 100 / 1024, sw: swFor(s) }), s)
const types = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]]
const els = types.map(([t, px]) => {
  const h = Buffer.alloc(8); h.write(t, 0, 'ascii'); h.writeUInt32BE(8 + macPx[px].length, 4)
  return Buffer.concat([h, macPx[px]])
})
const body = Buffer.concat(els)
const ih = Buffer.alloc(8); ih.write('icns', 0, 'ascii'); ih.writeUInt32BE(8 + body.length, 4)
writeFileSync('build/icon.icns', Buffer.concat([ih, body]))

// ---- Linux / 通用 PNG(全出血)----
writeFileSync('resources/icon.png', await png(appSvg(1024, { pad: 0, sw: 2 }), 1024))
// build/icon.png:electron-builder 對 Linux 的來源
writeFileSync('build/icon.png', await png(appSvg(1024, { pad: 0, sw: 2 }), 1024))

// ---- 匣圖示 ----
writeFileSync('resources/trayTemplate.png', await png(trayTemplateSvg(16), 16))
writeFileSync('resources/trayTemplate@2x.png', await png(trayTemplateSvg(32), 32))
writeFileSync('resources/tray-icon.png', await png(appSvg(32, { pad: 0, sw: swFor(32) }), 32))
writeFileSync('resources/tray-icon@2x.png', await png(appSvg(64, { pad: 0, sw: swFor(64) }), 64))
await browser.close()
console.log('icons generated')