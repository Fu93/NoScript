/**
 * scrollPace.test.ts — 「語速(字/分)↔ 捲動速度(px/s)」的守衛。
 *
 * ## 這一組擋的是什麼(真實缺陷,實測)
 *
 * 舊公式 `px/s = 字/分 ÷ 60 × 字級` 少了行高與每行字數,在預設版面上與真實
 * 字速差 **約 13 倍**:設定 60 px/s 時探針量到 scrollTop 前進 60.06 px/s、
 * 正文每行 22 字、行高 51px → 實際 **1553 字/分**,而公式說 120。
 *
 * 這個檔案把它變成「不可能再寫錯」的形狀:
 *   1. 版面數字(664 / 51 / 22)是**探針在真實 App 上量到的**(未取整 22.13),
 *      不是從公式反推的 —— 換句話說這裡比的是「模型 vs 量測」。
 *   2. 反推 60 px/s 必須得到 1553(而不是 120),並且明確斷言舊公式的答案
 *      (120)相差一個數量級以上:誰把舊模型寫回來,這裡就紅。
 *   3. 語速與字級無關(同一個 paceCpm 在不同字級下都推導出正確的 px/s),
 *      這是「為什麼設定存字/分而不是 px/s」的可執行版本。
 *   4. 預設值與另外兩個獨立導出的 240 是一致的(DEFAULT_SETTINGS 的旋鈕、
 *      promptPace 的 120 WPM × 2 字/詞基準)。
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PACE_CPM,
  MAX_PACE_CPM,
  MIN_PACE_CPM,
  PACE_STEP_CPM,
  READABLE_PACE_CPM,
  SCROLL_CONTENT_PADDING_PX,
  WORST_PACE_CPM,
  clampPace,
  charsPerLine,
  paceFromSpeed,
  paceReadability,
  scrollLayout,
  snapPace,
  speedFromPace,
  stepPace
} from '@shared/scrollPace'
import { DEFAULT_SETTINGS } from '@shared/types'
import { PHRASE_BASELINE_CHARS_PER_MIN } from '../promptPace'

/** 預設浮層:720×260、字級 30、行高 1.7。 */
const DEFAULT_LAYOUT = scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7 })

describe('版面:與探針量到的 DOM 一致', () => {
  it('720 寬的浮層,正文寬是 664px(容器 px-7 = 左右各 28px)', () => {
    expect(SCROLL_CONTENT_PADDING_PX).toBe(56)
    expect(DEFAULT_LAYOUT.contentWidthPx).toBe(664)
  })

  it('字級 30、行高 1.7 → 行高 51px;每行 22 字(整除,22.13 的最後一格放不下一個字)', () => {
    expect(DEFAULT_LAYOUT.lineHeightPx).toBe(51)
    expect(DEFAULT_LAYOUT.charsPerLine).toBe(22)
    // 探針量到的是 22.13 —— 差的就是那 0.13 行的餘裕,不是模型的自由參數。
    expect(664 / 30).toBeCloseTo(22.13, 2)
  })

  it('charsPerLine 是整數邊界:放不下就不算', () => {
    expect(charsPerLine(664, 30)).toBe(22)
    expect(charsPerLine(29, 30)).toBe(1) // 一個字都塞不下時仍然回 1,不回 0(除零)
    expect(charsPerLine(0, 30)).toBe(1)
    expect(charsPerLine(664, 0)).toBe(1)
    expect(charsPerLine(Number.NaN, 30)).toBe(1)
  })
})

