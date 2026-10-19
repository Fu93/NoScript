/** 中/英/混排測試稿(自寫的中性內容,非使用者講稿) */
export const ZH = '# 開場\n大家好,歡迎來到今天的分享。我們先談背景,再看數據。\n# 數據\n去年的成長率是百分之十二。今年的目標更高!最後,謝謝大家。'
export const EN =
  '# Intro\nGood morning, everyone. Dr. Smith visited https://example.com on Jan. 5, 2026 and paid $3.50. Let us begin!\n# Numbers\nRevenue grew 15.5% to $1,299,000 (e.g. in the U.S. market). Thank you.'
export const MIXED =
  '今天我們用 ChatGPT 和 Python 3.12 做 demo,網址是 https://ai.tw/x?a=1。價格 NT$1,299 元,約 15.5% 折扣。Questions? 歡迎提問!'

/** 固定種子的亂數(mulberry32),讓幀時抖動可重現 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function longZh(chars: number): string {
  const base = '我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。'
  const lines: string[] = []
  let n = 0
  let i = 0
  while (n < chars) {
    if (i % 40 === 0) lines.push(`# 第${i / 40 + 1}章`)
    lines.push(base)
    n += base.length
    i++
  }
  return lines.join('\n')
}

export function longEn(words: number): string {
  const base = 'Today we discuss how a teleprompter stays smooth and stable during long sessions, without drift or stutter.'
  const per = base.split(' ').length
  const lines: string[] = []
  for (let i = 0; i * per < words; i++) {
    if (i % 40 === 0) lines.push(`# Chapter ${i / 40 + 1}`)
    lines.push(base)
  }
  return lines.join('\n')
}
