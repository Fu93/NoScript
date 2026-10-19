import { describe, expect, it } from 'vitest'
import { buildScriptModel } from '../scriptModel'
import { blankHeadingLines, isHeadingLine } from '../chapterText'
import { chapterTargets } from '../chapterNav'
import { TeleprompterEngine } from '../engine'
import { parseChapters } from '../../import/chapters'
import { buildChunks, normalizeForMatch } from '../../follow'

const WITH = '# 開場\n大家好,歡迎來到今天的分享。先講結論:準備好稿子。\n## 第二章 練習\n第一步,把稿子唸出聲音。最後,謝謝大家。'
const WITHOUT = '大家好,歡迎來到今天的分享。先講結論:準備好稿子。\n第一步,把稿子唸出聲音。最後,謝謝大家。'

describe('章節標題不是台詞(逐句/逐詞/跟讀/時長)', () => {
  it('isHeadingLine / blankHeadingLines 與章節規則一致,行數不變', () => {
    expect(isHeadingLine('# 開場')).toBe(true)
    expect(isHeadingLine('### 三')).toBe(true)
    expect(isHeadingLine('#開場')).toBe(false) // 與 parseChapters 相同:要有空白才算章節
    expect(isHeadingLine('C# 很好')).toBe(false)
    const b = blankHeadingLines(WITH)
    expect(b.split('\n')).toHaveLength(WITH.split('\n').length)
    expect(b).not.toContain('開場')
  })

  it('逐句短語:第一句是真正的台詞,不是「開場」;標題不出現在任何句子或短語', () => {
    const m = buildScriptModel(WITH)
    expect(m.sentences[0]).toContain('大家好')
    expect(m.sentences.some((s) => /開場|第二章/.test(s))).toBe(false)
    expect(m.phrases.flat().some((p) => /開場|第二章/.test(p.text))).toBe(false)
  })

  it('逐詞高亮:標題不成為詞塊', () => {
    const m = buildScriptModel(WITH)
    expect(m.karaokeChunks.some((c) => /開場|第二章/.test(c))).toBe(false)
    expect(m.karaokeWordChunks.flat().some((w) => w.includes('#'))).toBe(false)
  })

  it('剩餘時間/語速:有無章節標題結果相同', () => {
    for (const mode of ['phrase', 'karaoke'] as const) {
      const a = new TeleprompterEngine(buildScriptModel(WITH), { rate: 1, scrollSpeed: 60 }, mode)
      const b = new TeleprompterEngine(buildScriptModel(WITHOUT), { rate: 1, scrollSpeed: 60 }, mode)
      expect(a.getRemainingMs(), mode).toBe(b.getRemainingMs())
    }
  })

  it('章節跳轉:每章的目標是該章第一句台詞', () => {
    const m = buildScriptModel(WITH)
    const ch = parseChapters(WITH)
    const t = chapterTargets(WITH, ch, m.sentences, m.karaokeChunks, m.bullets.map((x) => x.title))
    expect(ch).toHaveLength(2)
    expect(m.sentences[t[0].sentence]).toContain('大家好')
    expect(m.sentences[t[1].sentence]).toContain('第一步')
    expect(m.karaokeChunks[t[1].karaokeChunk]).toContain('第一步')
  })

  it('語音跟讀:標題留在畫面(長度 0 的 chunk),不參與對位字串', () => {
    const chunks = buildChunks(WITH)
    const heading = chunks.find((c) => c.text.startsWith('# 開場'))!
    expect(heading.start).toBe(heading.end)
    const total = chunks.reduce((n, c) => n + (c.end - c.start), 0)
    expect(total).toBe(normalizeForMatch(blankHeadingLines(WITH)).length)
  })
})

describe('連續捲動:開浮層時就在第一章(角落標示不缺席)', () => {
  it('第一章標題就在頂端內距內 → index 0;真的還沒到(前面有一大段)→ -1', async () => {
    const { locateChapter } = await import('../chapterPosition')
    const base = { mode: 'scroll' as const, chapterCount: 2, targets: [], state: null }
    expect(locateChapter({ ...base, scrollTops: [20, 400], scrollTop: 0 }).index).toBe(0)
    expect(locateChapter({ ...base, scrollTops: [600, 900], scrollTop: 0 }).index).toBe(-1)
  })
})
