/**
 * speechUnits.ts — 中英文共用的「唸稿單位」(2026-10-19)。
 *
 * 問題:引擎與捲動原本各自用不同單位 ——
 *   - 連續捲動:字/分,且以「每個字 1em 寬」估每行字數 → 英文稿一行實際裝約兩倍字母,
 *     240「字/分」在英文稿只捲出約 90 wpm;而且「字/分」對英文沒有意義。
 *   - 逐句短語:詞數 ÷ 120 wpm(中文詞≈2字 → 240 字/分;英文就是 120 wpm,偏慢)。
 *   - 逐詞高亮:每個 token 固定 280ms(中文逐字 ≈ 214 字/分;英文逐詞 = 214 wpm,偏快)。
 * 同一份稿切模式,速度與剩餘時間就不一致。
 *
 * 統一:1 個 CJK 字 = 1 單位;1 個英文(拉丁)詞 = WORD_UNITS 單位。
 * WORD_UNITS = 1.6 是**產品換算值(估計)**,讓預設 240 字/分 ≈ 150 wpm。
 * 依據見 docs/research/playback-stability.md:英文朗讀平均 183 wpm(Brysbaert 2019),
 * 普通話 5.18 音節/秒、英文 6.19 音節/秒(Pellegrino et al. 2011;中文一字一音節)。
 * 不是精確常數 —— 使用者仍以 ± 鍵調到自己的語速。
 */
export const WORD_UNITS = 1.6

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const CJK_G = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
/** 拉丁詞:字母或數字開頭,可含內部的 ' . - : / @ % , (網址、縮寫、3.50、1,299 都算一個詞) */
const LATIN_WORD = /[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}'’.\-:/@%,_#?=&+]*/gu

export interface UnitCount {
  cjk: number
  latinWords: number
  latinChars: number
  units: number
}

export function countUnits(text: string): UnitCount {
  if (!text) return { cjk: 0, latinWords: 0, latinChars: 0, units: 0 }
  const cjk = (text.match(CJK_G) ?? []).length
  const rest = text.replace(CJK_G, ' ')
  const words = rest.match(LATIN_WORD) ?? []
  const latinChars = words.reduce((n, w) => n + w.length, 0) + Math.max(0, words.length - 1)
  return { cjk, latinWords: words.length, latinChars, units: cjk + words.length * WORD_UNITS }
}

export type ScriptLang = 'zh' | 'en' | 'mixed' | 'none'

/** 主要語言:某一邊佔唸稿單位 80% 以上就算該語言,否則 mixed */
export function dominantLang(c: UnitCount): ScriptLang {
  if (c.units <= 0) return 'none'
  const zh = c.cjk / c.units
  if (zh >= 0.8) return 'zh'
  if (zh <= 0.2) return 'en'
  return 'mixed'
}

/**
 * 每個唸稿單位平均佔幾 em 寬(給連續捲動估每行能裝幾個單位)。
 * CJK 字 1em;拉丁字母約 0.55em(含詞間空白,一般無襯線字型的經驗值)。
 */
export function emPerUnit(c: UnitCount): number {
  if (c.units <= 0) return 1
  return (c.cjk + c.latinChars * 0.55) / c.units
}

export function cpmToWpm(cpm: number): number {
  return Math.round(cpm / WORD_UNITS)
}

/** 語速讀數:英文稿顯示 wpm;中文與混排顯示 字/分(混排在說明裡附 ≈wpm) */
export function formatPace(cpm: number, lang: ScriptLang): { value: string; unit: string; detail: string } {
  const wpm = cpmToWpm(cpm)
  if (lang === 'en') return { value: String(wpm), unit: 'wpm', detail: `${wpm} wpm(≈ ${cpm} 字/分換算)` }
  if (lang === 'mixed') return { value: String(cpm), unit: '字/分', detail: `${cpm} 字/分(英文部分約 ${wpm} wpm;1 英文詞 ≈ ${WORD_UNITS} 字,估計)` }
  return { value: String(cpm), unit: '字/分', detail: `${cpm} 字/分` }
}

export function hasCjk(t: string): boolean {
  return CJK.test(t)
}
