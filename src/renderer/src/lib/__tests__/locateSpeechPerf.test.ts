import { describe, it, expect } from 'vitest'
import { buildChunks, locateSpeech, normalizeForMatch } from '../follow'

/**
 * 預算倍率:本機(開發者的機器)維持原本的嚴格預算;在 CI(環境變數 CI=true,GitHub Actions 會設)
 * 放寬 6 倍。原因:CI 的共享 runner(尤其 macOS Intel)實測比開發機慢 4~5 倍,而且冷啟動 JIT
 * 會讓第一次呼叫更慢;這組測試要抓的是**演算法退化**(例如 O(n) 變 O(n²) 會慢上百倍),不是
 * 機器快慢。所以 CI 的預算仍是 16×6≈96ms / 50×6=300ms,退化一定抓得到,而機器慢不會誤報。
 * 本機要跑嚴格版:不要設 CI 環境變數。
 * AI_TP_PERF_SLACK:在使用者的機器上以 winscripts/safe-run.ps1 限速執行(BelowNormal + CPU 上限,
 * 與使用者的其他程式共用)時由它設定的倍率;同樣只放寬機器快慢,演算法退化仍抓得到。
 */
const SCALE = process.env.CI ? 6 : Number(process.env.AI_TP_PERF_SLACK) || 1
const PER_CALL_MS = 16 * SCALE
const REBUILD_MS = 50 * SCALE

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
      expect(m).toBeLessThan(PER_CALL_MS)
    })
  }
  it('24000 字稿:rebuildIndex(normalize+buildChunks)< 50ms', () => {
    const text = gen(24000)
    // 先熱身，再取多次執行的中位數。單次量測容易把共享 runner 的排程
    // 或 GC 暫停算成演算法退化；上面的 locateSpeech 測試也用中位數。
    normalizeForMatch(text)
    buildChunks(text)
    const times: number[] = []
    for (let k = 0; k < 7; k++) {
      const t0 = performance.now()
      normalizeForMatch(text)
      buildChunks(text)
      times.push(performance.now() - t0)
    }
    const median = med(times)
    console.log(`[perf] rebuildIndex 24000 median=${median.toFixed(2)}ms max=${Math.max(...times).toFixed(2)}ms`)
    expect(median).toBeLessThan(REBUILD_MS)
  })
})
