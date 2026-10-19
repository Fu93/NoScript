import { WORD_UNITS } from '@shared/speechUnits'
import { clampPace } from '@shared/scrollPace'

// 個人化校準公式：瞳距像素 → 觀看距離 → 字級；個人語速 → 滾動速度
// 物理近似說明：
//   1. 觀看距離 d = f_px × IPD_mm ÷ pixelIPD，其中 f_px = (畫面寬/2) ÷ tan(HFOV/2)。
//      一般筆電內建攝影機 HFOV 約 60~70°，預設取 65°；誤差主要來自 FOV 假設。
//   2. 字級：目標是讓文字在實際視距下佔約 0.7~1.1° 視角（提詞閱讀比一般閱讀大）。
//      在 Windows 建議縮放之下 CSS px 的實體尺寸近似 96dpi 基準，故用
//      fontSizePx ≈ d_cm × K 的線性近似（K 由目標視角推導），再提供 ±微調兜底。
//   3. 滾動速度：**已搬到 shared/scrollPace.ts**。舊式
//      speed(px/s) = charsPerMin ÷ 60 × fontSize **少了行高與每行字數**,
//      在真實版面上差約 13 倍（實測），因此已廢除。

/** 預設攝影機水平視場角（度）——典型筆電 webcam */
export const DEFAULT_HFOV_DEG = 65

/**
 * 目標視角（度）——文字高度在觀看處張開的角度，取 0.7~1.1 的中間值。
 *
 * 這條**不是**裝飾用的:字級係數 K 就是「要張開這個角度」的答案,FONT_SIZE_PER_CM
 * 的推導以它為基準,而兩者的關係由 calibration.test.ts 綁住(改這裡卻不動 K
 * → 那條會紅)。在那之前它是一個匯出了、但轉了沒有任何作用的旋鈕。
 */
export const TARGET_VISUAL_ANGLE_DEG = 0.9

/** 字級線性係數：fontSize(px) ≈ d(cm) × K
 *  推導：h = 2·d·tan(θ/2)(θ = TARGET_VISUAL_ANGLE_DEG = 0.9°)→ 0.594 px/cm;
 *  0.58 是再折入「常見筆電縮放」約 2% 的實務值(實測 60cm/35px 的視角 0.884°)。
 *  實作刻意**不**在執行期算這個式子:那是每次繪製都要付的三角函式,
 *  而且會改變使用者眼前實際看到的字級(0.58 → 0.594 是 60cm 下 35px→36px)。
 *  取而代之的是把關係釘在測試裡。
 */
export const FONT_SIZE_PER_CM = 0.58

export const MIN_FONT_SIZE = 16
export const MAX_FONT_SIZE = 72

export interface DistanceEstimateInput {
  /** 兩瞳孔（虹膜中心）在畫面中的正規化距離 [0,1] × 畫面寬 = 像素距離 */
  normalizedIpd: number
  frameWidthPx: number
  ipdMm: number
  hfovDeg?: number
  /**
   * 一次性校正的參考對。有值時走 Z = distanceCm × pixelIpd ÷ pixelIpdNow，
   * **不使用** ipdMm/hfovDeg —— 那兩者已被這個乘積吸收。
   */
  scaleRef?: { distanceCm: number; pixelIpd: number }
}

/** 由瞳孔像素距離推估觀看距離（cm） */
export function estimateDistanceCm(input: DistanceEstimateInput): number {
  const pixelIpd = input.normalizedIpd * input.frameWidthPx
  if (pixelIpd <= 0) return 0

  // 一次性校正優先。它把 f_x 與 IPD 的乘積吸收掉，所以不依賴 HFOV 假設，
  // 也不依賴使用者的瞳距是否等於族群均值 —— 兩個系統性誤差一起消掉。
  // 不合法的參考（0/NaN/負）一律忽略並退回下面的 FOV 公式：寧可給一個
  // 「知道自己在假設」的數字，也不要讓壞值把距離變成 0 或 Infinity。
  const ref = input.scaleRef
  if (
    ref &&
    Number.isFinite(ref.distanceCm) &&
    Number.isFinite(ref.pixelIpd) &&
    ref.distanceCm > 0 &&
    ref.pixelIpd > 0
  ) {
    return (ref.distanceCm * ref.pixelIpd) / pixelIpd
  }

  const hfov = input.hfovDeg ?? DEFAULT_HFOV_DEG
  const fPx = input.frameWidthPx / 2 / Math.tan((hfov / 2) * (Math.PI / 180))
  const distanceMm = (fPx * input.ipdMm) / pixelIpd
  return distanceMm / 10
}

