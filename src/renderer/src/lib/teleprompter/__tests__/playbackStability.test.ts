/**
 * 長時間播放穩定性 + 長稿效能基準(2026-10-19)。
 *
 * 漂移:引擎是 time-based(每幀依真實 dt 推進),但舊版每換一步把 stepElapsed 歸零,
 * 丟掉「這一幀超出步長的那一截」—— 每步平均丟半幀。30 分鐘數千步就累積成數十秒:
 * 畫面比講者慢、剩餘時間永遠估短。這裡用固定種子的抖動幀時(8~40ms,模擬掉幀)
 * 模擬 30 分鐘,量「理論剩餘 − 引擎剩餘」。
 *
 * 效能門檻刻意寬鬆(約實測值 5~10 倍):它們是**退化警報**,不是微基準;
 * 實測值寫在 docs/research/playback-stability.md 的量測表。
 */
import { describe, it, expect } from 'vitest'
import { buildScriptModel } from '../scriptModel'
import { TeleprompterEngine } from '../engine'
import { longEn, longZh, rng } from './fixtures/bilingual'

/** 限速執行(winscripts/safe-run.ps1 設 AI_TP_PERF_SLACK)時放寬計時預算;平常 = 1,維持嚴格 */
const SLACK = Number(process.env.AI_TP_PERF_SLACK) || 1
const THIRTY_MIN = 30 * 60 * 1000

function simulate(
  mode: 'phrase' | 'karaoke' | 'scroll',
  content: string,
  durationMs: number,
  seed = 7
): { drift: number; wallElapsedMs: number; maxFrameCostMs: number; steps: number; e: TeleprompterEngine } {
  const model = buildScriptModel(content)
  const e = new TeleprompterEngine(
    model,
    { rate: 1, scrollSpeed: 40, totalH: 10_000_000, wrapH: 400, lineHeightPx: 51, maxTickDtMs: 100 },
    mode
  )
  const total0 = e.getRemainingMs() ?? 0
  const r = rng(seed)
  e.play()
  let t = 1000
  e.tick(t)
  let steps = 0
  let maxFrameCostMs = 0
  let last = -1
  while (t - 1000 < durationMs && e.getState().status === 'playing') {
    t += 8 + r() * 32
    const a = performance.now()
    e.tick(t)
    const cost = performance.now() - a
    if (cost > maxFrameCostMs) maxFrameCostMs = cost
    const idx = e.getState().karaokeWordIndex + e.getState().phraseIndex * 1000 + e.getState().sentenceIndex * 1e6
    if (idx !== last) steps++
    last = idx
  }
  const played = e.getState().elapsedMs
  const drift = total0 - played - (e.getRemainingMs() ?? 0)
  return { drift, wallElapsedMs: t - 1000, maxFrameCostMs, steps, e }
}

describe('30 分鐘模擬播放:無漂移', () => {
  it('逐詞高亮(英文長稿):30 分鐘後剩餘時間誤差 < 1 幀', () => {
    const { drift, wallElapsedMs, steps, e } = simulate('karaoke', longEn(20_000), THIRTY_MIN)
    expect(steps).toBeGreaterThan(4000) // 確實走了數千步
    expect(Math.abs(e.getState().elapsedMs - wallElapsedMs)).toBeLessThan(1)
    expect(Math.abs(drift)).toBeLessThan(50)
  })
  it('逐詞高亮(中文長稿)', () => {
    const { drift } = simulate('karaoke', longZh(100_000), THIRTY_MIN, 11)
    expect(Math.abs(drift)).toBeLessThan(50)
  })
  it('逐句短語(中文長稿)', () => {
    const { drift, steps } = simulate('phrase', longZh(100_000), THIRTY_MIN, 13)
    expect(steps).toBeGreaterThan(500)
    expect(Math.abs(drift)).toBeLessThan(50)
  })
  it('連續捲動:位置 = 速度 × 播放時間(次像素誤差)', () => {
    const { e, wallElapsedMs } = simulate('scroll', longEn(20_000), THIRTY_MIN, 17)
    const st = e.getState()
    expect(Math.abs(st.scrollPos - (40 * wallElapsedMs) / 1000)).toBeLessThan(0.01)
  })
  it('每幀 tick 成本(含長稿)遠低於一幀預算', () => {
    const { maxFrameCostMs } = simulate('phrase', longZh(100_000), 60_000, 19)
    expect(maxFrameCostMs).toBeLessThan(4 * SLACK)
  })
})

