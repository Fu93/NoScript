/**
 * make-tray-icons.mjs — 把系統匣的「錄音中」圖示寫進 resources/(離線,無相依)。
 *
 * 為什麼資產要由程式產生(而不是放一張美術檔):理由寫在 lib/tray-icon.mjs 的檔頭。
 * 這裡只負責寫檔與**驗證寫出來的東西是有效的 PNG**。
 *
 * 為什麼要驗:產生器自己寫 PNG 編碼,寫錯的症狀是「匣圖示變成空白或方塊」——
 * 而那是執行期才會看到的。產生時就先驗簽章與 IHDR,讓錯誤停在產生這一步。
 *
 * 執行:npm run make-tray-icons
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RECORDING_ICON_FILES, RECORDING_ICON_SIZES, recordingDotPng } from './lib/tray-icon.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RESOURCES = join(HERE, '..', 'resources')

/** 最小可用的 PNG 檢查:簽章 + IHDR 的寬高必須等於我們要的。 */
function assertValidPng(bytes, size, label) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (!bytes.subarray(0, 8).equals(sig)) throw new Error(`${label}:不是 PNG(簽章不符)`)
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const colorType = bytes[25]
  if (width !== size || height !== size) {
    throw new Error(`${label}:尺寸不對(檔案裡是 ${width}×${height},預期 ${size}×${size})`)
  }
  if (colorType !== 6) throw new Error(`${label}:色型不是 RGBA(colorType=${colorType})`)
  if (bytes.length < 100) throw new Error(`${label}:檔案太小(${bytes.length} bytes)`)
}

mkdirSync(RESOURCES, { recursive: true })

const targets = [
  { file: RECORDING_ICON_FILES.base, size: RECORDING_ICON_SIZES[0] },
  { file: RECORDING_ICON_FILES.retina, size: RECORDING_ICON_SIZES[1] }
]

for (const { file, size } of targets) {
  const bytes = recordingDotPng(size)
  assertValidPng(bytes, size, file)
  const out = join(RESOURCES, file)
  writeFileSync(out, bytes)
  console.log(`寫入 ${out}(${size}×${size},${bytes.length} bytes)`)
}
