/**
 * promptPace.ts — 「這份稿在台上大概要講多久」的單一出處。
 *
 * ── 為什麼要抽出來(這一輪在使用者旅程上找到的一個說謊的數字)──
 *
 *   提詞講稿頁的標題列原本寫著:
 *     estimateMinutes(draft.content, settings?.personal.profile?.charsPerMin ?? 240)
 *
 *   也就是**一個固定的 240 字/分**。它與浮層實際的節奏沒有任何關係,而預設
 *   設定下它是錯的:
 *
 *   1. 預設顯示模式是「連續捲動」(DEFAULT_SETTINGS.overlay.displayMode),
 *      而捲動速度的單位是 px/s —— 實際字速 = speed ÷ fontSize × 60
 *      (中文字寬 ≈ 1em,這條關係就是 calibration.ts 的 speedFromRate)。
 *      用預設值(60 px/s、30px)算出來是 **120 字/分**,不是 240:那行
 *      「約 N 分鐘」在預設設定下只有真實時間的一半。使用者照著「約 2 分鐘」
 *      安排上台的時間,實際要 4 分鐘。
 *
 *   2. 改成「重點要點」時引擎根本不自動推進(engine.ts 的
 *      computeStepDuration 在 bullet 回 Infinity,只能手動翻頁)—— 那個分鐘數
 *      算的是一件不會發生的事。
 *
 *   3. 「語速倍率」只在逐句/逐詞與貼鏡生效(見 lib/speedStep.ts 與
 *      engine.ts 的 computeStepDuration),但同一份稿在 1× 與 3× 顯示的時間
 *      一模一樣。
 *
 *   所以這裡的做法是:**每一種模式都從它自己的節奏來源換算**,而沒有自動
 *   節奏的模式不給數字 —— 給一個做不到的承諾比不給更糟。
 */
import type { OverlayDisplayMode } from '@shared/types'

/**
 * 逐句/逐詞在 1× 時的字速基準(字/分)。
 *
 * 推導:引擎的 phrase 模式是「每短語時長 = 詞數 ÷ 120 WPM」(engine.ts 的
 * computeStepDuration 除以 PhraseVisuals.DEFAULT_WPM=120),而詞是
 * Intl.Segmenter 的 zh-Hans 詞粒度切出來的 —— 平均一詞約 2 個字
 * (例:「今天我要跟大家分享三個重點」是 7 詞 13 字 ≈ 1.9 字/詞)。
 * 120 × 2 = 240 字/分,與設定頁那句「未校準時以 120 WPM 為基準」是同一件事
 * 的兩種寫法。
 *
 * 為什麼不真的切一次稿去數詞:那要跑 semanticChunker + Intl.Segmenter,
 * 而這個數字是**每一次按鍵**都會重算的顯示值。估時差 ±10% 可以接受,
 * 每個字都要付一次分詞不行。
 */
export const PHRASE_BASELINE_CHARS_PER_MIN = 240

export interface PromptPace {
  /**
   * 每分鐘會唸過幾個字。
   * null = 這個模式沒有自動節奏(重點要點),時間由使用者自己決定。
   */
  charsPerMin: number | null
  /** 這個數字是怎麼來的 —— 顯示在游標提示裡,讓使用者能自己判斷可不可信 */
  basis: string
}

export interface PromptPaceInput {
  mode: OverlayDisplayMode
  /** 浮層字級(px)。連續捲動的字速換算需要它 */
  fontSize: number
  /** 連續捲動速度(px/s) */
  speed: number
  /** 語速倍率(逐句/逐詞用) */
  rate: number
  /** 個人化校準量到的語速;沒有校準時為 null */
  personalCpm?: number | null
}

/** 依目前的浮層設定,算出各模式真正的推進節奏 */
export function promptPace(o: PromptPaceInput): PromptPace {
  if (o.mode === 'bullet') {
    // 引擎在 bullet 模式不自動前進(engine.ts: computeStepDuration → Infinity),
    // 所以任何「約 N 分鐘」都是編的。
    return { charsPerMin: null, basis: '重點要點是手動翻頁（← →），沒有自動節奏' }
  }

  if (o.mode === 'scroll') {
    // 與 calibration.ts 的 speedFromRate 互為反函式,刻意用同一個模型:
    // 中文字寬 ≈ 1em = fontSize px → 字/分 = speed(px/s) ÷ fontSize(px) × 60
    const charsPerMin = o.fontSize > 0 ? Math.round((o.speed / o.fontSize) * 60) : 0
    return {
      charsPerMin,
      basis: `依連續捲動速度 ${o.speed} px/s ÷ 字級 ${o.fontSize}px`
    }
  }

  // phrase / karaoke:「倍率 1× = 你自己的語速」是這個滑桿對使用者的承諾
  // (設定頁那句「逐句/逐詞以你的個人語速 N 字/分為基準推進（倍率 1× ＝ 你自己的語速）」),
  // 所以估時用**他的語速**,而不是引擎內部的 rate 映射。
  //
  // 為什麼不直接沿用 calibration.ts 的 effectiveEngineRate:那一支把校準量到的
  // **字/分**當成引擎的 **WPM(詞/分)**用(effectiveEngineRate = rate × cpm ÷ 120,
  // 而引擎的 120 是 Intl.Segmenter 的詞),而中文一詞約 2 字 —— 於是它會把
  // 「你自己的語速」再乘上約 2 倍。那是引擎自己的問題(已記錄待實測確認),
  // 不應該讓一個**估時**跟著它一起錯:使用者問的是「我上台大概多久」,
  // 而那個答案由他的說話速度、不是由滑桿的內部映射決定。
  const calibrated = o.personalCpm != null && o.personalCpm > 0
  const baseline = calibrated ? (o.personalCpm as number) : PHRASE_BASELINE_CHARS_PER_MIN
  return {
    charsPerMin: Math.round(baseline * o.rate),
    basis: calibrated
      ? `依你的校準語速 ${o.personalCpm} 字/分 × 語速倍率 ${o.rate.toFixed(1)}×`
      : `依 120 WPM 基準（約 240 字/分）× 語速倍率 ${o.rate.toFixed(1)}×`
  }
}

/**
 * 給使用者看的那一行。
 *
 * 字數的算法與原本一致(去掉空白後的字元數)—— 換算法會讓同一份稿在更新後
 * 忽然「變長」,而使用者只會覺得這個數字不可信。
 */
export function estimatePromptLabel(content: string, pace: PromptPace): string {
  const chars = content.replace(/\s/g, '').length
  if (chars === 0) return '還沒有內容'
  if (pace.charsPerMin === null) return '手動翻頁'
  if (pace.charsPerMin <= 0) return '—'
  return `約 ${Math.max(1, Math.round(chars / pace.charsPerMin))} 分鐘（${chars} 字）`
}
