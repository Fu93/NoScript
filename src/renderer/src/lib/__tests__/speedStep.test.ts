import { describe, expect, it } from 'vitest'
import type { OverlayDisplayMode } from '@shared/types'
import { RATE_MAX, RATE_MIN, RATE_STEP, speedStepTarget, stepRate } from '../speedStep'

/**
 * speedStep.test.ts — 「同一顆全域熱鍵,三種模式,三種承諾」的純函式層。
 *
 * e2e(overlay-speed-hotkey.spec.ts)量得到每一種模式下的真實行為,但它每輪只
 * 走一種 displayMode、而且要真的開 Electron。這裡守的是**組合**:
 * 4 種 displayMode × lensMode 開/關的 8 種輸入,以及步進的邊界/浮點性質 ——
 * 那些是「工具列渲染條件」與「熱鍵行為」的契約,漂移的症狀是 title 說一套、
 * 鍵盤做另一套(本檔修的正是那個缺陷,見 speedStep.ts 檔頭)。
 */
describe('speedStepTarget:這組模式下,工具列上存在的那顆 ± 鈕是哪一種', () => {
  it('連續捲動(預設)→ 語速:畫面上是「速度 ±」,而它調的是字/分', () => {
    expect(speedStepTarget('scroll', false)).toBe('scroll')
  })

  it('貼鏡 + 連續捲動 → 倍率:貼鏡跑 phrase 引擎,畫面上是「語速 ±」', () => {
    // 漏掉這一條就是原本的缺陷形狀:scroll 容器不存在,熱鍵卻去改 px/s 讀數。
    expect(speedStepTarget('scroll', true)).toBe('rate')
  })

  it('逐句 → 倍率(唯一原本就成立的一條)', () => {
    expect(speedStepTarget('phrase', false)).toBe('rate')
    expect(speedStepTarget('phrase', true)).toBe('rate')
  })

  it('卡拉 OK → 倍率', () => {
    expect(speedStepTarget('karaoke', false)).toBe('rate')
    expect(speedStepTarget('karaoke', true)).toBe('rate')
  })

  it('重點 → 翻頁:它沒有 ±,title 宣告的就是前後切換(stepDuration = Infinity)', () => {
    expect(speedStepTarget('bullet', false)).toBe('bullet')
    expect(speedStepTarget('bullet', true)).toBe('bullet')
  })

  it('完整矩陣:8 種輸入各就各位(漏一種就是一種模式的熱鍵是死的)', () => {
    const cases: Array<[OverlayDisplayMode, boolean, ReturnType<typeof speedStepTarget>]> = [
      ['scroll', false, 'scroll'],
      ['scroll', true, 'rate'],
      ['phrase', false, 'rate'],
      ['phrase', true, 'rate'],
      ['karaoke', false, 'rate'],
      ['karaoke', true, 'rate'],
      ['bullet', false, 'bullet'],
      ['bullet', true, 'bullet']
    ]
    for (const [mode, lens, want] of cases) {
      expect(speedStepTarget(mode, lens), `displayMode=${mode} lensMode=${lens}`).toBe(want)
    }
  })
})

describe('stepRate:倍率步進(0.1×,夾在 0.5–3,與工具列「語速 ±」同組常數)', () => {
  it('預設 1×:+ → 1.1,− → 0.9', () => {
    expect(stepRate(1, 1)).toBe(1.1)
    expect(stepRate(1, -1)).toBe(0.9)
  })

  it('浮點粉塵不會漏到讀數上:結果永遠是乾淨的十分位', () => {
    // 1.1 + 0.1 在二進位下是 1.2000000000000002;讀數是 toFixed(1)、
    // e2e 比較是 !== —— 不取整就會看到「1.1 → 1.2000000000000002」。
    for (let i = 5; i <= 30; i++) {
      const cur = i / 10
      for (const dir of [1, -1] as const) {
        const next = stepRate(cur, dir)
        // `next.toFixed(1)` 回讀必須還是同一個數:1.3000000000000003 → 1.3 ≠ 原值 → 紅。
        expect(Number(next.toFixed(1)), `${cur} ${dir > 0 ? '+' : '−'} 混出浮點粉塵:${next}`).toBe(next)
      }
    }
  })

  it('上限 3×、下限 0.5× 夾住,不會走出範圍', () => {
    expect(stepRate(RATE_MAX, 1)).toBe(RATE_MAX)
    expect(stepRate(RATE_MIN, -1)).toBe(RATE_MIN)
    expect(stepRate(2.9, 1)).toBe(RATE_MAX)
    expect(stepRate(0.6, -1)).toBe(RATE_MIN)
  })

  it('設定檔被手改出界時,先夾回範圍再步進', () => {
    // settings.json 是人可以打開編輯的;5× 進來不能變成 4.9 —— 應該落回上界 3。
    expect(stepRate(5, -1)).toBe(RATE_MAX)
    expect(stepRate(0.1, 1)).toBe(RATE_MIN)
  })

  it('步進就是 RATE_STEP(改常數要有人知道)', () => {
    expect(stepRate(1, 1) - stepRate(1, -1)).toBeCloseTo(RATE_STEP * 2, 10)
  })
})

/**
 * 捲動(字/分)的步進**不在這裡測**。
 *
 * 它與 px/s 的關係一起住在 shared/scrollPace.ts,常數、夾限與「一次 20 字/分」
 * 的性質全部由 scrollPace.test.ts 守著 —— 這個檔案只負責「哪一顆旋鈕」的決策。
 * 拆成兩支的理由與 speedStep.ts 檔頭同一條:單位換了,實作就該搬到新的出處,
 * 而不是在這裡留一份舊單位的殘骸。
 */
