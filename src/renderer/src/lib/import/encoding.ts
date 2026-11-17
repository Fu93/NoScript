/**
 * encoding.ts — 文字檔編碼偵測(UTF-8 / UTF-16 / Big5 / GBK / Shift-JIS / Windows-1252)。
 *
 * 順序:BOM → 嚴格 UTF-8(通過就是 UTF-8,誤判率極低)→ 沒有 BOM 的 UTF-16 →
 *       Shift-JIS(要有足夠的全形假名才算,見 looksShiftJis)→
 *       Windows-1252(幾乎全是 ASCII 字母、高位元組零星出現、且當成中文解沒有常用字,見 looksWestern)→
 *       Big5 與 GBK 各解一次,用「常用字命中數 − 亂碼字數」計分,高者勝(平手偏 Big5,本專案使用者以繁中為主)。
 *
 * 第十二輪實測：cp1252 的英文稿（彎引號、破折號、重音字）被當成 GBK 變成「揌ello（替代字元）」，
 * Shift-JIS 與沒有 BOM 的 UTF-16 同樣變亂碼。新增的三條判斷都刻意**保守**：
 * 判斷不夠有把握時，行為與以前完全一樣（落到 Big5／GBK 計分），不會讓原本判對的中文檔變錯。
 */
export type DetectedEncoding =
  | 'utf-8'
  | 'utf-8-bom'
  | 'utf-16le'
  | 'utf-16be'
  | 'utf-16le-nobom'
  | 'utf-16be-nobom'
  | 'big5'
  | 'gbk'
  | 'shift-jis'
  | 'windows-1252'

/** 不是 BOM／UTF-8 而是「依內容猜的」編碼:匯入預覽要提醒使用者 */
export function isGuessedEncoding(e: DetectedEncoding | null): boolean {
  return e === 'big5' || e === 'gbk' || e === 'shift-jis' || e === 'windows-1252' || e === 'utf-16le-nobom' || e === 'utf-16be-nobom'
}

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

/** 這個碼元在「正常文字」裡合理嗎:ASCII 可見字元與常見空白、CJK、全形、CJK 標點、一般標點、假名、韓文、拉丁補充 */
function plausibleUnit(c: number): boolean {
  if (c === 0x09 || c === 0x0a || c === 0x0d) return true
  if (c >= 0x20 && c < 0x7f) return true
  return (
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0x3000 && c <= 0x30ff) ||
    (c >= 0xff00 && c <= 0xffef) ||
    (c >= 0x2000 && c <= 0x206f) ||
    (c >= 0x00a0 && c <= 0x024f) ||
    (c >= 0xac00 && c <= 0xd7a3)
  )
}

/**
 * 沒有 BOM 的 UTF-16。兩種依據,任一成立才算:
 *   (a) 拉丁文字:某一個奇偶位置上有一大段 0x00(英文/數字每個字元都有一個 0x00 高位元組);
 *   (b) 中文為主:把整份檔當某一種位元序解碼,幾乎每個碼元都落在合理範圍,而另一種位元序不是。
 * 一般的 GBK/Big5 檔解成 UTF-16 時,碼元會散落在韓文/私用區/組合字區,過不了 (b) 的 92% 門檻。
 */
function detectUtf16NoBom(bytes: Uint8Array, nulPatternOnly: boolean): 'utf-16le-nobom' | 'utf-16be-nobom' | null {
  const n = bytes.length
  if (n < 4 || n % 2 !== 0) return null
  const sample = Math.min(n, 16384) & ~1
  let zeroEven = 0
  let zeroOdd = 0
  for (let i = 0; i < sample; i += 2) {
    if (bytes[i] === 0) zeroEven++
    if (bytes[i + 1] === 0) zeroOdd++
  }
  const pairs = sample / 2
  if (zeroOdd / pairs >= 0.3 && zeroEven / pairs < 0.02) return 'utf-16le-nobom'
  if (zeroEven / pairs >= 0.3 && zeroOdd / pairs < 0.02) return 'utf-16be-nobom'
  if (nulPatternOnly) return null
  let leOk = 0
  let beOk = 0
  for (let i = 0; i < sample; i += 2) {
    if (plausibleUnit(bytes[i] | (bytes[i + 1] << 8))) leOk++
    if (plausibleUnit((bytes[i] << 8) | bytes[i + 1])) beOk++
  }
  if (leOk / pairs >= 0.92 && beOk / pairs < 0.6 && decodeStrict(bytes, 'utf-16le') !== null) return 'utf-16le-nobom'
  if (beOk / pairs >= 0.92 && leOk / pairs < 0.6 && decodeStrict(bytes, 'utf-16be') !== null) return 'utf-16be-nobom'
  return null
}

function countCommon(text: string): number {
  let hit = 0
  for (const ch of text) if (COMMON_SET.has(ch)) hit++
  return hit
}

/**
 * Shift-JIS:嚴格解得開,且全形假名(U+3040–30FF)佔非 ASCII 字元的 15% 以上、至少 3 個。
 * 日文一定有假名;Big5 沒有 0x82/0x83 開頭的字、GBK 幾乎不用,所以中文檔不會有這麼多假名。
 */
function looksShiftJis(bytes: Uint8Array): string | null {
  const text = decodeStrict(bytes, 'shift_jis')
  if (text === null) return null
  let kana = 0
  let nonAscii = 0
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    if (c < 0x80) continue
    nonAscii++
    if (c >= 0x3040 && c <= 0x30ff) kana++
  }
  return kana >= 3 && kana / nonAscii >= 0.15 ? text : null
}

