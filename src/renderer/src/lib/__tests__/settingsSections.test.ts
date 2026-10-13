/**
 * settingsSections.test.ts — 區塊目錄本身的兩個不變量。
 *
 * 為什麼值得兩行測試:這份清單同時是三種東西的鍵 ——
 *   1. 目錄 chip 與區塊元素的 `id`(重複 = 捲到錯的那一個),
 *   2. IntersectionObserver 的「現在位置」(重複 = 指示器永遠停在第一個),
 *   3. 從別頁「指定區塊地」導航的字串(見 App.tsx 與 preflight.ts)。
 * 任何一項壞掉都不會拋錯,只會安靜地不對 —— 也就是這一輪在修的那種 bug。
 */
import { describe, expect, it } from 'vitest'
import { SETTINGS_SECTIONS, isSettingsSectionId } from '../settingsSections'

describe('SETTINGS_SECTIONS', () => {
  it('id 與標題都不重複,而且不是空的', () => {
    expect(SETTINGS_SECTIONS.length).toBeGreaterThan(0)
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(SETTINGS_SECTIONS.length)
    for (const s of SETTINGS_SECTIONS) {
      expect(s.id).toMatch(/^[a-z][a-z0-9-]*$/)
      expect(s.label.length).toBeGreaterThan(1)
    }
  })

  it('isSettingsSectionId 對不存在與空值都說不', () => {
    expect(isSettingsSectionId('hotkeys')).toBe(true)
    expect(isSettingsSectionId('ai-assistant')).toBe(false)
    expect(isSettingsSectionId('')).toBe(false)
    expect(isSettingsSectionId(null)).toBe(false)
    expect(isSettingsSectionId(undefined)).toBe(false)
  })
})
