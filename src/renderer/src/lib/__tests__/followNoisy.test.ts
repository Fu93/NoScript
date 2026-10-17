import { describe, expect, it } from 'vitest'
import {
  bestMatchPosition,
  buildChunks,
  chunkAtPosition,
  locateSpeech,
  normalizeForMatch as N
} from '../follow'

/**
 * 有雜訊的對位測試。
 *
 * 真實的 Whisper 輸出不是「稿子的前 24 個字逐字相同」:會漏字、多字(嗯、呃)、
 * 同音錯字、輸出簡體、整句很長、停頓後接著唸、重唸、跳段。舊實作只比片段開頭
 * 24 字的「同位置相等」,所以上述任何一種都會讓它在字串偏移一格後全軍覆沒。
 */
const script = [
  '大家好，今天我想跟大家分享三個提升效率的方法。',
  '第一個方法是建立固定的工作流程，每天早上先整理待辦清單。',
  '第二個方法是專注，關掉通知，一次只做一件事。',
  '第三個方法是複盤，每天晚上花十分鐘回顧今天的進度。',
  '總結一下，建立流程、保持專注、定期複盤，就能顯著提升效率。',
  '謝謝大家的收看，我們下次再見。'
].join('\n')
const norm = N(script)

/** 某句稿子在正規化座標中的 [start, end) */
function span(sentence: string): { start: number; end: number } {
  const n = N(sentence)
  const start = norm.indexOf(n)
  if (start < 0) throw new Error('測試資料錯誤:找不到 ' + sentence)
  return { start, end: start + n.length }
}
const L2 = '第一個方法是建立固定的工作流程，每天早上先整理待辦清單。'
const L3 = '第二個方法是專注，關掉通知，一次只做一件事。'
const L4 = '第三個方法是複盤，每天晚上花十分鐘回顧今天的進度。'
const L5 = '總結一下，建立流程、保持專注、定期複盤，就能顯著提升效率。'

/** 容許 ±tol 的位置誤差 */
function expectEndNear(end: number, target: number, tol = 3): void {
  expect(end).toBeGreaterThanOrEqual(0)
  expect(Math.abs(end - target)).toBeLessThanOrEqual(tol)
}

describe('normalizeForMatch — 順序與簡繁', () => {
  it('簡繁同形:開發/开发、這個/这个', () => {
    expect(N('開發')).toBe(N('开发'))
    expect(N('這個說話')).toBe(N('这个说话'))
    expect(N('我們學習電腦網路')).toBe(N('我们学习电脑网路'))
  })
  it('去標點空白、轉小寫、全形轉半形', () => {
    expect(N('Ｈello，  世界！ABC')).toBe('hello世界abc')
  })
  it('NFKC 要在去標點之前:⑴ 不能殘留括號', () => {
    expect(N('⑴')).toBe('1')
    expect(N('⑴')).not.toMatch(/[()]/)
  })
  it('常見的 的/得/地、在/再 同音混用視為同字', () => {
    expect(N('跑得快')).toBe(N('跑的快'))
    expect(N('再見')).toBe(N('在見'))
  })
  it('逐字長度一致:任意子字串正規化長度相加 = 整體長度', () => {
    const s = '開發Ｈello⑴，世界！ ABC 简体繁體'
    let sum = 0
    for (const ch of Array.from(s)) sum += N(ch).length
    expect(sum).toBe(N(s).length)
  })
  it('buildChunks 最後一段的 end 等於整體正規化長度', () => {
    const long = '這是一段很長的文字，'.repeat(12) + '⑴結尾'
    const chunks = buildChunks(long + '\n第二行')
    expect(chunks[chunks.length - 1].end).toBe(N(long + '第二行').length)
  })
})

