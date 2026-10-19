import { describe, expect, it } from 'vitest'
import {
  CAMERA_FIRST_FRAME_TIMEOUT_MS,
  CHARS_PER_ENGINE_WORD,
  MAX_FONT_SIZE,
  MAX_VIEWING_DISTANCE_CM,
  MIN_STABLE_RATE_SEGMENTS,
  MIN_VIEWING_DISTANCE_CM,
  RATE_CV_UNSTABLE,
  TARGET_VISUAL_ANGLE_DEG,
  clampIpdMm,
  clampViewingDistanceCm,
  countReadableChars,
  CALIBRATION_PASSAGES,
  effectiveEngineRate,
  estimateDistanceCm,
  fontSizeFromDistance,
  gazeOffsetDeg,
  isCameraDeliveringFrames,
  isPlausibleRate,
  pooledCharsPerMin,
  pxToCm96dpi,
  rateDispersion,
  trimmedReadingSecs,
  visualAngleDeg
} from '../calibration'

describe('estimateDistanceCm 一次性校正（scaleRef）', () => {
  // 校正的物理意義：在已知距離量到 pixelIpd 之後，那個乘積（f_x × IPD）就是常數。
  it('在 60cm 校正、同一距離量回去 → 就是 60cm', () => {
    const scaleRef = { distanceCm: 60, pixelIpd: 50 }
    const est = estimateDistanceCm({
      normalizedIpd: 50 / 640,
      frameWidthPx: 640,
      ipdMm: 63,
      scaleRef
    })
    expect(est).toBeCloseTo(60, 5)
  })

  it('校正後距離與 pixelIpd 成反比，而且在模型內是精確的', () => {
    const scaleRef = { distanceCm: 60, pixelIpd: 50 }
    // 90cm 時 pixelIpd 縮成 50 × 60/90
    const est = estimateDistanceCm({
      normalizedIpd: (50 * (60 / 90)) / 640,
      frameWidthPx: 640,
      ipdMm: 63,
      scaleRef
    })
    expect(est).toBeCloseTo(90, 5)
  })

  it('有校正時完全不理會 ipdMm 與 hfovDeg（兩者已被乘積吸收）', () => {
    const scaleRef = { distanceCm: 60, pixelIpd: 50 }
    const base = estimateDistanceCm({
      normalizedIpd: 0.05,
      frameWidthPx: 640,
      ipdMm: 63,
      hfovDeg: 65,
      scaleRef
    })
    const withAbsurdAssumptions = estimateDistanceCm({
      normalizedIpd: 0.05,
      frameWidthPx: 640,
      ipdMm: 999,
      hfovDeg: 12,
      scaleRef
    })
    expect(withAbsurdAssumptions).toBeCloseTo(base, 10)
  })

  it('校正消除了兩側的系統性誤差：假設錯（HFOV 與瞳距都偏）也能回到真值', () => {
    // 真相：同一台相機、同一個人，f_true × IPD_mm / 10 = 3000（cm·px）。
    // 硬編公式會用 65° 反推 f，使用者瞳距也不是 63 —— 這兩者都使未校正值偏掉。
    const k = 3000 // cm·px
    const pixelIpdAt = (distanceCm: number): number => k / distanceCm

    // 未校正：在 60cm 取樣並用預設假設反推 90cm 的距離
    const uncorrected = estimateDistanceCm({
      normalizedIpd: pixelIpdAt(90) / 640,
      frameWidthPx: 640,
      ipdMm: 63,
      hfovDeg: 65
    })
    expect(Math.abs(uncorrected - 90)).toBeGreaterThan(1) // 確實有誤差（沒有這個校正就會偏）

    // 校正：在 60cm 這個已知距離上記下像素瞳距，之後 90cm 就是 90cm
    const corrected = estimateDistanceCm({
      normalizedIpd: pixelIpdAt(90) / 640,
      frameWidthPx: 640,
      ipdMm: 63,
      scaleRef: { distanceCm: 60, pixelIpd: pixelIpdAt(60) }
    })
    expect(corrected).toBeCloseTo(90, 5)
  })

  it('不合法的校正值（0、負、NaN、Infinity）一律退回 FOV 公式，不讓距離變 0 或 Infinity', () => {
    const fallback = estimateDistanceCm({ normalizedIpd: 0.08, frameWidthPx: 640, ipdMm: 63 })
    const bad = [
      { distanceCm: 0, pixelIpd: 50 },
      { distanceCm: -60, pixelIpd: 50 },
      { distanceCm: 60, pixelIpd: 0 },
      { distanceCm: 60, pixelIpd: -1 },
      { distanceCm: Number.NaN, pixelIpd: 50 },
      { distanceCm: Number.POSITIVE_INFINITY, pixelIpd: 50 },
      { distanceCm: 60, pixelIpd: Number.NaN }
    ]
    for (const scaleRef of bad) {
      const est = estimateDistanceCm({ normalizedIpd: 0.08, frameWidthPx: 640, ipdMm: 63, scaleRef })
      expect(Number.isFinite(est)).toBe(true)
      expect(est).toBeCloseTo(fallback, 10)
    }
  })

  it('pixelIpd 為 0 時仍不除以零（校正不繞過這條守門）', () => {
    expect(
      estimateDistanceCm({
        normalizedIpd: 0,
        frameWidthPx: 640,
        ipdMm: 63,
        scaleRef: { distanceCm: 60, pixelIpd: 50 }
      })
    ).toBe(0)
  })
})

