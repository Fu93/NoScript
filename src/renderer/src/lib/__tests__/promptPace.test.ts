/**
 * promptPace.test.ts — 「約 N 分鐘」不能是一個與浮層無關的常數。
 *
 * 這個檔案守的是一條使用者在旅程裡真的會踩到的落差:提詞講稿頁在**上台前**
 * 告訴他「約 2 分鐘」,而浮層用預設設定跑完要 4 分鐘(原本那行是用固定的
 * 240 字/分算的,而預設的連續捲動 60 px/s ÷ 30px = 120 字/分)。
 *
 * 三個斷言各自守住一半:
 *   - 連續捲動的字速必須是 speedFromRate 的反函式(兩處同一個模型)
 *   - 逐句/逐詞必須跟著語速倍率與個人校準動
 *   - 重點要點沒有自動節奏 → 不給分鐘數(給一個做不到的承諾比不給更糟)
 */
import { describe, it, expect } from 'vitest'
import { estimatePromptLabel, promptPace, PHRASE_BASELINE_CHARS_PER_MIN } from '../promptPace'
import { speedFromRate } from '../calibration'

describe('promptPace — 連續捲動的字速', () => {
  it('預設設定(30px、60 px/s)是 120 字/分,不是 240', () => {
    // DEFAULT_SETTINGS.overlay 的 fontSize 30 / speed 60 / displayMode 'scroll'
    const pace = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    expect(pace.charsPerMin).toBe(120)
    // 這一行就是舊行為:同一個設定下用固定 240 算會得到一半的時間
    expect(pace.charsPerMin).not.toBe(PHRASE_BASELINE_CHARS_PER_MIN)
  })

  it('與 calibration.ts 的 speedFromRate 互為反函式', () => {
    // speedFromRate 是「把語速換成滾動速度」,估時要把它反過來。
    // 兩邊各寫一份換算的話,校準調出來的速度就會與估時說的話打架。
    for (const [cpm, fontSize] of [
      [120, 30],
      [240, 30],
      [180, 36],
      [300, 24]
    ] as const) {
      const speed = speedFromRate(cpm, fontSize)
      expect(promptPace({ mode: 'scroll', fontSize, speed, rate: 1 }).charsPerMin).toBe(cpm)
    }
  })

  it('速度加倍 → 字速加倍(這條以前完全不動)', () => {
    const slow = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    const fast = promptPace({ mode: 'scroll', fontSize: 30, speed: 120, rate: 1 })
    expect(fast.charsPerMin).toBe((slow.charsPerMin ?? 0) * 2)
  })

  it('字級 0(壞設定)不會生出 Infinity 或 NaN', () => {
    const pace = promptPace({ mode: 'scroll', fontSize: 0, speed: 60, rate: 1 })
    expect(pace.charsPerMin).toBe(0)
    expect(estimatePromptLabel('一二三', pace)).toBe('—')
  })
})

describe('promptPace — 逐句/逐詞', () => {
  it('未校準:120 WPM 基準(240 字/分)× 語速倍率', () => {
    expect(promptPace({ mode: 'phrase', fontSize: 30, speed: 60, rate: 1 }).charsPerMin).toBe(240)
    expect(promptPace({ mode: 'phrase', fontSize: 30, speed: 60, rate: 2 }).charsPerMin).toBe(480)
    expect(promptPace({ mode: 'karaoke', fontSize: 30, speed: 60, rate: 1 }).charsPerMin).toBe(240)
  })

  it('已校準:1× 就是使用者自己的語速(不是再乘一次基準)', () => {
    // 設定頁對這顆滑桿的承諾是「倍率 1× ＝ 你自己的語速」——
    // 所以量到 200 字/分的人在 1× 的時候,估時就該用 200。
    const at1 = promptPace({ mode: 'phrase', fontSize: 30, speed: 60, rate: 1, personalCpm: 200 })
    const at15 = promptPace({ mode: 'phrase', fontSize: 30, speed: 60, rate: 1.5, personalCpm: 200 })
    expect(at1.charsPerMin).toBe(200)
    expect(at15.charsPerMin).toBe(300)
    expect(at1.basis).toContain('200')
  })

  it('連續捲動不看語速倍率(引擎本來就不看)', () => {
    const a = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    const b = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 3 })
    expect(a.charsPerMin).toBe(b.charsPerMin)
  })
})

describe('promptPace — 重點要點', () => {
  it('沒有自動節奏就不給分鐘數', () => {
    const pace = promptPace({ mode: 'bullet', fontSize: 30, speed: 60, rate: 1 })
    expect(pace.charsPerMin).toBeNull()
    expect(estimatePromptLabel('字'.repeat(500), pace)).toBe('手動翻頁')
    expect(pace.basis).toContain('手動翻頁')
  })
})

describe('estimatePromptLabel', () => {
  it('同一份稿在預設設定下是 4 分鐘(舊行為說 2 分鐘)', () => {
    const content = '字'.repeat(480)
    const pace = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    expect(estimatePromptLabel(content, pace)).toBe('約 4 分鐘（480 字）')
    // 舊公式(固定 240 字/分)會說 2 分鐘
    expect(estimatePromptLabel(content, { charsPerMin: 240, basis: '舊' })).toBe('約 2 分鐘（480 字）')
  })

  it('空白與換行不計入字數;全空白等於還沒有內容', () => {
    const pace = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    expect(estimatePromptLabel('  一 二\n三  ', pace)).toBe('約 1 分鐘（3 字）')
    expect(estimatePromptLabel('\n\n   ', pace)).toBe('還沒有內容')
  })

  it('極短稿仍顯示 1 分鐘,不會出現「約 0 分鐘」', () => {
    const pace = promptPace({ mode: 'scroll', fontSize: 30, speed: 60, rate: 1 })
    expect(estimatePromptLabel('你好', pace)).toBe('約 1 分鐘（2 字）')
  })
})
