import { describe, expect, it } from 'vitest'
import { describeMacCapture, MAC_CAPTURE_BETA_LABEL, MAC_CAPTURE_BETA_WARNING } from '../macCapture'

describe('describeMacCapture:UI 文案(不得宣稱保證隱形)', () => {
  it('每種狀態都有文字,且都不含「保證隱形」或「隱形即生效」', () => {
    const states = [
      { state: 'unsupported', reason: 'not-darwin' },
      { state: 'unsupported', reason: 'mas-build' },
      { state: 'unsupported', reason: 'disabled-by-build' },
      { state: 'off', reason: 'user-off' },
      { state: 'enabled', reason: 'applied' },
      { state: 'unavailable', reason: 'symbol-missing', detail: 'CGSSetWindowCaptureExcludeShape' },
      { state: 'unavailable', reason: 'ffi-load-failed', detail: 'x' },
      { state: 'failed', reason: 'cg-error', detail: 'CGError 1001' },
      { state: 'failed', reason: 'no-window-id' },
      { state: 'failed', reason: 'exception', detail: 'boom' }
    ] as const
    for (const s of states) {
      const t = describeMacCapture(s)
      expect(t.length).toBeGreaterThan(3)
      expect(t).not.toContain('保證隱形')
      expect(t).not.toContain('隱形即生效')
    }
  })
  it('enabled 的文案仍提醒需要實測、不保證所有錄製軟體', () => {
    const t = describeMacCapture({ state: 'enabled', reason: 'applied' })
    expect(t).toContain('不保證')
    expect(t).toContain('實測')
  })
  it('失敗/不可用的文案帶出原因細節', () => {
    expect(describeMacCapture({ state: 'failed', reason: 'cg-error', detail: 'CGError 1001' })).toContain('1001')
    expect(describeMacCapture({ state: 'unavailable', reason: 'symbol-missing', detail: 'CGSSetWindowCaptureExcludeShape' })).toContain('CGSSetWindowCaptureExcludeShape')
  })
  it('Beta 標示與警語:Beta、未實機驗證、系統更新後可能失效、不保證所有錄製軟體', () => {
    expect(MAC_CAPTURE_BETA_LABEL).toContain('Beta')
    expect(MAC_CAPTURE_BETA_LABEL).toContain('未實機驗證')
    expect(MAC_CAPTURE_BETA_WARNING).toContain('系統更新後可能失效')
    expect(MAC_CAPTURE_BETA_WARNING).toContain('不保證所有錄製軟體')
    expect(MAC_CAPTURE_BETA_WARNING).toContain('私有')
  })
})