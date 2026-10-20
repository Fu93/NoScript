// 啟動「已解開的打包版」做冒煙(給 CI 的 macOS job 用;Windows 版安裝冒煙見 smoke-installer.mjs)。
// 用法:node scripts/smoke-unpacked.mjs <可執行檔路徑>
// 只驗:能啟動、isPackaged、platform、有可見視窗、main.log 無 ERROR。**不碰**麥克風/相機/螢幕錄製(CI 上無法回答 TCC 對話框)。
import { _electron as electron } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

const exe = process.argv[2]
if (!exe || !existsSync(exe)) { console.error('FAIL  找不到可執行檔:' + exe); process.exit(2) }
const ud = mkdtempSync(join(tmpdir(), 'ai-tp-smoke-'))
let bad = false
const log = (ok, m) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + m); if (!ok) bad = true }
try {
  const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${ud}`], timeout: 90000 })
  const win = await app.firstWindow()
  await win.waitForSelector('#root *', { timeout: 60000 })
  const info = await win.evaluate(() => window.api.appInfo())
  log(info.platform === process.platform, `platform=${info.platform} v${info.version}`)
  log((await app.evaluate(({ app: a }) => a.isPackaged)) === true, 'isPackaged')
  let vis = false
  for (let i = 0; i < 30 && !vis; i++) {
    vis = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()))
    if (!vis) await new Promise((r) => setTimeout(r, 500))
  }
  log(vis, '有可見視窗')
  await app.close()
  const mainLog = join(ud, 'logs', 'main.log')
  if (existsSync(mainLog)) {
    const errs = readFileSync(mainLog, 'utf8').split('\n').filter((l) => /\[(ERROR|FATAL)\]/.test(l))
    log(errs.length === 0, `main.log ERROR 數 ${errs.length}` + (errs[0] ? ' ' + errs[0] : ''))
  }
} catch (e) {
  log(false, '啟動失敗:' + (e instanceof Error ? e.message : e))
}
process.exit(bad ? 1 : 0)