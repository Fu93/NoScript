import { describe, expect, it } from 'vitest'
import { buildSrt, formatSrtTime } from '../srt'

describe('formatSrtTime', () => {
  it('秒 → 00:00:00,000(逗號、補零)', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000')
    expect(formatSrtTime(3661.5)).toBe('01:01:01,500')
    expect(formatSrtTime(59.9994)).toBe('00:00:59,999')
    expect(formatSrtTime(7543.21)).toBe('02:05:43,210')
  })
  it('非法輸入夾成 0,不吐 NaN', () => {
    expect(formatSrtTime(-3)).toBe('00:00:00,000')
    expect(formatSrtTime(Number.NaN)).toBe('00:00:00,000')
  })
})

describe('buildSrt', () => {
  it('編號、時間碼、空行分隔;文字 trim 與內部空白壓縮', () => {
    const srt = buildSrt([
      { text: '  大家好，\n今天  講兩件事 ', start: 0.5, end: 2.5 },
      { text: '第二段', start: 2.6, end: 4 }
    ])
    expect(srt).toBe(
      '1\n00:00:00,500 --> 00:00:02,500\n大家好， 今天 講兩件事\n\n2\n00:00:02,600 --> 00:00:04,000\n第二段'
    )
  })
  it('最後一段 end = null → 兜底 2 秒;end ≤ start → 至少 1 秒', () => {
    const srt = buildSrt([
      { text: 'a', start: 10, end: null },
      { text: 'b', start: 20, end: 20 }
    ])
    expect(srt).toContain('00:00:10,000 --> 00:00:12,000\na')
    expect(srt).toContain('00:00:20,000 --> 00:00:21,000\nb')
  })
  it('與下一條重疊時收在下一條開始;空段被濾掉不佔編號', () => {
    const srt = buildSrt([
      { text: '重疊', start: 1, end: 5 },
      { text: '下一條', start: 3, end: 4 },
      { text: '   ', start: 6, end: 7 }
    ])
    expect(srt).toBe('1\n00:00:01,000 --> 00:00:03,000\n重疊\n\n2\n00:00:03,000 --> 00:00:04,000\n下一條')
  })
  it('空輸入 → 空字串', () => {
    expect(buildSrt([])).toBe('')
  })
})