describe('兩邊的換算:與實測字速一致(不是與自己一致)', () => {
  it('240 字/分 → 9.3 px/s,反推回 241 字/分', () => {
    const px = speedFromPace(240, DEFAULT_LAYOUT)
    expect(px).toBe(9.3)
    expect(paceFromSpeed(px, DEFAULT_LAYOUT)).toBe(241)
  })

  it('舊預設 60 px/s 其實是 1553 字/分 —— 而舊公式說 120(差一個數量級)', () => {
    const real = paceFromSpeed(60, DEFAULT_LAYOUT)
    expect(real).toBe(1553)
    // 舊模型(calibration.speedFromRate):cpm = speed ÷ 字級 × 60
    const oldModel = (60 / 30) * 60
    expect(oldModel).toBe(120)
    // 這條就是「誰把舊模型寫回來就會紅」:倍率必須大於 10,不是差不多。
    expect(real / oldModel).toBeGreaterThan(10)
    expect((real / oldModel).toFixed(1)).toBe('12.9')
  })

  it('同一個 px/s 在不同字級下是不同字速(為什麼旋鈕的單位不能是 px/s)', () => {
    const at30 = paceFromSpeed(9, DEFAULT_LAYOUT)
    const at16 = paceFromSpeed(9, scrollLayout({ width: 720, fontSize: 16, lineHeight: 1.7 }))
    expect(at30).toBe(233)
    expect(at16).toBe(820)
    expect(at16 / at30).toBeGreaterThan(3)
  })

  it('同一個字速在任何字級下都推出正確的 px/s(設定存字/分才成立)', () => {
    for (const fontSize of [16, 24, 30, 42, 60]) {
      const layout = scrollLayout({ width: 720, fontSize, lineHeight: 1.7 })
      const px = speedFromPace(240, layout)
      // 容許值不是挑一個漂亮數字,而是**從 px/s 的量化誤差推出來的**:
      // speedFromPace 只留一位小數(±0.05 px/s),換成字/分就是
      // 0.05 ÷ 行高 × 每行字數 × 60,再加上回傳值的整數四捨五入(±0.5)。
      // 字級越小→每行字數越多→同樣的 px/s 量化誤差換到字/分越大。
      const quantisation = (0.05 / layout.lineHeightPx) * layout.charsPerLine * 60 + 0.5
      expect(Math.abs(paceFromSpeed(px, layout) - 240), `字級 ${fontSize}`).toBeLessThanOrEqual(quantisation)
    }
  })

  it('視窗越寬、每行字數越多,同樣字速需要的 px/s 越小', () => {
    const narrow = scrollLayout({ width: 640, fontSize: 30, lineHeight: 1.7 })
    const wide = scrollLayout({ width: 1200, fontSize: 30, lineHeight: 1.7 })
    expect(speedFromPace(240, wide)).toBeLessThan(speedFromPace(240, narrow))
  })

  it('壞值不生出 NaN/Infinity(設定檔可以被人手改)', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(speedFromPace(bad, DEFAULT_LAYOUT)).toBe(0)
      expect(paceFromSpeed(bad, DEFAULT_LAYOUT)).toBe(0)
    }
    expect(speedFromPace(240, { contentWidthPx: 664, lineHeightPx: 0, charsPerLine: 22 })).toBe(0)
    expect(speedFromPace(240, { contentWidthPx: 664, lineHeightPx: 51, charsPerLine: 0 })).toBe(0)
  })
})

