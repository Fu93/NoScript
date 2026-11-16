// 語音跟讀:把「聽到的逐字稿」對位到講稿中的位置
// 演算法:逐字折疊正規化(NFKC → 去標點 → 小寫 → 簡繁/同音折疊)後,
// 以「轉錄尾端」對講稿的候選窗口做半全域編輯距離對齊(Sellers),
// 容許漏字、多字(嗯/呃)、錯字,並以單調前進為預設、距離為同分時的決勝。

import { foldChar } from './tradSimp'
import { isHeadingLine } from './teleprompter/chapterText'

/** 單一碼點的正規化(可能為空字串 = 被丟棄)。逐碼點處理,保證整體長度 = 各字長度之和 */
function normalizeCodePoint(ch: string): string {
  // 順序很重要:NFKC 必須在去標點之前。⑴ 之類的字 NFKC 後會變成 "(1)",
  // 先去標點再 NFKC 會把括號留在結果裡,長度與內容都不一致。
  const k = ch.normalize('NFKC').toLowerCase()
  let out = ''
  for (const c of Array.from(k)) {
    if (/[\s\p{P}\p{S}]/u.test(c)) continue
    out += foldChar(c)
  }
  return out
}

/**
 * 正規化:NFKC → 去標點/空白/符號 → 小寫 → 簡繁/同音折疊。
 * 逐碼點處理(而不是整串一次轉),所以 normalizeForMatch(a + b) === normalizeForMatch(a) + normalizeForMatch(b),
 * buildChunks 用它切片段時座標才不會與整體正規化字串錯位。
 */
export function normalizeForMatch(s: string): string {
  let out = ''
  for (const ch of Array.from(s)) out += normalizeCodePoint(ch)
  return out
}

export interface FollowChunk {
  text: string // 原文片段
  start: number // 在正規化字串中的起始 index
  end: number // 正規化結束 index（不含）
  /**
   * 這個片段後面原文的換行(''、'\n' 或連續空行 '\n\n'…)。長行細切出的中間片段是 ''。
   * 渲染時接在片段後面:捲動表面以 white-space: pre-line 保留作者的換行與空行,
   * 跟讀模式必須排出**同一份版面**,否則開始跟讀的那一刻整篇稿會重新折行、位置跳走。
   */
  breakAfter: string
}

/**
 * 把講稿切成片段：有換行依段落，無換行的長文每 ~40 字切一段。
 * 每個片段記錄其在正規化字串中的範圍，供比對後定位捲動。
 */
export function buildChunks(content: string): FollowChunk[] {
  const chunks: FollowChunk[] = []
  // 保留分隔符:每一行後面跟著的換行串(含空行)要原樣接回畫面上
  const parts = content.split(/(\n+)/)
  let normOffset = 0
  const MAX = 40

  const pushNorm = (text: string, breakAfter: string): void => {
    const norm = normalizeForMatch(text)
    if (!norm) {
      // 只有標點/符號的行(「——」「🎬」):不參與對位(長度 0),但仍要顯示 ——
      // 原本直接略過,跟讀一開始這幾行就從畫面上消失。
      if (text.trim()) chunks.push({ text, start: normOffset, end: normOffset, breakAfter })
      else if (chunks.length > 0) chunks[chunks.length - 1].breakAfter += breakAfter
      return
    }
    if (norm.length <= MAX) {
      chunks.push({ text, start: normOffset, end: normOffset + norm.length, breakAfter })
      normOffset += norm.length
    } else {
      // 長段再細切：把原文按正規化長度比例切(逐碼點,不拆代理對)。
      // 中間片段不加任何分隔:原本每段後面都接一個 '\n'(被折成空白),
      // 英文長行在 40 字的切點上會變成「prep are」。
      const chars = Array.from(text)
      let consumed = 0 // 已處理的正規化長度
      let rawIdx = 0
      while (consumed < norm.length) {
        const take = Math.min(MAX, norm.length - consumed)
        let rawEnd = rawIdx
        let acc = 0
        while (rawEnd < chars.length && acc < take) {
          acc += normalizeCodePoint(chars[rawEnd]).length
          rawEnd++
        }
        // 最後一片吃掉行尾剩下的(不計入正規化的)標點與空白
        if (consumed + acc >= norm.length) rawEnd = chars.length
        const piece = chars.slice(rawIdx, rawEnd).join('')
        const last = rawEnd >= chars.length
        chunks.push({ text: piece, start: normOffset + consumed, end: normOffset + consumed + acc, breakAfter: last ? breakAfter : '' })
        consumed += acc
        rawIdx = rawEnd
      }
      normOffset += norm.length
    }
  }

  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i]
    const breakAfter = parts[i + 1] ?? ''
    // 章節標題:保留在畫面上(連續捲動的小型分隔標示),但長度 0 —— 不參與語音對位,
    // 也就不會因為唸到和標題相同的字而被拉過去。
    if (isHeadingLine(line)) {
      chunks.push({ text: line, start: normOffset, end: normOffset, breakAfter })
      continue
    }
    pushNorm(line, breakAfter)
  }
  return chunks
}

