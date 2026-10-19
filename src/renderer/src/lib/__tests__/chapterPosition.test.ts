import { describe, expect, it } from 'vitest'
import { locateChapter } from '../teleprompter/chapterPosition'

const T = [
  { sentence: 0, karaokeChunk: 0, bullet: 0 },
  { sentence: 5, karaokeChunk: 8, bullet: 2 },
  { sentence: 9, karaokeChunk: 15, bullet: 4 }
]
const base = { chapterCount: 3, scrollTops: [0, 400, 900], scrollTop: 0, targets: T, state: { sentenceIndex: 0, karaokeChunkIndex: 0, bulletIndex: 0 } }

describe('locateChapter:目前在第幾章、是否在章首', () => {
  it('沒有章節 → -1 且視為章首', () => {
    expect(locateChapter({ ...base, mode: 'scroll', chapterCount: 0 })).toEqual({ index: -1, atStart: true })
  })
  it('scroll:依像素位置判斷(位置 + 8 的容差)', () => {
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 0 })).toEqual({ index: 0, atStart: true })
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 395 }).index).toBe(1) // 395+8 >= 400
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 600 }).index).toBe(1)
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 950 }).index).toBe(2)
  })
  it('scroll:離章首 24px 內算章首,超過不算', () => {
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 410 }).atStart).toBe(true)
    expect(locateChapter({ ...base, mode: 'scroll', scrollTop: 430 }).atStart).toBe(false)
  })
  it('scroll:量不到章節位置(DOM 還沒好)→ -1、章首', () => {
    expect(locateChapter({ ...base, mode: 'scroll', scrollTops: null, scrollTop: 600 })).toEqual({ index: -1, atStart: true })
  })
  it('scroll:小數像素取整後比較', () => {
    expect(locateChapter({ ...base, mode: 'scroll', scrollTops: [0.9, 400.7, 900.2], scrollTop: 392.9 }).index).toBe(1)
  })
  it('phrase:用句索引;剛好在章首句 → atStart', () => {
    expect(locateChapter({ ...base, mode: 'phrase', state: { sentenceIndex: 5, karaokeChunkIndex: 0, bulletIndex: 0 } })).toEqual({ index: 1, atStart: true })
    expect(locateChapter({ ...base, mode: 'phrase', state: { sentenceIndex: 7, karaokeChunkIndex: 0, bulletIndex: 0 } })).toEqual({ index: 1, atStart: false })
  })
  it('karaoke:用詞塊索引', () => {
    expect(locateChapter({ ...base, mode: 'karaoke', state: { sentenceIndex: 0, karaokeChunkIndex: 16, bulletIndex: 0 } }).index).toBe(2)
  })
  it('bullet:用要點索引', () => {
    expect(locateChapter({ ...base, mode: 'bullet', state: { sentenceIndex: 0, karaokeChunkIndex: 0, bulletIndex: 3 } }).index).toBe(1)
  })
  it('引擎狀態還沒有(null)→ 以 0 計', () => {
    expect(locateChapter({ ...base, mode: 'phrase', state: null })).toEqual({ index: 0, atStart: true })
  })
})
describe('locateChapter — 跳章落點(2026-10-20 回歸)', () => {
  it('跳章停在 tops − CHAPTER_JUMP_OFFSET_PX:判成「該章開頭」,再按下一章才會前進', async () => {
    const { locateChapter, CHAPTER_JUMP_OFFSET_PX } = await import('../teleprompter/chapterPosition')
    const { stepChapter } = await import('../teleprompter/chapterNav')
    const tops = [40, 4257, 8474, 12691]
    let y = 0
    let cur = locateChapter({ mode: 'scroll', chapterCount: 4, scrollTops: tops, scrollTop: y, targets: [], state: null })
    const visited: number[] = []
    for (let k = 0; k < 3; k++) {
      const target = stepChapter(cur.index, 4, 1, cur.atStart)
      y = tops[target]! - CHAPTER_JUMP_OFFSET_PX
      cur = locateChapter({ mode: 'scroll', chapterCount: 4, scrollTops: tops, scrollTop: y, targets: [], state: null })
      visited.push(cur.index)
      expect(cur.atStart).toBe(true)
    }
    expect(visited).toEqual([1, 2, 3])
  })
})
