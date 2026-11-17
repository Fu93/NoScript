/**
 * diagnosticsBundle.ts — 「匯出診斷包」的內容組成（純函式，不碰 electron／檔案系統）。
 *
 * 實機測試時使用者要把問題寄回來。只給一份複製貼上的報告不夠：很多問題（熱鍵沒反應、
 * 跟讀卡住、縮放跑版、拔螢幕）要看**日誌**與**這台機器的顯示器／GPU 狀況**。
 * 診斷包 = 一個 zip，裡面是：
 *   README.txt       這個包裡有什麼、沒有什麼
 *   diagnostics.txt  診斷報告（版本、建置編號、設定旗標、錯誤碼、近期事件）
 *   system.txt       作業系統、CPU／記憶體、顯示器（解析度／縮放）、GPU 狀態
 *   logs/*.log       main.log 及輪替檔（最多 3 份）
 *
 * ── 隱私：這個包會離開這台電腦，所以規則寫成測試 ──
 *   - 不含講稿內容、不含 API 金鑰（日誌寫入時已遮蔽一次；這裡**再遮蔽一次**，防止舊版日誌）。
 *   - 路徑中的使用者名稱一律換成 %USERPROFILE%／%USERDATA%。
 *   - 每一行最多 600 字元：萬一哪一行不小心帶進一大段文字，也只會留下開頭。
 *   見 __tests__/diagnosticsBundle.test.ts。
 */
import { redactMessageSecrets } from '../shared/observability'
import { createZip, type ZipEntry } from './zip'

export const MAX_LINE_CHARS = 600

export interface ScrubContext {
  /** os.homedir() */
  home?: string
  /** app.getPath('userData') */
  userData?: string
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 把路徑的兩種斜線、大小寫都視為同一個（Windows 路徑大小寫不分）。 */
function pathRegex(p: string): RegExp {
  const norm = p.replace(/[\\/]+$/, '')
  const body = norm
    .split(/[\\/]+/)
    .map(escapeRe)
    .join('[\\\\/]+')
  return new RegExp(body, 'gi')
}

export function scrubText(text: string, ctx: ScrubContext = {}): string {
  let out = text
  // userData 通常在 home 之下，所以要先換較長（較具體）的那個
  if (ctx.userData && ctx.userData.length > 3) out = out.replace(pathRegex(ctx.userData), '%USERDATA%')
  if (ctx.home && ctx.home.length > 3) out = out.replace(pathRegex(ctx.home), '%USERPROFILE%')
  out = redactMessageSecrets(out)
  return out
    .split('\n')
    .map((l) => (l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…（此行過長，已截斷）` : l))
    .join('\n')
}

export interface BundleInput {
  version: string
  buildId: string
  generatedAt: string
  /** formatDiagnosticsReport 的輸出 */
  reportText: string
  /** 系統與顯示器資訊（已是文字） */
  systemText: string
  logs: Array<{ name: string; text: string }>
  scrub: ScrubContext
}

export function bundleFileName(version: string, now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `真詞診斷包-${version}-${stamp}.zip`
}

export function assembleBundle(input: BundleInput): ZipEntry[] {
  const readme = [
    '真詞 ScriptZen 診斷包',
    `版本：${input.version}（建置 ${input.buildId}）`,
    `產生時間：${input.generatedAt}`,
    '',
    '這個檔案裡有：',
    '  diagnostics.txt  診斷報告（版本、設定旗標、錯誤碼、近期事件）',
    '  system.txt       作業系統、CPU／記憶體、顯示器（解析度與縮放）、GPU 狀態',
    '  logs/            程式日誌（啟動、未捕捉例外、錯誤碼、前端錯誤；最多 3 份）',
    '',
    '這個檔案裡沒有：講稿內容、API 金鑰、備份檔、錄影檔。',
    '日誌中的使用者資料夾路徑已換成 %USERPROFILE%／%USERDATA%，金鑰樣式的字串已遮蔽。',
    '寄出前你可以自己打開看一遍；要補充的話，請說明你當下在做什麼、預期發生什麼、實際發生什麼。',
    ''
  ].join('\r\n')
  const s = (t: string): Buffer => Buffer.from(scrubText(t, input.scrub).replace(/\r?\n/g, '\r\n'), 'utf8')
  const entries: ZipEntry[] = [
    { name: 'README.txt', data: Buffer.from(readme, 'utf8') },
    { name: 'diagnostics.txt', data: s(input.reportText) },
    { name: 'system.txt', data: s(input.systemText) }
  ]
  for (const l of input.logs) {
    // 檔名只留 basename 且限定 .log，避免任何路徑被帶進 zip
    const base = l.name.replace(/^.*[\\/]/, '')
    if (!/^[\w.-]+\.log$/.test(base)) continue
    entries.push({ name: `logs/${base}`, data: s(l.text) })
  }
  return entries
}

export function buildBundleZip(input: BundleInput, now: Date = new Date()): Buffer {
  return createZip(assembleBundle(input), now)
}