describe('語速帶與步進', () => {
  it('合理帶:60–480 字/分 對應預設版面的 2.3–18.5 px/s', () => {
    expect(MIN_PACE_CPM).toBe(60)
    expect(MAX_PACE_CPM).toBe(480)
    expect(speedFromPace(MIN_PACE_CPM, DEFAULT_LAYOUT)).toBe(2.3)
    expect(speedFromPace(MAX_PACE_CPM, DEFAULT_LAYOUT)).toBe(18.5)
  })

  it('預設 240 落在帶內,而且是「一般朗讀」的一端而不是極值', () => {
    expect(DEFAULT_PACE_CPM).toBe(240)
    expect(DEFAULT_PACE_CPM).toBeGreaterThan(MIN_PACE_CPM)
    expect(DEFAULT_PACE_CPM).toBeLessThan(MAX_PACE_CPM)
  })

  it('步進 20 字/分:一次約 8% 的相對變化(舊的 ±10 px/s 在預設版面是 ±260 字/分)', () => {
    expect(PACE_STEP_CPM).toBe(20)
    expect(stepPace(240, 1)).toBe(260)
    expect(stepPace(240, -1)).toBe(220)
    expect(speedFromPace(240 + 10, DEFAULT_LAYOUT) - speedFromPace(240, DEFAULT_LAYOUT)).toBeLessThan(0.6)
  })

  it('夾限:出界與壞值都回到帶內(手改設定檔不會把捲動推爆)', () => {
    expect(clampPace(2000)).toBe(MAX_PACE_CPM)
    expect(clampPace(1)).toBe(MIN_PACE_CPM)
    expect(clampPace(Number.NaN)).toBe(DEFAULT_PACE_CPM)
    expect(clampPace(0)).toBe(DEFAULT_PACE_CPM)
    expect(clampPace(239.6)).toBe(240)
    expect(stepPace(MAX_PACE_CPM, 1)).toBe(MAX_PACE_CPM)
    expect(stepPace(MIN_PACE_CPM, -1)).toBe(MIN_PACE_CPM)
  })
})

/**
 * 可讀性帶。
 *
 * 這一組守的是一個**說謊的沉默**:470 字/分是一個「像人的語速」(所以通過了
 * isPlausibleRate 與 clampPace),但它遠超文獻裡移動文字的上限(約 205–225),
 * 而先前無論設定頁或浮層都不說一句話。
 */
describe('可讀性帶:實證上界不是夾限上界', () => {
  it('上界是 350(文獻還說得過去的最後一格),最差的一格是 430', () => {
    expect(READABLE_PACE_CPM).toBe(350)
    expect(WORST_PACE_CPM).toBe(430)
    // 兩個上界不是同一個數字:480 是「這個值還像不像人的語速」,350 是
    // 「移動文字還跟不跟得上」。混成一個就會失去其中一個問題的答案。
    expect(MAX_PACE_CPM).toBeGreaterThan(READABLE_PACE_CPM)
    expect(MAX_PACE_CPM).toBeGreaterThan(WORST_PACE_CPM)
  })

  it('三段分界:帶內 / 超出 / 最差', () => {
    expect(paceReadability(240).level).toBe('evidence')
    expect(paceReadability(READABLE_PACE_CPM).level).toBe('evidence')
    expect(paceReadability(READABLE_PACE_CPM + PACE_STEP_CPM).level).toBe('beyond')
    expect(paceReadability(WORST_PACE_CPM).level).toBe('beyond')
    expect(paceReadability(WORST_PACE_CPM + 1).level).toBe('worst')
    expect(paceReadability(MAX_PACE_CPM).level).toBe('worst')
    // 壞值不該被當成「很快」——它落在帶內(呼叫端另有 clampPace 負責修)不是 warning
    expect(paceReadability(Number.NaN).level).toBe('evidence')
    expect(paceReadability(0).level).toBe('evidence')
  })

  it('每一段都有話可說,而且數字對得起來(提示裡那個數字就是分界)', () => {
    expect(paceReadability(200).note).toContain('205')
    expect(paceReadability(400).note).toContain(String(READABLE_PACE_CPM))
    expect(paceReadability(470).note).toContain(String(WORST_PACE_CPM))
  })

  it('是提醒而不是夾限:clampPace / snapPace 不會把 470 拉到 350', () => {
    // 這一條是刻意的設計決定,不是漏掉:有人真的會把字級調很小在看。
    // 夾限會拿掉他需要的功能,而畫出帶 + 說一句話保留了兩邊。
    expect(clampPace(460)).toBe(460)
    expect(snapPace(470)).toBe(480) // 吸附到格線,而不是被拉回 350
    expect(clampPace(MAX_PACE_CPM)).toBe(MAX_PACE_CPM)
  })
})