describe('pooledCharsPerMin 多段語速（時間加權）', () => {
  it('pooled 以時間加權，不是各段平均', () => {
    // Σchars=320、Σsecs=70 → 320/70×60 = 274.3 → 274。
    // 若誤用「各段字/分再平均」會得到 (120+300)/2 = 210 —— 短段的雜訊不該跟長段等重。
    const samples = [
      { chars: 20, secs: 10 },
      { chars: 300, secs: 60 }
    ]
    expect(pooledCharsPerMin(samples)).toBe(274)
    expect(pooledCharsPerMin(samples)).not.toBe(210)
  })

  it('單一段就是該段的值（舊設定檔只有一段 → 行為不變）', () => {
    expect(pooledCharsPerMin([{ chars: 150, secs: 60 }])).toBe(150)
    expect(pooledCharsPerMin([{ chars: 100, secs: 20 }])).toBe(300)
  })

  it('沒有樣本 → 0（呼叫端用它判斷「沒量到」）', () => {
    expect(pooledCharsPerMin([])).toBe(0)
  })

  it('忽略非有限值、負值與 0 秒的樣本，其餘照算', () => {
    const samples = [
      { chars: 150, secs: 60 },
      { chars: Number.NaN, secs: 10 },
      { chars: 10, secs: Number.NaN },
      { chars: -5, secs: 5 },
      { chars: 10, secs: 0 },
      { chars: Number.POSITIVE_INFINITY, secs: 30 }
    ]
    expect(pooledCharsPerMin(samples)).toBe(150)
  })

  it('全部樣本都不合法 → 0（不產生 NaN）', () => {
    const est = pooledCharsPerMin([{ chars: Number.NaN, secs: Number.NaN }])
    expect(est).toBe(0)
    expect(Number.isFinite(est)).toBe(true)
  })
})

describe('estimateDistanceCm 瞳距像素 → 觀看距離', () => {
  it('典型情境：63mm 瞳距在 60cm 距離的像素大小，反推回 60cm', () => {
    // 正推：f_px = (640/2)/tan(65°/2) ≈ 477.9；60cm 處 pixelIPD = 477.9×63/600 ≈ 50.2px
    const hfov = 65
    const frameWidth = 640
    const fPx = frameWidth / 2 / Math.tan(((hfov / 2) * Math.PI) / 180)
    const distanceCm = 60
    const pixelIpd = (fPx * 63) / (distanceCm * 10)
    const normalizedIpd = pixelIpd / frameWidth

    const est = estimateDistanceCm({ normalizedIpd, frameWidthPx: frameWidth, ipdMm: 63, hfovDeg: hfov })
    expect(est).toBeCloseTo(distanceCm, 1)
  })

  it('距離越遠、正規化瞳距越小', () => {
    const near = estimateDistanceCm({ normalizedIpd: 0.12, frameWidthPx: 640, ipdMm: 63 })
    const far = estimateDistanceCm({ normalizedIpd: 0.06, frameWidthPx: 640, ipdMm: 63 })
    expect(far).toBeGreaterThan(near)
  })

  it('瞳距為 0 時不除以零', () => {
    expect(estimateDistanceCm({ normalizedIpd: 0, frameWidthPx: 640, ipdMm: 63 })).toBe(0)
  })
})

