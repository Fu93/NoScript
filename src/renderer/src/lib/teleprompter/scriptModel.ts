/**
 * scriptModel.ts — 把講稿一次性加工成四種顯示模式所需的資料
 *
 * phrase 模式:語義切塊後的句子/短語樹(semanticChunker)
 * karaoke 模式:chunk + 逐詞(modeTransforms.buildKaraokeChunks)
 * bullet 模式:Markdown 大綱或段落要點(bulletGenerator,空結果退 fallback)
 * scroll 模式:原始內容
 */

import { createSemanticChunker } from './semanticChunker'
import type { Phrase } from './semanticChunker'
import { generateBullets } from './bulletGenerator'
import { buildKaraokeChunks, buildBulletFallback } from './modeTransforms'
import { blankHeadingLines } from './chapterText'
import { protectTokens } from './protectTokens'

export interface OverlayBullet {
  title: string
  subPoints: string[]
}

export interface ScriptModel {
  content: string
  sentences: string[]
  /** 每句切出的短語陣列,phrases[sentenceIndex][phraseIndex] */
  phrases: Phrase[][]
  karaokeChunks: string[]
  karaokeWordChunks: string[][]
  /** 與 karaokeWordChunks 對齊:true = 該詞之前在原文裡有空白(渲染層的詞距來源) */
  karaokeTokenSpacing: boolean[][]
  bullets: OverlayBullet[]
}

const chunker = createSemanticChunker()

const LEADING_CLOSE = /^[\s,.;:!?、，。；：！？)）」』】》…]+/u

/**
 * 短語開頭的收尾標點(",約 15.5% 折扣。")掛回前一個短語:停頓發生在標點**之後**,
 * 逗號開頭的一行唸起來像斷錯句。整個短語都是標點時直接併進前一個。
 */
function attachLeadingPunct(ps: Phrase[]): Phrase[] {
  const out: Phrase[] = []
  for (const ph of ps) {
    const m = ph.text.match(LEADING_CLOSE)
    const prev = out[out.length - 1]
    if (m && prev) {
      const lead = m[0].trim()
      const rest = ph.text.slice(m[0].length)
      prev.text += lead
      const pw = prev.words
      if (pw.length > 0) pw[pw.length - 1] += lead
      const words = [...ph.words]
      while (words.length > 0 && LEADING_CLOSE.test(words[0] ?? '') && (words[0] ?? '').replace(LEADING_CLOSE, '') === '') words.shift()
      if (rest.trim()) out.push({ ...ph, text: rest, words })
      continue
    }
    out.push({ ...ph, words: [...ph.words] })
  }
  return out
}

export function buildScriptModel(content: string): ScriptModel {
  // 章節標題不是台詞:切句與逐詞都用去掉標題行的內容(章節只在角落顯示,見 OverlayApp 的 chapter badge)
  // 網址/金額/縮寫先換成單一佔位詞,切完再還原(見 protectTokens.ts 的實測問題)
  const { text: speakable, restore } = protectTokens(blankHeadingLines(content ?? ''))
  const raw = chunker.processScript(speakable)
  const processed = {
    sentences: raw.sentences.map(restore),
    phrases: raw.phrases.map((ps) =>
      attachLeadingPunct(
        ps.map((ph) => ({
          ...ph,
          text: restore(ph.text),
          words: ph.words.map(restore),
          emphasis: ph.emphasis ? restore(ph.emphasis) : ph.emphasis
        }))
      )
    )
  }
  const k = buildKaraokeChunks(speakable)
  const chunks = k.chunks.map(restore)
  const wordChunks = k.wordChunks.map((ws) => ws.map(restore))
  const spacing = k.spacing
  const generated = generateBullets(content ?? '')
  const bullets: OverlayBullet[] =
    generated.length > 0
      ? generated.map((b) => ({ title: b.title || b.text, subPoints: b.subPoints }))
      : buildBulletFallback(content ?? '').map((b) => ({ title: b.text, subPoints: [] }))

  return {
    content: content ?? '',
    sentences: processed.sentences,
    phrases: processed.phrases,
    karaokeChunks: chunks,
    karaokeWordChunks: wordChunks,
    karaokeTokenSpacing: spacing,
    bullets
  }
}
