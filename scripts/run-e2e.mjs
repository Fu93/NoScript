/**
 * run-e2e.mjs — 依 e2e/manifest.mjs 跑 e2e。
 *
 * 為什麼需要這支而不是讓 package.json 直接列出檔名:
 *   探索時發現「e2e 要跑哪些」有三份互相獨立的定義(package.json 的
 *   test:e2e、test:all、release-gate 的 STEPS),而本地閘門比 CI 多擋一支。
 *   把清單集中到 e2e/manifest.mjs 之後,**所有執行者都必須從那裡讀** ——
 *   否則只是把一份漂移換成另一份。
 *
 * 用法:
 *   node scripts/run-e2e.mjs            # blocking 套件(擋 merge)
 *   node scripts/run-e2e.mjs advisory   # 非阻塞套件(仍然產生報告)
 *   node scripts/run-e2e.mjs all        # 兩份都跑
 *
 * ── 為什麼 advisory 也要跑,而且一定留下報告 ──
 *   它們是時序敏感的,擋 merge 只會讓人開始忽略紅燈。但「跑了但紅」與
 *   「沒跑」必須在報告上可分辨 —— 所以這支不管跑哪一組都用 JSON reporter
 *   把報告寫進 test-results/,讓 CI 一定上傳得到。
 *   用 PLAYWRIGHT_JSON_OUTPUT_NAME 而非 --output:那是 Playwright 對
 *   JSON reporter 的正式介面(release-gate.mjs 已經在用同一招)。
 *
 * ── 跑之前先回收上一次留下的隔離目錄 ──
 *   每一次啟動(AI_TP_E2E=1)都會在 %TEMP% 留下一個隔離 userData,而沒有任何人
 *   刪它:實測 5971 個目錄、約 75 GB(見 lib/reap-e2e-tmp.mjs 檔頭)。
 *   回收點刻意選在 spawn **之前**:刪幾 GB 會跟時序敏感的測試搶磁碟,而這個
 *   套件對負載造成的 flake 已經吃過很多次虧。回收失敗不擋測試(只是留著垃圾),
 *   但失敗一定印得出來。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { blockingArgs, advisoryArgs } from '../e2e/manifest.mjs'
import { DEFAULT_MAX_AGE_MS, reapE2ETempDirs } from './lib/reap-e2e-tmp.mjs'

const isWin = process.platform === 'win32'
const npx = isWin ? 'npx.cmd' : 'npx'
const ROOT = process.cwd()

function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(npx, args, { cwd: ROOT, stdio: 'inherit', shell: isWin, env: { ...process.env, ...env } })
    child.on('close', (code) => resolve(code ?? 1))
    child.on('error', () => resolve(1))
  })
}

export async function runGroup(g, files, jsonOut, runCommand = run) {
  console.log(`\n▶ e2e ${g}(${files.length} 支)\n`)
  if (files.length === 0) {
    if (g === 'blocking') {
      console.error('blocking 清單是空的；未執行任何端對端測試，不能判定通過。')
      return 1
    }
    // Playwright 沒有檔案參數時會發現並重跑全部 spec；空 advisory 必須明確跳過。
    writeFileSync(jsonOut, JSON.stringify({ group: g, status: 'no-specs', specs: [] }, null, 2) + '\n')
    console.log(`e2e ${g} 沒有登記的測試；未啟動 Playwright。報告:${jsonOut}`)
    return 0
  }
  const code = await runCommand(['playwright', 'test', ...files, '--reporter=list,json'], {
    PLAYWRIGHT_JSON_OUTPUT_NAME: jsonOut
  })
  if (g === 'advisory' && code !== 0) {
    // 明確說出「這是刻意的」:CI 畫面上看到 advisory 紅燈的人需要知道
    // 那是分類出來的結果,不是漏掉的綠燈。
    console.log(`\n⚠️  advisory 套件有失敗(不擋 merge,這是它的用途)。報告:${jsonOut}`)
  }
  return code
}

async function main() {
  const mode = process.argv[2] ?? 'blocking'
  if (!['blocking', 'advisory', 'all'].includes(mode)) {
    console.error(`未知的模式:${mode}(可用:blocking / advisory / all)`)
    process.exit(2)
  }
  const groups = mode === 'all' ? ['blocking', 'advisory'] : [mode]
  mkdirSync(join(ROOT, 'test-results'), { recursive: true })

  // 回收上一次留下的隔離目錄(門檻 2 小時:不動別人正在跑的那一份)
  try {
    const r = reapE2ETempDirs({ tempDir: tmpdir(), maxAgeMs: DEFAULT_MAX_AGE_MS })
    if (r.removed.length > 0) {
      console.log(`\n🧹 回收 ${r.removed.length} 個上一次的 e2e 隔離目錄(${(r.bytes / 1048576).toFixed(1)} MB)`)
    }
    if (r.failed.length > 0) console.log(`⚠️  ${r.failed.length} 個目錄刪不掉,留在 ${tmpdir()}`)
  } catch (err) {
    // 回收失敗不該擋測試,但也不能靜默 —— 沒有這行,「垃圾一直長」就沒有痕跡
    console.log(`\n⚠️  回收 e2e 隔離目錄失敗:${String(err?.message || err)}`)
  }

  let blockingFailed = false
  for (const g of groups) {
    const files = g === 'blocking' ? blockingArgs() : advisoryArgs()
    const jsonOut = join(ROOT, 'test-results', `e2e-${g}.json`)
    const code = await runGroup(g, files, jsonOut)
    if (g === 'blocking' && code !== 0) blockingFailed = true
  }
  // exitCode 而非 process.exit:失敗清單接在管線(CI 日誌、| tee)後面,exit 會截斷緩衝
  process.exitCode = blockingFailed ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