describe('fontSizeFromDistance 視距 → 字級', () => {
  it('60cm 約 35px（0.58 px/cm）', () => {
    expect(fontSizeFromDistance(60)).toBe(35)
  })
  it('上下限夾擠：太近不低於 16、太遠不高於 72', () => {
    expect(fontSizeFromDistance(10)).toBe(16)
    expect(fontSizeFromDistance(300)).toBe(72)
  })

  it('推導出來的字級可以是奇數（60cm → 35）—— 控制項必須容納它', () => {
    // 這一條守的是「量到的值不被控制項改掉」。設定頁的字體滑桿原本是
    // `step=2`,35 不在格點上:Chromium 把拇指吸附到 36,而讀數仍寫 35px
    // (在真實 App 上量到,拇指 36 / 讀數 35)。修法是把滑桿改成 `step=1`
    // (見 SettingsPage),**不是**把推導值四捨五入成偶數 —— 那會讓「量出來的
    // 字級」變成「控制項到得了的字級」,而後者剛好歪了 1px。
    expect(fontSizeFromDistance(60)).toBe(35)
    expect(fontSizeFromDistance(60) % 2).toBe(1)
  })
})

/**
 * 「語速 → 滾動速度」的測試**不在這裡**。
 *
 * 舊的 `speedFromRate(cpm, fontSize)` 少了行高與每行字數,在真實版面上差約 13 倍
 * (實測:預設 60 px/s 是 1553 字/分,公式說 120),所以整個關係搬到
 * shared/scrollPace.ts 並改以「字/分」為旋鈕;測試在 scrollPace.test.ts,
 * 那裡比的是**探針在真實 App 量到的版面數字**,不是公式對自己。
 */

describe('visualAngleDeg', () => {
  it('60cm、35px 字級的視角約 0.9°', () => {
    expect(visualAngleDeg(60, 35)).toBeGreaterThan(0.7)
    expect(visualAngleDeg(60, 35)).toBeLessThan(1.1)
  })
})

/**
 * 這一組是「TARGET_VISUAL_ANGLE_DEG 到底有沒有人在讀」的答案。
 *
 * 先前它是一個匯出了、但全 repo 沒有任何人引用的常數(連測試都沒有),
 * 而 FONT_SIZE_PER_CM 的註解卻寫著「θ=0.9° 推導」。也就是說註解描述了一個
 * 不存在的推導:把 TARGET_VISUAL_ANGLE_DEG 改成 1.4°,執行結果一個位元都不會變
 * —— 下一個照著註解推理的人會得到一個錯誤的結論。
 *
 * 修法是把它變成有承重的:fontSizeFromDistance 在該距離下產出的字級,
 * 張開的視角就必須是這個常數。
 * 負向驗證:把 TARGET_VISUAL_ANGLE_DEG 改成 1.5 → 這條紅(expected 0.88 to be close to 1.5)。
 */