export interface MatchOptions {
  /** 取轉錄尾端幾個字來對位(預設 32) */
  window?: number
  /** 最低相似度 1 - 編輯距離/長度(預設 0.6;太短的轉錄會自動拉高) */
  minScore?: number
  /** 容許自 from 向回搜尋的字元數(預設 10;偵測「重複唸上一段」時放大) */
  backward?: number
  /** 向前搜尋的字元數上限(預設 240,約 50 秒的語速) */
  forward?: number
}

const DEFAULT_WINDOW = 32
const DEFAULT_MIN_SCORE = 0.6
const DEFAULT_BACKWARD = 10
const DEFAULT_FORWARD = 240
/** 短於這個長度的轉錄資訊量太少,相似度門檻拉高到 SHORT_MIN_SCORE */
const SHORT_LEN = 8
const SHORT_MIN_SCORE = 0.75
const MIN_SPOKEN_LEN = 4

interface Alignment {
  end: number
  cost: number
}

/**
 * 半全域編輯距離:pattern 全部必須對上,text 的起訖自由(Sellers)。
 * 同分時偏好離 from 近(往前優先)的結尾,這讓重複短語選到「接下來那一個」。
 */
function alignPattern(
  script: string,
  lo: number,
  hi: number,
  pattern: string,
  from: number
): Alignment | null {
  const m = pattern.length
  const n = hi - lo
  if (m === 0 || n <= 0) return null
  let prev = new Array<number>(n + 1).fill(0) // D[0][*] = 0:起點自由
  let cur = new Array<number>(n + 1).fill(0)
  for (let i = 1; i <= m; i++) {
    cur[0] = i
    const pc = pattern[i - 1]
    for (let j = 1; j <= n; j++) {
      const sub = prev[j - 1] + (pc === script[lo + j - 1] ? 0 : 1)
      const del = prev[j] + 1 // 轉錄多出的字
      const ins = cur[j - 1] + 1 // 稿子有、轉錄漏掉的字
      cur[j] = Math.min(sub, del, ins)
    }
    const t = prev
    prev = cur
    cur = t
  }
  let best: Alignment | null = null
  let bestKey = Infinity
  for (let j = 1; j <= n; j++) {
    const end = lo + j
    const d = end >= from ? end - from : (from - end) * 2
    const key = prev[j] + 0.9 * Math.min(1, d / (n + 1)) // 距離只會在同分時決勝(< 1)
    if (key < bestKey) {
      bestKey = key
      best = { end, cost: prev[j] }
    }
  }
  return best
}

/**
 * 在 scriptNorm 中尋找 spokenNorm 的對應位置。
 * 回傳**最新位置**(轉錄尾端對到的稿中結束位置,正規化座標);品質太低回傳 -1。
 *
 * 取轉錄尾端是因為一段語音可能很長,使用者「現在唸到哪」就是尾端;
 * 尾端對不上時(例如 Whisper 在結尾幻聽「謝謝觀看」)退回用開頭對位。
 * 搜尋範圍為 [from - backward, from + forward]。
 */
export function bestMatchPosition(
  scriptNorm: string,
  spokenNorm: string,
  from: number,
  opts?: MatchOptions
): number {
  if (spokenNorm.length < MIN_SPOKEN_LEN) return -1
  const win = Math.max(MIN_SPOKEN_LEN, opts?.window ?? DEFAULT_WINDOW)
  const lo = Math.max(0, from - (opts?.backward ?? DEFAULT_BACKWARD))
  const hi = Math.min(scriptNorm.length, from + (opts?.forward ?? DEFAULT_FORWARD))
  const baseMin = opts?.minScore ?? DEFAULT_MIN_SCORE

  const tryPattern = (pattern: string): number => {
    const a = alignPattern(scriptNorm, lo, hi, pattern, from)
    if (!a) return -1
    const need = pattern.length < SHORT_LEN ? Math.max(baseMin, SHORT_MIN_SCORE) : baseMin
    const score = 1 - a.cost / pattern.length
    return score >= need ? a.end : -1
  }

  const tail = spokenNorm.slice(-win)
  const endTail = tryPattern(tail)
  if (endTail >= 0) return endTail
  if (spokenNorm.length > win) {
    const head = spokenNorm.slice(0, win)
    return tryPattern(head)
  }
  return -1
}

