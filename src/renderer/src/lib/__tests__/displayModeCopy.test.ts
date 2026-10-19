import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MODES } from '../../overlay/Surfaces'

/**
 * 顯示模式四個名稱在設定頁與浮層必須一致,而且設定頁的熱鍵說明不得講出與實際步進不符的數字
 * (曾寫「±10 px/s(10–600)」,實際是 ±20 字/分、60–480)。
 */
const settings = readFileSync(new URL('../../pages/SettingsPage.tsx', import.meta.url), 'utf8')

describe('顯示模式文案', () => {
  it('四個模式,浮層的名稱與設定頁逐字一致', () => {
    expect(MODES.map((m) => m.label)).toEqual(['連續捲動', '逐句短語', '重點要點', '逐詞高亮'])
    for (const m of MODES) expect(settings, `設定頁沒有「${m.label}」`).toContain(`label: '${m.label}'`)
  })
  it('設定頁不再出現已過時的 px/s 步進與「卡拉OK」名稱', () => {
    expect(settings).not.toContain('±10 px/s（')
    expect(settings).not.toContain('逐詞卡拉OK')
    expect(settings).toContain('±{PACE_STEP_CPM} 字/分')
  })
})

describe('逐句/逐詞不顯示章節標記 #', () => {
  it('stripHeadingMark', async () => {
    const { stripHeadingMark } = await import('../../overlay/Surfaces')
    expect(stripHeadingMark('# 開場')).toBe('開場')
    expect(stripHeadingMark('##第二章')).toBe('第二章')
    expect(stripHeadingMark('C# 很好')).toBe('C# 很好')
  })
})
