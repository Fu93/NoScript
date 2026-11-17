/**
 * diagnosticsExport.ts — 蒐集診斷包的原料（這裡才碰 electron 與檔案系統）。內容組成與遮蔽規則在
 * diagnosticsBundle.ts（純函式、有測試）。
 */
import { app, screen } from 'electron'
import { arch, cpus, homedir, release, totalmem, freemem, type } from 'os'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import type { AppSettings } from '@shared/types'
import { formatDiagnosticsReport } from '@shared/observability'
import { buildDiagnosticsReport } from './diagnostics'
import { BUILD_ID } from './buildId'
import { logDir } from './logging'
import { buildBundleZip, bundleFileName } from './diagnosticsBundle'

const MAX_LOG_BYTES = 1_200_000
const MAX_LOG_FILES = 3

export function systemInfoText(): string {
  const gb = (n: number): string => (n / 1024 ** 3).toFixed(1)
  const lines: string[] = [
    `作業系統：${type()} ${release()} (${arch()})`,
    `語系：${app.getLocale()}`,
    `Electron ${process.versions.electron ?? '?'} / Chromium ${process.versions.chrome ?? '?'} / Node ${process.versions.node}`,
    `已打包：${app.isPackaged ? '是' : '否'}`,
    `CPU：${cpus()[0]?.model ?? '?'} × ${cpus().length}`,
    `記憶體：${gb(totalmem())} GB（目前可用 ${gb(freemem())} GB）`
  ]
  try {
    const primary = screen.getPrimaryDisplay()
    const all = screen.getAllDisplays()
    lines.push('', `--- 顯示器（${all.length} 個）---`)
    for (const d of all) {
      lines.push(
        `  ${d.id === primary.id ? '主螢幕' : '外接／其他'}：${d.size.width}×${d.size.height} px（像素比 ${d.scaleFactor}，約 ${Math.round(d.scaleFactor * 100)}% 縮放），位置 (${d.bounds.x},${d.bounds.y})，旋轉 ${d.rotation}°`
      )
    }
  } catch (err) {
    lines.push('', `（讀不到顯示器資訊：${err instanceof Error ? err.message : String(err)}）`)
  }
  try {
    const gpu = app.getGPUFeatureStatus()
    lines.push('', '--- GPU 功能狀態 ---')
    for (const [k, v] of Object.entries(gpu)) lines.push(`  ${k} = ${String(v)}`)
  } catch {
    /* 取不到就略過 */
  }
  return lines.join('\n')
}

function readLogs(): Array<{ name: string; text: string }> {
  const dir = logDir()
  try {
    const names = readdirSync(dir)
      .filter((n) => /^main(\.\d+)?\.log$/.test(n))
      .sort()
      .slice(0, MAX_LOG_FILES)
    return names.map((name) => {
      const p = join(dir, name)
      let text = readFileSync(p, 'utf8')
      if (statSync(p).size > MAX_LOG_BYTES) text = `（只保留最後 ${MAX_LOG_BYTES} 位元組）\n` + text.slice(-MAX_LOG_BYTES)
      return { name, text }
    })
  } catch {
    return []
  }
}

export function buildDiagnosticsBundle(
  settings: AppSettings,
  opts: { hotkeyConflicts: number }
): { fileName: string; data: Buffer } {
  const now = new Date()
  const report = buildDiagnosticsReport(settings, opts)
  const data = buildBundleZip(
    {
      version: app.getVersion(),
      buildId: BUILD_ID,
      generatedAt: now.toISOString(),
      reportText: formatDiagnosticsReport(report),
      systemText: systemInfoText(),
      logs: readLogs(),
      scrub: { home: homedir(), userData: app.getPath('userData') }
    },
    now
  )
  return { fileName: bundleFileName(app.getVersion(), now), data }
}
