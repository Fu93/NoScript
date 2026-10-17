import { describe, expect, it } from 'vitest'
import { FOLLOW_MIN_SILENCE_MS, transcribeFailureMessage } from '../followNotice'

describe('transcribeFailureMessage', () => {
  it('一般 Error:帶出原因並說明仍在聆聽', () => {
    const m = transcribeFailureMessage(new Error('worker crashed'))
    expect(m).toContain('語音辨識失敗')
    expect(m).toContain('worker crashed')
    expect(m).toContain('仍在聆聽')
  })
  it('非 Error 值(字串/undefined/物件)也不會丟例外、不會是空訊息', () => {
    for (const v of ['boom', undefined, null, {}, 42]) {
      const m = transcribeFailureMessage(v)
      expect(m.startsWith('語音辨識失敗:')).toBe(true)
      expect(m.length).toBeGreaterThan(12)
    }
  })
  it('過長訊息被截斷', () => {
    const m = transcribeFailureMessage(new Error('x'.repeat(500)))
    expect(m.length).toBeLessThan(120)
  })
  it('靜音切段門檻低於預設 750ms 但不低於 300ms', () => {
    expect(FOLLOW_MIN_SILENCE_MS).toBeLessThan(750)
    expect(FOLLOW_MIN_SILENCE_MS).toBeGreaterThanOrEqual(300)
  })
})