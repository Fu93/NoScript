import { describe, expect, it } from 'vitest'
import { MAX_DETECTIONS_PER_SEC, shouldRunDetection } from '../detectionCadence'

describe('臉部偵測節拍', () => {
  it('第一格一定跑', () => {
    expect(shouldRunDetection(0, null)).toBe(true)
  })
  it('60 Hz 的 rAF 只跑一半:每秒約 30 次', () => {
    let last: number | null = null
    let n = 0
    for (let t = 0; t < 1000; t += 1000 / 60) if (shouldRunDetection(t, last)) { last = t; n++ }
    expect(n).toBeGreaterThanOrEqual(29)
    expect(n).toBeLessThanOrEqual(MAX_DETECTIONS_PER_SEC + 1)
  })
  it('144 Hz 的 rAF 也被壓在約 30 次/秒;30 Hz 的 rAF 每格都跑(不被量化成 20)', () => {
    const count = (hz: number): number => {
      let last: number | null = null
      let n = 0
      for (let t = 0; t < 1000; t += 1000 / hz) if (shouldRunDetection(t, last)) { last = t; n++ }
      return n
    }
    expect(count(144)).toBeLessThanOrEqual(37)
    expect(count(144)).toBeGreaterThanOrEqual(28)
    expect(count(30)).toBe(30)
  })
})