/**
 * Windows-1252(西歐):用位元組判斷,不靠任何語言模型。
 *   - 高位元組(≥0x80)不到 25%、且大多零星分散(相連的不到 30%),而且 ASCII 字母佔 55% 以上(英文稿);
 *   - 且當成 GBK／Big5 解之後「常用中文字」命中數為 0 或低於高位元組數的 5%(中文檔會有一大堆)。
 * 中文檔的高位元組成對相連、比例遠高於 25%;而少量零星中文字的檔案不會有 55% 的 ASCII 字母,
 * 條件全部成立才改判,否則維持原行為。
 */
function looksWestern(bytes: Uint8Array, big5: string, gbk: string): boolean {
  let high = 0
  let highAdjacent = 0
  let letters = 0
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b >= 0x80) {
      high++
      if ((i > 0 && bytes[i - 1] >= 0x80) || (i + 1 < bytes.length && bytes[i + 1] >= 0x80)) highAdjacent++
    } else if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) letters++
  }
  if (high === 0 || bytes.length === 0) return false
  // 中文檔的高位元組幾乎都成對相連(前導＋尾位元組);英文稿裡的彎引號、重音字則零星分散
  if (high / bytes.length >= 0.25 || highAdjacent / high >= 0.3 || letters / bytes.length < 0.55) return false
  const hits = Math.max(countCommon(big5), countCommon(gbk))
  return hits <= Math.floor(high * 0.05)
}

/**
 * 「幾乎是 UTF-8」：只有零星幾個壞位元組（從 Word／筆記複製時截斷、檔案尾巴被切在字中間、
 * 單一個無法辨識的符號）。第十四輪實測：大檔 UTF-8 中文稿裡只要有 1 個壞位元組，嚴格解碼就失敗，
 * 然後整份被當成 GBK 變成滿屏亂碼（「鍚勪綅鍚屽…」）。判準很保守：壞序列不到有效非 ASCII 字元的 2%，
 * 而且有效字元夠多（≥ 8）。真正的 GBK／Big5 檔當 UTF-8 解會有大量壞序列，過不了這道門檻。
 */
function decodeMostlyUtf8(bytes: Uint8Array): { text: string; lossy: number } | null {
  const text = new TextDecoder('utf-8').decode(bytes)
  let bad = 0
  let good = 0
  for (const ch of text) {
    if (ch === '\uFFFD') bad++
    else if ((ch.codePointAt(0) ?? 0) > 0x7f) good++
  }
  if (bad === 0 || good < 8 || bad * 50 > good) return null
  return { text, lossy: bad }
}

export function decodeText(bytes: Uint8Array): { text: string; encoding: DetectedEncoding; lossy?: number } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' }
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' }
  }
  // 純 ASCII 的 UTF-16 本身就是合法 UTF-8(0x00 是合法位元組),所以 (a) 的「NUL 在固定奇偶位」
  // 必須排在 UTF-8 判斷**之前**;一般文字檔不含 NUL,不受影響。
  const u16nul = detectUtf16NoBom(bytes, true)
  if (u16nul) return { text: new TextDecoder(u16nul === 'utf-16le-nobom' ? 'utf-16le' : 'utf-16be').decode(bytes), encoding: u16nul }
  const utf8 = decodeStrict(bytes, 'utf-8')
  if (utf8 !== null) return { text: utf8, encoding: 'utf-8' }
  const nearUtf8 = decodeMostlyUtf8(bytes)
  if (nearUtf8) return { text: nearUtf8.text, encoding: 'utf-8', lossy: nearUtf8.lossy }
  const u16 = detectUtf16NoBom(bytes, false)
  if (u16) return { text: new TextDecoder(u16 === 'utf-16le-nobom' ? 'utf-16le' : 'utf-16be').decode(bytes), encoding: u16 }
  const sjis = looksShiftJis(bytes)
  if (sjis !== null) return { text: sjis, encoding: 'shift-jis' }
  const big5 = decodeStrict(bytes, 'big5') ?? new TextDecoder('big5').decode(bytes)
  const gbk = decodeStrict(bytes, 'gbk') ?? new TextDecoder('gbk').decode(bytes)
  if (looksWestern(bytes, big5, gbk)) return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
  return score(gbk) > score(big5) ? { text: gbk, encoding: 'gbk' } : { text: big5, encoding: 'big5' }
}

/**
 * 這份「文字檔」其實是二進位檔嗎(docx／圖片／壓縮檔被改了副檔名)。
 * 第十二輪:把 docx 改成 .txt 會匯入 2.7 萬字亂碼而沒有任何警告。
 * 判準:前 8KB 內有 NUL,或不可見控制字元(排除 \t \n \r \f ESC)超過 2%。
 * 只在 UTF-16(有／無 BOM)之外使用 —— UTF-16 本來就一堆 0x00。
 */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192)
  if (n === 0) return false
  let control = 0
  for (let i = 0; i < n; i++) {
    const b = bytes[i]
    if (b === 0) return true
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x1b) control++
  }
  return control / n > 0.02
}

export function encodingLabel(e: DetectedEncoding): string {
  switch (e) {
    case 'utf-8':
      return 'UTF-8'
    case 'utf-8-bom':
      return 'UTF-8（含 BOM）'
    case 'utf-16le':
      return 'UTF-16 LE'
    case 'utf-16be':
      return 'UTF-16 BE'
    case 'utf-16le-nobom':
      return 'UTF-16 LE（無 BOM）'
    case 'utf-16be-nobom':
      return 'UTF-16 BE（無 BOM）'
    case 'shift-jis':
      return 'Shift-JIS（日文）'
    case 'windows-1252':
      return 'Windows-1252（西歐／英文）'
    case 'big5':
      return 'Big5（繁體）'
    case 'gbk':
      return 'GBK（簡體）'
  }
}