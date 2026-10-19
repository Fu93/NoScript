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

describe('逐句短語:句尾標點不孤立', () => {
  it('isPunctOnly', async () => {
    const { isPunctOnly } = await import('../../overlay/Surfaces')
    expect(isPunctOnly('。')).toBe(true)
    expect(isPunctOnly(' ,')).toBe(true)
    expect(isPunctOnly('說話。')).toBe(false)
  })
})

describe('逐句短語:標點併入前一個短語', () => {
  it('groupPhrases', async () => {
    const { groupPhrases } = await import('../../overlay/Surfaces')
    const g = groupPhrases(['先講結論', ':準備好稿子', ',但不要背稿 ', '。'])
    expect(g.map((x) => x.text)).toEqual(['先講結論:', '準備好稿子,', '但不要背稿。'])
    expect(g[2].indices).toEqual([2, 3])
    expect(groupPhrases(['。開頭']).map((x) => x.text)).toEqual(['。開頭'])
  })
})

describe('逐句短語:收尾標點前不留空白', () => {
  it('切句器輸出的「地方 。」顯示成「地方。」', async () => {
    const { groupPhrases } = await import('../../overlay/Surfaces')
    expect(groupPhrases(['第三步', ', 只修一個地方 。']).map((x) => x.text)).toEqual(['第三步,', '只修一個地方。'])
    expect(groupPhrases(['Hello world', '(note)']).map((x) => x.text)).toEqual(['Hello world', '(note)'])
  })
})