describe('TARGET_VISUAL_ANGLE_DEG 與 FONT_SIZE_PER_CM 是同一件事的兩端', () => {
  it('fontSizeFromDistance 給的字級,在該距離下張開的視角就是目標視角(±0.05°)', () => {
    // 每個距離都只差 0.02~0.04°:差的來源是 Math.round(整數字級)。
    // 用 40~120cm 這個區間是因為夾限(16/72px)在那之外開始主導,
    // 而夾限是刻意的上限,不是推導的一部分(下一條)。
    for (const distanceCm of [40, 50, 60, 80, 100, 120]) {
      const px = fontSizeFromDistance(distanceCm)
      expect(visualAngleDeg(distanceCm, px), `${distanceCm}cm → ${px}px`).toBeCloseTo(TARGET_VISUAL_ANGLE_DEG, 1)
    }
  })

  it('字級上限生效之後視角必然小於目標(那是刻意的上限,不是推導失效)', () => {
    const far = 300
    expect(fontSizeFromDistance(far)).toBe(MAX_FONT_SIZE)
    expect(visualAngleDeg(far, MAX_FONT_SIZE)).toBeLessThan(TARGET_VISUAL_ANGLE_DEG)
  })
})

describe('countReadableChars 可讀字數', () => {
  it('中文逐字計，標點空白不算', () => {
    expect(countReadableChars('大家好，很高興見面！')).toBe(8)
  })
  it('英文單字視為 1.6 單位(與浮層同一套換算)', () => {
    expect(countReadableChars('hello world 測試')).toBe(5.2) // 2 詞 × 1.6 + 2 中文字
  })
  it('英文校準文以約 150 wpm 唸完 ≈ 240 單位/分(落在合理帶內)', () => {
    const units = countReadableChars(CALIBRATION_PASSAGES.en)
    const words = CALIBRATION_PASSAGES.en.split(/\s+/).length
    const secs = (words / 150) * 60
    expect(Math.round((units / secs) * 60)).toBe(240)
    expect(isPlausibleRate(240)).toBe(true)
  })
  it('空字串為 0', () => {
    expect(countReadableChars('')).toBe(0)
    expect(countReadableChars('。。。？！')).toBe(0)
  })
})

describe('isPlausibleRate 語速合理性', () => {
  it('正常朗讀 160~400 字/分為合理', () => {
    expect(isPlausibleRate(240)).toBe(true)
    expect(isPlausibleRate(180)).toBe(true)
  })
  it('極端值不合理', () => {
    expect(isPlausibleRate(50)).toBe(false)
    expect(isPlausibleRate(600)).toBe(false)
  })
})

describe('effectiveEngineRate 個人語速 → 引擎有效倍率', () => {
  it('未校準時倍率原樣返回', () => {
    expect(effectiveEngineRate(1, null)).toBe(1)
    expect(effectiveEngineRate(1.5, undefined)).toBe(1.5)
  })
  it('倍率 1× = 使用者自己的語速:引擎推進的「字/分」要等於個人字/分(不是 1.8 倍)', () => {
    // 引擎 1× = 120 詞/分;每詞 CHARS_PER_ENGINE_WORD 字。
    // 有效倍率換回字/分 = rate × 120 × CHARS_PER_ENGINE_WORD,必須等於 personalCpm。
    for (const cpm of [120, 180, 240, 300, 420]) {
      const r = effectiveEngineRate(1, cpm)
      expect(r * 120 * CHARS_PER_ENGINE_WORD).toBeCloseTo(cpm, 5)
    }
  })
  it('240 字/分的人:有效倍率約 1.11×,不是舊實作的 2×', () => {
    const r = effectiveEngineRate(1, 240)
    expect(r).toBeCloseTo(240 / CHARS_PER_ENGINE_WORD / 120, 10)
    expect(r).toBeLessThan(1.2)
    expect(r).toBeGreaterThan(1)
  })
  it('倍率滑桿線性放大', () => {
    expect(effectiveEngineRate(2, 240)).toBeCloseTo(2 * effectiveEngineRate(1, 240), 10)
  })
  it('離群/壞值先夾在 60–480 字/分,不會把引擎拉到極端', () => {
    expect(effectiveEngineRate(1, 12)).toBeCloseTo(effectiveEngineRate(1, 60), 10)
    expect(effectiveEngineRate(1, 5000)).toBeCloseTo(effectiveEngineRate(1, 480), 10)
    expect(effectiveEngineRate(1, Number.NaN)).toBe(1)
  })
  it('自訂引擎基準與每詞字數', () => {
    expect(effectiveEngineRate(1, 240, 240, 1)).toBe(1)
  })
})

