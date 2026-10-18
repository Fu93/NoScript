// 產生 / 檢查 THIRD-PARTY-NOTICES.md(離線)。
//   node scripts/gen-third-party-notices.mjs           寫入檔案
//   node scripts/gen-third-party-notices.mjs --check   只檢查授權白名單,有不允許的授權 → exit 1
import { writeFileSync } from 'fs'
import { collect, renderNotices, isAllowed } from './lib/third-party.mjs'

const root = process.cwd()
const list = collect(root)
if (process.argv.includes('--check')) {
  const bad = list.filter((p) => !isAllowed(p.license))
  for (const p of bad) console.log(`不在白名單: ${p.name}@${p.version} (${p.license})`)
  if (bad.length) process.exit(1)
  console.log(`第三方授權檢查通過(${list.length} 個套件)。`)
} else {
  writeFileSync(`${root}/THIRD-PARTY-NOTICES.md`, renderNotices(list))
  console.log(`已寫入 THIRD-PARTY-NOTICES.md(${list.length} 個套件)。`)
}