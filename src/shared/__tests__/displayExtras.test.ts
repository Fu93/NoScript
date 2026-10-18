import { describe, expect, it } from 'vitest'
import {
  clampColumnChars, clampGuidePos, clampGuideWidth, clampPlayCountdown, columnMaxWidthPx,
  paceForTargetDuration, scrollLayout, speakableChars, MAX_PACE_CPM, MIN_PACE_CPM
} from '../scrollPace'
import { DEFAULT_SETTINGS } from '../types'
import { markCountedDown, recentlyCountedDown } from '../../renderer/src/lib/oneTimeHints'

describe('顯示模式周邊:欄寬 / 閱讀線 / 倒數 / 定時', () => {
  it('欄寬:0=跟浮層;設定後每行字數不超過欄寬,也不會比浮層寬時更大', () => {
    const base = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7 })
    const narrow = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7, columnChars: 14 })
    const wide = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7, columnChars: 40 })
    expect(narrow.charsPerLine).toBeLessThanOrEqual(14)
    expect(narrow.charsPerLine).toBeLessThan(base.charsPerLine)
    expect(wide.charsPerLine).toBe(base.charsPerLine)
    expect(columnMaxWidthPx(20, 30)).toBe(612)
  })
  it('clamp 範圍', () => {
    expect(clampColumnChars(0)).toBe(0)
    expect(clampColumnChars(5)).toBe(12)
    expect(clampColumnChars(99)).toBe(40)
    expect(clampGuidePos(0)).toBe(0.15)
    expect(clampGuidePos(9)).toBe(0.6)
    expect(clampGuideWidth(0)).toBe(1)
    expect(clampGuideWidth(99)).toBe(6)
    expect(clampPlayCountdown(-1)).toBe(0)
    expect(clampPlayCountdown(9)).toBe(5)
    expect(clampPlayCountdown(NaN)).toBe(0)
  })
  it('預設值:閱讀線與倒數預設關閉(不改變既有使用者體驗)', () => {
    const o = DEFAULT_SETTINGS.overlay
    expect(o.guideLine).toBe(false)
    expect(o.columnChars).toBe(0)
    expect(o.playCountdown).toBe(0)
  })
  it('定時捲動:字數 ÷ 時長 → 語速,超出範圍會標記 clamped,且預估時間用實際採用語速', () => {
    const ok = paceForTargetDuration(1200, 300)! // 1200 字 5 分 = 240 字/分
    expect(ok.pace).toBe(240)
    expect(ok.clamped).toBe(false)
    expect(ok.estimatedSec).toBe(300)
    const fast = paceForTargetDuration(6000, 60)!
    expect(fast.pace).toBe(MAX_PACE_CPM)
    expect(fast.clamped).toBe(true)
    expect(fast.needed).toBe(6000)
    expect(fast.estimatedSec).toBe(Math.round((6000 / MAX_PACE_CPM) * 60))
    const slow = paceForTargetDuration(100, 3600)!
    expect(slow.pace).toBe(MIN_PACE_CPM)
    expect(slow.clamped).toBe(true)
    expect(paceForTargetDuration(0, 60)).toBeNull()
    expect(paceForTargetDuration(100, 0)).toBeNull()
  })
  it('speakableChars:不含標題行與空白', () => {
    expect(speakableChars('# 開場\n大家好 歡迎\n\n## 第二章\n再見')).toBe(7)
  })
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
