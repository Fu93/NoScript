/** markup.ts — html / rtf 轉純文字(不用 DOM,可在單元測試與 worker 中執行)。 */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  hellip: '…', mdash: '—', ndash: '–', copy: '©'
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    }
    return NAMED[e.toLowerCase()] ?? m
  })
}

export function htmlToText(html: string): string {
  let s = html.replace(/\r\n?/g, '\n')
  s = s.replace(/<!--[\s\S]*?-->/g, '')
  // 畸形輸入:開標籤存在但沒有對應的閉標籤時,瀏覽器的語意是「到檔尾都是 script/style
  // 資料」。先按同樣語意把殘段截掉,再做下面的成對移除 —— 不然的話,整段 JS/CSS
  // 原文會以「內容」的身分進到講稿預覽與編輯器。
  // <head> 例外:瀏覽器遇到 <body>(或第一個內文元素)就隱式結束 head,不是吃到檔尾。
  // 漏寫 </head> 的匯出檔很常見,照 script/style 的規則截會把整份內文刪光。
  s = s.replace(/<head\b[^>]*>(?![\s\S]*?<\/head>)[\s\S]*?(?=<body\b)/gi, '')
  s = s.replace(/<head\b[^>]*>(?![\s\S]*?<\/head>)/gi, '')
  s = s.replace(/<(script|style|noscript|template)\b[^>]*>(?![\s\S]*?<\/\1>)[\s\S]*$/gi, '')
  s = s.replace(/<(script|style|head|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _n, inner: string) => {
    const t = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    return t ? `\n\n# ${t}\n\n` : ''
  })
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/(p|div|li|tr|section|article|blockquote|ul|ol|table)>/gi, '\n\n')
  s = s.replace(/<li\b[^>]*>/gi, '• ')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  s = s
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
  return s.replace(/\n{3,}/g, '\n\n').trim()
}

const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'footnote', 'object', 'themedata', 'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl'])

export function rtfToText(rtf: string): string {
  let cp = 'windows-1252'
  const m = /\\ansicpg(\d+)/.exec(rtf)
  if (m) {
    const n = m[1]
    cp = n === '950' ? 'big5' : n === '936' ? 'gbk' : n === '932' ? 'shift_jis' : n === '949' ? 'euc-kr' : `windows-${n}`
  }
  let out = ''
  let pending: number[] = []
  const flush = (): void => {
    if (!pending.length) return
    try {
      out += new TextDecoder(cp).decode(new Uint8Array(pending))
    } catch {
      out += new TextDecoder('windows-1252').decode(new Uint8Array(pending))
    }
    pending = []
  }
  const stack: Array<{ skip: boolean; uc: number }> = []
  let skip = false
  let uc = 1
  let skipChars = 0
  let i = 0
  const n = rtf.length
  while (i < n) {
    const c = rtf[i]
    if (c === '{') {
      flush()
      stack.push({ skip, uc })
      i++
      // {\*\xxx ...} 或已知的忽略群組
      if (rtf[i] === '\\' && rtf[i + 1] === '*') skip = true
      else {
        const w = /^\\([a-z]+)/i.exec(rtf.slice(i, i + 24))
        if (w && RTF_SKIP.has(w[1])) skip = true
      }
    } else if (c === '}') {
      flush()
      const top = stack.pop()
      if (top) {
        skip = top.skip
        uc = top.uc
      }
      i++
    } else if (c === '\\') {
      const nx = rtf[i + 1]
      if (nx === "'") {
        const hex = rtf.slice(i + 2, i + 4)
        const v = parseInt(hex, 16)
        if (!skip && skipChars === 0 && Number.isFinite(v)) pending.push(v)
        else if (skipChars > 0) skipChars--
        i += 4
      } else if (nx === '\\' || nx === '{' || nx === '}') {
        flush()
        if (!skip) out += nx
        i += 2
      } else if (nx === '~') {
        flush()
        if (!skip) out += ' '
        i += 2
      } else if (nx === '\n' || nx === '\r') {
        flush()
        if (!skip) out += '\n'
        i += 2
      } else if (/[a-z]/i.test(nx ?? '')) {
        flush()
        const mm = /^\\([a-z]+)(-?\d+)? ?/i.exec(rtf.slice(i, i + 40))
        if (!mm) {
          i++
          continue
        }
        const word = mm[1].toLowerCase()
        const param = mm[2] !== undefined ? parseInt(mm[2], 10) : undefined
        i += mm[0].length
        if (skip) continue
        if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') out += '\n'
        else if (word === 'tab') out += '\t'
        else if (word === 'uc' && param !== undefined) uc = param
        else if (word === 'u' && param !== undefined) {
          out += String.fromCodePoint(param < 0 ? param + 65536 : param)
          skipChars = uc
        } else if (word === 'emdash') out += '—'
        else if (word === 'endash') out += '–'
      } else {
        i += 2
      }
    } else {
      if (c === '\r' || c === '\n') {
        i++
        continue
      }
      flush()
      if (skipChars > 0) skipChars--
      else if (!skip) out += c
      i++
    }
  }
  flush()
  return out
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}