describe('60 分鐘模擬播放(2026-10-20):中英 × phrase/karaoke/scroll,bullet 不自動推進', () => {
  const SIXTY_MIN = 60 * 60 * 1000
  for (const [lang, content] of [['zh', longZh(100_000)], ['en', longEn(20_000)]] as const) {
    for (const mode of ['phrase', 'karaoke'] as const) {
      it(`${mode}(${lang}):60 分鐘剩餘時間誤差 < 1 幀、仍在播放`, () => {
        const { drift, wallElapsedMs, e } = simulate(mode, content, SIXTY_MIN, 23)
        console.log(`[sim60] ${mode}/${lang} drift=${drift.toFixed(3)}ms elapsed=${Math.round(e.getState().elapsedMs)}`)
        expect(e.getState().status).toBe('playing')
        expect(Math.abs(e.getState().elapsedMs - wallElapsedMs)).toBeLessThan(1)
        expect(Math.abs(drift)).toBeLessThan(50)
      })
    }
    it(`scroll(${lang}):60 分鐘位置 = 速度 × 時間`, () => {
      const { e, wallElapsedMs } = simulate('scroll', content, SIXTY_MIN, 29)
      const st = e.getState()
      expect(Math.abs(st.scrollPos - (40 * wallElapsedMs) / 1000)).toBeLessThan(0.02)
    })
  }
  it('bullet:60 分鐘 tick 不推進、不播放', () => {
    const e = new TeleprompterEngine(buildScriptModel(longZh(5000)), { rate: 1, scrollSpeed: 40 }, 'bullet')
    e.play()
    for (let t = 0; t < SIXTY_MIN; t += 1000) e.tick(t)
    expect(e.getState().status).not.toBe('playing')
    expect(e.getState().bulletIndex).toBe(0)
  })
})

describe('長稿效能基準', () => {
  it('10 萬字中文:建模 < 1.5s、建引擎 < 0.5s、getRemainingMs < 5ms', () => {
    const src = longZh(100_000)
    let a = performance.now()
    const m = buildScriptModel(src)
    const build = performance.now() - a
    a = performance.now()
    const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 40 }, 'phrase')
    const ctor = performance.now() - a
    a = performance.now()
    for (let i = 0; i < 20; i++) e.getRemainingMs()
    const rem = (performance.now() - a) / 20
    console.log(`[bench] zh100k build=${build.toFixed(0)}ms ctor=${ctor.toFixed(0)}ms remaining=${rem.toFixed(2)}ms sentences=${m.sentences.length}`)
    expect(build).toBeLessThan(1500 * SLACK)
    expect(ctor).toBeLessThan(500 * SLACK)
    expect(rem).toBeLessThan(5 * SLACK)
  })
  it('2 萬詞英文:建模 < 1.5s、getRemainingMs(karaoke)< 5ms', () => {
    const src = longEn(20_000)
    let a = performance.now()
    const m = buildScriptModel(src)
    const build = performance.now() - a
    const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 40 }, 'karaoke')
    a = performance.now()
    for (let i = 0; i < 20; i++) e.getRemainingMs()
    const rem = (performance.now() - a) / 20
    console.log(`[bench] en20k build=${build.toFixed(0)}ms remaining=${rem.toFixed(2)}ms tokens=${m.karaokeWordChunks.flat().length}`)
    expect(build).toBeLessThan(1500 * SLACK)
    expect(rem).toBeLessThan(5 * SLACK)
  })
})