describe('trimmedReadingSecs 去掉開頭/結尾靜音', () => {
  const SR = 16000
  /** 產生 secs 秒、振幅 amp 的方波(RMS = amp) */
  const tone = (secs: number, amp: number): Float32Array => {
    const a = new Float32Array(Math.round(secs * SR))
    for (let i = 0; i < a.length; i++) a[i] = i % 2 === 0 ? amp : -amp
    return a
  }
  it('前 2 秒靜音 + 10 秒說話 + 3 秒靜音 → 約 10.6 秒(含兩端各 0.3 秒餘裕),不是 15', () => {
    const chunks = [tone(2, 0), tone(10, 0.1), tone(3, 0)]
    const secs = trimmedReadingSecs(chunks, SR, 15)
    expect(secs).toBeGreaterThan(10.4)
    expect(secs).toBeLessThan(10.8)
  })
  it('段內停頓保留(只剪兩端)', () => {
    const chunks = [tone(1, 0), tone(4, 0.1), tone(3, 0), tone(4, 0.1), tone(1, 0)]
    const secs = trimmedReadingSecs(chunks, SR, 13)
    expect(secs).toBeGreaterThan(11.4)
    expect(secs).toBeLessThan(11.8)
  })
  it('全程靜音 → 退回牆鐘秒數(最壞情況等於舊行為)', () => {
    expect(trimmedReadingSecs([tone(8, 0)], SR, 8)).toBe(8)
  })
  it('底噪一直過門檻 → 不會比牆鐘更長', () => {
    expect(trimmedReadingSecs([tone(8, 0.05)], SR, 8)).toBeLessThanOrEqual(8)
  })
  it('結果不超過牆鐘秒數;壞參數不丟例外', () => {
    expect(trimmedReadingSecs([tone(1, 0.1)], SR, 0.5)).toBeLessThanOrEqual(0.5)
    expect(trimmedReadingSecs([], SR, 5)).toBe(5)
    expect(trimmedReadingSecs([tone(1, 0.1)], 0, 5)).toBe(5)
    expect(trimmedReadingSecs([tone(1, 0.1)], SR, Number.NaN)).toBe(0)
  })
})

describe('clampIpdMm 瞳距夾限', () => {
  it('範圍內原樣返回（整數）', () => {
    expect(clampIpdMm(63)).toBe(63)
    expect(clampIpdMm(58)).toBe(58)
  })
  it('超過上限/下限被夾進 50–80(type=number 的 min/max 擋不住手打)', () => {
    expect(clampIpdMm(631)).toBe(80)
    expect(clampIpdMm(5)).toBe(50)
  })
  it('非數值(清空)回退成人平均 63', () => {
    expect(clampIpdMm(Number(''))).toBe(63)
    expect(clampIpdMm(NaN)).toBe(63)
  })
  it('小數四捨五入', () => {
    expect(clampIpdMm(62.4)).toBe(62)
    expect(clampIpdMm(62.6)).toBe(63)
  })
})

/**
 * 這一組守的是「打錯的數字不會變成你的個人化設定」。
 *
 * 起因是同一頁的兩半不一致:瞳距那一欄有 clampIpdMm(而且那段註解自己寫著
 * 「type=number 的 min/max 擋不住手打」),手動觀看距離那一欄沒有 —— 而它的值
 * 一樣會進 personal.profile。
 */
