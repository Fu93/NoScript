import { describe, it, expect } from 'vitest'
import { buildChunks, locateSpeech, normalizeForMatch } from '../follow'

/** 最壞情況耗時:一次轉錄對位不得佔滿一幀(16ms)——對位在 renderer 主執行緒同步執行。 */
function gen(n: number, seed = 7): string {
  let s = seed
  const rnd = (): number => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const pool = Array.from('我們今天要討論的是如何在有限的時間內把重要的訊息清楚地傳達給每一位聽眾並且保持自然的節奏與語氣')
  let out = ''
  while (out.length < n) {
    out += pool[Math.floor(rnd() * pool.length)]
    if (rnd() < 0.04) out += '\n'
  }
  return out
}
const med = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]

describe('locateSpeech 最壞情況耗時', () => {
  for (const n of [5000, 10000, 20000, 24000]) {
    it(`${n} 字稿:near+far 全失敗(雜訊轉錄)單次 < 16ms`, () => {
      const text = gen(n)
      const norm = normalizeForMatch(text)
      const noise = normalizeForMatch('The quick brown fox jumps over the lazy dog again and again')
      const times: number[] = []
      for (let k = 0; k < 15; k++) {
        const t0 = performance.now()
        locateSpeech(norm, noise, Math.floor(norm.length / 2))
        times.push(performance.now() - t0)
      }
      const m = med(times)
      console.log(`[perf] locateSpeech worst n=${norm.length} median=${m.toFixed(2)}ms max=${Math.max(...times).toFixed(2)}ms`)
      expect(m).toBeLessThan(16)
    })
  }
  it('24000 字稿:rebuildIndex(normalize+buildChunks)< 50ms', () => {
    const text = gen(24000)
    const t0 = performance.now()
    normalizeForMatch(text)
    buildChunks(text)
    const d = performance.now() - t0
    console.log(`[perf] rebuildIndex 24000 = ${d.toFixed(2)}ms`)
    expect(d).toBeLessThan(50)
  })
})