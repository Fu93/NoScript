import { countUnits } from './speechUnits'
/**
 * scrollPace.ts — 「我要用多快的速度捲動」的**單一出處**:語速(字/分)↔ 捲動速度(px/s)。
 *
 * ## 它修的是什麼(實測,不是推理)
 *
 * 原本的換算寫在 calibration.ts 的 `speedFromRate(cpm, fontSize) = cpm/60 × fontSize`,
 * 而引擎的滾動是真的在推進內容像素(`engine.tickScroll` → `scrollEl.scrollTop`)。
 * 在真實 App 上量(探針:1221 字稿、預設浮層 720×260、fontSize 30、speed 60):
 *
 *   scrollTop 前進 60.06 px/s(設定 60 → 引擎誠實)
 *   版面:正文 664px / 每行 22 字(未取整 22.13)/ 行高 51px
 *   → 實際字速 = 60 ÷ 51 × 22 × 60 ≈ **1553 字/分**(未取整的 22.13 量到 1564)
 *   → 舊公式宣稱 = 60 ÷ 30 × 60     = **120 字/分**
 *   → 倍率 **≈13×**(= 22 ÷ 1.7)
 *
 * 錯的地方很具體:舊公式讓「一個字佔的垂直空間」等於 1em,也就是它**隱含每一行
 * 只有 `lineHeight/fontSize` ≈ 1.7 個字**。中文正文一行是 20 幾個字,所以真實
 * 字速比它說的高一個數量級。同一個錯誤讓三件事一起錯:
 *
 *   1. 校準推導的 `derivedSpeed`(對 240 字/分的使用者、字級 35 時給 140 px/s,實際需要 13.3)
 *   2. 講稿頁的「約 N 分鐘」(說 10.16 分鐘,實際 0.78 分鐘捲完)
 *   3. 預設值 60 px/s(等於 1553 字/分,而正常人朗讀約 240)
 *
 * ## 為什麼單位是「字/分」而不是 px/s
 *
 * px/s 的意義取決於排版:同一句「9 px/s」在 30px 字級下是 233 字/分,在 16px 字級
 * 下(行高 27、每行 41 字)是 820 字/分 —— 差 3.5 倍。也就是說只要使用者動了
 * 字級,以 px/s 存的「你的語速」就悄悄不再是他的語速。所以**語速是使用者的值,
 * px/s 是渲染的產物**:設定存 paceCpm,`speed`(px/s)由這裡推導給引擎。
 *
 * ## 目標語速與合理帶的出處(2026-10-16 研究)
 *
 * - **240 字/分**:IReST 國際朗讀測試的中文文本是 **255 字/分(SD 29)**(每語言
 *   ~25 人、18–35 歲;逐語言表格為二手轉錄),240 落在 1 SD 內;而移動文字的上限
 *   更低 —— 日文水平捲動實驗在字元 0.6°–1.0° 時,最高可朗讀辨識速率約
 *   **205–225 字/分**(Teramoto 2016)。中文 RSVP 則是 171–350 字/分表現良好、
 *   430 最差(Chen & Chien 2007)。240 因此是「文獻值之內、移動文字上限附近」的
 *   保守值,不是憑感覺挑的。
 * - **上限 480**:沿用本專案既有的語速合理帶(`isPlausibleRate` 100–480,見
 *   calibration.ts),所以一個真的量出來的值有機會命中,而控制項也不可能被推到
 *   文獻完全沒有證據的地方。
 * - **下限 60**:慢速朗讀 + 長停頓(校準量的是「含停頓的整體語速」)。
 * - **步進 20 字/分**:約 8% 的相對變化 —— 按一下有感覺,但不會像舊的 ±10 px/s
 *   (在預設版面是 ±260 字/分)那樣一按就翻倍。
 *
 * ## 幾何(全部可在主視窗與浮層各自算出,不必互傳)
 *
 * 中文一字佔 1em 的方形字面框(W3C clreq),所以水平方向每行可放
 * `floor(內容寬 ÷ 字級)` 字;垂直方向同一行的下一行距離是 `行高`。
 * 因此:
 *
 * ```
 * 行/秒 = 字/秒 ÷ 每行字數
 * px/s  = 行/秒 × 行高(px)
 * ```
 *
 * 內容寬 = 視窗寬 − 左右內距(浮層的捲動容器是 Tailwind `px-7`,實測 56px)。
 * 行高優先取 `lineHeight` 比例 × 字級;引擎另外會量真的 computed line-height,
 * 兩者在預設字級下一致(實測 51px)。預設版面下的結果:每行 22 字、行高 51px,
 * 240 字/分 → **9.3 px/s**;合理帶 60–480 字/分對應 2.3–18.5 px/s。
 */

