import { describe, it, expect } from 'vitest'
import { buildScriptModel } from '../scriptModel'

const phraseTexts = (t: string): string[] => buildScriptModel(t).phrases.flat().map((p) => p.text)

describe('短語模式:連續破折號不被拆開', () => {
  it('中文「——」是一個整體,不是「— —」(中間露出一道縫)', () => {
    const all = phraseTexts('first, second, third——別怕停頓。').join('|')
    expect(all).toContain('——別怕停頓。')
    expect(all).not.toMatch(/—\s+—/)
  })
  it('英文「--」同理', () => {
    const all = phraseTexts('wait -- what? then go.').join('|')
    expect(all).toContain('--')
    expect(all).not.toMatch(/-\s+-/)
  })
  it('原文兩個破折號中間有空白時不合併(那是使用者寫的)', () => {
    expect(phraseTexts('a — — b').join(' ')).toMatch(/—\s+—/)
  })
  it('多組破折號各自合併', () => {
    const all = phraseTexts('價格約——大概——四萬。').join('|')
    expect(all).toContain('約——大概——四')
  })
})
