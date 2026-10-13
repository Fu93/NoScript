/**
 * reap-e2e-tmp.mjs — 回收 e2e / 稽核在系統 temp 留下的隔離目錄。
 *
 * ## 這支存在的理由(量出來的,不是推論)
 *
 *   每次以 AI_TP_E2E=1 啟動(e2e 的每一條測試、七支 audit-*、一次
 *   `npx playwright test`)都會在 `%TEMP%` 建一個 `ai-teleprompter-e2e-<ts>`
 *   當作隔離的 userData,而**沒有任何機制刪掉它**。實測這台機器:
 *
 *     2026-09-28 → 2026-10-07,5971 個目錄、約 75 GB(中位數 8 MB/個)
 *
 *   它的成長率等於「這個專案被開發得多頻繁」,所以它只會長大。
 *   與第十二輪的關係是同一件事的兩面:那時錄影分片寫在**機器共用**的
 *   `%TEMP%\ai-teleprompter-recordings`,探針留下的 10 份殘檔讓下一次
 *   `audit:effects` 報了 2 筆 no-effect-probe。修法是「把 temp/videos 一起收進
 *   隔離根」(見 src/main/e2eIsolation.ts),而這支負責把那些根收回來。
 *
 * ## 刪什麼、不刪什麼(刪錯比不刪糟得多)
 *
 *   - **只認 `ai-teleprompter-e2e-` 開頭**:`ai-teleprompter-recordings`
 *     (未完成錄影)與 `ai-tp-*`(測試自己釘住的目錄)都**不在**範圍內 ——
 *     前者可能裝著使用者真正想救回的錄影,後者測試要跨啟動讀。
 *   - **只刪「夠舊」的**:目錄本身與**直屬子項**最新的 mtime 都超過門檻才刪。
 *     會看子項是因為目錄的 mtime 只在直屬成員增減時更新 —— 一個還在跑的實例
 *     可能在頂層很久沒動,但它的 IndexedDB / 日誌一直在寫。
 *     門檻的存在理由只有一個:**不能刪到別人正在跑的那一份**。
 *
 * ## 為什麼不在 App 裡刪(「自己的垃圾自己收」)
 *
 *   直覺上 index.ts 退出時刪掉自己那個目錄最乾淨,但有兩個實測層面的阻礙:
 *     1. Windows 上 `rmSync` 會被 Chromium 自己的 handle(Cache、IndexedDB、
 *        GPU 快取)擋住 —— `quit` 之後瀏覽器進程還沒完全放手,刪不乾淨,
 *        留下的半殘目錄還是要有人收。
 *     2. 「刪失敗」只能靜默吞掉,而這個專案對「靜默失敗」的容忍度是零。
 *   所以回收放在**跑測試之前**的 Node 端:沒有 handle 競爭、刪幾個就報幾個,
 *   而且它跟測試不搶磁碟(見 run-e2e.mjs 的呼叫點:在 spawn 之前)。
 */
import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** 隔離根的前綴。**必須與 src/main/e2eIsolation.ts 的 E2E_ROOT_PREFIX 相同** ——
 *  漂移的話症狀是「回收器一個都沒刪而沒有任何人發現」,所以有一條跨檔測試
 *  釘住這件事(見 __tests__/reap-e2e-tmp.test.mjs)。 */
export const E2E_ROOT_PREFIX = 'ai-teleprompter-e2e-'

/**
 * 預設門檻:2 小時。
 * 為什麼不是「幾分鐘」:一條 spec 可能要跑好幾分鐘,而**跑完的目錄留在原地是
 * 合法的中間狀態**(測試要讀自己的日誌)。寧可少刪一次,也不要刪掉一次正在跑的執行。
 * 為什麼不是「幾天」:`npm run test:e2e` 一次只回收上一次留下的那幾個,成本是毫秒級。
 */
export const DEFAULT_MAX_AGE_MS = 2 * 60 * 60 * 1000

/**
 * 純函式:從(`{name, freshestMs}`)清單裡挑出可以刪的目錄名。
 * 抽出來是為了讓「近似的名字不能被誤刪」這種規則可以被單元測試直接咬。
 */
export function selectStaleE2EDirs(entries, { now, maxAgeMs = DEFAULT_MAX_AGE_MS }) {
  return entries
    .filter((e) => typeof e?.name === 'string' && e.name.startsWith(E2E_ROOT_PREFIX))
    .filter((e) => Number.isFinite(e.freshestMs) && e.freshestMs > 0)
    .filter((e) => now - e.freshestMs >= maxAgeMs)
    .map((e) => e.name)
    .sort()
}

/** 目錄與其直屬子項中最新的 mtime。「這一份現在還在被寫嗎」的最小可靠訊號。 */
export function freshestMtimeMs(dir) {
  let newest = 0
  try {
    newest = statSync(dir).mtimeMs
  } catch {
    return 0
  }
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return newest
  }
  for (const e of entries) {
    try {
      const m = statSync(join(dir, e.name)).mtimeMs
      if (m > newest) newest = m
    } catch {
      /* 子項在列舉與 stat 之間消失:略過 */
    }
  }
  return newest
}

/** 目錄遞迴大小。刪之前量,因為刪完就量不到了 —— 而「回收了多少」是這支的輸出。 */
export function dirSizeBytes(dir) {
  let total = 0
  const walk = (p) => {
    let entries = []
    try {
      entries = readdirSync(p, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const q = join(p, e.name)
      if (e.isDirectory()) walk(q)
      else {
        try {
          total += statSync(q).size
        } catch {
          /* 同上 */
        }
      }
    }
  }
  walk(dir)
  return total
}

/**
 * 真的去回收。回傳的四組數字都是給人看的(報告與 console 各用一份):
 *   removed / keptFresh / keptForeign / bytes / failed
 *
 * `dryRun` 只盤點不刪 —— 量到 75 GB 那種規模時,先看再刪是唯一合理的順序。
 */
export function reapE2ETempDirs({ tempDir, now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS, dryRun = false }) {
  let names = []
  try {
    names = readdirSync(tempDir)
  } catch {
    return { removed: [], keptFresh: [], keptForeign: [], bytes: 0, failed: [], dryRun }
  }

  const candidates = names.filter((n) => n.startsWith(E2E_ROOT_PREFIX))
  const keptForeign = names.filter((n) => !n.startsWith(E2E_ROOT_PREFIX))
  const entries = candidates.map((name) => ({ name, freshestMs: freshestMtimeMs(join(tempDir, name)) }))
  const stale = new Set(selectStaleE2EDirs(entries, { now, maxAgeMs }))
  const keptFresh = candidates.filter((n) => !stale.has(n))

  const removed = []
  const failed = []
  let bytes = 0
  for (const name of [...stale].sort()) {
    const p = join(tempDir, name)
    const size = dirSizeBytes(p)
    if (dryRun) {
      removed.push(name)
      bytes += size
      continue
    }
    try {
      // maxRetries:剛退出的 Electron 可能還握著一兩個檔案一下子(EPERM/EBUSY),
      // 重試比「這次算了」有用 —— 而真的失敗會進 failed 並被印出來,不吞掉。
      rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      removed.push(name)
      bytes += size
    } catch (err) {
      failed.push({ name, error: String(err?.message || err) })
    }
  }
  return { removed, keptFresh, keptForeign, bytes, failed, dryRun }
}