/**
 * 捲動容器的左右內距合計(px)。
 *
 * 出處:OverlayApp 的捲動容器是 `overflow-y-auto px-7`,Tailwind `px-7` = 28px × 2;
 * 探針在 720px 寬的浮層上量到 `paddingX: 56`、正文寬 664px。**這個數字與 DOM 綁定**,
 * 改版面就要一起改 —— scrollPace.test.ts 會用「720 寬 → 每行 22 字」把兩邊釘在一起。
 */
export const SCROLL_CONTENT_PADDING_PX = 56

/** 預設語速(字/分)。出處見檔頭:IReST 中文 255±29、移動文字上限 205–225。 */
export const DEFAULT_PACE_CPM = 240

/** 語速下限(字/分):慢速朗讀 + 長停頓。 */
export const MIN_PACE_CPM = 60

/** 語速上限(字/分):沿用 calibration.ts 的 `isPlausibleRate` 上界 480。 */
export const MAX_PACE_CPM = 480

/** 工具列「速度 ±」與全域熱鍵的步進(字/分),約 8% 相對變化。 */
export const PACE_STEP_CPM = 20

/**
 * 移動文字**可讀性**的實證上界(字/分)。
 *
 * 為什麼需要它(而 `MAX_PACE_CPM` 不夠):480 這個上界是「一個數字還可能是真的」
 * 的合理帶(沿用 calibration.ts 的 isPlausibleRate),它回答的是「這個值像不像
 * 人的語速」,不是「這個速度還唸得出來嗎」。兩者不是同一件事:
 *
 *   - 文獻裡的移動文字實驗,日文水平捲動在字元 0.6°–1.0° 時最高可朗讀辨識速率約
 *     205–225 字/分(Teramoto 2016);中文 RSVP 則在 171–350 字/分表現良好、
 *     **430 字/分最差**(Chen & Chien 2007)。
 *   - 也就是說 350 以上是**已經有代價**的區間,而滑桿可以一路拉到 480 而不說一句話。
 *
 * 處理方式是**畫出帶、不夾限**:把使用者硬擋在 350 以下是拿掉一個他可能真的需要的
 * 功能(有人就是把字級調很小在看),但讓他一無所知地走進去是另一種不誠實。
 */
export const READABLE_PACE_CPM = 350

/** 文獻中辨識表現最差的一格(字/分)。見 READABLE_PACE_CPM 的出處。 */
export const WORST_PACE_CPM = 430

export type PaceReadabilityLevel = 'evidence' | 'beyond' | 'worst'

export interface PaceReadability {
  level: PaceReadabilityLevel
  /** 給使用者看的一句話(短 —— 會出現在滑桿下方與浮層提示裡) */
  note: string
}

/**
 * 這個語速落在文獻的哪一段上。
 *
 * 「沒有證據」與「有反證」要分開講:240 是文獻值附近(見檔頭),350–430 是文獻還沒
 * 明說不行的邊緣,430 以上則是**已知最差**。三者給使用者的建議不一樣,所以回的不是
 * 一個布林值。
 */
export function paceReadability(charsPerMin: number): PaceReadability {
  if (!Number.isFinite(charsPerMin) || charsPerMin <= READABLE_PACE_CPM) {
    return {
      level: 'evidence',
      note: `移動文字可讀性的實證範圍（文獻上限約 205–225，中文 RSVP 到 ${READABLE_PACE_CPM} 仍良好）`
    }
  }
  if (charsPerMin <= WORST_PACE_CPM) {
    return {
      level: 'beyond',
      note: `已超出實證可讀範圍：${READABLE_PACE_CPM} 字/分以上開始有代價（移動文字的文獻上限約 205–225）`
    }
  }
  return {
    level: 'worst',
    note: `超過文獻中最差的一格（${WORST_PACE_CPM} 字/分），唸得出來但很難跟得上`
  }
}

export interface ScrollLayoutInput {
  /** 浮層視窗寬(px,DIP) */
  width: number
  /** 正文字級(px) */
  fontSize: number
  /** 行高比例(1.7 = 字級的 1.7 倍) */
  lineHeight: number
  /** 欄寬(每行最多字數);0 或省略 = 跟著浮層寬度 */
  columnChars?: number
  /**
   * 這份稿每個唸稿單位平均佔幾 em(@shared/speechUnits.emPerUnit)。省略 = 1(純中文)。
   * 英文稿約 1.9(一個詞 ≈ 5.7 字母含空白 × 0.55em ÷ 1.6 單位)。舊版一律假設 1 字 1em
   * 並把每個字母當一字,同一個「240」英文只捲出約 76 wpm(換算見 playback-stability.md)。
   */
  emPerUnit?: number
}

export interface ScrollLayout {
  contentWidthPx: number
  lineHeightPx: number
  /** 一行真的能放幾個字(整數字:瀏覽器不會把字切一半) */
  charsPerLine: number
}