/** 由觀看距離推導建議字級（px） */
export function fontSizeFromDistance(distanceCm: number): number {
  const raw = distanceCm * FONT_SIZE_PER_CM
  return Math.round(Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, raw)))
}

/** 由觀看距離與字級反推等效視角（度），供 UI 顯示 */
export function visualAngleDeg(distanceCm: number, fontSizePx: number): number {
  const heightMm = (fontSizePx / 96) * 25.4 // 96dpi CSS 基準的實體高度近似
  const distanceMm = distanceCm * 10
  if (distanceMm <= 0) return 0
  return 2 * Math.atan(heightMm / 2 / distanceMm) * (180 / Math.PI)
}

/** 由視距與實際字級計算等效目標視角的建議字級（微調基準） */
export function clampFontSize(px: number): number {
  return Math.round(Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, px)))
}

// ── 貼鏡凝視錨點的量化(DESIGN_RESEARCH P0-1) ──
// 「眼神自然」在這裡從感覺變成一個度數:眼球從鏡頭(≈螢幕物理上緣)偏到
// 文字帶頂緣,張開的角度 = atan(實體偏移 ÷ 臉距)。

/** 96dpi CSS px → 實體 mm。與 visualAngleDeg 同一個假設 —— 兩處必須一起改 */
export const MM_PER_PX_96DPI = 25.4 / 96

/** px → cm(96dpi 近似) */
export function pxToCm96dpi(px: number): number {
  return (px * MM_PER_PX_96DPI) / 10
}

/** 未校準時展示用的臉距備援(研究文獻的典型值;顯示時會標明「未校準」) */
export const DEFAULT_VIEWING_DISTANCE_CM = 50

/**
 * 凝視偏移角(度):畫面偏移 px 換算實體距離後,對臉距取 atan。
 *
 * 只算單邊偏移(atan)而不是張角(2·atan):這裡問的是「眼睛相對直視鏡頭
 * 偏了幾度」,不是「文字高度張開幾度」—— 後者是 visualAngleDeg 的問題。
 *
 * 防呆:距離非正數(未校準被清成 0 / 手改壞設定)回 0 —— 回傳 NaN 會讓
 * 設定頁印出「NaN°」,那是比「沒有數字」更糟的謊言。
 */
export function gazeOffsetDeg(offsetPx: number, viewingDistanceCm: number): number {
  if (!Number.isFinite(offsetPx) || !Number.isFinite(viewingDistanceCm) || viewingDistanceCm <= 0 || offsetPx <= 0) {
    return 0
  }
  const offsetCm = pxToCm96dpi(offsetPx)
  return (Math.atan(offsetCm / viewingDistanceCm) * 180) / Math.PI
}

/**
 * 計算朗讀轉錄文字的「唸稿單位」(2026-10-19 起與浮層一致,@shared/speechUnits):
 * 中文字逐字計 1;英數字串(單字)每個 WORD_UNITS = 1.6(估計換算,240 字/分 ≈ 150 wpm)。
 * 舊版英文詞算 1 字 → 英文朗讀 150 wpm 會被記成 150「字/分」,套到浮層後英文稿只剩約 94 wpm。
 * 移除標點、空白與符號。結果取到小數一位(pooled 再四捨五入)。
 */
export function countReadableChars(transcript: string): number {
  const cleaned = transcript
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim()
  if (!cleaned) return 0
  const cjk = cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g)?.length ?? 0
  const latinWords = cleaned.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w)).length
  return Math.round((cjk + latinWords * WORD_UNITS) * 10) / 10
}

/**
 * 校準朗讀文。英文版是自寫的中性內容,長度約與中文版同等時長(約 60 詞 ≈ 100 單位)。
 */
