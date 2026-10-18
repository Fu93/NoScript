/**
 * encoding.ts — 文字檔編碼偵測(UTF-8 / UTF-16 / Big5 / GBK)。
 *
 * 順序:BOM → 嚴格 UTF-8(通過就是 UTF-8,誤判率極低)→ Big5 與 GBK 各解一次,
 * 用「常用字命中數 − 亂碼字數」計分,高者勝(平手偏 Big5,本專案使用者以繁中為主)。
 */
export type DetectedEncoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'big5' | 'gbk'

/** 常用字(繁 + 簡混合的高頻字);正確的解碼會命中很多,錯誤的解碼幾乎命中不到 */
const COMMON =
  '的一是不了人我在有他這中大來上國個到說們為子和你地出道也時年得就那要下以生會自著去之過家學對可她裡後小麼心多天而能好都然沒日於起還發成事只作當想看文無開手十用主行方又如前所本見經頭面公同三已老從動兩長知民樣現分將外但身些與高意進把法此實回二理美點月明其種聲全工己話兒者向情部正名定女問力機給等幾很業最間新什打便位因重被走電四第門相次東政海口使教西再平真聽世氣信北少關並內加化由卻代軍產入先山五太水萬市眼體別處總才場師書比住員九笑性通目華報立馬命張活難神數件安表原車白應路期叫死常提感金何更反合放做系且熱結言这个说们为时会来过对发还没头样现动两长间机给与见经开关门问话实点体电业东学国'
const COMMON_SET = new Set(COMMON)

function decodeStrict(bytes: Uint8Array, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function score(text: string): number {
  let hit = 0
  let bad = 0
  for (const ch of text) {
    if (COMMON_SET.has(ch)) hit++
    else if (ch === '\uFFFD') bad += 5
    else {
      const c = ch.codePointAt(0) ?? 0
      // 私用區 / 擴展 A / 相容區:Big5 與 GBK 互誤解時最常冒出來的字
      if ((c >= 0xe000 && c <= 0xf8ff) || (c >= 0x3400 && c <= 0x4dbf)) bad += 2
    }
  }
  return hit - bad
}

export function decodeText(bytes: Uint8Array): { text: string; encoding: DetectedEncoding } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' }
  }
  const utf8 = decodeStrict(bytes, 'utf-8')
  if (utf8 !== null) return { text: utf8, encoding: 'utf-8' }
  const big5 = decodeStrict(bytes, 'big5') ?? new TextDecoder('big5').decode(bytes)
  const gbk = decodeStrict(bytes, 'gbk') ?? new TextDecoder('gbk').decode(bytes)
  return score(gbk) > score(big5) ? { text: gbk, encoding: 'gbk' } : { text: big5, encoding: 'big5' }
}

export function encodingLabel(e: DetectedEncoding): string {
  switch (e) {
    case 'utf-8':
      return 'UTF-8'
    case 'utf-8-bom':
      return 'UTF-8(含 BOM)'
    case 'utf-16le':
      return 'UTF-16 LE'
    case 'utf-16be':
      return 'UTF-16 BE'
    case 'big5':
      return 'Big5(繁體)'
    case 'gbk':
      return 'GBK(簡體)'
  }
}