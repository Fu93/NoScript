/**
 * followSession.ts — useFollowMode 裡不依賴 React 的純邏輯(可在 node 環境單元測試)。
 * 自 useFollowMode 抽出,行為不變。
 */
import { chunkAtPosition, locateSpeech, normalizeForMatch, type FollowChunk } from './follow'

export type FollowStatusLike = 'idle' | 'loading' | 'listening' | 'error'

/** 滾輪微調偏移的上限(±px) */
export const FOLLOW_OFFSET_LIMIT = 3000

export function clampFollowOffset(current: number, deltaY: number): number {
  const next = current + deltaY
  if (Number.isNaN(next)) return current
  return Math.max(-FOLLOW_OFFSET_LIMIT, Math.min(FOLLOW_OFFSET_LIMIT, next))
}

/** 載入中或聆聽中不得重複啟動 */
export function canStartFollow(status: FollowStatusLike): boolean {
  return status === 'idle' || status === 'error'
}

export function nextToggleAction(status: FollowStatusLike): 'start' | 'stop' {
  return canStartFollow(status) ? 'start' : 'stop'
}

export interface FollowIndex {
  chunks: FollowChunk[]
  norm: string
  pos: number
}

/**
 * 一段辨識結果要不要對位、對到哪。
 * 太短(<4 字)不動作;命中時回傳新的稿內位置與 chunk 索引(呼叫端負責寫回 pos 與捲動)。
 */
export function evaluateFollowTranscript(
  f: FollowIndex,
  text: string
): { pos: number; chunkIndex: number; kind: string } | null {
  const spoken = normalizeForMatch(text)
  if (spoken.length < 4) return null
  const hit = locateSpeech(f.norm, spoken, f.pos)
  if (!hit) return null
  return { pos: hit.pos, chunkIndex: chunkAtPosition(f.chunks, Math.max(0, hit.pos - 1)), kind: hit.kind }
}