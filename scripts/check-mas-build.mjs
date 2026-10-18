// check-mas-build.mjs — 驗證建置產物(out/)是否含 Mac 私有擷取排除的符號。
//   node scripts/check-mas-build.mjs --expect=absent    (MAS 建置:AI_TP_DISTRIBUTION=mas npm run build 之後)
//   node scripts/check-mas-build.mjs --expect=present   (一般 Developer ID 建置)
// 不符合 → exit 1。這是「MAS 建置完全不含該私有符號」的自動化證據(編譯期旗標死碼刪除的結果)。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PRIVATE_MARKERS = ['CGSSetWindowCaptureExcludeShape', 'CGRegionCreateWithRect', 'CGSMainConnectionID', 'macCaptureKoffi']

export function scanDir(dir, markers = PRIVATE_MARKERS) {
  const hits = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else if (/\.(c?js|mjs|json|map)$/.test(name)) {
        const text = readFileSync(p, 'utf8')
        for (const m of markers) if (text.includes(m)) hits.push({ file: p, marker: m })
      }
    }
  }
  walk(dir)
  return hits
}

export function evaluate(hits, expect) {
  if (expect === 'absent') return { ok: hits.length === 0, message: hits.length ? `MAS 建置不應含私有符號,卻找到:${hits.map((h) => `${h.marker}@${h.file}`).join(', ')}` : '通過:產物不含任何私有擷取符號' }
  if (expect === 'present') {
    const ok = hits.some((h) => h.marker === 'CGSSetWindowCaptureExcludeShape')
    return { ok, message: ok ? '通過:一般建置含 Beta 功能所需符號' : '一般建置應含 CGSSetWindowCaptureExcludeShape(否則 Beta 功能沒被打進去)' }
  }
  return { ok: false, message: '需要 --expect=absent|present' }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const expect = (process.argv.find((a) => a.startsWith('--expect=')) ?? '').slice(9)
  const dir = resolve(process.argv.find((a) => a.startsWith('--dir='))?.slice(6) ?? 'out')
  const r = evaluate(scanDir(dir), expect)
  console.log(r.message)
  process.exit(r.ok ? 0 : 1)
}