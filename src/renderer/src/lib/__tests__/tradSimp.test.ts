import { describe, expect, it } from 'vitest'
import { FOLD_MAP, FOLD_MAP_SIZE, FOLD_PAIRS, foldChar } from '../tradSimp'

describe('tradSimp 折疊表', () => {
  const toks = FOLD_PAIRS.split(/\s+/).filter(Boolean)
  it('每個 token 恰為兩個字(來源 + 代表字)', () => {
    expect(toks.filter((t) => Array.from(t).length !== 2)).toEqual([])
  })
  it('沒有互相衝突的重複來源字,也沒有自己對自己', () => {
    const seen = new Map<string, string>()
    for (const t of toks) {
      const [a, b] = Array.from(t)
      expect(a).not.toBe(b)
      if (seen.has(a)) expect(seen.get(a)).toBe(b)
      seen.set(a, b)
    }
  })
  it('代表字本身不會再被折疊(單步折疊即收斂)', () => {
    for (const rep of new Set(FOLD_MAP.values())) {
      // 例外:無(若有,代表字應該收斂);列出以便除錯
      expect(FOLD_MAP.has(rep) ? `${rep}->${FOLD_MAP.get(rep)}` : 'ok').toBe('ok')
    }
  })
  it('涵蓋量(誠實標示:約數百高頻字,非完整簡繁轉換)', () => {
    expect(FOLD_MAP_SIZE).toBeGreaterThan(400)
  })
  it('未收錄的字原樣回傳', () => {
    expect(foldChar('龘')).toBe('龘')
    expect(foldChar('開')).toBe('开')
  })
})