export const CALIBRATION_PASSAGES = {
  zh: '大家好，很高興今天有機會在這裡分享。接下來我想談三個重點，第一是我們目前的進度，第二是過程中遇到的挑戰，第三是接下來的計畫。這段文字是用來測量你的自然說話速度，請用平常講話的節奏把它完整唸完，不用刻意加快或放慢。',
  en: 'Hello everyone, and thank you for being here today. I would like to talk about three things: where the project stands right now, the challenges we ran into along the way, and what we plan to do next. This short passage measures your natural speaking pace, so please read it at your usual speed, without rushing or slowing down.',
  mixed: '大家好，今天想跟大家分享我們的 project 進度。我們用 Python 和一些 open source 工具，完成了第一版 demo。接下來會談遇到的 challenges，以及下一步的計畫。請用平常講話的節奏把這段唸完。'
} as const
export type CalibrationPassageLang = keyof typeof CALIBRATION_PASSAGES

/** 語速合理性檢查(唸稿單位/分):正常朗讀中文約 160~400 字/分;英文 100~300 wpm ≈ 160~480 單位 */
export function isPlausibleRate(charsPerMin: number): boolean {
  return charsPerMin >= 100 && charsPerMin <= 480
}

/**
 * 多段語速量測的 pooled 值（字/分）。
 *
 * pooled = Σchars ÷ Σsecs × 60 —— **以時間加權**，不是各段平均：
 * 一段 10 秒與一段 60 秒不該有相同的話語權，而「平均各段的字/分」會讓短段
 * 的雜訊跟長段等重。
 *
 * 為什麼不取最後一段：單一取樣不代表個人速率（見
 * docs/CALIBRATION_ACCURACY_RESEARCH.md §9）。
 *
 * 邊界：空陣列、總時長 0、或含非有限值的樣本 → 回 0（呼叫端用 0 判斷
 * 「沒有樣本」）；單一合法樣本 → 就是該樣本的值。
 */
export function pooledCharsPerMin(samples: Array<{ chars: number; secs: number }>): number {
  let chars = 0
  let secs = 0
  for (const s of samples) {
    if (!Number.isFinite(s.chars) || !Number.isFinite(s.secs)) continue
    if (s.chars <= 0 || s.secs <= 0) continue
    chars += s.chars
    secs += s.secs
  }
  if (secs <= 0) return 0
  return Math.round((chars / secs) * 60)
}

/** 語速取樣要幾段「散布」本身才說得準（工程下限，不是文獻值）。 */
export const MIN_STABLE_RATE_SEGMENTS = 3

/**
 * 各段字/分的變異係數超過這個值就視為不穩。
 *
 * 出處（可複驗的推導，不是憑感覺挑的）:IReST 國際朗讀測試的中文文本是
 * **255 字/分、SD 29**（見 docs/CALIBRATION_ACCURACY_RESEARCH.md），也就是
 * 一群人**彼此之間**的 CV 約 **0.11**。如果一個人的逐段 CV 已經超過這個數字，
 * 表示散布的主要來源不是「他的語速」，而是**這一次朗讀本身**（中途咳嗽、看稿、
 * 換氣、斷句）—— 這時 pooled 值看起來是一個人類語速，但它不是他的語速。
 * 取 0.15（≈ 跨人 CV 的 1.3 倍）作為門檻，留一點給逐段長度不同造成的取樣噪音。
 */
export const RATE_CV_UNSTABLE = 0.15

export interface RateDispersion {
  /** 有效樣本段數（非有限值、0 秒、0 字的樣本不計） */
  segments: number
  /** 各段字/分的樣本標準差（n−1）。少於 2 段或無法計算時 null。 */
  sdCpm: number | null
  /** 變異係數 = sd ÷ pooled。無法計算時 null。 */
  cv: number | null
  /** 距離「散布說得準」還差幾段（0 = 已足夠） */
  segmentsShort: number
  /** 段數夠，且各段散布沒有大到像雜訊 */
  stable: boolean
}

/**
 * 多段語速取樣的散布。
 *
 * 為什麼要它（pooledCharsPerMin 的一個沉默缺口）:「你的語速 274 字/分」是
 * 時間加權平均，而**平均本身不告訴你它有多準**。兩段 260/280 與兩段 120/430
 * 的 pooled 都是 274，但第二種情況下那個數字描述的不是任何一次真實的朗讀。
 *
 * 單段的時候 sd/cv 是 null（一段沒有散布可言），而不是 0 —— 0 會被讀成
 * 「很穩定」，而它真正的意思是「無從判斷」。所以 stable 在段數不足時一律 false，
 * 讓呼叫端有辦法說「再測一段」。
 */