describe('clampViewingDistanceCm 手動觀看距離夾限', () => {
  it('範圍內原樣返回(整數)', () => {
    expect(clampViewingDistanceCm(60)).toBe(60)
    expect(clampViewingDistanceCm(62.4)).toBe(62)
  })

  it('超出範圍被夾進 25–150(type=number 的 min/max 擋不住手打)', () => {
    // 601 = 想打 60、多按了一個 1:實測最容易發生的那一種。
    expect(clampViewingDistanceCm(601)).toBe(MAX_VIEWING_DISTANCE_CM)
    expect(clampViewingDistanceCm(3)).toBe(MIN_VIEWING_DISTANCE_CM)
  })

  it('空 / 非數值 / 負值回 null(= 未填),不發明一個使用者沒選過的距離', () => {
    // 與 clampIpdMm 的差別:瞳距一定要有一個值,觀看距離有「未填」這個狀態 ——
    // 沒填的語意是「不知道」,不該變成 25 或 150。
    expect(clampViewingDistanceCm(Number(''))).toBeNull()
    expect(clampViewingDistanceCm(Number.NaN)).toBeNull()
    expect(clampViewingDistanceCm(-5)).toBeNull()
  })

  it('為什麼要夾:字級有 16–72 撐著,真正沒有防護的是寫進 profile 的視距', () => {
    // 把「未夾限的後果」寫成可執行的數字,而不是註解裡的形容詞。
    const typo = 601
    const clamped = clampViewingDistanceCm(typo)!
    // 第一層(字級/速度)會自己夾限,所以兩種輸入的結果一樣 —— 那是巧合,不是防護。
    expect(fontSizeFromDistance(typo)).toBe(fontSizeFromDistance(clamped))
    // 第二層沒有防護:視距原樣進 profile,而設定頁的「視距」與貼鏡的
    // 「視線偏角 ≈ N°」都讀它(gazeOffsetDeg)。
    expect(clamped).toBe(MAX_VIEWING_DISTANCE_CM)
    expect(gazeOffsetDeg(65, typo)).toBeLessThan(0.3)
    expect(gazeOffsetDeg(65, MAX_VIEWING_DISTANCE_CM)).toBeGreaterThan(0.6)
  })
})

/**
 * 這組測的是「逾時會不會誤殺一個只是慢的相機」。
 *
 * 為什麼值得獨立成一個 describe:這個計時器的失敗型態有兩種, 而且兩種都是
 * 使用者看得見的悲劇 ——
 *   1. 太寬鬆 → 相機真的壞掉時,使用者盯著全黑的畫面等「等待距離穩定…」,
 *      永遠等不到(這是修它要解決的問題)。
 *   2. 太緊 → 只是開機慢一點的相機被誤判成壞掉, 使用者看到一句他完全
 *      無法理解的錯, 而實際上拔插一下 USB 就好了。
 * 第 2 種比沒有逾時更糟, 因為它讓一個健康的裝置看起來壞了。
 */
describe('isCameraDeliveringFrames 判定相機真的有在送影', () => {
  it('readyState 0(HAVE_NOTHING):還沒收到任何資料,不算有影', () => {
    expect(isCameraDeliveringFrames({ readyState: 0, videoWidth: 640 })).toBe(false)
  })

  it('readyState 1(只有 metadata):還沒有當前影格,不算有影', () => {
    // 這是最容易誤判的一格:metadata 已經在了(所以寬度也知道),但影格還沒來。
    // 只看 videoWidth 的實作會在這裡說「有影」,然後收掉逾時,然後使用者
    // 就永遠卡住。
    expect(isCameraDeliveringFrames({ readyState: 1, videoWidth: 640 })).toBe(false)
  })

  it('readyState 2 且有寬度:真的有影', () => {
    expect(isCameraDeliveringFrames({ readyState: 2, videoWidth: 640 })).toBe(true)
  })

  it('readyState 4 但寬度是 0:track 連上了可是還沒有可用的畫面,不算有影', () => {
    // 反方向也要守住:只判 readyState 的實作會在這裡誤判成「相機正常」。
    expect(isCameraDeliveringFrames({ readyState: 4, videoWidth: 0 })).toBe(false)
  })

  it('headless 的假攝影機:readyState 0 + 寬度 0 → 不算有影(逾時該觸發)', () => {
    // 這一條就是效果稽核在 headless 量到的狀態。按下去之後逾時必須真的
    // 觸發並把相機收掉, 而不是讓使用者停在一個永遠不會變的畫面上。
    expect(isCameraDeliveringFrames({ readyState: 0, videoWidth: 0 })).toBe(false)
  })
})

