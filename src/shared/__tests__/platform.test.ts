import { describe, expect, it } from 'vitest'
import {
  captureProtectionNote,
  displayAccelerator,
  MAC_HOTKEY_DEFAULTS,
  trayIconFileFor,
  macMediaKinds,
  shareTestNote,
  isMacPlatform
} from '../platform'
import { DEFAULT_SETTINGS } from '../types'

describe('displayAccelerator:同一組快捷鍵在不同平台用該平台的鍵名顯示', () => {
  it('Windows/Linux:Control→Ctrl,Alt 維持 Alt', () => {
    expect(displayAccelerator('Control+Alt+T', 'win32')).toBe('Ctrl+Alt+T')
    expect(displayAccelerator('Alt+Up', 'linux')).toBe('Alt+Up')
  })
  it('macOS:Control→⌃ Control、Alt→⌥ Option、Command/Super→⌘ Cmd', () => {
    expect(displayAccelerator('Control+Alt+T', 'darwin')).toBe('Control+Option+T')
    expect(displayAccelerator('Alt+Space', 'darwin')).toBe('Option+Space')
    expect(displayAccelerator('Command+K', 'darwin')).toBe('Cmd+K')
    expect(displayAccelerator('CommandOrControl+K', 'darwin')).toBe('Cmd+K')
    expect(displayAccelerator('CommandOrControl+K', 'win32')).toBe('Ctrl+K')
  })
  it('空字串原樣回傳', () => {
    expect(displayAccelerator('', 'darwin')).toBe('')
  })
})

describe('MAC_HOTKEY_DEFAULTS', () => {
  it('不含「單獨 Option+字母/方向鍵」:那會吃掉 macOS 的打字與游標詞跳', () => {
    for (const v of Object.values(MAC_HOTKEY_DEFAULTS)) {
      expect(v.startsWith('Alt+')).toBe(false)
    }
  })
  it('只覆寫 DEFAULT_SETTINGS 已存在的欄位', () => {
    for (const k of Object.keys(MAC_HOTKEY_DEFAULTS)) {
      expect(Object.keys(DEFAULT_SETTINGS.hotkeys)).toContain(k)
    }
  })
  it('覆寫後 7 個熱鍵彼此不衝突', () => {
    const merged = { ...DEFAULT_SETTINGS.hotkeys, ...MAC_HOTKEY_DEFAULTS }
    const vals = Object.values(merged)
    expect(new Set(vals).size).toBe(vals.length)
  })
})

describe('captureProtectionNote:誠實說明各平台的擷取隱形保證', () => {
  it('Windows:說明是系統層排除,但仍建議實錄一次', () => {
    const n = captureProtectionNote('win32')
    expect(n.level).toBe('ok')
    expect(n.text).toContain('Windows')
  })
  it('macOS:標示未實機驗證與 ScreenCaptureKit 的限制,絕不宣稱保證', () => {
    const n = captureProtectionNote('darwin')
    expect(n.level).toBe('limited')
    expect(n.text).toContain('未實機驗證')
    expect(n.text).toContain('ScreenCaptureKit')
    expect(n.text).not.toContain('保證隱形')
  })
  it('Linux:不支援', () => {
    expect(captureProtectionNote('linux').level).toBe('unsupported')
  })
})

describe('其他平台輔助', () => {
  it('trayIconFileFor:Windows 用 .ico,其餘用 png(nativeImage 只在 Windows 讀 .ico)', () => {
    expect(trayIconFileFor('win32')).toBe('icon.ico')
    expect(trayIconFileFor('darwin')).toBe('trayTemplate.png')
    expect(trayIconFileFor('linux')).toBe('tray-icon.png')
  })
  it('isMacPlatform', () => {
    expect(isMacPlatform('darwin')).toBe(true)
    expect(isMacPlatform('win32')).toBe(false)
  })
})
describe('macMediaKinds', () => {
  it('audio→microphone、video→camera,順序固定', () => {
    expect(macMediaKinds(['video', 'audio'])).toEqual(['microphone', 'camera'])
    expect(macMediaKinds(['audio'])).toEqual(['microphone'])
    expect(macMediaKinds(['video'])).toEqual(['camera'])
  })
  it('未指定 → 兩者都問', () => {
    expect(macMediaKinds(undefined)).toEqual(['microphone', 'camera'])
    expect(macMediaKinds([])).toEqual(['microphone', 'camera'])
  })
})

describe('分享前測試文案與擷取隱形結論一致', () => {
  it('不宣稱「隱形即生效」:通過只代表這條擷取路徑', () => {
    for (const p of ['win32', 'darwin']) {
      const n = shareTestNote(p)
      expect(n.pass).toContain('這條擷取路徑')
      expect(n.pass).not.toContain('隱形即生效')
    }
  })
  it('macOS 的文案點名 ScreenCaptureKit 與其他軟體不保證;Windows 的建議實測', () => {
    expect(shareTestNote('darwin').intro).toContain('ScreenCaptureKit')
    expect(shareTestNote('darwin').pass).toContain('Zoom')
    expect(shareTestNote('win32').pass).toContain('小窗')
  })
  it('macOS 失敗文案不把原因推給 Windows 版本', () => {
    expect(shareTestNote('darwin').fail).not.toContain('Windows')
    expect(shareTestNote('darwin').fail).toContain('macOS')
  })
  it('Windows 文案誠實列出不在保證內的情況與舊版黑色方塊', () => {
    const t = captureProtectionNote('win32').text
    expect(t).toContain('2004')
    expect(t).toContain('黑色方塊')
    expect(t).toContain('實體相機')
  })
})
