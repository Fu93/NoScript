/**
 * cjk-punct-scan.mjs — 掃描 UI 字串來源(src/renderer、src/main、src/shared 的字串/模板/JSX 文字),
 * 找出「半形 , : ; ! ? ( ) . 緊鄰中文」的地方。規則見 lib/cjk-punct.mjs。
 *   node scripts/cjk-punct-scan.mjs            列出統計
 *   node scripts/cjk-punct-scan.mjs --examples 列出每一處 before/after
 *   node scripts/cjk-punct-scan.mjs --write    直接改成全形
 *   node scripts/cjk-punct-scan.mjs --check    有任何一處就 exit 1(單元測試 cjkPunct.test 也會擋)
 * 不掃:註解、regex、import 路徑、講稿內容處理(斷句/比對/繁簡字表/範例稿)與測試(見 EXCLUDE)。
 */
import ts from 'typescript'
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fullWidthPunct } from './lib/cjk-punct.mjs'
import { fileURLToPath } from 'node:url'
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
/** 不屬於 UI 文案的檔案:講稿內容處理/斷句/比對/字表、稽核工具、測試 */
export const EXCLUDE = [/__tests__/, /lib\/teleprompter\//, /lib\/follow\.ts$/, /lib\/followSession\.ts$/, /lib\/tradSimp\.ts$/, /lib\/demoScript\.ts$/, /lib\/domAudit\.ts$/, /lib\/auditBridge\.ts$/, /shared\/speechUnits\.ts$/, /shared\/scrollPace\.ts$/, /shared\/overlayScript\.ts$/, /lib\/promptPace\.ts$/, /overlay\/lazyBlocks\.ts$/, /\.test\.tsx?$/]
/** 相對 repo、一律用 / —— Windows 的反斜線路徑否則對不上 EXCLUDE */
const rel = (f) => relative(ROOT, f).split(sep).join('/')
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(tsx?)$/.test(n) && !n.endsWith('.d.ts') ? [p] : [] })
export function scan({ write = false } = {}) {
const files = ['src/renderer/src', 'src/main', 'src/shared'].flatMap((d) => walk(join(ROOT, d))).filter((f) => !EXCLUDE.some((r) => r.test(rel(f))))
let total = 0; const examples = []; const perFile = {}
for (const f of files) {
  const src = readFileSync(f, 'utf8')
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const edits = []
  const SENT = '\uE000'
  const visit = (n) => {
    if (ts.isTemplateExpression(n)) {
      const parts = [n.head, ...n.templateSpans.map((sp) => sp.literal)]
      const ranges = parts.map((p) => { const st = p.getStart(sf) + 1; const en = p.getEnd() - (p.kind === ts.SyntaxKind.TemplateTail ? 1 : 2); return [st, en] })
      const texts = ranges.map(([a, b]) => src.slice(a, b))
      const joined = texts.join(SENT)
      if (/\p{Script=Han}/u.test(joined)) {
        const t2 = fullWidthPunct(joined).split(SENT)
        if (t2.length === texts.length) texts.forEach((t, i) => { if (t2[i] !== t) edits.push([ranges[i][0], ranges[i][1], t, t2[i]]) })
      }
      n.templateSpans.forEach((sp) => visit(sp.expression))
      return
    }
    let start, end
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { start = n.getStart(sf) + 1; end = n.getEnd() - 1 }
    else if (ts.isJsxText(n)) { start = n.getStart(sf); end = n.getEnd() }
    if (start !== undefined) {
      const text = src.slice(start, end)
      const parent = n.parent
      const isRegexArg = parent && ts.isNewExpression(parent) && parent.expression.getText(sf) === 'RegExp'
      const isImport = parent && (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent))
      if (!isRegexArg && !isImport && /\p{Script=Han}/u.test(text)) {
        const t2 = fullWidthPunct(text)
        if (t2 !== text) edits.push([start, end, text, t2])
      }
    }
    n.forEachChild(visit)
  }
  visit(sf)
  if (edits.length) {
    perFile[rel(f)] = edits.length; total += edits.length
    for (const e of edits) examples.push([rel(f), e[2].trim().slice(0, 70), e[3].trim().slice(0, 70)])
    if (write) { let out = src; for (const [s, e, , t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, s) + t + out.slice(e); writeFileSync(f, out) }
  }
}
return { total, perFile, examples }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = scan({ write: process.argv.includes('--write') })
  console.log(JSON.stringify({ total: r.total, files: Object.keys(r.perFile).length, perFile: r.perFile }, null, 1))
  if (process.argv.includes('--examples')) for (const e of r.examples) console.log(e.join('\n   ') + '\n')
  if (process.argv.includes('--check') && r.total) process.exit(1)
}
