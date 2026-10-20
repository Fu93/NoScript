/**
 * cjk-punct.mjs — 中文 UI 字串的全形標點規則(單一出處:轉換工具與 lint 檢查共用)。
 *
 * 規則:半形 , : ; ! ? ( ) . 緊鄰「中日韓文字」(漢字/假名/諺文;不含標點)時改為全形。
 *   - 括號成對處理:一對 ( ) 只要內外任一側緊鄰中文就整對改成（）,避免「（Ctrl+K)」半套
 *   - 句點只在「中文 + . + 結尾/空白/中文」時改為。;不碰 1.5x、v0.3、…、.json、URL
 *   - 全形標點後面原本用來隔開的半形空白一併拿掉(「講稿, 會」→「講稿，會」)
 *   - 數字/英文之間的半形(16:9、3.2s、Ctrl+Alt+T、https://)因為不緊鄰中文,天生不動
 */
export const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const MAP = { ',': '，', ':': '：', ';': '；', '!': '！', '?': '？', '(': '（', ')': '）', '.': '。' }
const isCjk = (c) => !!c && CJK.test(c)
/** 前後文判斷用:中文字,或全形的引號/括號(「）:」這種冒號也屬於中文句子) */
const isCjkCtx = (c) => isCjk(c) || /[「」『』（）【】]/.test(c)

/** 回傳轉換後字串;`edge` 表示字串頭/尾外側是不是中文(模板字串的 ${} 邊界一律當作非中文) */
export function fullWidthPunct(s) {
  const a = [...s]
  const out = a.slice()
  const at = (i) => (i >= 0 && i < a.length ? a[i] : '')
  // 括號配對
  const stack = []
  const pairs = []
  a.forEach((c, i) => {
    if (c === '(') stack.push(i)
    else if (c === ')' && stack.length) pairs.push([stack.pop(), i])
  })
  for (const [o, c] of pairs) {
    if (isCjk(at(o - 1)) || isCjk(at(o + 1)) || isCjk(at(c - 1)) || isCjk(at(c + 1))) {
      out[o] = '（'
      out[c] = '）'
      if (at(o - 1) === ' ' && isCjk(at(o - 2))) out[o - 1] = ''
      if (at(c + 1) === ' ' && isCjk(at(c + 2))) out[c + 1] = ''
    }
  }
  for (let i = 0; i < a.length; i++) {
    const c = a[i]
    if (!(c in MAP) || c === '(' || c === ')') continue
    const prev = at(i - 1)
    const prevOut = i > 0 ? out[i - 1] : ''
    const next = at(i + 1)
    if (c === '.') {
      if (isCjk(prev) && (next === '' || next === ' ' || next === '\n' || isCjk(next)) && at(i - 1) !== '.') {
        out[i] = '。'
        if (next === ' ' && isCjk(at(i + 2))) out[i + 1] = ''
      }
      continue
    }
    if (c === ':' && (next === '/' || prev === ':' || next === ':')) continue // URL、::
    const nextSkip = next === ' ' ? at(i + 2) : next
    const nextOut = next === ' ' ? out[i + 2] ?? '' : out[i + 1] ?? ''
    if (isCjkCtx(prev) || isCjkCtx(prevOut) || isCjkCtx(nextSkip) || isCjkCtx(nextOut)) {
      out[i] = MAP[c]
      if (next === ' ' && (isCjk(at(i + 2)) || /[「『（]/.test(at(i + 2)))) out[i + 1] = ''
    }
  }
  return out.join('')
}

/** lint 用:字串裡還有沒有「半形標點緊鄰中文」 */
export function halfWidthNearCjk(s) {
  return fullWidthPunct(s) !== s
}
