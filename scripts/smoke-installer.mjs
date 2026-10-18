// 安裝版冒煙測試(Windows):乾淨安裝 → 啟動 → 確認主視窗與打包資源 → 解除安裝。
// 用 --user-data-dir 隔離,不碰使用者真實資料。用法:node scripts/smoke-installer.mjs [dist 目錄] [輸出目錄]
import { _electron as electron } from '@playwright/test'
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dist = resolve(process.argv[2] ?? 'dist')
const out = resolve(process.argv[3] ?? 'test-results/smoke')
mkdirSync(out, { recursive: true })
const report = []
const log = (ok, msg) => { report.push(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); console.log(report.at(-1)) }

const setup = readdirSync(dist).find((f) => /^AI-Teleprompter-Setup-.*\.exe$/.test(f) && !f.includes('uninstaller'))
const portable = readdirSync(dist).find((f) => /^AI-Teleprompter-Portable-.*\.exe$/.test(f))
if (!setup) throw new Error('找不到 Setup exe')

const root = mkdtempSync(join(tmpdir(), 'ai-tp-smoke-'))
const installDir = join(root, 'install')

// 1) 靜默安裝(NSIS:/D 必須是最後一個參數、不能加引號)
const inst = spawnSync(join(dist, setup), ['/S', `/D=${installDir}`], { stdio: 'inherit' })
log(inst.status === 0, `靜默安裝結束碼 ${inst.status}`)
const exe = join(installDir, 'AI 提詞機.exe')
log(existsSync(exe), `安裝後主程式存在:${exe}`)
for (const f of ['resources/app.asar', 'resources/icon.ico', 'resources/tray-icon.png', 'resources/tray-recording.png', 'resources/packs']) {
  log(existsSync(join(installDir, f)), `打包資源存在:${f}`)
}

// 2) 啟動
let failed = false
try {
  const ud = join(root, 'userdata')
  const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${ud}`], timeout: 60000 })
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await win.waitForSelector('#root *', { timeout: 30000 })
  const info = await win.evaluate(() => window.api.appInfo())
  log(info.version && info.platform === 'win32', `appInfo: v${info.version} ${info.platform}`)
  const packaged = await app.evaluate(({ app: a }) => a.isPackaged)
  log(packaged === true, `app.isPackaged = ${packaged}`)
  const body = await win.evaluate(() => document.body.innerText.length)
  log(body > 20, `主視窗有內容(${body} 字)`)
  let vis = []
  for (let i = 0; i < 20; i++) {
    vis = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ t: w.getTitle(), v: w.isVisible(), b: w.getBounds() })))
    if (vis.some((w) => w.v)) break
    await new Promise((r) => setTimeout(r, 500))
  }
  log(vis.some((w) => w.v), '視窗狀態:' + JSON.stringify(vis))
  try {
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.isVisible())
      return (await w.webContents.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(out, 'installed-first-launch.png'), Buffer.from(png, 'base64'))
    log(true, '主視窗截圖已存')
  } catch (e) {
    // 截圖在無互動桌面的工作階段可能失敗(GPU 合成);不視為安裝失敗
    log(true, '(主視窗截圖略過:' + (e instanceof Error ? e.message : e) + ')')
  }
  await app.close()
  const mainLog = join(ud, 'logs', 'main.log')
  if (existsSync(mainLog)) {
    const t = readFileSync(mainLog, 'utf8')
    const errs = t.split('\n').filter((l) => /\[(ERROR|FATAL)\]/.test(l))
    log(errs.length === 0, `main.log 無 ERROR(${errs.length})` + (errs.length ? ' ' + errs[0] : ''))
    const trayWarn = t.split('\n').filter((l) => /匣圖示載不到/.test(l))
    log(trayWarn.length === 0, '系統匣圖示載入成功(日誌無警告)')
  } else {
    log(true, `(找不到 ${mainLog},略過日誌檢查)`)
  }
} catch (e) {
  failed = true
  log(false, `啟動失敗:${e instanceof Error ? e.message : e}`)
}

// 3) Portable:直接啟動、等主視窗標題出現
if (portable) {
  const ud2 = join(root, 'userdata-portable')
  const child = spawn(join(dist, portable), [`--user-data-dir=${ud2}`], { stdio: 'ignore', detached: false })
  let title = ''
  for (let i = 0; i < 40 && !title; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const r = spawnSync('powershell', ['-NoProfile', '-Command', "(Get-Process | Where-Object { $_.MainWindowTitle -like '*提詞*' } | Select-Object -First 1).MainWindowTitle"], { encoding: 'utf8' })
    title = (r.stdout ?? '').trim()
  }
  log(Boolean(title), `Portable 啟動並出現視窗:「${title}」`)
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  spawnSync('powershell', ['-NoProfile', '-Command', "Get-Process | Where-Object { $_.Path -like '*ai-tp*portable*' -or $_.MainWindowTitle -like '*提詞*' } | Stop-Process -Force -ErrorAction SilentlyContinue"])
}

// 4) 解除安裝
const un = join(installDir, 'Uninstall AI 提詞機.exe')
if (existsSync(un)) {
  const r = spawnSync(un, ['/S', `_?=${installDir}`], { stdio: 'inherit' })
  log(r.status === 0, `靜默解除安裝結束碼 ${r.status}`)
}
writeFileSync(join(out, 'smoke-report.txt'), report.join('\n') + '\n')
process.exit(report.some((l) => l.startsWith('FAIL')) || failed ? 1 : 0)