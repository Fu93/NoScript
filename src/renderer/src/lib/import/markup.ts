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
/**
 * Markdown → 講稿純文字（第十二輪 P3-7）。
 *
 * 舊行為：只認 `#` 標題，`**粗體**`、`_斜體_`、`[連結](url)`、``` 圍欄、`>` 引言、`---` 分隔線
 * 全部原樣進講稿，念稿會念出星號與括號。這裡把「只是排版」的符號拿掉、留下文字：
 *   - 保留：`#` 標題（章節切分靠它）、清單符號、表格、一般文字；
 *   - 移除：YAML front matter、``` / ~~~ 圍欄行（圍欄裡的文字照留）、`---`／`***`／`___` 分隔線、
 *     `>` 引言前綴、`**`／`__`／`*`／`_`／`~~` 強調、行內 `code` 的反引號、`[文字](url)`→文字、
 *     `![替代文字](url)`→替代文字、`<https://…>`→網址、參照式連結定義行、反斜線跳脫、
 *     標題尾端的 `#`、Setext 標題（底線 `===`／`---`）轉成 `#`／`##`。
 *   - 不動：單字內部的底線／星號（snake_case、2*3*4），避免誤傷。
 */
export function markdownToText(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  // YAML front matter（只認檔案最開頭、且有結尾 ---）
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l))
    if (end > 0) lines.splice(0, end + 1)
  }
  const out: string[] = []
  let fence: string | null = null
  const inline = (s: string): string => {
    const codes: string[] = []
    // 先把行內程式碼收起來（裡面不處理強調），最後放回（去掉反引號）
    s = s.replace(/(`+)([^`\n]|[^`\n][\s\S]*?[^`\n])\1(?!`)/g, (_m, _q: string, body: string) => {
      codes.push(body.trim() === body ? body : body.replace(/^ (.*) $/, '$1'))
      return `\uE000${codes.length - 1}\uE001`
    })
    s = s.replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, (_m, c: string) => `\uE002${c.charCodeAt(0)}\uE003`) // 跳脫：先收起
    s = s.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1') // 圖片
    s = s.replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1') // 連結
    s = s.replace(/\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1') // 參照式連結
    s = s.replace(/<((?:https?|mailto):[^>\s]+)>/gi, '$1') // 自動連結
    s = s.replace(/(?<![\w*])(\*\*|__)(?=\S)(.+?)(?<=\S)\1(?![\w*])/g, '$2') // 粗體
    s = s.replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g, '$1') // 斜體 *
    s = s.replace(/(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\w_])/g, '$1') // 斜體 _
    s = s.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1') // 刪除線
    s = s.replace(/\uE002(\d+)\uE003/g, (_m, n: string) => String.fromCharCode(Number(n)))
    s = s.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => codes[Number(i)] ?? '')
    return s
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)
    if (fence) {
      if (fm && fm[1]![0] === fence[0] && fm[1]!.length >= fence.length && raw.trim() === fm[1]) fence = null
      else out.push(raw)
      continue
    }
    if (fm) {
      fence = fm[1]!
      continue
    }
    // 參照式連結定義：[ref]: https://…
    if (/^\s{0,3}\[[^\]\n]+\]:\s*\S+/.test(raw)) continue
    // Setext 標題底線／分隔線
    if (/^\s{0,3}=+\s*$/.test(raw) && out.length && out[out.length - 1]!.trim() && !out[out.length - 1]!.startsWith('#')) {
      out[out.length - 1] = `# ${out[out.length - 1]!.trim()}`
      continue
    }
    if (/^\s{0,3}-{3,}\s*$/.test(raw) || /^\s{0,3}([*_])(\s*\1){2,}\s*$/.test(raw)) {
      const prev = out[out.length - 1]
      if (/^\s{0,3}-{3,}\s*$/.test(raw) && prev !== undefined && prev.trim() && !/^(#|>|\s*[-*+] )/.test(prev.trim())) out[out.length - 1] = `## ${prev.trim()}`
      continue
    }
    let line = raw
    const h = /^(\s{0,3}#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line)
    if (h) {
      out.push(`${h[1]!.trim()} ${inline(h[2]!)}`)
      continue
    }
    line = line.replace(/^(\s{0,3}>[ \t]?)+/, '') // 引言
    out.push(inline(line))
  }
  return out.join('\n')
}
