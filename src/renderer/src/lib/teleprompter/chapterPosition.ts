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
/**
 * 跳章時把章節標題停在容器頂端下方多少 px(OverlayApp.jumpChapter 用 tops − 這個值)。
 * locateChapter 必須把這段距離算進「已經在這一章」—— 2026-10-20 長稿 e2e 抓到:
 * 舊版判斷用 y + 8,而跳章落點是 tops − 12 → 永遠被判成「上一章的中間」,
 * 連按「下一章」第二次起就原地不動(每次都重新跳到同一章)。
 */
export const CHAPTER_JUMP_OFFSET_PX = 12

export function locateChapter(i: LocateChapterInput): { index: number; atStart: boolean } {
  if (i.chapterCount === 0) return { index: -1, atStart: true }
  if (i.mode === 'scroll') {
    const tops = i.scrollTops
    if (!tops) return { index: -1, atStart: true }
    const y = i.scrollTop
    let idx = currentChapterByIndex(tops.map((t) => Math.floor(t)), Math.floor(y) + CHAPTER_JUMP_OFFSET_PX + 8)
    // 稿子開頭就是第一章的標題(只隔著內距):還沒捲到它也算在第一章,
    // 否則一開浮層角落沒有章節標示,捲一點才冒出來(旅程審查 2026-10-19)。
    if (idx < 0 && tops[0] - y <= FIRST_CHAPTER_SLACK_PX) idx = 0
    return { index: idx, atStart: idx < 0 || y + CHAPTER_JUMP_OFFSET_PX - tops[idx] < 24 }
  }
  const starts = i.targets.map((t) => (i.mode === 'phrase' ? t.sentence : i.mode === 'karaoke' ? t.karaokeChunk : t.bullet))
  const cur =
    i.mode === 'phrase' ? i.state?.sentenceIndex ?? 0 : i.mode === 'karaoke' ? i.state?.karaokeChunkIndex ?? 0 : i.state?.bulletIndex ?? 0
  const idx = currentChapterByIndex(starts, cur)
  return { index: idx, atStart: idx < 0 || starts[idx] === cur }
}