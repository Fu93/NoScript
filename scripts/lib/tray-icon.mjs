/**
 * tray-icon.mjs — 系統匣「錄音中」圖示的**產生器**(純函式,輸出 PNG bytes)。
 *
 * ## 為什麼是畫出來的,而不是一張美術檔案
 *
 *   1. 這個 App 沒有任何圖形資產管線(唯一的美術檔是 resources/icon.ico,那是安裝
 *      程式的圖示,由設計端提供)。要第二組「錄音中」的圖示,就得有人再開一次繪圖
 *      軟體 —— 而那個步驟在 CI 與別人的機器上都不可重現。
 *   2. 這個圖示的內容**不是插畫**:它是一個實心圓,顏色取自設計系統唯一的彩色。
 *      畫得出來就不需要美術檔,而且「產生它的程式」本身可以被測試(見
 *      __tests__/tray-icon.test.mjs 的「磁碟上的檔案必須等於產生器輸出」)。
 *   3. 它是**訊號**,不是裝飾 —— `styles/global.css` 的檔頭寫著「全系統唯一的彩色是
 *      on-air(tally 紅),而且只出現在……」。匣圖示上的錄音指示正是那個顏色的用途;
 *      用同一份色票(#e4291f / #c01f16)才不會出現「第二種紅」。
 *
 * ## 為什麼自己寫 PNG 編碼
 *
 *   產生器要能在 CI、在沒有 node_modules 的環境、在離線機器上跑。PNG 的最小可用
 *   子集(8-bit RGBA、非交錯、單一 IDAT)用 zlib 就能寫完,不需要依賴。
 *
 * ## 為什麼是圓形、而且不是疊在 App 圖示上
 *
 *   疊圖需要把 16×16 的既有圖示解碼、合成、再編碼 —— 那會讓這個檔案依賴 icon.ico
 *   的內部結構(它是單一 256×256 frame,見 tray.ts)。而「整顆換成紅色圓點」在
 *   Windows 上本來就是錄影中/開麥的通用語言,也比任何疊圖在小尺寸下都清楚。
 *   代價是錄音期間看不出這是哪個 App —— 因此 tooltip 必須說出來(由 tray.ts 負責)。
 */

import { deflateSync } from 'node:zlib'

/** 設計系統的配對色票(on-air)。與 global.css 的 --color-tally-* 同值。 */
export const TALLY_FILL = [0xe4, 0x29, 0x1f]
export const TALLY_RING = [0xc0, 0x1f, 0x16]

/** 產出的兩個檔案。`@2x` 是 Electron 的 nativeImage 慣例(見 tray.ts 的說明)。 */
export const RECORDING_ICON_FILES = {
  base: 'tray-recording.png',
  retina: 'tray-recording@2x.png'
}

/** PNG signature(固定 8 bytes)。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/**
 * 8-bit RGBA 的 PNG(非交錯,單一 IDAT)。
 * @param {number} width
 * @param {number} height
 * @param {Buffer} rgba width*height*4 bytes
 */
export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: truecolour with alpha
  ihdr[10] = 0 // deflate
  ihdr[11] = 0 // adaptive filtering
  ihdr[12] = 0 // no interlace
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  // 這裡刻意用同步的 deflateSync:產生器是離線的一次性工具,不需要串流。
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/**
 * 畫出錄音指示的那顆圓點。
 *
 * 幾何(都以像素為單位,size 是正方形邊長):
 *   - 半徑 R = size/2 - 1:四周留 1px 透明邊。不留的話圓形會**貼齊視窗邊緣**,
 *     而在 Windows 的匣上那看起來像被裁掉一角(匣圖示有它自己的內距)。
 *   - 描邊寬 = max(1, size/16):16px 時 1px、32px 時 2px。深一階的紅讓圓點在
 *     亮色工作列上仍有邊界(純紅貼亮底會糊成一團)。
 *   - 每個像素取 4×4 個樣本(超取樣)算覆蓋率:16px 的圓沒有反鋸齒的話,
 *     邊緣會是一圈階梯,而匣圖示是最常被盯著看的小圖之一。
 *
 * @param {number} size 邊長(像素)
 * @returns {Buffer} PNG bytes
 */
export function recordingDotPng(size) {
  const SS = 4 // 每軸取樣數
  const R = size / 2 - 1
  const ringWidth = Math.max(1, size / 16)
  const rgba = Buffer.alloc(size * size * 4)

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let inside = 0
      let rSum = 0
      let gSum = 0
      let bSum = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS
          const y = py + (sy + 0.5) / SS
          const d = Math.hypot(x - size / 2, y - size / 2)
          if (d > R) continue
          inside += 1
          const c = R - d <= ringWidth ? TALLY_RING : TALLY_FILL
          rSum += c[0]
          gSum += c[1]
          bSum += c[2]
        }
      }
      const o = (py * size + px) * 4
      if (inside === 0) continue // 全透明(alpha 0,顏色不重要)
      rgba[o] = Math.round(rSum / inside)
      rgba[o + 1] = Math.round(gSum / inside)
      rgba[o + 2] = Math.round(bSum / inside)
      rgba[o + 3] = Math.round((inside / (SS * SS)) * 255)
    }
  }
  return encodePng(size, size, rgba)
}

/** 1× 與 2× 的尺寸。@2x 給 200% 縮放的機器 —— 只給 16px 的話它會被放大成糊的。 */
export const RECORDING_ICON_SIZES = [16, 32]
