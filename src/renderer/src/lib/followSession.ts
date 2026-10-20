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
/**
 * 同稿改版(跟讀聆聽中存檔)時,把對位游標從舊正規化文字搬到新文字(2026-10-20)。
 *
 * 舊行為:rebuildIndex 一律 pos=0 → 存一次檔,下一句話就從全稿開頭重新比對,
 * 前面若有相似句會跳回去(「單調前進」的保證被重置)。改版通常只動幾個字,
 * 所以用游標前的一小段上下文在新文字裡找「離原位置最近」的出現處;
 * 找不到(那段正好被改掉)就退回比例換算。
 */
export function carryFollowPos(oldNorm: string, oldPos: number, newNorm: string, ctxLen = 12): number {
  const pos = Math.max(0, Math.min(oldPos, oldNorm.length))
  if (pos === 0 || newNorm.length === 0) return 0
  for (let len = Math.min(ctxLen, pos); len >= 4; len--) {
    const ctx = oldNorm.slice(pos - len, pos)
    let best = -1
    for (let i = newNorm.indexOf(ctx); i >= 0; i = newNorm.indexOf(ctx, i + 1)) {
      if (best < 0 || Math.abs(i + len - pos) < Math.abs(best + len - pos)) best = i
    }
    if (best >= 0) return best + len
  }
  return Math.min(newNorm.length, Math.round((pos / Math.max(1, oldNorm.length)) * newNorm.length))
}
