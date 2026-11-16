/**
 * 中英文播放穩定性:切句/切詞、單位一致、剩餘時間、暫停續播、模式切換。(2026-10-19)
 * 研究與換算依據:docs/research/playback-stability.md
 */
import { describe, it, expect } from 'vitest'
import { buildScriptModel } from '../scriptModel'
import { protectTokens } from '../protectTokens'
import { TeleprompterEngine } from '../engine'
import { countUnits, dominantLang, emPerUnit, formatPace, cpmToWpm, WORD_UNITS } from '@shared/speechUnits'
import { scrollLayout, speedFromPace, speakableChars } from '@shared/scrollPace'
import { ZH, EN, MIXED } from './fixtures/bilingual'

const flatPhrases = (c: string): string[] => buildScriptModel(c).phrases.flat().map((p) => p.text)
const flatTokens = (c: string): string[] => buildScriptModel(c).karaokeWordChunks.flat()

describe('切句', () => {
  it('英文縮寫/月份/金額的句點不是句尾', () => {
    const s = buildScriptModel(EN).sentences
    expect(s).toContain('Dr. Smith visited https://example.com on Jan. 5, 2026 and paid $3.50.')
    expect(s.some((x) => x.startsWith('5, 2026'))).toBe(false)
    expect(s.some((x) => x.includes('e.g. in the U.S. market'))).toBe(true)
  })
  it('中文句末(全形,或半形 ! 直接接漢字)無空白也斷句', () => {
    const s = buildScriptModel(ZH).sentences
    expect(s).toEqual(['大家好,歡迎來到今天的分享。', '我們先談背景,再看數據。', '去年的成長率是百分之十二。', '今年的目標更高!', '最後,謝謝大家。'])
  })
  it('混排:中文句號斷句,網址裡的 ? 不斷句', () => {
    const s = buildScriptModel(MIXED).sentences
    expect(s[0]).toBe('今天我們用 ChatGPT 和 Python 3.12 做 demo,網址是 https://ai.tw/x?a=1。')
    expect(s[1]).toBe('價格 NT$1,299 元,約 15.5% 折扣。')
  })
})

describe('切詞:網址/金額/數字/縮寫保持完整', () => {
  it('逐句短語不拆網址、不在標點前加空白', () => {
    const p = flatPhrases(EN).join(' | ')
    expect(p).toContain('https://example.com')
    expect(p).toContain('$3.50.')
    expect(p).not.toMatch(/ [,.!?]/)
    expect(flatPhrases(MIXED).join(' | ')).toContain('https://ai.tw/x?a=1')
  })
  it('短語不以逗號/句號開頭', () => {
    for (const c of [ZH, EN, MIXED]) for (const t of flatPhrases(c)) expect(t).not.toMatch(/^[,.;:!?、，。；：！？]/)
  })
  it('逐詞高亮:網址、NT$1,299、15.5%、3.12 各是一個 token', () => {
    const t = flatTokens(MIXED)
    expect(t).toContain('NT$1,299')
    expect(t).toContain('15.5%')
    expect(t).toContain('3.12')
    expect(t.some((x) => x.startsWith('https://ai.tw/x?a=1'))).toBe(true)
    const e = flatTokens(EN)
    expect(e.some((x) => x.startsWith('https://example.com'))).toBe(true)
    expect(e).toContain('$1,299,000')
  })
  it('章節標題不進任何 token', () => {
    expect(flatTokens(EN).join(' ')).not.toMatch(/Intro|Numbers/)
    expect(flatTokens(ZH).join('')).not.toMatch(/開場|數據\n/)
  })
  it('protectTokens 往返無損;稿內已有佔位字樣時停用', () => {
    const p = protectTokens(MIXED)
    expect(p.restore(p.text)).toBe(MIXED)
    expect(p.text).not.toContain('https://')
    const raw = 'zqx literal https://a.b'
    expect(protectTokens(raw).text).toBe(raw)
  })
})

describe('唸稿單位與語速顯示', () => {
  it('CJK 字 = 1、英文詞 = 1.6;主要語言判斷', () => {
    expect(countUnits('大家好').units).toBe(3)
    expect(countUnits('Hello world').units).toBeCloseTo(2 * WORD_UNITS, 6)
    expect(countUnits('https://ai.tw/x?a=1').latinWords).toBe(1)
    expect(dominantLang(countUnits(ZH))).toBe('zh')
    expect(dominantLang(countUnits(EN))).toBe('en')
    expect(dominantLang(countUnits(MIXED))).toBe('mixed')
    expect(dominantLang(countUnits(''))).toBe('none')
  })
  it('英文顯示 wpm,中文/混排顯示 字/分(混排附換算)', () => {
    expect(cpmToWpm(240)).toBe(150)
    expect(formatPace(240, 'en')).toMatchObject({ value: '150', unit: 'wpm' })
    expect(formatPace(240, 'zh')).toMatchObject({ value: '240', unit: '字/分' })
    expect(formatPace(240, 'mixed').detail).toContain('150 wpm')
  })
  it('定時捲動的字數:英文以詞計,不是以字母計', () => {
    expect(speakableChars('# T\nHello world')).toBe(Math.round(2 * WORD_UNITS))
    expect(speakableChars('# 開場\n大家好 歡迎')).toBe(5)
  })
})

/** 用引擎算整份稿的總時長(ms),換算成每分鐘的單位數 */
function unitsPerMin(content: string, mode: 'phrase' | 'karaoke'): number {
  const m = buildScriptModel(content)
  const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 60 }, mode)
  const ms = e.getRemainingMs() ?? 0
  return countUnits(m.sentences.join(' ')).units / (ms / 60000)
}

