/**
 * protectTokens.ts — 切句/切詞前,把「不能被拆開」的英數片段換成單一佔位詞,切完再還原。(2026-10-19)
 *
 * 實測(英文/混排 fixture)舊行為:
 *   - "Dr. Smith … on Jan. 5, 2026" 在 "Jan." 後被切成兩句(句點被當句尾)
 *   - "https://example.com" 在逐句模式被拆成 "https" ": / /" "example.com"
 *   - 逐詞高亮遇到稿內有 "/"(網址)就整份改用斜線分塊 → "https:" | "ai.tw" | "x?a=1。"
 *   - "NT$1,299" 被拆成 "$1," + "299"
 * 這些片段是**唸的時候一口氣讀完**的單位,必須保持完整。
 *
 * 作法:每個受保護片段換成 `zqx<a-p 編號>q`(純小寫拉丁字母 —— Intl.Segmenter 與
 * 逐詞切分都把它當成一個英文詞,不含句點/斜線/逗號),處理完再逐字串還原。
 * 稿內本來就有 "zqx" 時整個停用保護(退回舊行為,不冒誤還原的風險)。
 */

const PROTECT_PATTERNS: RegExp[] = [
  // 網址(到空白或 CJK/全形標點為止;尾端半形標點另外剝掉)
  /\b(?:https?:\/\/|www\.)[^\s\u3000-\u303F\uFF00-\uFFEF\u3400-\u9FFF]+/giu,
  // email
  /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu,
  // 金額/帶分隔的數字/百分比/版本號:NT$1,299、$3.50、3.12、15.5%、1.2.3
  /(?:\b[A-Z]{1,3})?[$€£¥￥]\s?\d[\d,]*(?:\.\d+)?|\b\d+(?:[.,:]\d+)+%?|\b\d+%/gu,
  // 英文縮寫(句點不是句尾)。故意不收 etc./No.:它們常出現在真正的句尾。
  /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|Inc|Ltd|Co|Fig|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|approx|dept)\./gu,
  /\b(?:e\.g|i\.e|a\.m|p\.m|U\.S|U\.K)\./giu
]

const TRAIL = /[.,;:!?)\]}'"’”]+$/u
const MARK = /zqx([a-p]+)q/g

function code(i: number): string {
  let s = ''
  let n = i
  do {
    s = String.fromCharCode(97 + (n % 16)) + s
    n = Math.floor(n / 16)
  } while (n > 0)
  return `zqx${s}q`
}

function decode(s: string): number {
  let n = 0
  for (const ch of s) n = n * 16 + (ch.charCodeAt(0) - 97)
  return n
}

export interface Protected {
  text: string
  restore: (s: string) => string
}

export function protectTokens(input: string): Protected {
  if (!input || input.includes('zqx')) return { text: input ?? '', restore: (s) => s }
  const saved: string[] = []
  let text = input
  for (const re of PROTECT_PATTERNS) {
    text = text.replace(re, (m) => {
      // 已經是佔位詞的一部分(前一個規則換掉的)就不碰
      if (/zqx[a-p]+q/.test(m)) return m
      let core = m
      let tail = ''
      // 網址/數字結尾的句點逗號是句子的標點,不是片段的一部分(縮寫除外:句點就是縮寫本身)
      if (!/\.$/.test(m) || /^(?:https?:|www\.)/i.test(m) || /\d\.$/.test(m)) {
        const t = core.match(TRAIL)
        if (t) {
          tail = t[0]
          core = core.slice(0, -tail.length)
        }
      }
      if (!core) return m
      saved.push(core)
      return code(saved.length - 1) + tail
    })
  }
  if (saved.length === 0) return { text: input, restore: (s) => s }
  return {
    text,
    restore: (s) => s.replace(MARK, (m, idx: string) => saved[decode(idx)] ?? m)
  }
}