export function rateDispersion(samples: Array<{ chars: number; secs: number }>): RateDispersion {
  const valid = samples.filter(
    (s) => Number.isFinite(s.chars) && Number.isFinite(s.secs) && s.chars > 0 && s.secs > 0
  )
  const segments = valid.length
  const segmentsShort = Math.max(0, MIN_STABLE_RATE_SEGMENTS - segments)

  if (segments < 2) {
    return { segments, sdCpm: null, cv: null, segmentsShort, stable: false }
  }

  const perMin = valid.map((s) => (s.chars / s.secs) * 60)
  const mean = perMin.reduce((a, b) => a + b, 0) / segments
  const variance = perMin.reduce((a, b) => a + (b - mean) ** 2, 0) / (segments - 1)
  const sdCpm = Math.sqrt(variance)
  const pooled = pooledCharsPerMin(valid)
  const cv = pooled > 0 ? sdCpm / pooled : null

  return {
    segments,
    sdCpm,
    cv,
    segmentsShort,
    stable: segmentsShort === 0 && (cv === null || cv <= RATE_CV_UNSTABLE)
  }
}

/** 瞳距的合理範圍（mm）。輸入框的 min/max 屬性擋不住手打，真正生效的夾限在 clampIpdMm */
export const MIN_IPD_MM = 50
export const MAX_IPD_MM = 80

/**
 * 夾限瞳距輸入。
 *
 * 為什麼需要：type=number 的 min/max 只擋 spinner 不擋鍵盤，631 會原樣進入
 * 距離估算；而非數值（清空）回退成人平均 63。由 blur 時呼叫 —— 輸入過程中
 * 不強迫改值，否則清空瞬間被彈回 63，使用者永遠無法「刪掉重打」。
 */
/** 手動觀看距離的合理範圍（cm）。與輸入框的 min/max 同值,真正生效的夾限在 clampViewingDistanceCm */
export const MIN_VIEWING_DISTANCE_CM = 25
export const MAX_VIEWING_DISTANCE_CM = 150

/**
 * 夾限「沒有攝影機時手動填的觀看距離」。
 *
 * 為什麼需要(與 clampIpdMm 同一個理由,那一條漏了這裡):
 * `type=number` 的 min/max 只擋 spinner,不擋鍵盤 —— 打「601」或「3」會原樣進入
 * 距離估算,而它的下游是**會存進 profile 的**三個值:viewingDistanceCm、
 * derivedFontSize、derivedSpeed。
 *
 * 實際傷害有兩層,第二層才是主因:
 *   1. 字級與速度那一層有 fontSizeFromDistance 自己的 16–72 夾限擋著,所以
 *      打錯一個數量級不會生出荒謬的字級(601 與 150 都得到 72px)。
 *   2. **viewingDistanceCm 沒有任何一層擋著**:它被原樣寫進 personal.profile,
 *      而設定頁的「視距」與貼鏡的「視線偏角 ≈ N°」都是從它算出來的
 *      (gazeOffsetDeg)。601 會讓那兩處一起變成錯的 —— 而「已校正」的旗標
 *      讓它看起來很可信。錯的值一旦離開輸入框就只能靠下一次校準覆蓋。
 *
 * 回傳 `null`(而不是像 clampIpdMm 回退成人平均值)是因為這個欄位本來就是
 * **可選的**:沒填的語意是「不知道,交給相機或預設值」,不是「用 63」。把它塞成
 * 25/150 的邊界值會讓「沒填」變成一個使用者沒選過的東西。
 */
export function clampViewingDistanceCm(v: number): number | null {
  if (!Number.isFinite(v) || v <= 0) return null
  return Math.min(MAX_VIEWING_DISTANCE_CM, Math.max(MIN_VIEWING_DISTANCE_CM, Math.round(v)))
}

export function clampIpdMm(v: number): number {
  // Number('') is 0 rather than NaN; treat a cleared number input as the same
  // missing-value fallback instead of clamping it to an implausible 50 mm.
  if (!Number.isFinite(v) || v <= 0) return 63
  return Math.min(MAX_IPD_MM, Math.max(MIN_IPD_MM, Math.round(v)))
}

