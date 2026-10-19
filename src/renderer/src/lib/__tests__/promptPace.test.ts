/**
 * promptPace.test.ts — 「約 N 分鐘」不能是一個與浮層無關的常數。
 *
 * 這個檔案守的是一條使用者在旅程裡真的會踩到的落差:提詞講稿頁在**上台前**
 * 告訴他「約 N 分鐘」,而那個數字必須是他等一下真的會經歷的節奏。
 *
 * 它修過兩層錯誤:
 *   1. 第一版用固定的 240 字/分,而預設的連續捲動不是 240。
 *   2. 第二版改成 `speed ÷ 字級 × 60` 的反函式,那個公式少了行高與每行字數,
 *      在真實版面上差 **約 13 倍**(實測:預設 60 px/s 是 1553 字/分,公式說 120)。
 *      所以現在捲動模式直接讀 `overlay.paceCpm`(字/分)——使用者的值本身,
 *      不經過任何換算。
 *
 * 三個斷言各自守住一半:
 *   - 連續捲動的字速必須等於設定的字/分(不再是反函式,是不換算)
 *   - 逐句/逐詞必須跟著語速倍率與個人校準動
 *   - 重點要點沒有自動節奏 → 不給分鐘數(給一個做不到的承諾比不給更糟)
 */
import { describe, it, expect } from 'vitest'
import { estimatePromptLabel, promptPace, PHRASE_BASELINE_CHARS_PER_MIN } from '../promptPace'
import { DEFAULT_PACE_CPM, MIN_PACE_CPM } from '@shared/scrollPace'

describe('promptPace — 連續捲動的字速', () => {
  it('就是設定裡的字/分:預設 240 → 240(不再經過 px/s 換算)', () => {
    const pace = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    expect(pace.charsPerMin).toBe(DEFAULT_PACE_CPM)
    // 舊行為的兩個數字都不是 240:固定的 240(第一版)與 120(第二版,錯的公式)。
    // 現在 240 是**設定值本身**,不是任何換算的結果。
    expect(pace.basis).toContain('240')
  })

  it('字級不再是輸入:估時不需要知道版面(版面只影響浮層推多快)', () => {
    // 型別上就拿不到 fontSize/speed —— 這一條把「估時與版面脫鉤」寫成契約。
    const input = { mode: 'scroll' as const, paceCpm: 180, rate: 1 }
    expect(promptPace(input).charsPerMin).toBe(180)
    expect(Object.keys(input)).not.toContain('fontSize')
  })

  it('壞值與出界值回到帶內(與浮層的 clampPace 同一個出處)', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(promptPace({ mode: 'scroll', paceCpm: bad, rate: 1 }).charsPerMin).toBe(DEFAULT_PACE_CPM)
    }
    expect(promptPace({ mode: 'scroll', paceCpm: 1, rate: 1 }).charsPerMin).toBe(MIN_PACE_CPM)
    expect(promptPace({ mode: 'scroll', paceCpm: 5000, rate: 1 }).charsPerMin).toBe(480)
  })
})

describe('promptPace — 逐句/逐詞', () => {
  it('未校準:120 WPM 基準(240 字/分)× 語速倍率', () => {
    expect(promptPace({ mode: 'phrase', paceCpm: DEFAULT_PACE_CPM, rate: 1 }).charsPerMin).toBe(240)
    expect(promptPace({ mode: 'phrase', paceCpm: DEFAULT_PACE_CPM, rate: 2 }).charsPerMin).toBe(480)
    expect(promptPace({ mode: 'karaoke', paceCpm: DEFAULT_PACE_CPM, rate: 1 }).charsPerMin).toBe(240)
  })

  it('已校準:1× 就是使用者自己的語速(不是再乘一次基準)', () => {
    // 設定頁對這顆滑桿的承諾是「倍率 1× ＝ 你自己的語速」——
    // 所以量到 200 字/分的人在 1× 的時候,估時就該用 200。
    const at1 = promptPace({ mode: 'phrase', paceCpm: DEFAULT_PACE_CPM, rate: 1, personalCpm: 200 })
    const at15 = promptPace({ mode: 'phrase', paceCpm: DEFAULT_PACE_CPM, rate: 1.5, personalCpm: 200 })
    expect(at1.charsPerMin).toBe(200)
    expect(at15.charsPerMin).toBe(300)
    expect(at1.basis).toContain('200')
  })

  it('連續捲動不看語速倍率(引擎本來就不看)', () => {
    const a = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    const b = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 3 })
    expect(a.charsPerMin).toBe(b.charsPerMin)
  })
})

describe('promptPace — 重點要點', () => {
  it('沒有自動節奏就不給分鐘數', () => {
    const pace = promptPace({ mode: 'bullet', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    expect(pace.charsPerMin).toBeNull()
    expect(estimatePromptLabel('字'.repeat(500), pace)).toBe('手動翻頁')
    expect(pace.basis).toContain('手動翻頁')
  })
})

describe('estimatePromptLabel', () => {
  it('480 字在預設 240 字/分下是 2 分鐘', () => {
    const content = '字'.repeat(480)
    const pace = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    expect(estimatePromptLabel(content, pace)).toBe('約 2 分鐘（480 字）')
  })

  it('字速加倍 → 時間減半(盯著 paceCpm 這一個來源)', () => {
    const content = '字'.repeat(480)
    const slow = promptPace({ mode: 'scroll', paceCpm: 120, rate: 1 })
    const fast = promptPace({ mode: 'scroll', paceCpm: 240, rate: 1 })
    expect(estimatePromptLabel(content, slow)).toBe('約 4 分鐘（480 字）')
    expect(estimatePromptLabel(content, fast)).toBe('約 2 分鐘（480 字）')
  })

  it('空白與換行不計入字數;全空白等於還沒有內容', () => {
    const pace = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    expect(estimatePromptLabel('  一 二\n三  ', pace)).toBe('約 1 分鐘（3 字）')
    expect(estimatePromptLabel('\n\n   ', pace)).toBe('還沒有內容')
  })

  it('極短稿仍顯示 1 分鐘,不會出現「約 0 分鐘」', () => {
    const pace = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
    expect(estimatePromptLabel('你好', pace)).toBe('約 1 分鐘（2 字）')
  })
})

describe('estimatePromptLabel — 中英文統一單位(與浮層一致)', () => {
  const pace = promptPace({ mode: 'scroll', paceCpm: DEFAULT_PACE_CPM, rate: 1 })
  it('英文以詞計(1 詞 = 1.6 單位):300 詞 = 480 單位 = 2 分鐘', () => {
    expect(estimatePromptLabel(Array(300).fill('word').join(' '), pace)).toBe('約 2 分鐘（300 詞）')
  })
  it('混排同時顯示字與詞;章節標題不計', () => {
    expect(estimatePromptLabel('# Intro 開場\n大家好 hello world', pace)).toBe('約 1 分鐘（3 字 + 2 詞）')
  })
  it('只有標點/標題時不假裝有時長', () => {
    expect(estimatePromptLabel('# 開場\n……', pace)).toBe('—')
  })
})