export type LocateKind = 'advance' | 'repeat' | 'jump'

export interface LocateResult {
  /** 新的稿中位置(正規化座標) */
  pos: number
  /** advance=正常前進(含小幅修正,pos 不倒退);repeat=重唸而跳回;jump=跳到遠處 */
  kind: LocateKind
}

/** 跳回/跳遠採更嚴格的相似度與最短長度,避免雜訊誤觸整份稿跳動 */
const FAR_MIN_SCORE = 0.75
const FAR_MIN_LEN = 8

/**
 * 兩段式定位 + 單調前進約束:
 *   1. 近處(from-10 ~ from+240):命中就前進,pos 取 max(from, end),不倒退。
 *   2. 近處失敗:全稿搜尋但要求 ≥8 字且相似度 ≥0.75;命中在 from 之前 = repeat,之後 = jump。
 * 沒對上回 null(呼叫端維持原位置)。
 */
export function locateSpeech(scriptNorm: string, spokenNorm: string, from: number): LocateResult | null {
  if (spokenNorm.length < MIN_SPOKEN_LEN) return null
  const near = bestMatchPosition(scriptNorm, spokenNorm, from)
  if (near >= 0) return { pos: Math.max(from, near), kind: 'advance' }
  if (spokenNorm.length < FAR_MIN_LEN) return null
  const far = bestMatchPosition(scriptNorm, spokenNorm, from, {
    backward: scriptNorm.length,
    forward: scriptNorm.length,
    minScore: FAR_MIN_SCORE
  })
  if (far < 0) return null
  return { pos: far, kind: far < from ? 'repeat' : 'jump' }
}
/** 找出包含正規化位置 pos 的片段 index */
export function chunkAtPosition(chunks: FollowChunk[], pos: number): number {
  for (let i = 0; i < chunks.length; i++) {
    if (pos >= chunks[i].start && pos < chunks[i].end) return i
  }
  return chunks.length - 1
}

/** 對位後的目標片段要落在視線的哪個高度(上面 1/3 處,下方留 2/3 讀下文) */
const FOLLOW_ANCHOR_RATIO = 0.33

export interface FollowScrollTarget {
  /** 要捲到哪裡(已夾在可捲範圍內) */
  top: number
  /** 這個位置對應的進度(0~1);沒有可捲範圍時為 0 */
  progress: number
}

/**
 * 對位命中之後的**落點**:捲動位置與它對應的進度。
 *
 * 為什麼是一個純函式(而不是直接寫在 scrollToChunk 裡):進度條是使用者判斷
 * 「唸到哪了、還剩多少」的唯一線索,而它有一個很容易寫錯的地方 ——
 * `el.scrollTo({ behavior: 'smooth' })` 是**動畫**,下一行讀 `el.scrollTop`
 * 拿到的還是舊位置。舊實作就是這樣寫的,代價有兩個:
 *
 *   1. 進度永遠慢一次對位(唸到第 5 段時條子還停在第 4 段)。
 *   2. 最後一段的目標通常已經被夾到 `maxScroll`,那一格卻還在報倒數第二個位置
 *      —— 也就是說**進度條永遠到不了 100%**,使用者唸完最後一句看到的是 90%。
 *
 * 所以進度由**落點**算,不是由「當下的 scrollTop」算。把落點與進度一起抽出來,
 * 是因為這兩個數字必須來自同一個計算 —— 分成兩處就一定會有人只改一邊。
 */
export function followScrollTarget(opts: {
  /** 目標片段相對於捲動容器的 offsetTop */
  chunkTop: number
  scrollHeight: number
  clientHeight: number
  /** 使用者的手動滾輪偏移(跟隨中滾輪微調):自動對位仍以此為基準 */
  offset?: number
}): FollowScrollTarget {
  const maxScroll = Math.max(0, opts.scrollHeight - opts.clientHeight)
  const raw = opts.chunkTop - opts.clientHeight * FOLLOW_ANCHOR_RATIO + (opts.offset ?? 0)
  const top = Math.max(0, Math.min(raw, maxScroll))
  return { top, progress: maxScroll > 0 ? Math.min(1, top / maxScroll) : 0 }
}
