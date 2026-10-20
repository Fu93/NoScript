import { describe, expect, it } from 'vitest'
import { OVERLAY_STATE_TEXT, overlayStateOf, playButtonText } from '../overlayStatus'

describe('浮層狀態文字一致性(2026-10-20)', () => {
  it('暫停 ≠ 待機:講到一半暫停時狀態點寫「已暫停」', () => {
    expect(overlayStateOf({ clickThrough: false, following: false, status: 'paused' })).toBe('paused')
    expect(OVERLAY_STATE_TEXT.paused).toBe('已暫停')
    expect(OVERLAY_STATE_TEXT.idle).toBe('待機')
  })
  it('優先序:穿透 > 跟讀 > 引擎狀態', () => {
    expect(overlayStateOf({ clickThrough: true, following: true, status: 'playing' })).toBe('clickThrough')
    expect(overlayStateOf({ clickThrough: false, following: true, status: 'paused' })).toBe('following')
    expect(overlayStateOf({ clickThrough: false, following: false, status: 'completed' })).toBe('completed')
  })
  it('播放鈕:倒數 → 取消倒數;播放 → 暫停;播畢 → 重播;其餘 → 播放(各形態同一份)', () => {
    const k = 'Alt+K'
    expect(playButtonText({ countdown: true, playing: false, finished: false, key: k }).label).toBe('取消倒數')
    expect(playButtonText({ countdown: false, playing: true, finished: false, key: k }).label).toBe('暫停')
    expect(playButtonText({ countdown: false, playing: false, finished: true, key: k }).label).toBe('重播')
    const p = playButtonText({ countdown: false, playing: false, finished: false, key: k })
    expect(p.label).toBe('播放')
    expect(p.title).toContain(k)
  })
})