/**
 * 一行能放幾個中文漢字。
 *
 * 用 floor 而不是保留小數:換行是整數邊界,一行放得下 22 個字就是 22 個 ——
 * 「22.13」在幾何上是最後一格剩下 13% 的寬度,而那 13% 承載不了一個字。
 * (實測 664px ÷ 30px = 22.13,所以這裡回 22。)
 */
export function charsPerLine(contentWidthPx: number, fontSizePx: number): number {
  if (!Number.isFinite(contentWidthPx) || !Number.isFinite(fontSizePx)) return 1
  if (fontSizePx <= 0 || contentWidthPx <= 0) return 1
  return Math.max(1, Math.floor(contentWidthPx / fontSizePx))
}

/**
 * 由浮層設定算出排版幾何。
 *
 * 為什麼由設定算、而不是跟浮層要 DOM 量測值:同一個數字有三個地方要用
 * (浮層給引擎、主視窗的估時、校準的存檔),而只有浮層有 DOM。設定算出來的
 * 值與 DOM 實測一致(720 寬 → 664px 正文;字級 30 → 行高 51px),這條由
 * scrollPace.test.ts 以實測數字釘住;引擎仍然自己量真的 line-height,
 * 那是「這次渲染到底長怎樣」的權威,兩者不衝突(量到的優先)。
 */
export function scrollLayout(input: ScrollLayoutInput): ScrollLayout {
  const fontSize = Number.isFinite(input.fontSize) && input.fontSize > 0 ? input.fontSize : 30
  const ratio = Number.isFinite(input.lineHeight) && input.lineHeight > 0 ? input.lineHeight : 1.7
  let contentWidthPx = Math.max(1, Math.round(input.width - SCROLL_CONTENT_PADDING_PX))
  if (input.columnChars && input.columnChars > 0) {
    contentWidthPx = Math.max(1, Math.min(contentWidthPx, columnMaxWidthPx(input.columnChars, fontSize)))
  }
  const lineHeightPx = Math.round(fontSize * ratio)
  const em = input.emPerUnit
  if (em && Number.isFinite(em) && em > 0 && Math.abs(em - 1) > 0.01) {
    // 英文/混排在詞邊界換行,每行單位數是平均值,不取整(取整會讓窄欄英文差到 30%)
    const perLine = Math.max(1, Math.round((contentWidthPx / (fontSize * em)) * 10) / 10)
    return { contentWidthPx, lineHeightPx, charsPerLine: perLine }
  }
  return { contentWidthPx, lineHeightPx, charsPerLine: charsPerLine(contentWidthPx, fontSize) }
}

/** px/s = 字/分 ÷ 60 ÷ 每行字數 × 行高(px)。非法輸入回 0(呼叫端據此不套用)。 */
export function speedFromPace(charsPerMin: number, layout: ScrollLayout): number {
  if (!Number.isFinite(charsPerMin) || charsPerMin <= 0) return 0
  if (!Number.isFinite(layout.lineHeightPx) || layout.lineHeightPx <= 0) return 0
  if (!Number.isFinite(layout.charsPerLine) || layout.charsPerLine <= 0) return 0
  const linesPerSec = charsPerMin / 60 / layout.charsPerLine
  return Math.round(linesPerSec * layout.lineHeightPx * 10) / 10
}

/** 反函式:px/s → 字/分。用於顯示與舊值(migration/診斷)換算。 */
export function paceFromSpeed(pxPerSec: number, layout: ScrollLayout): number {
  if (!Number.isFinite(pxPerSec) || pxPerSec <= 0) return 0
  if (!Number.isFinite(layout.lineHeightPx) || layout.lineHeightPx <= 0) return 0
  const linesPerSec = pxPerSec / layout.lineHeightPx
  return Math.round(linesPerSec * layout.charsPerLine * 60)
}

/** 夾限語速。設定檔可能被手改,真實值也可能落在帶外(使用者極快或極慢)。 */
export function clampPace(charsPerMin: number): number {
  if (!Number.isFinite(charsPerMin) || charsPerMin <= 0) return DEFAULT_PACE_CPM
  return Math.min(MAX_PACE_CPM, Math.max(MIN_PACE_CPM, Math.round(charsPerMin)))
}

