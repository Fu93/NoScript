import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 第十四輪：JSX 文字換行會被 React 收成**一個半形空格**。中文句子在原始碼裡折行，畫面上就多一個
 * 空格（「…隱藏， 或到「提詞講稿」」「…才能按。 在下方輸入」）。實測在總覽、講稿編輯器、設定、校準共 10 處。
 * 這條掃 renderer 的 .tsx：JSX 文字行以中文／全形標點結尾、下一行又以中文開頭，就是這個缺陷。
 * 要折行請把兩行併成一行，或在換行處用 {''}。
 */
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef「『（]/
const END = /[。，；：！？、）」』】—]$|[\u4e00-\u9fff]$/
const SKIP_START = ['//', '*', '/*', '{/*', '<', '{', '}', 'import', 'const', 'let', 'return', 'if', 'else', 'case', 'export', 'function', 'type', 'interface']

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (n === '__tests__' || n === 'node_modules') continue
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx')) out.push(p)
  }
  return out
}

export function findCjkLineBreaks(src: string): string[] {
  const L = src.split('\n')
  const hits: string[] = []
  let inComment = false
  for (let i = 0; i < L.length - 1; i++) {
    const s = L[i].trim()
    if (s.includes('/*') && !s.includes('*/')) inComment = true
    if (inComment) {
      if (s.includes('*/')) inComment = false
      continue
    }
    const nxt = L[i + 1].trim()
    const jsxText = s && !SKIP_START.some((k) => s.startsWith(k)) && !/[=;`]|=>|\b(const|let|return)\b|\(\)|\) *\{/.test(s)
    if (jsxText && END.test(s) && nxt && CJK.test(nxt[0]) && !nxt.startsWith('//') && !/[=;`]|=>/.test(nxt.slice(0, 6))) hits.push(`${i + 1}: ${s.slice(-16)} ⏎ ${nxt.slice(0, 12)}`)
  }
  return hits
}

describe('JSX 中文折行不得在畫面上變成空格', () => {
  it('偵測器本身：折行的中文句子要被抓到，單行與註解不會', () => {
    expect(findCjkLineBreaks('<p>\n  請正對鏡頭。\n  不想等的話，可以手動輸入。\n</p>')).toHaveLength(1)
    expect(findCjkLineBreaks('<p>\n  請正對鏡頭。不想等的話，可以手動輸入。\n</p>')).toHaveLength(0)
    expect(findCjkLineBreaks('/*\n  這是註解的第一行。\n  這是第二行。 */')).toHaveLength(0)
  })
  it('renderer 底下沒有任何一處', () => {
    const root = join(__dirname, '..', '..')
    const bad: string[] = []
    for (const f of walk(root)) for (const h of findCjkLineBreaks(readFileSync(f, 'utf8'))) bad.push(`${f.replace(root, 'src')}:${h}`)
    expect(bad, '這些地方折行後會多出一個空格：\n' + bad.join('\n')).toEqual([])
  })
})
