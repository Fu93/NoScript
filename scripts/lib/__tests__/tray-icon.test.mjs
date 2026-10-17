/**
 * tray-icon.test.mjs — 系統匣「錄音中」圖示的產生器。
 *
 * ## 為什麼要驗「磁碟上的檔案等於產生器輸出」
 *
 * 這是這一組的核心。資產是**產生出來的**,而產生出來的東西最典型的失效是
 * 「改了產生器卻忘了重新產生」或「有人手改了一下 PNG」—— 兩種情況下程式碼
 * 都還是對的、測試也都還是綠的,只有匣圖示變成舊的或壞的。把磁碟上的 bytes
 * 直接與產生器輸出比對,這種漂移就一定會紅。
 *
 * ## 為什麼要自己解 PNG
 *
 * 驗「是不是有效 PNG」還不夠:一個 16×16 全透明的合法 PNG 也會過所有結構檢查,
 * 而它的症狀(匣裡什麼都沒有)與檔名打錯一模一樣。所以這裡解開 IDAT 直接看
 * 像素:中心必須是 on-air 紅、邊緣必須有反鋸齒、四角必須全透明。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import {
  RECORDING_ICON_FILES,
  RECORDING_ICON_SIZES,
  TALLY_FILL,
  TALLY_RING,
  encodePng,
  recordingDotPng
} from '../tray-icon.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const RESOURCES = join(ROOT, 'resources')

/** 把 PNG 拆成 chunk,回傳 [{type, data}] —— 足夠驗結構,不需要完整解碼器。 */
function chunks(bytes) {
  const out = []
  let at = 8
  while (at < bytes.length) {
    const len = bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    out.push({ type, data: bytes.subarray(at + 8, at + 8 + len) })
    at += 12 + len
  }
  return out
}

/** 解出 RGBA 像素(只支援我們自己產的:8-bit RGBA、filter 0、非交錯)。 */
function decode(bytes) {
  const ihdr = chunks(bytes).find((c) => c.type === 'IHDR')
  const width = ihdr.data.readUInt32BE(0)
  const height = ihdr.data.readUInt32BE(4)
  const idat = chunks(bytes)
    .filter((c) => c.type === 'IDAT')
    .map((c) => c.data)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const px = (x, y) => {
    const o = y * (stride + 1) + 1 + x * 4
    return [raw[o], raw[o + 1], raw[o + 2], raw[o + 3]]
  }
  return { width, height, px }
}

describe('PNG 編碼(自己寫的那一小塊)', () => {
  it('簽章、IHDR、IDAT、IEND 都在,而且是 8-bit RGBA', () => {
    const bytes = recordingDotPng(16)
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    const types = chunks(bytes).map((c) => c.type)
    expect(types[0]).toBe('IHDR')
    expect(types).toContain('IDAT')
    expect(types[types.length - 1]).toBe('IEND')
    const ihdr = chunks(bytes)[0].data
    expect(ihdr[8], 'bit depth 要是 8').toBe(8)
    expect(ihdr[9], 'color type 要是 6(RGBA)').toBe(6)
    expect(ihdr[12], '不得交錯').toBe(0)
  })

  it('尺寸就是要求的尺寸(2× 版本是兩倍)', () => {
    expect(decode(recordingDotPng(16)).width).toBe(16)
    expect(decode(recordingDotPng(32)).width).toBe(32)
  })

  it('畫出來的內容:中心是 on-air 紅、有描邊與反鋸齒、四角全透明', () => {
    const size = 32
    const { px } = decode(recordingDotPng(size))

    expect(px(size / 2, size / 2).slice(0, 3), '圓心必須是 tally-500').toEqual(TALLY_FILL)
    // 描邊:往左走到接近邊緣時色值要退到 tally-600(深一階),否則在亮色工作列上糊掉
    const edge = px(1, size / 2)
    expect(edge[3], '接近邊緣要是幾乎不透明的').toBeGreaterThan(200)
    expect(edge.slice(0, 3), '最外圈必須是較深的紅').toEqual(TALLY_RING)

    // 反鋸齒:圓周上一定存在半透明的像素(16 個樣本的覆蓋率)。
    //
    // 刻意**掃整張圖**而不是某一列:這個圓的半徑是 size/2-1,所以最上/最下一列
    // 完全落在圓外(全透明),只掃那一列會得到「沒有反鋸齒」的假紅 —— 第一次寫
    // 這條就是這樣寫錯的。
    let partial = 0
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const a = px(x, y)[3]
        if (a > 0 && a < 255) partial += 1
      }
    }
    expect(partial, '沒有任何半透明像素 —— 邊緣會是一圈階梯').toBeGreaterThan(8)

    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1]
    ]) {
      expect(px(x, y)[3], `角落 (${x},${y}) 必須全透明,否則匣圖示會是一個方塊`).toBe(0)
    }
  })

  it('空畫布也是合法 PNG(encodePng 本身不會亂吐)', () => {
    const bytes = encodePng(2, 2, Buffer.alloc(2 * 2 * 4))
    const { px } = decode(bytes)
    expect(px(0, 0)).toEqual([0, 0, 0, 0])
  })
})

describe('磁碟上的資產不得與產生器漂移', () => {
  const cases = [
    { file: RECORDING_ICON_FILES.base, size: RECORDING_ICON_SIZES[0] },
    { file: RECORDING_ICON_FILES.retina, size: RECORDING_ICON_SIZES[1] }
  ]

  for (const { file, size } of cases) {
    it(`resources/${file} 就是 recordingDotPng(${size}) 的輸出`, () => {
      const path = join(RESOURCES, file)
      expect(existsSync(path), `${file} 不存在 —— 執行 npm run make-tray-icons`).toBe(true)
      expect(
        readFileSync(path).equals(recordingDotPng(size)),
        '磁碟上的檔案與產生器不一致:改了產生器要重跑 npm run make-tray-icons,手改資產也不行'
      ).toBe(true)
    })
  }
})