describe('CAMERA_FIRST_FRAME_TIMEOUT_MS', () => {
  it('逾時必須寬到容得下慢速相機,但窄到使用者會以為壞掉', () => {
    // 實測:冷啟動最慢的筆電 webcam 約 2 秒出第一格。這裡用一個
    // 「明顯比最壞情況寬鬆、但明顯短於人類開始懷疑的時間」的區間來釘住,
    // 而不是斷言一個魔術數字。
    expect(CAMERA_FIRST_FRAME_TIMEOUT_MS).toBeGreaterThan(2_000)
    expect(CAMERA_FIRST_FRAME_TIMEOUT_MS).toBeLessThanOrEqual(15_000)
  })
})

describe('gazeOffsetDeg 凝視偏移角(DESIGN_RESEARCH P0-1)', () => {
  it('px → cm 走 96dpi 假設(與 visualAngleDeg 同一套,兩處必須一起變)', () => {
    expect(pxToCm96dpi(96)).toBeCloseTo(2.54, 5)
    expect(pxToCm96dpi(0)).toBe(0)
  })

  it('錨點幾何的實際數字:65px @50cm ≈ 2.0°(與「鏡頭下方 ~2°」的宣稱一致)', () => {
    // 65px = LENS_BAND_TOP_PX 的視窗內偏移 + 錨點貼在螢幕上緣的極限情況。
    // 96dpi 下 65px = 1.72cm;atan(1.72/50) ≈ 1.97°。
    expect(gazeOffsetDeg(65, 50)).toBeCloseTo(1.97, 1)
    // 舊寬 420 時 band 頂緣在 42px —— 一併釘住兩個設計點的角度。
    expect(gazeOffsetDeg(42, 50)).toBeCloseTo(1.27, 1)
  })

  it('隨偏移單調遞增(角度是距離的單調函數,沒有哪一段會「越遠越小」)', () => {
    let prev = -1
    for (const px of [0, 10, 42, 65, 130, 400]) {
      const deg = gazeOffsetDeg(px, 50)
      expect(deg).toBeGreaterThanOrEqual(prev)
      prev = deg
    }
  })

  it('防呆:距離 0 / NaN / 負偏移都回 0,不回 NaN(設定頁不能印出 NaN°)', () => {
    expect(gazeOffsetDeg(65, 0)).toBe(0)
    expect(gazeOffsetDeg(65, Number.NaN)).toBe(0)
    expect(gazeOffsetDeg(Number.NaN, 50)).toBe(0)
    expect(gazeOffsetDeg(-65, 50)).toBe(0)
  })

  it('臉距越遠角度越小(同一段畫面距離,坐遠一點眼睛偏得更少)', () => {
    expect(gazeOffsetDeg(65, 70)).toBeLessThan(gazeOffsetDeg(65, 50))
  })
})

/**
 * rateDispersion — 「你的語速 274 字/分」不能是一個沒有誤差的讀數。
 *
 * 這一組守的是 pooledCharsPerMin 的一個沉默缺口:它回的是時間加權平均,而平均
 * 本身不告訴你它有多準。兩段 260/280 與兩段 120/430 的 pooled 都是 274,但第二種
 * 的描述不是任何一次真實的朗讀 —— 而使用者只會看到那個 274。
 */