describe('四模式語速一致(同一份稿換模式,速度不該跳)', () => {
  it('逐詞高亮:中英文都是 240 單位/分(= 240 字/分 = 150 wpm)', () => {
    // token 含標點時每個至少 0.5 單位,所以容許 ±15%
    for (const c of [ZH, EN, MIXED]) {
      const upm = unitsPerMin(c, 'karaoke')
      expect(upm).toBeGreaterThan(240 * 0.85)
      expect(upm).toBeLessThan(240 * 1.15)
    }
  })
  it('逐句短語:含句末換氣停頓,約 160~240 單位/分,中英差距 < 25%', () => {
    const zh = unitsPerMin(ZH, 'phrase')
    const en = unitsPerMin(EN, 'phrase')
    for (const v of [zh, en]) {
      expect(v).toBeGreaterThan(140)
      expect(v).toBeLessThan(250)
    }
    expect(Math.abs(zh - en) / Math.max(zh, en)).toBeLessThan(0.25)
  })
  it('連續捲動:英文稿每行裝的單位數依字寬估,不再當成 1 字 1em', () => {
    const zhLayout = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7, emPerUnit: emPerUnit(countUnits(ZH)) })
    const enLayout = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7, emPerUnit: emPerUnit(countUnits(EN)) })
    expect(zhLayout.charsPerLine).toBe(22)
    // 英文 1 詞 ≈ 3em 寬、1.6 單位 → 每行約 10~13 單位
    expect(enLayout.charsPerLine).toBeGreaterThan(9)
    expect(enLayout.charsPerLine).toBeLessThan(14)
    expect(speedFromPace(240, enLayout)).toBeGreaterThan(speedFromPace(240, zhLayout))
  })
})

describe('連續捲動:捲速由內容高度推得', () => {
  it('給 paceCpm 且已量測:整份稿捲過的時間 = 單位數 ÷ 語速', () => {
    const m = buildScriptModel(ZH)
    const units = m.sentences.reduce((n, t) => n + countUnits(t).units, 0)
    const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 999, paceCpm: 240, totalH: 2400, wrapH: 200, lineHeightPx: 51 }, 'scroll')
    expect(e.scrollPxPerSec()).toBeCloseTo(2400 / ((units / 240) * 60), 6)
  })
  it('有 contentH 時用講稿本身的高度(尾端留白不用唸,不能算進語速)', () => {
    const m = buildScriptModel(ZH)
    const units = m.sentences.reduce((n, t) => n + countUnits(t).units, 0)
    const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 999, paceCpm: 240, totalH: 2400, contentH: 2296, wrapH: 200, lineHeightPx: 51 }, 'scroll')
    expect(e.scrollPxPerSec()).toBeCloseTo(2296 / ((units / 240) * 60), 6)
    // 換稿(setContent 保留量測)後 contentH 也要留著,否則下一份稿退回含留白的舊算法
    e.setOptions({ paceCpm: 200 })
    expect(e.scrollPxPerSec()).toBeCloseTo(2296 / ((units / 200) * 60), 6)
  })
  it('未量測(藥丸/貼鏡)退回 scrollSpeed', () => {
    const e = new TeleprompterEngine(buildScriptModel(ZH), { rate: 1, scrollSpeed: 33, paceCpm: 240 }, 'scroll')
    expect(e.scrollPxPerSec()).toBe(33)
  })
})

describe('暫停/續播、模式切換、章節跳轉', () => {
  it('暫停 5 分鐘:剩餘時間與位置不變', () => {
    const e = new TeleprompterEngine(buildScriptModel(EN), { rate: 1, scrollSpeed: 60, maxTickDtMs: 100 }, 'karaoke')
    e.play()
    let t = 0
    e.tick(t)
    for (let i = 0; i < 100; i++) e.tick((t += 16))
    e.pause()
    const before = { st: e.getState(), rem: e.getRemainingMs() }
    e.tick((t += 300_000))
    expect(e.getState()).toEqual(before.st)
    expect(e.getRemainingMs()).toBe(before.rem)
    e.play()
    e.tick((t += 16)) // 首幀只重設時鐘,不把暫停期間算進去
    expect(e.getState().elapsedMs).toBe(before.st.elapsedMs)
  })
  it('播放一半切模式:位置比例保留(±1 句)', () => {
    const m = buildScriptModel(ZH)
    const e = new TeleprompterEngine(m, { rate: 1, scrollSpeed: 60 }, 'phrase')
    e.seekTo({ sentence: 2 })
    e.setDisplayMode('karaoke')
    e.setDisplayMode('phrase')
    expect(Math.abs(e.getState().sentenceIndex - 2)).toBeLessThanOrEqual(1)
  })
  it('剩餘時間隨播放單調遞減,章節跳回後增加', () => {
    const e = new TeleprompterEngine(buildScriptModel(MIXED), { rate: 1, scrollSpeed: 60, maxTickDtMs: 100 }, 'phrase')
    e.play()
    let t = 0
    e.tick(t)
    let prev = e.getRemainingMs() ?? 0
    for (let i = 0; i < 300; i++) {
      e.tick((t += 16.67))
      const r = e.getRemainingMs() ?? 0
      expect(r).toBeLessThanOrEqual(prev + 1e-6)
      prev = r
    }
    e.seekTo({ sentence: 0 })
    expect(e.getRemainingMs() ?? 0).toBeGreaterThan(prev)
  })
})
