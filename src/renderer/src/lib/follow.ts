// 語音跟讀：把「聽到的逐字稿」對位到講稿中的位置
// 演算法：正規化（去標點空白）後，以滑動窗口在講稿中尋找與口語內容最相似的區段

/** 正規化：移除標點、空白、符號；英數轉小寫 */
export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .normalize('NFKC')
}

export interface FollowChunk {
  text: string // 原文片段
  start: number // 在正規化字串中的起始 index
  end: number // 正規化結束 index（不含）
}

/**
 * 把講稿切成片段：有換行依段落，無換行的長文每 ~40 字切一段。
 * 每個片段記錄其在正規化字串中的範圍，供比對後定位捲動。
 */
export function buildChunks(content: string): FollowChunk[] {
  const chunks: FollowChunk[] = []
  const lines = content.split(/\n+/)
  let normOffset = 0
  const MAX = 40

  const pushNorm = (text: string): void => {
    const norm = normalizeForMatch(text)
    if (!norm) return
    if (norm.length <= MAX) {
      chunks.push({ text, start: normOffset, end: normOffset + norm.length })
      normOffset += norm.length
    } else {
      // 長段再細切：把原文按正規化長度比例切
      let consumed = 0 // 已處理的正規化長度
      let rawIdx = 0
      while (consumed < norm.length) {
        const take = Math.min(MAX, norm.length - consumed)
        // 找 rawIdx 讓 raw 部分的正規化長度 ≈ take
        let rawEnd = rawIdx
        let acc = 0
        while (rawEnd < text.length && acc < take) {
          const ch = normalizeForMatch(text[rawEnd])
          acc += ch.length
          rawEnd++
        }
        const piece = text.slice(rawIdx, rawEnd)
        chunks.push({ text: piece, start: normOffset + consumed, end: normOffset + consumed + acc })
        consumed += acc
        rawIdx = rawEnd
      }
      normOffset += norm.length
    }
  }

  for (const line of lines) pushNorm(line)
  return chunks
}

/**
 * 在 scriptNorm 中尋找 spokenNorm 最相似的視窗位置。
 * 回傳匹配視窗的結束位置(正規化座標);品質太低回傳 -1。
 * @param backward 容許自 from 向回搜尋的字元數(預設 10;偵測「重複唸上一段」時放大)
 */
export function bestMatchPosition(
  scriptNorm: string,
  spokenNorm: string,
  from: number,
  opts?: { window?: number; minScore?: number; backward?: number }
): number {
  const win = Math.min(opts?.window ?? 24, spokenNorm.length)
  if (win < 4) return -1
  const probe = spokenNorm.slice(0, win)
  const minScore = opts?.minScore ?? 0.5

  let bestScore = 0
  let bestEnd = -1
  const searchFrom = Math.max(0, from - (opts?.backward ?? 10))
  const limit = scriptNorm.length - win
  for (let p = searchFrom; p <= limit; p++) {
    let score = 0
    for (let i = 0; i < win; i++) {
      if (scriptNorm[p + i] === probe[i]) score++
    }
    if (score > bestScore) {
      bestScore = score
      bestEnd = p + win
    }
    // 早停:接近滿分
    if (bestScore >= win * 0.95) break
  }
  if (bestScore / win < minScore) return -1
  return bestEnd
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
