// 掃描 git 追蹤的檔案是否含金鑰 / token / 個人路徑。只印「檔案:行號:類型」,不印值。
// 用法:node scripts/scan-secrets.mjs      有命中 → exit 1
import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import { scanText, shouldScan } from './lib/scan-secrets.mjs'

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\0')
  .filter(Boolean)
  .filter(shouldScan)

let found = 0
for (const f of files) {
  let text
  try {
    text = readFileSync(f, 'utf8')
  } catch {
    continue
  }
  for (const h of scanText(text)) {
    console.log(`${f}:${h.line}: ${h.type}`)
    found++
  }
}
if (found) {
  console.error(`\n發現 ${found} 處疑似機敏資訊(上列只顯示位置與類型)。`)
  process.exit(1)
}
console.log(`機敏掃描通過(${files.length} 個檔案)。`)