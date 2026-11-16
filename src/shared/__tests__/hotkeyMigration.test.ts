import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, HOTKEY_REV } from '../types'
import { LEGACY_CHAPTER_HOTKEYS, migrateLegacyHotkeys } from '../hotkeyMigration'
import { MAC_HOTKEY_DEFAULTS } from '../platform'

describe('migrateLegacyHotkeys', () => {
  it('只換掉仍是舊預設的欄位，回報換了哪些', () => {
    const s = { hotkeys: { nextChapter: 'Alt+Right', prevChapter: 'Alt+PageUp' } }
    expect(migrateLegacyHotkeys(s)).toEqual(['nextChapter'])
    expect(s.hotkeys).toEqual({ nextChapter: DEFAULT_SETTINGS.hotkeys.nextChapter, prevChapter: 'Alt+PageUp' })
  })
  it('已是目前版本（hotkeyRev）就不動', () => {
    const s = { hotkeyRev: HOTKEY_REV, hotkeys: { ...LEGACY_CHAPTER_HOTKEYS } }
    expect(migrateLegacyHotkeys(s)).toEqual([])
    expect(s.hotkeys.nextChapter).toBe('Alt+Right')
  })
  it('Mac 的 Control+Option 預設不是舊預設，不動', () => {
    const s = { hotkeys: { ...MAC_HOTKEY_DEFAULTS } }
    expect(migrateLegacyHotkeys(s)).toEqual([])
  })
  it('形狀不對的輸入原樣放過', () => {
    for (const v of [null, 'x', [], {}, { hotkeys: null }, { hotkeys: [] }]) expect(migrateLegacyHotkeys(v)).toEqual([])
  })
  it('新預設不與其他預設熱鍵重複', () => {
    const values = Object.values(DEFAULT_SETTINGS.hotkeys).filter(Boolean)
    expect(new Set(values).size).toBe(values.length)
  })
})
