import { describe, expect, it } from 'vitest'
import { TOUR_STEPS, SNOOZE_MS, nextStepIndex, parseTourRecord, shouldAutoStartTour } from '../tour'

describe('tour 狀態', () => {
  it('3 步,順序是 講稿→浮層→分享前測試', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(['script', 'overlay', 'precheck'])
  })
  it('第一次自動開始;done/skipped 不再出現', () => {
    expect(shouldAutoStartTour(null, 1)).toBe(true)
    expect(shouldAutoStartTour({ state: 'done' }, 1)).toBe(false)
    expect(shouldAutoStartTour({ state: 'skipped' }, 1e15)).toBe(false)
  })
  it('稍後再說:到期前不出現,到期後出現', () => {
    const rec = { state: 'snoozed' as const, until: 1000 + SNOOZE_MS }
    expect(shouldAutoStartTour(rec, 1000)).toBe(false)
    expect(shouldAutoStartTour(rec, 1000 + SNOOZE_MS)).toBe(true)
  })
  it('壞掉的紀錄當作沒有', () => {
    expect(parseTourRecord('{oops')).toBeNull()
    expect(parseTourRecord('{"state":"snoozed"}')).toBeNull()
    expect(parseTourRecord('{"state":"done"}')).toEqual({ state: 'done' })
  })
  it('nextStepIndex 走到最後回 null', () => {
    expect(nextStepIndex(0)).toBe(1)
    expect(nextStepIndex(2)).toBeNull()
  })
})