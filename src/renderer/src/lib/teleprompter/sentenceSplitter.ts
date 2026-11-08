/**
 * sentenceSplitter.ts — 語義斷句純函數(自 flowprompt-v3 移植)
 *
 * - 以換行切分後逐 segment 斷句
 * - 英文縮寫(Mr. / Dr. / U.S.A. / J.)與單字母大寫縮寫不誤判為句末
 * - 千分位 / 小數點由 token 化保留
 */

const SENTENCE_SPLIT_REGEX = /(\s+|[.!?。！？\n]+)/g

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt',
  'vs', 'etc', 'no', 'vol', 'inc', 'ltd', 'co', 'cf',
  'eg', 'ie', 'usa', 'uk', 'un', 'p', 'pp', 'ch', 'fig',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'approx'
])

/** 句末後可以緊貼的收尾引號/括號:要跟著前一句走,不是下一句的開頭 */
const CLOSERS = /^[」』）)"”’】》]+/u

function isAbbrev(word: string): boolean {
  if (!word) return false
  return ABBREVIATIONS.has(word.toLowerCase().replace(/\.$/, ''))
}

function splitSegmentWithAbbreviations(segment: string): string[] {
  const sentences: string[] = []
  let buf = ''

  const tokens = segment.split(SENTENCE_SPLIT_REGEX)

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok === undefined || tok === '') continue

    buf += tok

    if (!/[.!?。！？]/.test(tok)) continue

    const next = tokens[i + 1]
    const lastWordMatch = buf.match(/(\S+)$/)
    const lastWord = lastWordMatch ? lastWordMatch[1] : ''
    const isAbrev = isAbbrev(lastWord)
    const isInitial = /^[A-Z]\.$/.test(lastWord)

    let isBoundary = false
    if (/[。！？]/.test(tok)) {
      // 全形句末:中文句號後面通常**沒有空白**就接下一句(「…元。價格…」)。
      // 舊版只在「句末 + 空白 + 大寫/漢字」時斷句 → 整段中文被當成一句,
      // 逐句模式的換氣停頓、章節跳轉的句索引全部失準。
      if (next) {
        const c = next.match(CLOSERS)
        if (c) {
          buf += c[0]
          tokens[i + 1] = next.slice(c[0].length)
        }
      }
      isBoundary = true
    } else if (/[!?]/.test(tok)) {
      // 半形 ! ? 是明確的句尾,幾乎一律斷:舊條件(直接接漢字才斷)會把「!🎉我們」
      // 「?「引句」」整段併進上一句 —— emoji 與全形開引號開頭的下一句沒了自己的
      // 邊界,逐句換氣、藥丸關鍵詞、章節句索引全部失準。
      // 收尾引號/括號跟著前一句(與上面全形分支同一處理)。
      // 例外:直接黏著小寫英數或 = 的形狀(數學 3!5、程式的 a!=b)不算句尾。
      // 句點不走這條 —— 它的小數/縮寫保守判斷維持原樣(見下一個分支)。
      if (next) {
        const c = next.match(CLOSERS)
        if (c) {
          buf += c[0]
          tokens[i + 1] = next.slice(c[0].length)
        }
      }
      isBoundary = !/^[a-z0-9=!]/.test(tokens[i + 1] ?? '')
    } else if (next && /^[\u3400-\u9FFF\uF900-\uFAFF]/.test(next)) {
      // 半形句點直接接漢字(台灣稿偶見的「更高.最後」)也是句尾。
      // 小數點/網址/縮寫的句點已由 protectTokens 換掉,不會走到這裡。
      isBoundary = true
    } else if (next === undefined || next === '') {
      isBoundary = true
    } else if (/^\s+$/.test(next)) {
      const wordAfter = tokens[i + 2]
      if (wordAfter && /^[A-Z\u4E00-\u9FFF]/.test(wordAfter)) {
        isBoundary = true
      }
    }

    if (isBoundary && !isAbrev && !isInitial) {
      sentences.push(buf.trim())
      buf = ''
    }
  }

  if (buf.trim()) sentences.push(buf.trim())
  return sentences
}

/**
 * 將講稿切為句子;換行視為句界,英文縮寫與單字母縮寫不切。
 */
export function splitIntoSentences(script: unknown): string[] {
  if (!script || typeof script !== 'string') return []

  const trimmed = script.trim()
  if (!trimmed) return []

  const lines = trimmed
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)

  const result: string[] = []
  for (const segment of lines) {
    result.push(...splitSegmentWithAbbreviations(segment))
  }
  return result
}
