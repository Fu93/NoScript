/**
 * 中文 UI 字串一律用全形標點(2026-10-20 使用者要求)。
 * 掃描器與轉換規則共用 scripts/lib/cjk-punct.mjs;要放行的特例寫進 ALLOW(檔案:原字串片段)。
 */
import { describe, expect, it } from 'vitest'
import { fullWidthPunct } from '../lib/cjk-punct.mjs'
import { scan } from '../cjk-punct-scan.mjs'

/** 刻意保留半形的字串(目前沒有);格式:`相對路徑|字串片段` */
const ALLOW = []

describe('全形標點規則', () => {
  it('中文句子裡的半形標點改全形', () => {
    expect(fullWidthPunct('講稿,會存進清單')).toBe('講稿，會存進清單')
    expect(fullWidthPunct('錯誤:找不到')).toBe('錯誤：找不到')
    expect(fullWidthPunct('你確定嗎?')).toBe('你確定嗎？')
    expect(fullWidthPunct('字級(px)')).toBe('字級（px）')
    expect(fullWidthPunct('耗時 3.2s,完成')).toBe('耗時 3.2s，完成')
    expect(fullWidthPunct('完成.')).toBe('完成。')
  })
  it('英文、數字、路徑、網址、熱鍵維持半形', () => {
    for (const s of ['Hello, world', '16:9', '1.5x', 'v0.3.0-beta.1', 'https://example.com/中文', 'Ctrl+Alt+T', '%APPDATA%\\ai-teleprompter', '已存到「影片/ScriptZen」']) {
      expect(fullWidthPunct(s), s).toBe(s)
    }
  })
  it('中英之間的空白規則不變(「結束真詞 ScriptZen」)', () => {
    expect(fullWidthPunct('結束真詞 ScriptZen')).toBe('結束真詞 ScriptZen')
  })
})

describe('UI 字串來源沒有半形標點緊鄰中文', () => {
  it('掃描結果為 0(放行清單除外)', () => {
    const r = scan()
    const left = r.examples.filter(([f, before]) => !ALLOW.some((a) => { const [af, frag] = a.split('|'); return f === af && before.includes(frag) }))
    expect(left.map(([f, b, a]) => `${f}: ${b} → ${a}`)).toEqual([])
  })
})