describe('bestMatchPosition — 雜訊容忍', () => {
  it('乾淨輸入:定位到句尾', () => {
    const { start, end } = span(L2)
    expectEndNear(bestMatchPosition(norm, N(L2), start), end, 1)
  })

  it('長句(>24 字):回傳最新位置(句尾),不是開頭 + 24', () => {
    const { start, end } = span(L2)
    const e = bestMatchPosition(norm, N(L2), start)
    expectEndNear(e, end, 2)
    expect(e - start).toBeGreaterThan(24)
  })

  it('開頭漏一個字', () => {
    const { start, end } = span(L2)
    const spoken = N(L2).slice(1)
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
  })

  it('開頭漏掉三個字', () => {
    const { start, end } = span(L2)
    expectEndNear(bestMatchPosition(norm, N(L2).slice(3), start), end)
  })

  it('中間多了填充詞(呃、嗯)', () => {
    const { start, end } = span(L2)
    const spoken = N('第一個方法是呃建立固定的嗯工作流程每天早上先整理待辦清單')
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
  })

  it('中間漏兩個字', () => {
    const { start, end } = span(L3)
    const spoken = N('第二個方法是專注掉通知一次只做一件事')
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
  })

  it('同音/近音錯字(注→註、做→作、複→復)', () => {
    const { start, end } = span(L3)
    const spoken = N('第二個方法是專註關掉通知一次只作一件事')
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
    const s4 = span(L4)
    expectEndNear(bestMatchPosition(norm, N('第三個方法是復盤每天晚上花十分鐘回顧今天的進度'), s4.start), s4.end)
  })

  it('整句簡體(Whisper zh 常見輸出)', () => {
    const { start, end } = span(L4)
    const spoken = N('第三个方法是复盘，每天晚上花十分钟回顾今天的进度。')
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
  })

  it('簡繁混用 + 漏字 + 錯字同時出現', () => {
    const { start, end } = span(L5)
    const spoken = N('总结一下建立流程保持专住定期复盘就能显著提升效率')
    expectEndNear(bestMatchPosition(norm, spoken, start), end)
  })

  it('只唸了句子的前半(停頓後下一段才唸後半):先到前半', () => {
    const { start } = span(L2)
    const half = N('第一個方法是建立固定的工作流程')
    expectEndNear(bestMatchPosition(norm, half, start), start + half.length, 2)
  })

  it('停頓後接著唸:轉錄只含後半句,位置接在後面', () => {
    const { end } = span(L2)
    const second = N('第二個方法是專注關掉通知')
    const e = bestMatchPosition(norm, second, end)
    expectEndNear(e, span(L3).start + second.length, 2)
  })

  it('重複短語:選離目前位置最近的那一個,而不是全域第一個', () => {
    const rep = '我們來看第一點的內容。\n我們來看第二點的內容。\n我們來看第三點的內容。\n接著我們來看第四點。'
    const rn = N(rep)
    const from = rn.indexOf(N('我們來看第三點的內容')) // 已推進到第三段開頭
    const e = bestMatchPosition(rn, N('我們來看'), from)
    expect(e).toBe(from + N('我們來看').length)
  })

  it('重複短語:說到第二個「今天」時不會被拉回第一個', () => {
    const rep = '今天天氣很好，我們去公園。晚上回家以後，今天天氣很好的事情還在想。'
    const rn = N(rep)
    const from = rn.indexOf(N('晚上回家'))
    const e = bestMatchPosition(rn, N('今天天氣很好的事情還在想'), from)
    expect(e).toBe(rn.length)
  })

  it('跳段:略過一整句直接唸後面的句子', () => {
    const { start } = span(L2)
    const t = span(L5)
    expectEndNear(bestMatchPosition(norm, N(L5), start), t.end)
  })

  it('完全無關的內容回 -1(含帶雜訊的)', () => {
    expect(bestMatchPosition(norm, N('今天天氣很好我想出去玩一玩'), 0)).toBe(-1)
    expect(bestMatchPosition(norm, N('這個週末我們一起去爬山然後吃火鍋'), 0)).toBe(-1)
  })

  it('太短(<4 字)或只有填充詞回 -1', () => {
    expect(bestMatchPosition(norm, N('好的'), 0)).toBe(-1)
    expect(bestMatchPosition(norm, N('嗯嗯呃呃啊啊啊'), 0)).toBe(-1)
  })

  it('搜尋窗口限制:forward 之外的相同內容不採信', () => {
    const e = bestMatchPosition(norm, N(L5), 0, { forward: 20 })
    expect(e).toBe(-1)
  })

  it('尾端幻聽(謝謝觀看)不會讓整句對不上', () => {
    const { start, end } = span(L2)
    const spoken = N(L2) + N('請訂閱我的頻道謝謝觀看')
    expectEndNear(bestMatchPosition(norm, spoken, start), end, 4)
  })
})

