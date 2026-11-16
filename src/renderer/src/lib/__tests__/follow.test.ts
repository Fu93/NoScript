import { describe, it, expect } from 'vitest'
import {
  normalizeForMatch,
  buildChunks,
  bestMatchPosition,
  chunkAtPosition,
  followScrollTarget
} from '../follow'

const script = '大家好今天要介紹新產品。\n首先說明市場痛點。\n接著展示解決方案。\n最後總結願景。'
const norm = normalizeForMatch(script)

describe('bestMatchPosition 向後搜尋(跳回關鍵詞)', () => {
  it('正常跟隨:當前位置附近匹配', () => {
    const pos = norm.indexOf('首先') // 第二段開頭
    const spoken = normalizeForMatch('首先說明市場痛點')
    const end = bestMatchPosition(norm, spoken, pos)
    expect(end).toBeGreaterThan(pos)
  })

  it('預設向後視窗小:重複唸第一段時在 from 附近找不到', () => {
    const pos = norm.indexOf('接著') // 已推進到第三段
    const spoken = normalizeForMatch('大家好今天要介紹新產品') // 重頭唸
    const strict = bestMatchPosition(norm, spoken, pos)
    expect(strict).toBe(-1)
  })

  it('放寬 backward:重複唸第一段可跳回', () => {
    const pos = norm.indexOf('接著')
    const spoken = normalizeForMatch('大家好今天要介紹新產品')
    const end = bestMatchPosition(norm, spoken, pos, { backward: 160 })
    expect(end).toBeGreaterThan(0)
    expect(end).toBeLessThan(pos)
    expect(chunkAtPosition(buildChunks(script), end - 1)).toBe(0)
  })

  it('胡亂內容回 -1', () => {
    expect(bestMatchPosition(norm, normalizeForMatch('完全無關的內容xyzabc'), 0)).toBe(-1)
  })
})

describe('buildChunks', () => {
  it('換行切段且位置對應正規化座標', () => {
    const chunks = buildChunks(script)
    expect(chunks.length).toBe(4)
    expect(chunks[0].start).toBe(0)
    expect(chunks[1].start).toBe(chunks[0].end)
  })
})

/**
 * 對位後的落點與進度。
 *
 * 這一組測的是「進度條說的是不是真的」:舊實作在觸發平滑捲動之後才讀
 * `el.scrollTop`,拿到的是**捲動前**的位置,所以進度永遠慢一次對位,
 * 而最後一段被夾到 maxScroll 時也報不出 100%。
 */
describe('followScrollTarget — 對位後的落點與進度', () => {
  const base = { scrollHeight: 5_000, clientHeight: 300 }

  it('目標落在視線上 1/3 處,進度依落點計算', () => {
    const r = followScrollTarget({ ...base, chunkTop: 1_000 })
    expect(r.top).toBeCloseTo(1_000 - 300 * 0.33, 5)
    expect(r.progress).toBeCloseTo(r.top / (5_000 - 300), 5)
  })

  it('最上面的片段不會捲到負值,進度是 0', () => {
    const r = followScrollTarget({ ...base, chunkTop: 0 })
    expect(r.top).toBe(0)
    expect(r.progress).toBe(0)
  })

  it('最後一段必須報到 100%(舊實作永遠到不了的那一格)', () => {
    // 尾部的 40vh 緩衝讓最後一段的目標一定超過可捲範圍
    const r = followScrollTarget({ ...base, chunkTop: 6_000 })
    expect(r.top).toBe(5_000 - 300)
    expect(r.progress).toBe(1)
  })

  it('內容一頁就放得下:不捲、進度 0(不是 NaN)', () => {
    const r = followScrollTarget({ chunkTop: 120, scrollHeight: 400, clientHeight: 400 })
    expect(r.top).toBe(0)
    expect(r.progress).toBe(0)
    expect(Number.isFinite(r.progress)).toBe(true)
  })

  it('手動滾輪偏移會平移落點,進度也跟著(不是只動畫面)', () => {
    const plain = followScrollTarget({ ...base, chunkTop: 2_000 })
    const shifted = followScrollTarget({ ...base, chunkTop: 2_000, offset: 200 })
    expect(shifted.top).toBeCloseTo(plain.top + 200, 5)
    expect(shifted.progress).toBeGreaterThan(plain.progress)
  })
})

describe('buildChunks 版面:跟讀與一般捲動排出同一份換行', () => {
  const rebuilt = (content: string): string => buildChunks(content).map((c) => c.text + c.breakAfter).join('')

  it('換行與空行原樣接回(片段文字 + breakAfter 串起來等於原文)', () => {
    const content = '# 開場\n大家好。\n\n今天講兩件事。\n第一件事。'
    expect(rebuilt(content)).toBe(content)
  })

  it('英文長行細切時中間片段不插入分隔(不會變成「prep are」)', () => {
    const line = 'Let us begin with the key point: prepare the script, but do not memorize it at all.'
    const chunks = buildChunks(line)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.slice(0, -1).every((c) => c.breakAfter === '')).toBe(true)
    expect(rebuilt(line)).toBe(line)
  })

  it('只有符號的行仍然顯示(長度 0,不參與對位)', () => {
    const chunks = buildChunks('第一段。\n——\n第二段。')
    const dash = chunks.find((c) => c.text === '——')
    expect(dash).toBeDefined()
    expect(dash!.start).toBe(dash!.end)
    expect(rebuilt('第一段。\n——\n第二段。')).toBe('第一段。\n——\n第二段。')
  })
})