/**
 * 格線不變式。
 *
 * 這一組守的是一支**同時說兩個數字的滑桿**(在真實 App 上實測):
 * overlay.paceCpm = 470、滑桿 min=60/step=20 時,Chromium 把 DOM value
 * 吸附成 480,而上方的讀數仍是 470;按一次「←」讀數從 470 跳到 480,
 * 按「→」則沒有任何反應。
 */
describe('語速必須落在滑桿到得了的格線上', () => {
  it('吸附到 60 + 20k(step base 是 min,與瀏覽器自己的規則一致)', () => {
    expect(snapPace(470)).toBe(480) // 正好在中點:向上,與瀏覽器一致
    expect(snapPace(471)).toBe(480)
    expect(snapPace(469)).toBe(460)
    expect(snapPace(470 + PACE_STEP_CPM)).toBe(480)
    expect(snapPace(60)).toBe(MIN_PACE_CPM)
    expect(snapPace(MAX_PACE_CPM)).toBe(MAX_PACE_CPM)
    // 480 是格點:吸附不會把自己推到上限之外((480-60)/20 = 21)
    expect((MAX_PACE_CPM - MIN_PACE_CPM) % PACE_STEP_CPM).toBe(0)
  })

  it('出界與壞值先夾限再吸附(手改的設定檔不會得到 NaN 或非格點值)', () => {
    expect(snapPace(2000)).toBe(MAX_PACE_CPM)
    expect(snapPace(1)).toBe(MIN_PACE_CPM)
    expect(snapPace(0)).toBe(DEFAULT_PACE_CPM)
    expect(snapPace(Number.NaN)).toBe(DEFAULT_PACE_CPM)
    // Infinity 走 clampPace 的「不是有限數 → 預設」分支(與 NaN 同一個出口)
    expect(snapPace(Number.POSITIVE_INFINITY)).toBe(DEFAULT_PACE_CPM)
  })

  it('預設值本身就是格點(所以「開箱不動」不會被吸附走)', () => {
    expect(snapPace(DEFAULT_PACE_CPM)).toBe(DEFAULT_PACE_CPM)
    expect(DEFAULT_SETTINGS.overlay.paceCpm).toBe(snapPace(DEFAULT_SETTINGS.overlay.paceCpm))
  })

  it('± 20 在整條帶上都對稱(舊版從 470 按 + 再按 - 會淨 −10)', () => {
    for (let p = MIN_PACE_CPM; p <= MAX_PACE_CPM; p += PACE_STEP_CPM) {
      const up = stepPace(p, 1)
      expect(snapPace(up), `從 ${p} 往上一格`).toBe(up)
      if (up !== p) expect(stepPace(up, -1), `從 ${up} 往回`).toBe(p)
    }
    // 舊版的實際病狀:470 → +20 被夾成 480 → −20 變成 460(回不到起點)
    expect(stepPace(stepPace(470, 1), -1)).toBe(460)
    expect(stepPace(stepPace(470, 1), -1)).not.toBe(470)
  })

  it('步進的終點也是格點(呼叫端可能拿著舊版落盤的 470)', () => {
    expect(snapPace(stepPace(470, 1))).toBe(stepPace(470, 1))
    expect(snapPace(stepPace(470, -1))).toBe(stepPace(470, -1))
  })
})

describe('240 這個數字有三個獨立出處,而它們必須一致', () => {
  it('設定的預設旋鈕 = 語速模組的預設 = 逐句引擎的基準(120 WPM × 約 2 字/詞)', () => {
    expect(DEFAULT_SETTINGS.overlay.paceCpm).toBe(DEFAULT_PACE_CPM)
    expect(PHRASE_BASELINE_CHARS_PER_MIN).toBe(DEFAULT_PACE_CPM)
  })

  it('預設設定裡不再有 px/s 的旋鈕(單位換成字/分之後,px/s 只是推導結果)', () => {
    expect('speed' in DEFAULT_SETTINGS.overlay).toBe(false)
    expect('paceCpm' in DEFAULT_SETTINGS.overlay).toBe(true)
  })
})