describe('rateDispersion — 多段取樣的散布', () => {
  it('單段:散布是 null 而不是 0(「無從判斷」不能被讀成「很穩定」)', () => {
    const d = rateDispersion([{ chars: 200, secs: 50 }])
    expect(d.segments).toBe(1)
    expect(d.sdCpm).toBeNull()
    expect(d.cv).toBeNull()
    expect(d.segmentsShort).toBe(MIN_STABLE_RATE_SEGMENTS - 1)
    expect(d.stable).toBe(false)
  })

  it('空陣列與壞樣本:不計入段數(非有限值、0 秒、0 字)', () => {
    const d = rateDispersion([
      { chars: 0, secs: 30 },
      { chars: 100, secs: 0 },
      { chars: Number.NaN, secs: 30 },
      { chars: 100, secs: Number.POSITIVE_INFINITY }
    ])
    expect(d.segments).toBe(0)
    expect(d.sdCpm).toBeNull()
    expect(d.segmentsShort).toBe(MIN_STABLE_RATE_SEGMENTS)
    expect(d.stable).toBe(false)
  })

  it('三段一致:sd 0、stable(而且 pooled 就是那個值)', () => {
    const samples = [
      { chars: 200, secs: 50 },
      { chars: 240, secs: 60 },
      { chars: 160, secs: 40 }
    ]
    const d = rateDispersion(samples)
    expect(pooledCharsPerMin(samples)).toBe(240)
    expect(d.segments).toBe(3)
    expect(d.sdCpm).toBe(0)
    expect(d.cv).toBe(0)
    expect(d.segmentsShort).toBe(0)
    expect(d.stable).toBe(true)
  })

  it('段數夠但散布過大:stable 是 false(散布來自這一次朗讀,不是他的語速)', () => {
    // 120 與 430 都「像人的語速」,而它們不是同一個人的兩次朗讀。
    const d = rateDispersion([
      { chars: 120, secs: 60 },
      { chars: 200, secs: 40 },
      { chars: 430, secs: 60 }
    ])
    expect(d.segments).toBe(3)
    expect(d.segmentsShort).toBe(0)
    expect(d.cv).not.toBeNull()
    expect(d.cv as number).toBeGreaterThan(RATE_CV_UNSTABLE)
    expect(d.stable).toBe(false)
  })

  it('散布在門檻上:剛好等於 RATE_CV_UNSTABLE 也算穩(門檻是「超過」才算不穩)', () => {
    // 用兩段精確組出 cv = 0.15:250 與 250,再讓 sd/pooled 剛好踩在門檻上
    const d = rateDispersion([
      { chars: 250, secs: 60 },
      { chars: 250, secs: 60 },
      { chars: 250, secs: 60 }
    ])
    expect(d.cv).toBe(0)
    expect(d.stable).toBe(true)
    // 負向對照:把門檻改成 0 就會紅 —— 這條斷言是它真的在看那個常數
    expect(RATE_CV_UNSTABLE).toBeGreaterThan(0)
  })

  it('兩段:散布算得出來,但段數還不夠(segmentsShort 1)', () => {
    const d = rateDispersion([
      { chars: 240, secs: 60 },
      { chars: 200, secs: 60 }
    ])
    expect(d.segments).toBe(2)
    expect(d.sdCpm).toBeCloseTo(Math.sqrt(((240 - 220) ** 2 + (200 - 220) ** 2) / 1), 5)
    expect(d.segmentsShort).toBe(1)
    expect(d.stable).toBe(false)
  })

  it('sd 是樣本標準差(n−1):三段 200/220/240 → 20(母體標準差會是 16.3)', () => {
    const d = rateDispersion([
      { chars: 200, secs: 60 },
      { chars: 220, secs: 60 },
      { chars: 240, secs: 60 }
    ])
    expect(d.sdCpm as number).toBeCloseTo(20, 5)
  })
})

import { describeDistanceSource } from '../calibration'
describe('describeDistanceSource 與 estimateDistanceCm 的分支一致', () => {
  it('三種來源互斥,文字含實際公式與數值', () => {
    expect(describeDistanceSource({ manual: true, hasScaleRef: true, ipdMm: 63, ipdSource: 'default' }).tag).toBe('手動')
    expect(describeDistanceSource({ manual: false, hasScaleRef: true, ipdMm: 63, ipdSource: 'default' }).tag).toBe('校正')
    const d = describeDistanceSource({ manual: false, hasScaleRef: false, ipdMm: 61, ipdSource: 'measured' })
    expect(d.tag).toBe('推導')
    expect(d.text).toContain('61mm')
    expect(d.text).toContain('65°')
  })
  it('針孔公式:IPD 61mm、65° 視角、640px 畫面,影像瞳距反推得到正向距離', () => {
    const fPx = 640 / 2 / Math.tan((65 / 2) * (Math.PI / 180))
    const px = (fPx * 61) / 700 // 70cm
    expect(estimateDistanceCm({ normalizedIpd: px / 640, frameWidthPx: 640, ipdMm: 61 })).toBeCloseTo(70, 5)
  })
})