/**
 * 引擎一個「詞」平均幾個中文字。
 *
 * 引擎(phrase/karaoke)的 1× 是 120 詞/分(PhraseVisuals.DEFAULT_WPM),詞由
 * Intl.Segmenter('zh-Hans') 切出;而校準量到的是字/分。兩者差一個「每詞字數」:
 * 實測樣本稿(89 字、52 詞)為 1.71 字/詞,promptPace 的例句為 1.9;取 1.8。
 * 舊實作直接把字/分當詞/分除以 120,等於假設 1 詞 = 1 字,
 * 於是校準 240 字/分的人在逐句/逐詞模式會得到 2× 倍率,實際推進比他自己的語速快約 1.8 倍。
 */
export const CHARS_PER_ENGINE_WORD = 1.8

/**
 * 個人語速 → 定時引擎的有效倍率。
 * 引擎以 defaultWpm(120 詞/分)為 1× 基準;校準後 1× 應代表「使用者自己的語速」,
 * 故先把字/分換成詞/分(÷ charsPerWord),有效倍率 = sliderRate × 個人詞速 ÷ 基準詞速。
 * 未校準時原樣返回。個人語速先夾在 60–480 字/分:設定檔可能被手改,
 * 量到的離群值(例如 12 字/分)不該把引擎拉到 0.3× 下限。
 */
export function effectiveEngineRate(
  sliderRate: number,
  personalCpm: number | null | undefined,
  defaultWpm = 120,
  charsPerWord = CHARS_PER_ENGINE_WORD
): number {
  const personalWpm =
    personalCpm != null && Number.isFinite(personalCpm) && personalCpm > 0
      ? clampPace(personalCpm) / charsPerWord
      : defaultWpm
  return (sliderRate * personalWpm) / defaultWpm
}

/**
 * 朗讀量測的有效秒數:去掉錄音**開頭與結尾**的靜音(按下開始後才開口、唸完才按停止),
 * 不動段內停頓(整體語速本來就含停頓)。
 *
 * 舊實作用整段錄音的牆鐘秒數當分母,開頭 2 秒反應 + 結尾 2 秒會讓 30 秒的朗讀低估語速約 13%。
 * 這裡以 frameMs 的 RMS 找第一個與最後一個高於 threshold 的 frame,兩端各留 padMs。
 * 只會縮短、不會超過牆鐘秒數;全程都沒過門檻(或底噪一直過門檻)時退回牆鐘秒數,
 * 所以最壞情況等於舊行為。**未用真實麥克風實測**(門檻 0.01 取自跟讀用的 VAD 設定)。
 */
export function trimmedReadingSecs(
  chunks: ReadonlyArray<Float32Array>,
  sampleRate: number,
  wallClockSecs: number,
  opts: { threshold?: number; frameMs?: number; padMs?: number } = {}
): number {
  if (!Number.isFinite(wallClockSecs) || wallClockSecs <= 0) return 0
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return wallClockSecs
  const threshold = opts.threshold ?? 0.01
  const frameLen = Math.max(1, Math.floor(((opts.frameMs ?? 50) / 1000) * sampleRate))
  const padSecs = (opts.padMs ?? 300) / 1000
  let acc = 0
  let n = 0
  let frame = 0
  let first = -1
  let last = -1
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      acc += c[i] * c[i]
      n++
      if (n === frameLen) {
        if (Math.sqrt(acc / n) > threshold) {
          if (first < 0) first = frame
          last = frame
        }
        frame++
        acc = 0
        n = 0
      }
    }
  }
  if (n > 0 && Math.sqrt(acc / n) > threshold) {
    if (first < 0) first = frame
    last = frame
  }
  if (first < 0) return wallClockSecs
  const frameSecs = frameLen / sampleRate
  const span = (last - first + 1) * frameSecs + 2 * padSecs
  return Math.min(wallClockSecs, span)
}

