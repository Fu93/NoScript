import { describe, expect, it, vi } from 'vitest'
import { mergeLoadedSettings } from '../settings'

vi.mock('electron', () => ({ app: { getPath: () => '' }, dialog: {} }))

describe('舊設定檔相容:已移除的 overlay.glass(玻璃折射)', () => {
  it('帶著 glass 欄位載入不報錯,且該欄位被丟掉,其他設定保留', () => {
    const loaded = mergeLoadedSettings(JSON.stringify({ overlay: { glass: true, compact: true } }))
    expect(loaded.overlay.compact).toBe(true)
    expect('glass' in loaded.overlay).toBe(false)
  })
})
