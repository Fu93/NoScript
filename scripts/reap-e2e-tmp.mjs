/**
 * reap-e2e-tmp.mjs — 清掉 e2e 隔離目錄的指令入口。
 *
 * 用法:
 *   npm run reap:e2e-tmp                  # 回收 2 小時前的(預設,安全)
 *   npm run reap:e2e-tmp -- --dry-run     # 只盤點,告訴你大概能回收多少
 *   npm run reap:e2e-tmp -- --older-than-min 15
 *
 * 為什麼預設是「2 小時前」而不是「全部」:唯一不能碰的是**別人正在跑的那一份**,
 * 而它在磁碟上的特徵就是「剛剛還在寫」。時間門檻是唯一不需要鎖檔就能做到這件事
 * 的條件。理由與「為什麼不在 App 退出時刪」都寫在 lib/reap-e2e-tmp.mjs 檔頭。
 */
import { tmpdir } from 'node:os'
import { DEFAULT_MAX_AGE_MS, reapE2ETempDirs } from './lib/reap-e2e-tmp.mjs'

const argv = process.argv.slice(2)
const dryRun = argv.includes('--dry-run')
const olderIdx = argv.indexOf('--older-than-min')
const olderMin = olderIdx >= 0 ? Number(argv[olderIdx + 1]) : NaN

if (olderIdx >= 0 && (!Number.isFinite(olderMin) || olderMin < 1)) {
  // < 1 分鐘沒有正當用途,而它會拆掉這支腳本唯一的安全條件:時間門檻是
  // 「不需要鎖檔就能辨識正在跑的實例」的全部依據,門檻歸零等於所有隔離根
  // (包括別人正在跑的那一份)都成為候選。
  console.error('--older-than-min 需要一個 ≥1 的數字(分鐘)')
  process.exit(2)
}
const maxAgeMs = Number.isFinite(olderMin) ? olderMin * 60_000 : DEFAULT_MAX_AGE_MS

const tempDir = tmpdir()
console.log(`回收 ${tempDir} 之下的 e2e 隔離目錄(門檻 ${Math.round(maxAgeMs / 60_000)} 分鐘)${dryRun ? ' [dry-run]' : ''}…`)

const r = reapE2ETempDirs({ tempDir, maxAgeMs, dryRun })
const mb = (n) => (n / 1048576).toFixed(1)

console.log(
  `${dryRun ? '可回收' : '已回收'} ${r.removed.length} 個目錄、${mb(r.bytes)} MB` +
    `(保留:還在用 ${r.keptFresh.length} 個;非隔離目錄 ${r.keptForeign.length} 個一律不碰)`
)
if (r.failed.length) {
  // 刪不掉不是「算了」:它會留在原地變成下一次的輸入,所以必須看得到。
  console.log(`⚠️  ${r.failed.length} 個刪不掉(檔案被握著?)`)
  for (const f of r.failed.slice(0, 5)) console.log(`   - ${f.name}:${f.error}`)
}