/**
 * 開了相機之後,等第一格影像的逾時。
 *
 * 為什麼需要這個數字:不是每一種相機失敗都會讓 `getUserMedia` 丟錯。
 * 「驅動被別的程式占住、USB hub 掉電、驅動卡住」會**成功**拿到 stream,
 * 然後永遠送不出第一格影像。沒有逾時,使用者的畫面就是:全黑預覽、燈亮著、
 * 按鈕寫「等待距離穩定…」—— 而且永遠是那一句。那比直接報錯還糟。
 *
 * 8 秒的依據:實機冷啟動最慢的 webcam 約 2 秒出第一格,而「使用者開始不耐煩」
 * 大約在 8 秒。寧可晚一點報錯,也不要誤判一個只是慢的相機。
 */
export const CAMERA_FIRST_FRAME_TIMEOUT_MS = 8000

/**
 * 「有影像、卻一直找不到人臉」的提示門檻。
 *
 * 為什麼 CAMERA_FIRST_FRAME_TIMEOUT_MS 沒管到這件事(旅程體驗 2026-10-18 的疑問):
 * 那個逾時只問「相機有沒有送影」。相機一直有送影(只是鏡頭前沒有臉、或背光、或太暗)時,
 * isCameraDeliveringFrames 為 true,逾時被收回 —— 這是設計如此,不是壞掉。
 * 但使用者看到的是同一個畫面:預覽沒有標記、按鈕永遠寫「等待距離穩定…」。
 * 所以「有影無臉」要有自己的判定與提示;門檻同樣取 8 秒。
 */
export const CAMERA_NO_FACE_HINT_MS = 8000

/**
 * 該不該顯示「找不到人臉」的提示。
 *
 * - msSinceCameraOn:相機開啟至今
 * - msSinceLastFace:距離上一次偵測到臉的時間;從沒偵測到臉為 null(此時以開啟時間起算)
 */
export function shouldShowNoFaceHint(s: {
  cameraOn: boolean
  msSinceCameraOn: number
  msSinceLastFace: number | null
}): boolean {
  if (!s.cameraOn) return false
  return (s.msSinceLastFace ?? s.msSinceCameraOn) >= CAMERA_NO_FACE_HINT_MS
}
/**
 * 「這個 video 真的有在送影」的判定。
 *
 * 為什麼兩個條件都要:readyState >= 2(HAVE_CURRENT_DATA)代表有**當前**影格,
 * videoWidth > 0 代表那一格有寬度。有些環境會給 readyState >= 2 但寬度 0
 * (track 已連上但格式還沒確定);反過來也可能寬度已知但還沒收到影格。
 * 只看其中一個會在其中一種情況裡誤判。
 *
 * 這是抽出來的原因:呼叫端在計時器到點與每一個 rAF tick 都會用到它,
 * 而「逾時會不會誤殺一個只是慢的相機」是那個計時器最該被驗的行為 ——
 * 而那只能在純函式上測。
 */
export function isCameraDeliveringFrames(video: { readyState: number; videoWidth: number }): boolean {
  return video.readyState >= 2 && video.videoWidth > 0
}

/**
 * 視距「怎麼來的」那一句說明 —— 與 estimateDistanceCm 的實際分支一一對應(測試綁住)。
 * 手動 > 鏡頭校正 > IPD 針孔推導;三者互斥,單一來源。
 */
export function describeDistanceSource(i: {
  manual: boolean
  hasScaleRef: boolean
  ipdMm: number
  ipdSource: 'measured' | 'manual' | 'default'
}): { tag: '手動' | '校正' | '推導'; text: string } {
  if (i.manual) return { tag: '手動', text: '手動輸入,已覆蓋相機推導' }
  if (i.hasScaleRef) {
    return { tag: '校正', text: '鏡頭校正:距離 = 已知距離 × 參考像素瞳距 ÷ 目前像素瞳距(不使用瞳距與視角假設)' }
  }
  const src = i.ipdSource === 'measured' ? '量測估計' : i.ipdSource === 'manual' ? '手動' : '預設值'
  return {
    tag: '推導',
    text: `由 IPD 推導(估計):距離 = 焦距px × IPD ${i.ipdMm}mm(${src}) ÷ 影像中瞳距px;焦距px = (畫面寬/2) ÷ tan(${DEFAULT_HFOV_DEG}°/2),${DEFAULT_HFOV_DEG}° 是假設的鏡頭水平視角`
  }
}
