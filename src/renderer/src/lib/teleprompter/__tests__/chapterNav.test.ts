import { describe, expect, it } from 'vitest'
import { chapterTargets, currentChapterByIndex, segmentOffsets, stepChapter } from '../chapterNav'
import { parseChapters } from '../../import/chapters'
import { TeleprompterEngine } from '../engine'
import { buildScriptModel } from '../scriptModel'

const CONTENT = '# 開場\n大家好。歡迎收看。\n\n# 重點\n第一個重點是速度。第二個重點是品質。\n\n# 結尾\n謝謝大家。'

describe('chapterNav', () => {
  it('segmentOffsets 單調不減,找不到沿用上一個', () => {
    expect(segmentOffsets('abc def ghi', ['abc', 'zzz', 'ghi'])).toEqual([0, 0, 8])
  })
  it('chapterTargets 把章節對到句子/要點索引', () => {
    const chapters = parseChapters(CONTENT)
    const model = buildScriptModel(CONTENT)
    const t = chapterTargets(CONTENT, chapters, model.sentences, model.karaokeChunks, model.bullets.map((b) => b.title))
    expect(t).toHaveLength(3)
    expect(t[0].sentence).toBe(0)
    expect(t[1].sentence).toBeGreaterThan(t[0].sentence)
    expect(t[2].sentence).toBeGreaterThanOrEqual(t[1].sentence)
  })
  it('currentChapterByIndex', () => {
    expect(currentChapterByIndex([0, 3, 6], -1)).toBe(-1)
    expect(currentChapterByIndex([2, 5], 1)).toBe(-1)
    expect(currentChapterByIndex([0, 3, 6], 4)).toBe(1)
    expect(currentChapterByIndex([0, 3, 6], 99)).toBe(2)
  })
  it('stepChapter:下一章夾在範圍內;上一章先回本章開頭', () => {
    expect(stepChapter(0, 3, 1, true)).toBe(1)
    expect(stepChapter(2, 3, 1, true)).toBe(2)
    expect(stepChapter(1, 3, -1, false)).toBe(1)
    expect(stepChapter(1, 3, -1, true)).toBe(0)
    expect(stepChapter(0, 3, -1, false)).toBe(0)
    expect(stepChapter(-1, 0, 1, true)).toBe(-1)
  })
})

describe('engine.seekTo(章節跳轉)', () => {
  const model = buildScriptModel(CONTENT)
  it('phrase:設定句子索引、清掉短語與步驟計時,completed 變 paused', () => {
    const e = new TeleprompterEngine(model, { rate: 1, scrollSpeed: 40 }, 'phrase')
    e.seekTo({ sentence: 2 })
    const s = e.getState()
    expect(s.sentenceIndex).toBe(2)
    expect(s.phraseIndex).toBe(0)
    expect(s.stepElapsedMs).toBe(0)
  })
  it('超出範圍會夾住', () => {
    const e = new TeleprompterEngine(model, { rate: 1, scrollSpeed: 40 }, 'phrase')
    e.seekTo({ sentence: 999 })
    expect(e.getState().sentenceIndex).toBe(model.sentences.length - 1)
  })
  it('karaoke / bullet', () => {
    const k = new TeleprompterEngine(model, { rate: 1, scrollSpeed: 40 }, 'karaoke')
    k.seekTo({ karaokeChunk: 1 })
    expect(k.getState().karaokeChunkIndex).toBe(Math.min(1, model.karaokeChunks.length - 1))
    expect(k.getState().karaokeWordIndex).toBe(0)
    const b = new TeleprompterEngine(model, { rate: 1, scrollSpeed: 40 }, 'bullet')
    b.seekTo({ bullet: 1 })
    expect(b.getState().bulletIndex).toBe(Math.min(1, model.bullets.length - 1))
  })
})