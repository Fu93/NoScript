/**
 * speedStep.ts — 全域「語速 +/−」熱鍵在每一種提詞模式下到底該動哪一個旋鈕。
 *
 * ## 這份檔案存在的理由:一個承諾被寫在三個地方,而只有一個地方是真的
 *
 * 同一顆全域熱鍵(`settings.hotkeys.speedUp/speedDown`,預設 Alt+Up / Alt+Down)
 * 被三處 UI 用來對使用者承諾:
 *
 *   1. 浮層工具列**連續捲動模式**的 `速度 +(Alt+Up)` —— 改的是 px/s
 *   2. 浮層工具列**逐句/卡拉模式**的 `語速 +(Alt+Up)` —— 改的是倍率
 *   3. 浮層工具列**重點模式**的 `下一個重點(Alt+Up)` —— 翻下一頁
 *
 * 而 main 的廣播只有一條(`overlay:speed-step`),舊的處理函式無條件改 `rate`。
 * 後果是三條承諾裡**只有一條成立**(實測值,見 e2e/overlay-speed-hotkey.spec.ts 檔頭):
 *
 *   - 捲動模式(預設):`tickScroll` 從頭到尾只讀 `scrollSpeed`,於是按下去
 *     **畫面上什麼都不動**(px/s 讀數 60 → 60),但 `rate` 被悄悄改成 1.1。
 *     那是看不見的狀態累加:一路按到上限 3×,等使用者換到逐句模式才被
 *     「提詞機突然用三倍速跑」打到 —— 而他從頭到尾都照著 title 在按。
 *   - 重點模式:`computeStepDuration` 回 `Infinity`(手動翻頁),rate 無意義,
 *     同樣按了沒反應,而 title 明寫著那顆鍵。
 *   - 逐句/卡拉:唯一成立的一條。
 *
 * ## 修法的方向:讓行為去對齊文案,而不是把文案改掉
 *
 * 改文案(把括號裡的鍵拿掉)能讓畫面不再說謊,但代價是**那顆熱鍵在最常用的
 * 兩種模式裡仍然是死的** —— 使用者站在滑鼠之外,唯一能調速的入口按了沒反應,
 * 而且還會留下看不見的 rate 累加。所以這裡反過來:熱鍵做「畫面上那顆 ± 鈕做的事」。
 *
 * 這條規則是可學的、而且是唯一同時讓三句文案都成立的規則:
 * **熱鍵就是你看得見的那顆 ± 鈕的鍵盤版。**
 *
 * ## 為什麼映射要寫成純函式(而不是 inline 在監聽器裡)
 *
 *   1. 它是「工具列渲染條件」與「熱鍵行為」之間的契約,而這兩份邏輯原本分居
 *      OverlayApp 的兩處 —— 任何一邊改了模式判斷,另一邊不會紅。
 *   2. e2e 量得到行為,但量不到「四種 displayMode × lensMode 的完整組合」;
 *      組合爆炸只有純函式覆蓋得起。
 *   3. `isTimedMode`(工具列在該模式下渲染哪一顆 ± 鈕)必須與這裡**同一個判斷**。
 *      兩份實作遲早漂移,而漂移的症狀正是本檔案要修的那種:title 說一套、
 *      鍵盤做另一套。
 */
import type { OverlayDisplayMode } from '@shared/types'

/**
 * 熱鍵要驅動的目標。
 *
 * - `scroll`  → `overlay.speed`(px/s;連續捲動的「速度 ±」)
 * - `rate`    → `overlay.rate`(倍率;逐句/卡拉的「語速 ±」)
 * - `bullet`  → 翻頁(重點模式沒有 ±,那兩顆鈕的 title 宣告的就是前後切換)
 */
export type SpeedStepTarget = 'scroll' | 'rate' | 'bullet'

/**
 * 這組模式下,工具列上存在的那顆 ± 鈕是哪一種。
 *
 * 與 OverlayApp 的 `engineMode` / `isTimedMode` 逐字對齊:
 *   engineMode = lensMode && displayMode === 'scroll' ? 'phrase' : displayMode
 *   isTimedMode = engineMode === 'phrase' || engineMode === 'karaoke'
 *   isBullet    = displayMode === 'bullet'
 *
 * 貼鏡 + 連續捲動之所以算 `rate`:貼鏡沒有捲動容器,scroll 交給 phrase 引擎跑
 * (見 OverlayApp engineMode 的說明),而工具列那時渲染的也正是「語速 ±」。
 */
export function speedStepTarget(displayMode: OverlayDisplayMode, lensMode: boolean): SpeedStepTarget {
  if (displayMode === 'bullet') return 'bullet'
  const engineMode: OverlayDisplayMode = lensMode && displayMode === 'scroll' ? 'phrase' : displayMode
  return engineMode === 'phrase' || engineMode === 'karaoke' ? 'rate' : 'scroll'
}

/** 倍率步進。與工具列「語速 ±」鈕同一組常數(0.1×,夾在 0.5–3)。 */
export const RATE_STEP = 0.1
export const RATE_MIN = 0.5
export const RATE_MAX = 3

/** 捲動速度步進。與工具列「速度 ±」鈕同一組常數(10 px/s,夾在 10–600)。 */
export const SCROLL_STEP = 10
export const SCROLL_MIN = 10
export const SCROLL_MAX = 600

/**
 * 乘 10 取整再除以 10:0.1 + 0.2 在二進位浮點下是 0.30000000000000004,
 * 而讀數是 `toFixed(1)`、比較是 `!==` —— 不取整就會看到「1.2 → 1.3000000000000003」。
 * 與工具列鈕的寫法逐字相同。
 */
export function stepRate(cur: number, dir: 1 | -1): number {
  return Math.min(RATE_MAX, Math.max(RATE_MIN, Math.round((cur + dir * RATE_STEP) * 10) / 10))
}

/** 同上,捲動速度是整數 px/s,直接加減。 */
export function stepSpeed(cur: number, dir: 1 | -1): number {
  return Math.min(SCROLL_MAX, Math.max(SCROLL_MIN, cur + dir * SCROLL_STEP))
}
