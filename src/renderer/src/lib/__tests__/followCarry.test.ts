/** 跟讀聆聽中存檔(同稿改版):對位游標接手,不歸零(2026-10-20) */
import { describe, expect, it } from 'vitest'
import { buildChunks, normalizeForMatch } from '../follow'
import { carryFollowPos, evaluateFollowTranscript } from '../followSession'

const V1 = '感謝大家今天來到這裡。我們先看數據的部分。接著談產品規劃與時程。感謝大家今天來到這裡。最後回答提問。'
const V2 = V1.replace('產品規劃', '產品路線規劃')
const idx = (t: string, pos = 0) => ({ chunks: buildChunks(t), norm: normalizeForMatch(t), pos })

describe('carryFollowPos', () => {
  it('改動在游標之前:游標跟著平移到同一段文字之後', () => {
    const a = idx(V1)
    const hit = evaluateFollowTranscript(a, '接著談產品規劃與時程')!
    a.pos = hit.pos
    const b = idx(V2)
    const p = carryFollowPos(a.norm, a.pos, b.norm)
    expect(b.norm.slice(p - 4, p)).toBe(a.norm.slice(a.pos - 4, a.pos))
    expect(p).toBe(a.pos + normalizeForMatch('路線').length)
  })
  it('接手後重複句不會跳回開頭那一次(舊版 pos=0 會)', () => {
    const a = idx(V1)
    a.pos = evaluateFollowTranscript(a, '接著談產品規劃與時程')!.pos
    const carried = idx(V2, carryFollowPos(a.norm, a.pos, normalizeForMatch(V2)))
    const reset = idx(V2, 0)
    const said = '感謝大家今天來到這裡'
    const hc = evaluateFollowTranscript(carried, said)!
    const hr = evaluateFollowTranscript(reset, said)!
    expect(hc.pos).toBeGreaterThan(carried.pos)
    expect(hr.pos).toBeLessThan(carried.pos) // 舊行為:跳回第一句
  })
  it('上下文被改掉 → 退回比例;邊界值', () => {
    expect(carryFollowPos('abcdefghij', 5, 'zzzzzzzzzzzzzzzzzzzz')).toBe(10)
    expect(carryFollowPos('abc', 0, 'abcdef')).toBe(0)
    expect(carryFollowPos('abc', 3, '')).toBe(0)
  })
})
