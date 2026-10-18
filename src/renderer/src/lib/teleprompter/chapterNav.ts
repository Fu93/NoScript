/**
 * chapterNav.ts — 章節 ↔ 各顯示模式位置 的換算(純函式)。
 * scroll 模式需要 DOM 量測,由浮層自己處理;這裡處理 phrase / karaoke / bullet 三種以索引定位的模式。
 */
import type { Chapter } from '../import/chapters'

export interface ChapterTarget {
  sentence: number
  karaokeChunk: number
  bullet: number
}

/** 依序在 content 裡找每個片段的起點;找不到的沿用上一個位置(單調不減) */
export function segmentOffsets(content: string, segments: string[]): number[] {
  const out: number[] = []
  let cursor = 0
  for (const s of segments) {
    const probe = s.trim().slice(0, 12)
    const at = probe ? content.indexOf(probe, cursor) : -1
    if (at >= 0) {
      out.push(at)
      cursor = at
    } else out.push(cursor)
  }
  return out
}

/** 第一個起點 >= offset 的片段索引;全部都在它之前就回最後一個 */
function firstAtOrAfter(offsets: number[], offset: number): number {
  for (let i = 0; i < offsets.length; i++) if (offsets[i] >= offset) return i
  return Math.max(0, offsets.length - 1)
}

export function chapterTargets(
  content: string,
  chapters: Chapter[],
  sentences: string[],
  karaokeChunks: string[],
  bulletTitles: string[]
): ChapterTarget[] {
  const sOff = segmentOffsets(content, sentences)
  const kOff = segmentOffsets(content, karaokeChunks)
  const len = Math.max(1, content.length)
  return chapters.map((c) => {
    // 要點:優先用標題完全相同的那一點;沒有就依位置比例
    const byTitle = bulletTitles.findIndex((t) => t.trim() === c.title.trim())
    const bullet =
      byTitle >= 0 ? byTitle : Math.min(Math.max(0, bulletTitles.length - 1), Math.floor((c.offset / len) * bulletTitles.length))
    return { sentence: firstAtOrAfter(sOff, c.offset), karaokeChunk: firstAtOrAfter(kOff, c.offset), bullet }
  })
}

/** 目前索引屬於第幾章(以「章節起點索引 <= 目前索引」判斷);還沒到第一章回 -1 */
export function currentChapterByIndex(starts: number[], index: number): number {
  let idx = -1
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] <= index) idx = i
    else break
  }
  return idx
}

/** 上一章/下一章的目標:上一章在章內走超過一點時先回到本章開頭 */
export function stepChapter(current: number, total: number, dir: 1 | -1, atChapterStart: boolean): number {
  if (total <= 0) return -1
  if (dir === 1) return Math.min(total - 1, current + 1)
  if (current <= 0) return 0
  return atChapterStart ? current - 1 : current
}