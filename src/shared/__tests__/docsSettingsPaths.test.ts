import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 第十四輪：README／PRIVACY 寫「設定 → 「本機資料」→「刪除所有本機資料」」，但設定頁根本沒有叫
 * 「本機資料」的區塊（刪除鈕在「疑難排解」）。文件裡凡是「設定 → 「X」」的指路，X 都必須是設定頁真的有的區塊標題。
 */
const root = join(__dirname, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

describe('文件指路必須對得上設定頁的區塊標題', () => {
  const settingsSrc = read('src/renderer/src/pages/SettingsPage.tsx')
  const titles = new Set([...settingsSrc.matchAll(/<Section[^>]*?\btitle="([^"]+)"/gs)].map((m) => m[1]))
  it('設定頁抓得到區塊標題（偵測器沒壞）', () => {
    expect(titles.has('疑難排解')).toBe(true)
    expect(titles.has('資料備份')).toBe(true)
  })
  for (const f of ['README.md', 'PRIVACY.md']) {
    it(`${f} 裡「設定 → 「X」→…」的 X 都存在`, () => {
      const txt = read(f)
      const refs = [...txt.matchAll(/設定 → 「([^」]+)」→/g)].map((m) => m[1])
      expect(refs.length).toBeGreaterThan(0)
      for (const r of refs) expect(titles.has(r), `${f} 指向不存在的設定區塊「${r}」（現有：${[...titles].join('、')}）`).toBe(true)
    })
  }
  it('「刪除所有本機資料」真的在「疑難排解」區塊裡', () => {
    const i = settingsSrc.indexOf('id="troubleshoot"')
    const next = settingsSrc.indexOf('<Section', i + 10)
    expect(i).toBeGreaterThan(0)
    // 刪除鈕的處理函式在元件上方定義，但按鈕本身（data-effect-id="delete-all-data"）在疑難排解區塊內
    const btn = settingsSrc.indexOf('data-effect-id="delete-all-data"')
    expect(btn).toBeGreaterThan(i)
    expect(next === -1 || btn < next).toBe(true)
  })
})
