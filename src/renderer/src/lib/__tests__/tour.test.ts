import { describe, expect, it } from 'vitest'
import { TOUR_STEPS, nextStepIndex, parseTourRecord, shouldAutoStartTour } from '../tour'

describe('tour 狀態', () => {
  it('3 步,順序是 講稿→浮層→分享前測試', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(['script', 'overlay', 'precheck'])
  })
  it('第一次自動開始;done/skipped 不再出現', () => {
    expect(shouldAutoStartTour(null)).toBe(true)
    expect(shouldAutoStartTour({ state: 'done' })).toBe(false)
    expect(shouldAutoStartTour({ state: 'skipped' })).toBe(false)
  })
  it('舊版「稍後再說」紀錄讀進來當跳過:永不自動出現', () => {
    const rec = parseTourRecord('{"state":"snoozed","until":1}')
    expect(rec).toEqual({ state: 'skipped' })
    expect(shouldAutoStartTour(rec)).toBe(false)
  })
  it('壞掉的紀錄當作沒有', () => {
    expect(parseTourRecord('{oops')).toBeNull()
    expect(parseTourRecord('{"state":"done"}')).toEqual({ state: 'done' })
  })
  it('浮層步驟有「開啟/關閉」兩種文字', () => {
    const s = TOUR_STEPS.find((x) => x.id === 'overlay')!
    expect(s.actionLabel).toBe('顯示浮層')
    expect(s.actionLabelWhenOn).toBe('關閉浮層')
  })
  it('nextStepIndex 走到最後回 null', () => {
    expect(nextStepIndex(0)).toBe(1)
    expect(nextStepIndex(2)).toBeNull()
  })
})