describe('locateSpeech — 單調前進與跳回/跳段', () => {
  it('一般前進:pos 不會倒退', () => {
    const { start, end } = span(L3)
    const r = locateSpeech(norm, N(L3), start)
    expect(r).not.toBeNull()
    expect(r!.kind).toBe('advance')
    expectEndNear(r!.pos, end, 2)
    expect(r!.pos).toBeGreaterThanOrEqual(start)
  })

  it('近處微小回溯不會讓 pos 倒退', () => {
    const { end } = span(L3)
    // 剛唸完 L3,轉錄又吐出 L3 的最後一小段
    const r = locateSpeech(norm, N('關掉通知一次只做一件事'), end)
    if (r) expect(r.pos).toBeGreaterThanOrEqual(end)
  })

  it('重唸前面的句子(超出 backward):標記為 repeat 並跳回', () => {
    const pos = span(L5).end
    const r = locateSpeech(norm, N(L2), pos)
    expect(r).not.toBeNull()
    expect(r!.kind).toBe('repeat')
    expectEndNear(r!.pos, span(L2).end)
    expect(chunkAtPosition(buildChunks(script), r!.pos - 1)).toBe(1)
  })

  it('重唸太短的內容不跳回(避免誤觸)', () => {
    const pos = span(L5).end
    expect(locateSpeech(norm, N('大家好'), pos)).toBeNull()
  })

  it('完全無關:回 null', () => {
    expect(locateSpeech(norm, N('今天天氣很好我想出去玩一玩'), 10)).toBeNull()
  })

  it('跳段(超過近處窗口):標記為 jump', () => {
    // 用千字文字元以固定種子產生 40 句互不相似的句子(避免模板句彼此相似而誤判)
    const pool = Array.from('天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏閏餘成歲律呂調陽雲騰致雨露結為霜金生麗水玉出崑岡劍號巨闕珠稱夜光果珍李柰菜重芥薑海鹹河淡鱗潛羽翔')
    let seed = 12345
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const lines = Array.from({ length: 40 }, () =>
      Array.from({ length: 20 }, () => pool[Math.floor(rnd() * pool.length)]).join('') + '。'
    )
    const ln = N(lines.join('\n'))
    const target = N(lines[35])
    const r = locateSpeech(ln, target, 0)
    expect(r).not.toBeNull()
    expect(r!.kind).toBe('jump')
    expect(Math.abs(r!.pos - (ln.indexOf(target) + target.length))).toBeLessThanOrEqual(2)
  })
})
describe('誤判率(隨機不相關內容)', () => {
  it('隨機 20 字不相關轉錄對 800 字稿:誤命中率 ≤ 2%', () => {
    const pool = Array.from('天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏閏餘成歲律呂調陽雲騰致雨露結為霜金生麗水玉出崑岡劍號巨闕珠稱夜光果珍李柰菜重芥薑海鹹河淡鱗潛羽翔')
    let seed = 987
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const gen = (n: number): string => Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)]).join('')
    const big = N(gen(800))
    let hits = 0
    const trials = 300
    for (let i = 0; i < trials; i++) {
      if (locateSpeech(big, N(gen(20)), Math.floor(rnd() * 600)) !== null) hits++
    }
    expect(hits / trials).toBeLessThanOrEqual(0.02)
  })
})