/**
 * 把語速吸附到**控制項真的到得了的格線**(字/分)。
 *
 * 為什麼需要(在真實 App 上實測,不是推理):設定頁那支滑桿是
 * `min=60 / step=20`,可達集合只有 60、80、…、480。而校準量到的 `cpm` 是
 * 任意整數(例如 470),`clampPace` 只夾限、不吸附,於是 470 進了設定。
 * Chromium 對「用 script 設定非格點值」的處理是把 **DOM value** 吸附到最近
 * 格點(實測 470 → 480),而讀數讀的是 store 裡的值 —— 於是一支滑桿同時說
 * 兩個數字,而且鍵盤行為是反的:
 *
 *   讀數 470 / 拇指實際在 480
 *   按「←」(變慢):change 從 480 出發 → 460,**畫面數字卻從 470 跳到 480**
 *   按「→」:毫無反應(480 已經是最右端)
 *
 * 同一個非格點值也讓 ± 熱鍵不再對稱:470 + 20 被夾成 480、再按 − 回到 460,
 * 一上一下淨 −10。`stepPace`、audit-effects 與 e2e 的「必須剛好 ±20」全都以
 * 「值在格線上」為前提。
 *
 * 所以格線是**設定的不變式**,不是顯示層的裝飾:
 *   - 量到的值留在 `personal.profile.charsPerMin` —— 那是實測,不該被改寫
 *   - 寫進 `overlay.paceCpm` 的則是吸附後的格點 —— 那是使用者可以再調整的旋鈕,
 *     而它必須等於滑桿拇指的位置(讀數與控制項不一致就是這一輪修掉的那個 bug)
 *
 * 吸附落在 60 + 20k 上(step base 是 min,與瀏覽器自己的規則一致),所以
 * 480 這個上限本身也是格點,不會出現「吸附完又超出上限」。
 */
export function snapPace(charsPerMin: number): number {
  const clamped = clampPace(charsPerMin)
  const steps = Math.round((clamped - MIN_PACE_CPM) / PACE_STEP_CPM)
  return clampPace(MIN_PACE_CPM + steps * PACE_STEP_CPM)
}

/**
 * 步進語速(工具列「速度 ±」與全域熱鍵共用;與 speedStep.ts 的其餘步進同族)。
 *
 * 終點也過 `snapPace`:呼叫端可能拿到一個舊版落盤的非格點值,而那時
 * 「按一下應該剛好 ±20」是熱鍵與工具列按鈕共同的承諾(見 speedStep.ts 檔頭)。
 */
export function stepPace(cur: number, dir: 1 | -1): number {
  const base = Number.isFinite(cur) && cur > 0 ? cur : DEFAULT_PACE_CPM
  return snapPace(base + dir * PACE_STEP_CPM)
}

/** 欄寬上限(px):每個中文字約 1em(+0.02em 字距,見 ScrollSurface),所以 N 字 ≈ N × 字級 × 1.02。 */
export function columnMaxWidthPx(columnChars: number, fontSizePx: number): number {
  return Math.round(columnChars * fontSizePx * 1.02)
}

export const COLUMN_CHARS_MIN = 12
export const COLUMN_CHARS_MAX = 40
export function clampColumnChars(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(COLUMN_CHARS_MAX, Math.max(COLUMN_CHARS_MIN, Math.round(n)))
}
export function clampGuidePos(n: number): number {
  if (!Number.isFinite(n)) return 0.33
  return Math.min(0.6, Math.max(0.15, n))
}
export function clampGuideWidth(n: number): number {
  if (!Number.isFinite(n)) return 2
  return Math.min(6, Math.max(1, Math.round(n)))
}
export function clampPlayCountdown(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.min(5, Math.max(0, Math.round(n)))
}

export interface TargetDurationPace {
  /** 實際採用的語速(字/分,已限制在可調範圍) */
  pace: number
  /** 目標時長需要的語速(未限制);超出範圍時與 pace 不同 */
  needed: number
  clamped: boolean
  /** 以 pace 預估要多久(秒)。**估計值**:字數 ÷ 語速,不含停頓、章節切換與使用者手動暫停 */
  estimatedSec: number
}

/**
 * 定時捲動:目標時長 → 語速。
 * chars = 要唸的字數(不含標題標記與空白);seconds = 目標時長。
 * 這是估計:實際時間還會受停頓、重讀、章節跳轉影響。
 */
export function paceForTargetDuration(chars: number, seconds: number): TargetDurationPace | null {
  if (!Number.isFinite(chars) || chars <= 0 || !Number.isFinite(seconds) || seconds <= 0) return null
  const needed = (chars / seconds) * 60
  const pace = snapPace(clampPace(needed))
  return { pace, needed: Math.round(needed), clamped: pace !== Math.round(needed) && (needed < MIN_PACE_CPM || needed > MAX_PACE_CPM), estimatedSec: Math.round((chars / pace) * 60) }
}

/**
 * 計算要唸的「單位」:去掉「# 標題」行;CJK 字 = 1、英文詞 = 1.6(@shared/speechUnits)。
 * 舊版數「非空白字元」,英文稿每個字母都算一字 → 定時捲動估的時間差 3~4 倍。
 */
export function speakableChars(content: string): number {
  return Math.round(countUnits(content.replace(/^\s*#.*$/gm, '')).units)
}
