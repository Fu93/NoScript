import { describe, expect, it } from 'vitest'
import { buildChunks, normalizeForMatch } from '../follow'
import { FOLLOW_OFFSET_LIMIT, canStartFollow, clampFollowOffset, evaluateFollowTranscript, nextToggleAction } from '../followSession'

const SCRIPT = '大家好,今天我們來談談如何製作一支清楚的教學影片。第一步是先寫好講稿,第二步是準備錄影環境。最後別忘了預錄測試。'
const mk = (): { chunks: ReturnType<typeof buildChunks>; norm: string; pos: number } => ({ chunks: buildChunks(SCRIPT), norm: normalizeForMatch(SCRIPT), pos: 0 })

describe('clampFollowOffset:滾輪微調偏移', () => {
  it('累加並夾在 ±3000', () => {
    expect(clampFollowOffset(0, 120)).toBe(120)
    expect(clampFollowOffset(2950, 500)).toBe(FOLLOW_OFFSET_LIMIT)
    expect(clampFollowOffset(-2950, -500)).toBe(-FOLLOW_OFFSET_LIMIT)
  })
  it('NaN / 無限大的輸入不污染狀態', () => {
    expect(clampFollowOffset(10, NaN)).toBe(10)
    expect(clampFollowOffset(10, Infinity)).toBe(FOLLOW_OFFSET_LIMIT)
  })
})

describe('canStartFollow / nextToggleAction:狀態機', () => {
  it('只有 idle / error 能啟動;loading / listening 不重複啟動', () => {
    expect(canStartFollow('idle')).toBe(true)
    expect(canStartFollow('error')).toBe(true)
    expect(canStartFollow('loading')).toBe(false)
    expect(canStartFollow('listening')).toBe(false)
  })
  it('toggle:idle/error → start;loading/listening → stop', () => {
    expect(nextToggleAction('idle')).toBe('start')
    expect(nextToggleAction('error')).toBe('start')
    expect(nextToggleAction('loading')).toBe('stop')
    expect(nextToggleAction('listening')).toBe('stop')
  })
})

describe('evaluateFollowTranscript:唸到哪對位到哪', () => {
  it('太短(<4 字)的辨識結果不動作', () => {
    expect(evaluateFollowTranscript(mk(), '嗯')).toBeNull()
    expect(evaluateFollowTranscript(mk(), '好的')).toBeNull()
  })
  it('唸出稿子開頭 → 命中,位置前進,chunk 為第一段', () => {
    const f = mk()
    const r = evaluateFollowTranscript(f, '大家好今天我們來談談如何製作一支清楚的教學影片')
    expect(r).not.toBeNull()
    expect(r!.pos).toBeGreaterThan(0)
    expect(r!.chunkIndex).toBe(0)
  })
  it('接著唸後面的句子 → 位置單調前進、chunk 不倒退', () => {
    const f = mk()
    const a = evaluateFollowTranscript(f, '大家好今天我們來談談如何製作一支清楚的教學影片')!
    f.pos = a.pos
    const b = evaluateFollowTranscript(f, '第一步是先寫好講稿第二步是準備錄影環境')!
    expect(b.pos).toBeGreaterThan(a.pos)
    expect(b.chunkIndex).toBeGreaterThanOrEqual(a.chunkIndex)
  })
  it('跟稿子無關的雜訊 → 不動作(位置不變)', () => {
    const f = mk()
    expect(evaluateFollowTranscript(f, 'the quick brown fox jumps over the lazy dog')).toBeNull()
  })
  it('空稿 → 不動作也不丟錯', () => {
    expect(evaluateFollowTranscript({ chunks: [], norm: '', pos: 0 }, '大家好今天我們來談談')).toBeNull()
  })
})