import { describe, it, expect } from 'vitest'
import { appMenuPlan, isBlockedBrowserShortcut, macMinimalMenuTemplate } from '../appMenu'

describe('appMenuPlan（第十二輪：預設 Electron 選單在正式版是活的）', () => {
  it('正式版 Windows／Linux 沒有選單（Alt 不會跳選單列、沒有 Ctrl+R／Ctrl+Shift+I 的選單加速鍵）', () => {
    expect(appMenuPlan({ debug: false, platform: 'win32' })).toBe('none')
    expect(appMenuPlan({ debug: false, platform: 'linux' })).toBe('none')
  })
  it('正式版 macOS 用最小選單（Cmd+C／V 要靠角色），且不含 Reload／DevTools／縮放', () => {
    expect(appMenuPlan({ debug: false, platform: 'darwin' })).toBe('mac-minimal')
    const roles = JSON.stringify(macMinimalMenuTemplate('真詞'))
    for (const bad of ['reload', 'forceReload', 'toggleDevTools', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen']) {
      expect(roles).not.toContain(`"${bad}"`)
    }
    expect(roles).toContain('"copy"')
    expect(roles).toContain('"paste"')
    expect(roles).toContain('"quit"')
  })
  it('DEBUG 保留預設選單（開發者要 Reload 與 DevTools）', () => {
    for (const platform of ['win32', 'linux', 'darwin'] as const) expect(appMenuPlan({ debug: true, platform })).toBe('default')
  })
})

describe('isBlockedBrowserShortcut', () => {
  const k = (key: string, o: Record<string, boolean> = {}) => ({ type: 'keyDown', key, ...o })
  it('擋重新載入、DevTools、縮放', () => {
    expect(isBlockedBrowserShortcut(k('r', { control: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('R', { control: true, shift: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('r', { meta: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('F5'))).toBe(true)
    expect(isBlockedBrowserShortcut(k('I', { control: true, shift: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('i', { meta: true, alt: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('F12'))).toBe(true)
    expect(isBlockedBrowserShortcut(k('=', { control: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('-', { control: true }))).toBe(true)
    expect(isBlockedBrowserShortcut(k('0', { control: true }))).toBe(true)
  })
  it('不擋 App 自己用到的鍵：Ctrl+S、Ctrl+Z／C／V、Alt 熱鍵、一般打字', () => {
    expect(isBlockedBrowserShortcut(k('s', { control: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('z', { control: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('c', { control: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('v', { control: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('k', { alt: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('.', { alt: true }))).toBe(false)
    expect(isBlockedBrowserShortcut(k('r'))).toBe(false)
    expect(isBlockedBrowserShortcut(k('i', { shift: true }))).toBe(false)
  })
  it('keyUp 不處理', () => {
    expect(isBlockedBrowserShortcut({ type: 'keyUp', key: 'r', control: true })).toBe(false)
  })
})
