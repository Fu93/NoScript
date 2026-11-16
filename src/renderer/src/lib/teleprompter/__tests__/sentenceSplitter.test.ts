import { describe, it, expect } from 'vitest'
import { splitIntoSentences } from '../sentenceSplitter'

describe('splitIntoSentences — 基本斷句', () => {
  it('無效輸入回傳空陣列', () => {
    expect(splitIntoSentences(null)).toEqual([])
    expect(splitIntoSentences(undefined)).toEqual([])
    expect(splitIntoSentences('')).toEqual([])
    expect(splitIntoSentences('   ')).toEqual([])
  })

  it('依換行切分並去除空白行', () => {
    expect(splitIntoSentences('第一句。\n第二句！\n\n第三句？')).toEqual(['第一句。', '第二句！', '第三句？'])
  })

  // 2026-10-19 改:舊版把整段無空白的中文當一句(逐句模式的句末停頓、章節句索引全失準)
  it('中文全形句末(無空白)也斷句,收尾引號跟著前一句', () => {
    expect(splitIntoSentences('你好嗎？我很好。謝謝！')).toEqual(['你好嗎？', '我很好。', '謝謝！'])
    expect(splitIntoSentences('他說：「好。」然後走了。')).toEqual(['他說：「好。」', '然後走了。'])
  })

  it('英文句點/驚嘆號/問號斷句', () => {
    expect(splitIntoSentences('Hello world. This is fun! Is it?')).toEqual(['Hello world.', 'This is fun!', 'Is it?'])
  })

  it('半形 ! ? 後接 emoji 或全形開引號也斷句(舊條件只認漢字)', () => {
    expect(splitIntoSentences('太好了!🎉我們開始。真的嗎?「引句」內容。')).toEqual([
      '太好了!',
      '🎉我們開始。',
      '真的嗎?',
      '「引句」內容。'
    ])
  })

  it('半形 ! ? 黏著小寫英數/等號的形狀不誤切(數學 3!5、程式 a!=b)', () => {
    expect(splitIntoSentences('if (a!=b) return')).toEqual(['if (a!=b) return'])
  })

  it('保留內嵌數字與小數點不誤切', () => {
    const out = splitIntoSentences('Pi is 3.14 ok. Next here.')
    expect(out.length).toBe(2)
  })
})

describe('splitIntoSentences — 縮寫保護', () => {
  it('保留英文縮寫(Mr. / Dr. / etc.)不誤切', () => {
    const out = splitIntoSentences('Mr. Smith is here. Dr. Jones agrees.')
    expect(out).toEqual(['Mr. Smith is here.', 'Dr. Jones agrees.'])
  })

  it('保留單字母大寫縮寫(J. Smith)', () => {
    const out = splitIntoSentences('J. Smith came. Then left.')
    expect(out).toEqual(['J. Smith came.', 'Then left.'])
  })

  it('多標點縮寫(U.S.A.)為既有限制,行為忠實保留', () => {
    expect(splitIntoSentences('U.S.A. is big. So is Canada.')).toEqual(['U.S.A.', 'is big.', 'So is Canada.'])
  })

  it('縮寫位於句末時仍可切句', () => {
    const out = splitIntoSentences('See you at 5 p.m. tomorrow. Great.')
    expect(out).toEqual(['See you at 5 p.m.', 'tomorrow.', 'Great.'])
  })
})
