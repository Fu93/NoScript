import { describe, expect, it } from 'vitest'
import { markCountedDown, recentlyCountedDown } from '../oneTimeHints'

describe('播放倒數與錄影 3-2-1 去重', () => {
  it('倒數去重:錄影前 3-2-1 剛跑完 15 秒內視為已倒數', () => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    }
    expect(recentlyCountedDown(1_000_000)).toBe(false)
    markCountedDown(1_000_000)
    expect(recentlyCountedDown(1_005_000)).toBe(true)
    expect(recentlyCountedDown(1_020_000)).toBe(false)
  })
})
