// 第三方授權清單(離線,不新增任何相依):從 node_modules 的 package.json 走依賴圖。
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'

export const ALLOWED = new Set([
  'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0',
  'Python-2.0', 'OFL-1.1', 'CC0-1.0', 'Unlicense', 'MPL-2.0', 'CC-BY-4.0', 'Zlib'
])

// 只在 Node 端使用的原生套件(sharp 等,由 transformers.js 的 Node 路徑才會載入)。
// Renderer 走瀏覽器版 onnxruntime-web,已核對 out/renderer 打包產物不含 sharp/libvips,
// 且 electron-builder 只打包 dependencies(electron-updater、koffi),所以不列入。
export const NODE_ONLY = /^(sharp|@img\/.+|onnxruntime-node)$/

export function normalizeLicense(pkg) {
  const l = pkg.license ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((x) => x.type).join(' OR ') : undefined)
  if (!l) return 'UNKNOWN'
  return typeof l === 'string' ? l : l.type || 'UNKNOWN'
}

// 「(MIT OR Apache-2.0)」這類表達式:只要有一個選項在白名單即可;AND 則全部都要
export function isAllowed(expr) {
  const e = expr.replace(/[()]/g, ' ').trim()
  if (/\bAND\b/.test(e)) return e.split(/\s+AND\s+/).every((p) => isAllowed(p))
  return e.split(/\s+OR\s+/).some((p) => ALLOWED.has(p.trim()))
}

function readPkg(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

// 以 Node 解析規則找套件目錄(從 fromDir 往上找 node_modules)
export function resolveDir(name, fromDir, root) {
  let dir = fromDir
  for (;;) {
    const cand = join(dir, 'node_modules', name)
    if (existsSync(join(cand, 'package.json'))) return cand
    const parent = join(dir, '..')
    if (parent === dir || dir === join(root, '..')) return null
    dir = parent
  }
}

function sourceFiles(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) sourceFiles(p, out)
    else if (/\.(tsx?|mjs|js|css)$/.test(n) && !/__tests__|\.test\./.test(p)) out.push(p)
  }
  return out
}

// 實際會進安裝檔的根:dependencies + 被 src/ 程式碼 import 的 devDependencies(renderer 經 Vite 打包)
export function bundledRoots(root) {
  const pkg = readPkg(root)
  const roots = new Set(Object.keys(pkg.dependencies || {}))
  const dev = Object.keys(pkg.devDependencies || {})
  const text = sourceFiles(join(root, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n')
  for (const d of dev) {
    const esc = d.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    const q = `['"]${esc}(?:/[^'"]*)?['"]`
    if (new RegExp(`from\\s+${q}|import\\(${q}\\)|require\\(${q}\\)|import\\s+${q}|@import\\s+(?:url\\()?${q}`).test(text)) roots.add(d)
  }
  return [...roots].sort()
}

export function collect(root) {
  const seen = new Map()
  const queue = bundledRoots(root).map((n) => ({ name: n, from: root }))
  while (queue.length) {
    const { name, from } = queue.shift()
    const dir = resolveDir(name, from, root)
    if (!dir) continue
    const pkg = readPkg(dir)
    if (!pkg) continue
    const key = `${pkg.name}@${pkg.version}`
    if (seen.has(key)) continue
    seen.set(key, {
      name: pkg.name, version: pkg.version, license: normalizeLicense(pkg),
      homepage: (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || pkg.homepage || '').replace(/^git\+/, '').replace(/\.git$/, '')
    })
    for (const d of Object.keys({ ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) })) if (!NODE_ONLY.test(d)) queue.push({ name: d, from: dir })
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

export function renderNotices(list) {
  const counts = {}
  for (const p of list) counts[p.license] = (counts[p.license] || 0) + 1
  const lines = [
    '# 第三方授權清單 (THIRD-PARTY-NOTICES)', '',
    '本檔由 `npm run notices` 離線產生(`scripts/gen-third-party-notices.mjs`),請勿手動編輯。',
    '排除:只在 Node 端使用的原生套件(sharp、@img/*、onnxruntime-node);renderer 打包產物已核對不含它們。',
    '範圍:會進入安裝檔的相依套件(`dependencies` 加上被 `src/` 引用而由 Vite 打包的 devDependencies)及其遞移相依。', '',
    '## 授權統計', '', ...Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([l, c]) => `- ${l}: ${c}`), '',
    '## 執行環境與資產', '',
    '- Electron(MIT)與 Chromium:安裝檔隨附 `LICENSE.electron.txt` 與 `LICENSES.chromium.html`,打包後請確認存在。',
    '- Whisper `onnx-community/whisper-*` 模型:**授權待確認**,尚未確認再散佈條款。',
    '- MediaPipe `face_landmarker.task` 模型與 wasm:**授權待確認**(wasm 隨 `@mediapipe/tasks-vision` 發行,Apache-2.0;模型檔另計)。',
    '- `src/renderer/src/lib/teleprompter/` 六個檔案源自 flowprompt-v3:**授權待確認**(作者表示為自己所寫,仍待補書面確認)。', '',
    '## 套件清單', '', '| 套件 | 版本 | 授權 | 來源 |', '|---|---|---|---|',
    ...list.map((p) => `| ${p.name} | ${p.version} | ${p.license} | ${p.homepage || '-'} |`), ''
  ]
  return lines.join('\n')
}