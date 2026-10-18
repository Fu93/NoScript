import { describe, expect, it } from 'vitest'
import { overlayHotkeyLabels } from '../overlayHotkeyLabels'

describe('overlayHotkeyLabels:浮層上顯示的熱鍵文字', () => {
  it('沒有設定時用預設值', () => {
    const l = overlayHotkeyLabels(undefined)
    expect(l.play).toBe('Alt+K')
    expect(l.speedUp).toBe('Alt+Up')
    expect(l.speedDown).toBe('Alt+Down')
    expect(l.nextChapter).toBe('Alt+Right')
    expect(l.prevChapter).toBe('Alt+Left')
    expect(l.toggleHint).toBe('於設定頁設定熱鍵後可再開')
  })
  it('Control 顯示成 Ctrl(Electron accelerator → 人話)', () => {
    const l = overlayHotkeyLabels({ playPause: 'Control+Alt+P', speedUp: 'Control+Up', speedDown: 'Control+Down', nextChapter: 'Control+Right', prevChapter: 'Control+Left', toggleOverlay: 'Control+Alt+T' })
    expect(l.play).toBe('Ctrl+Alt+P')
    expect(l.speedUp).toBe('Ctrl+Up')
    expect(l.speedDown).toBe('Ctrl+Down')
    expect(l.nextChapter).toBe('Ctrl+Right')
    expect(l.prevChapter).toBe('Ctrl+Left')
    expect(l.toggleHint).toBe('Ctrl+Alt+T 可再開')
  })
  it('只有部分欄位時,其餘走預設', () => {
    const l = overlayHotkeyLabels({ playPause: 'Alt+P' })
    expect(l.play).toBe('Alt+P')
    expect(l.speedUp).toBe('Alt+Up')
  })
  it('toggleOverlay 為空字串視為未設定', () => {
    expect(overlayHotkeyLabels({ toggleOverlay: '' }).toggleHint).toBe('於設定頁設定熱鍵後可再開')
  })
})