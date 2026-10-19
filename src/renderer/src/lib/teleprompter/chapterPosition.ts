/**
 * chapterPosition.ts — 浮層「目前在第幾章 / 是否在章首」的純判斷(自 OverlayApp 抽出,行為不變)。
 * 需要 DOM 的部分(量章節像素位置)留在呼叫端,這裡只吃量好的數字。
 */
import { currentChapterByIndex } from './chapterNav'

export type ChapterMode = 'scroll' | 'phrase' | 'karaoke' | 'bullet'

export interface ChapterTarget {
  sentence: number
  karaokeChunk: number
  bullet: number
}

export interface LocateChapterInput {
  mode: ChapterMode
  chapterCount: number
  /** scroll 模式各章的像素位置;量不到為 null */
  scrollTops: number[] | null
  scrollTop: number
  targets: ChapterTarget[]
  state: { sentenceIndex: number; karaokeChunkIndex: number; bulletIndex: number } | null
}

/** 第一章標題離目前捲動位置在這個距離內,就視為「已在第一章」 */
export const FIRST_CHAPTER_SLACK_PX = 64

export function locateChapter(i: LocateChapterInput): { index: number; atStart: boolean } {
  if (i.chapterCount === 0) return { index: -1, atStart: true }
  if (i.mode === 'scroll') {
    const tops = i.scrollTops
    if (!tops) return { index: -1, atStart: true }
    const y = i.scrollTop
    let idx = currentChapterByIndex(tops.map((t) => Math.floor(t)), Math.floor(y) + 8)
    // 稿子開頭就是第一章的標題(只隔著內距):還沒捲到它也算在第一章,
    // 否則一開浮層角落沒有章節標示,捲一點才冒出來(旅程審查 2026-10-19)。
    if (idx < 0 && tops[0] - y <= FIRST_CHAPTER_SLACK_PX) idx = 0
    return { index: idx, atStart: idx < 0 || y - tops[idx] < 24 }
  }
  const starts = i.targets.map((t) => (i.mode === 'phrase' ? t.sentence : i.mode === 'karaoke' ? t.karaokeChunk : t.bullet))
  const cur =
    i.mode === 'phrase' ? i.state?.sentenceIndex ?? 0 : i.mode === 'karaoke' ? i.state?.karaokeChunkIndex ?? 0 : i.state?.bulletIndex ?? 0
  const idx = currentChapterByIndex(starts, cur)
  return { index: idx, atStart: idx < 0 || starts[idx] === cur }
}