/**
 * engine.ts — 提詞定時引擎(以 flowprompt-v3 unifiedTimingEngine 為藍本的 TS 重寫)
 *
 * 設計:單一時間基準 + 四模式共用一套狀態機。
 * - 純 TypeScript 類別,不依賴 React / DOM(時鐘由外部 tick(now) 注入,可完整單測)
 * - tick() 回傳變更等級,RAF 層只在不斷變更(discrete)或節流後(continuous)觸發 re-render
 * - scroll 模式的連續位移由 UI 層直接寫入 DOM,不經過 React
 *
 * 時間語意(沿用 v3):
 * - phrase:每短語時長 = (詞數 / 120wpm) × 60000 / rate,下限 MIN_PHRASE_DURATION_MS;
 *   句末短語額外乘 (1.4 + rate×0.08) 的停頓係數,讓換句呼吸感隨語速保留
 * - karaoke:每詞 280ms / rate
 * - bullet:不自動推進(手動 / 未來 VAD 觸發),沿用 v3 設計
 * - scroll:連續像素捲動,速度為 px/秒(沿用本專案既有語意)
 */

import { PhraseVisuals } from './constants'
import type { OverlayDisplayMode } from '@shared/types'
import type { ScriptModel } from './scriptModel'
import { countUnits } from '@shared/speechUnits'

export type EngineStatus = 'idle' | 'playing' | 'paused' | 'completed'

/** tick() 的變更等級:none=無變化 / continuous=只有連續量變化 / discrete=離散狀態變化 */
export type TickChange = 'none' | 'continuous' | 'discrete'

export interface EngineState {
  status: EngineStatus
  sentenceIndex: number
  phraseIndex: number
  karaokeChunkIndex: number
  karaokeWordIndex: number
  bulletIndex: number
  scrollPos: number
  elapsedMs: number
  /** 當前步驟預計時長(phrase/karaoke);UI 用於預讀高亮 */
  stepDurationMs: number
  /** 當前步驟已經過時間 */
  stepElapsedMs: number
}

export interface EngineOptions {
  /** phrase/karaoke 速度倍率,1 = 120 WPM */
  rate: number
  /** scroll 模式捲動速度(px/秒) */
  scrollSpeed: number
  /**
   * scroll 模式的目標語速(唸稿單位/分,= 設定的「字/分」)。給了、且容器已量測時,
   * 捲速改由**內容**推得:px/s = 內容總高 ÷ (全稿單位數 ÷ 語速 × 60)。
   *
   * 為什麼(2026-10-19 e2e 實測):scrollSpeed 是用「每行能放幾字」估的,但段落尾行
   * 不會填滿、標點與字距也佔寬 —— 中文稿設定 240 字/分實際只唸到 211 字/分(-12%),
   * 換字級/欄寬誤差又不同。以實際高度換算,整份稿唸完的時間就等於「字數 ÷ 語速」,
   * 剩餘時間也就準。未量測(藥丸/貼鏡)時退回 scrollSpeed。
   */
  paceCpm?: number
  /** 定時捲動:目標時長(秒)。給了且內容可捲時,以 maxScroll ÷ 時長 反推速度,
   *  蓋過 paceCpm 推導(見 scrollPxPerSec)。 */
  timedScrollSec?: number
  /** scroll 模式:內容總高(px) */
  totalH?: number
  /**
   * scroll 模式:講稿本身的高度(px),不含尾端讓最後一行捲過導讀線的留白。
   * paceCpm 換算捲速用它;沒給時退回 totalH(舊行為)。
   */
  contentH?: number
  /** scroll 模式:視窗內可視高(px) */
  wrapH?: number
  /**
   * scroll 模式:一行文字的高度(px)。
   *
   * 為什麼需要它:判斷「內容是否真的超出可視區」的門檻不該是 0。
   * 只多溢出幾 px 的稿捲起來等於沒動,不該被當成「需要捲動」。
   * 見 hasScrollableOverflow()。
   */
  lineHeightPx?: number
  /** 單次 tick 的 dt 上限(防切窗/休眠後跳幀);測試可調大 */
  maxTickDtMs?: number
}

const MAX_WPM = PhraseVisuals.DEFAULT_WPM
const MIN_PHRASE_MS = PhraseVisuals.MIN_PHRASE_DURATION_MS
/** 單次 tick 的預設最大 dt,避免切窗/休眠回來後一次跳一大段 */
const DEFAULT_MAX_TICK_DT_MS = 250
/** karaoke 每詞基準間隔(120wpm 以上語感,rate=1 時) */
// (舊)KARAOKE_WORD_INTERVAL_MS = 280:每個 token 固定時長,中英不一致,已改為單位制。
/**
 * 2026-10-19 起時長以「唸稿單位」計(@shared/speechUnits:CJK 字 = 1、英文詞 = 1.6)。
 * 基準 = MAX_WPM(120 詞/分)× 2(中文詞平均約 2 字)= 240 單位/分 —— 中文稿速度與
 * 舊公式相同;英文稿從 120 wpm 變 150 wpm、逐詞高亮從 214 wpm 變 150 wpm,四模式一致。
 */
const UNITS_PER_MIN = MAX_WPM * 2
const MS_PER_UNIT = 60000 / UNITS_PER_MIN
/** 純標點 token 也給半個單位(讓高亮掃過它,但不拖長) */
const MIN_TOKEN_UNITS = 0.5
/**
 * 沒有量到行高時用的一行高度(px)。取 24 ≈ 16px 字 × 1.5 行高,是這個下限
 * 量級的保守值:寧可把「剛好放得下」當成放得下,也不要為了湊一個魔法數
 * 而讓短稿又被判成需要捲動。
 */
const DEFAULT_LINE_HEIGHT_PX = 24

export class TeleprompterEngine {
  displayMode: OverlayDisplayMode

  readonly model: ScriptModel
  private opts: EngineOptions

  private status: EngineStatus = 'idle'
  private sentenceIndex = 0
  private phraseIndex = 0
  private karaokeChunkIndex = 0
  private karaokeWordIndex = 0
  private bulletIndex = 0
  private scrollPos = 0
  private elapsedMs = 0
  private stepElapsedMs = 0
  private stepDurationMs = 0
  private lastTickAt: number | null = null
  private readonly phraseUnits: number[][]
  private readonly karaokeUnits: number[][]
  /** 全稿唸稿單位數(章節標題已排除),給 scroll 的內容推得捲速 */
  private readonly totalUnits: number

  constructor(model: ScriptModel, opts: EngineOptions, displayMode: OverlayDisplayMode = 'scroll') {
    this.model = model
    this.opts = opts
    this.displayMode = displayMode
    // 預先算好每個短語/每個高亮詞的單位數:getRemainingMs 每幀都可能被叫,
    // 長稿(10 萬字)不能每次重跑 regex,也不能在播放中配置新物件(GC 卡頓)。
    this.phraseUnits = model.phrases.map((ps) =>
      ps.map((ph) => countUnits(ph.text).units || (ph.words.length || 3) * 2)
    )
    this.totalUnits = model.sentences.reduce((n, t) => n + countUnits(t).units, 0)
    this.karaokeUnits = model.karaokeWordChunks.map((ws) =>
      ws.map((w) => Math.max(MIN_TOKEN_UNITS, countUnits(w).units))
    )
    this.stepDurationMs = this.computeStepDuration()
  }

  /**
   * 同一份稿改版(播放中改稿存檔 → OverlaySync)時,從舊引擎接手播放狀態。
   *
   * 2026-10-20 審計:舊流程是「換稿 = 新引擎從 idle 開始 + 自動播放」,於是台上修一個
   * 錯字(或自動存檔)就跳回開頭重播。改版通常只動幾個字,所以游標**照索引/像素**接手
   * (比例換算會因前後增刪而整段偏移),超出新稿範圍就夾到尾端;狀態原樣保留
   * (播放中繼續播、暫停中仍暫停),completed 退回 paused —— 新稿可能變長了。
   */
  carryFrom(prev: TeleprompterEngine): void {
    if (prev.displayMode !== this.displayMode) return
    const st = prev.getState()
    const clamp = (v: number, n: number): number => Math.max(0, Math.min(v, Math.max(0, n - 1)))
    this.sentenceIndex = clamp(st.sentenceIndex, this.model.sentences.length)
    this.phraseIndex = clamp(st.phraseIndex, (this.model.phrases[this.sentenceIndex] ?? []).length)
    this.karaokeChunkIndex = clamp(st.karaokeChunkIndex, this.model.karaokeWordChunks.length)
    this.karaokeWordIndex = clamp(st.karaokeWordIndex, (this.model.karaokeWordChunks[this.karaokeChunkIndex] ?? []).length)
    this.bulletIndex = clamp(st.bulletIndex, this.model.bullets.length)
    // 捲動像素:新稿尚未量測,先照搬;量測後 maxScroll 變小時由 setOptions 夾回
    this.scrollPos = st.scrollPos
    this.elapsedMs = st.elapsedMs
    this.opts = { ...prev.opts, ...this.opts, totalH: prev.opts.totalH, wrapH: prev.opts.wrapH, contentH: prev.opts.contentH, lineHeightPx: prev.opts.lineHeightPx }
    this.stepElapsedMs = 0
    this.stepDurationMs = this.computeStepDuration()
    this.status = st.status === 'completed' ? 'paused' : st.status
    this.lastTickAt = null
  }

  // ── 控制 ──

  play(): void {
    if (this.displayMode === 'bullet') return // bullet 為手動模式,不自動播放
    if (this.status === 'completed') {
      this.resetPositions()
    }
    this.status = 'playing'
    this.lastTickAt = null
  }

  pause(): void {
    if (this.status === 'playing') {
      this.status = 'paused'
      this.lastTickAt = null
    }
  }

  /**
   * 暫停/跟讀期間由 UI 反向同步捲動位置(使用者手動捲動、跟讀對位捲動)。
   *
   * 播放中的方向是引擎 → DOM(RAF 層每幀直寫 scrollTop);暫停時 DOM 是唯一
   * 真相 —— 沒有這條路,恢復播放的第一幀會把畫面拉回暫停前的舊位置,
   * 使用者剛捲去核對的段落直接消失。clamp 到 maxScroll 只是防線:正常呼叫值
   * 來自容器本身的 scrollTop,必然在範圍內(= maxScroll 的表達上限)。
   */
  seekScroll(pos: number): void {
    this.scrollPos = Math.max(0, Math.min(pos, this.maxScroll()))
  }

  /**
   * 章節跳轉:依目前顯示模式移到指定位置(scroll 用像素,其餘用索引)。
   * 跳完把 completed 退回 paused(使用者往回跳 = 想再看一次);播放中維持播放。
   */
  seekTo(t: { scrollPos?: number; sentence?: number; karaokeChunk?: number; bullet?: number }): void {
    const clamp = (v: number, n: number): number => Math.max(0, Math.min(Math.floor(v), Math.max(0, n - 1)))
    switch (this.displayMode) {
      case 'scroll':
        if (t.scrollPos !== undefined) this.seekScroll(t.scrollPos)
        break
      case 'phrase':
        if (t.sentence !== undefined) {
          this.sentenceIndex = clamp(t.sentence, this.model.sentences.length)
          this.phraseIndex = 0
        }
        break
      case 'karaoke':
        if (t.karaokeChunk !== undefined) {
          this.karaokeChunkIndex = clamp(t.karaokeChunk, this.model.karaokeChunks.length)
          this.karaokeWordIndex = 0
        }
        break
      case 'bullet':
        if (t.bullet !== undefined) this.bulletIndex = clamp(t.bullet, this.model.bullets.length)
        break
    }
    this.stepElapsedMs = 0
    this.stepDurationMs = this.computeStepDuration()
    if (this.status === 'completed' || this.status === 'idle') this.status = 'paused'
  }

  toggle(): void {
    if (this.status === 'playing') this.pause()
    else this.play()
  }

  restart(): void {
    this.resetPositions()
    if (this.displayMode === 'bullet') {
      this.status = 'idle'
      return
    }
    this.status = 'playing'
    this.lastTickAt = null
  }

  /** bullet 模式手動前進 */
  manualNext(): void {
    const max = Math.max(0, this.model.bullets.length - 1)
    if (this.bulletIndex < max) {
      this.bulletIndex++
      // idle 也要轉 paused:待機中按「下一個重點」,重點前進了但狀態點還亮著
      // 「待機」—— 畫面自我矛盾(已經不是待機的內容了)。
      this.status = this.bulletIndex >= max ? 'completed' : this.status === 'playing' ? 'playing' : 'paused'
    }
  }

  /** bullet 模式手動後退 */
  manualPrev(): void {
    if (this.bulletIndex > 0) {
      this.bulletIndex--
      if (this.status === 'completed') this.status = 'paused'
    }
  }

  setOptions(patch: Partial<EngineOptions>): void {
    // 內容總高變了(改字級/行高/欄寬、視窗變寬窄、分段容器暖機):捲動位置按比例換算,
    // 讀到的那一行才留在原處。2026-10-20 審計實測:播放中 30→44px,頂端那行往回跳
    // 30 字(位置越後面跳越多 —— 像素不變、內容卻放大了 1.47 倍)。
    const oldH = this.opts.totalH
    if (patch.totalH !== undefined && oldH !== undefined && oldH > 0 && patch.totalH > 0 && patch.totalH !== oldH) {
      this.scrollPos = (this.scrollPos * patch.totalH) / oldH
    }
    this.opts = { ...this.opts, ...patch }
    // 量測變了(改字級/換稿後重量)時位置不能落在範圍外:否則下一幀 tickScroll 一步
    // 就判 completed,或 getRemainingMs 算出負的剩餘
    if (this.measured && this.scrollPos > this.maxScroll()) this.scrollPos = this.maxScroll()
    this.stepDurationMs = this.computeStepDuration()
  }

  /**
   * 目前位置在全稿的比例 [0,1)(位置的「起點」,不是 progress 的「走完這一格」)。
   * 切換顯示模式時拿它換算新模式的游標 —— 錄影中途切模式不該回到開頭。
   * 換算是比例近似(各模式的切分不同),不是逐字精確對位。
   */
  private positionFraction(): number | null {
    const f = (v: number): number => Math.max(0, Math.min(0.999999, v))
    switch (this.displayMode) {
      case 'scroll': {
        if (!this.hasScrollableOverflow()) return null
        const max = this.maxScroll()
        return max > 0 ? f(this.scrollPos / max) : null
      }
      case 'phrase': {
        const n = this.model.sentences.length
        if (n === 0) return null
        const ph = this.model.phrases[this.sentenceIndex] ?? []
        return f((this.sentenceIndex + (ph.length > 0 ? this.phraseIndex / ph.length : 0)) / n)
      }
      case 'karaoke': {
        const total = this.model.karaokeWordChunks.reduce((a, c) => a + c.length, 0)
        if (total === 0) return null
        let done = 0
        for (let c = 0; c < this.karaokeChunkIndex; c++) done += (this.model.karaokeWordChunks[c] ?? []).length
        return f((done + this.karaokeWordIndex) / total)
      }
      case 'bullet': {
        const n = this.model.bullets.length
        return n > 0 ? f(this.bulletIndex / n) : null
      }
    }
  }

  /** 把位置比例套到目前(新)模式的游標 */
  private applyPositionFraction(frac: number): void {
    switch (this.displayMode) {
      case 'scroll':
        if (this.hasScrollableOverflow()) this.scrollPos = Math.min(this.maxScroll(), frac * this.maxScroll())
        break
      case 'phrase':
        this.sentenceIndex = Math.min(this.model.sentences.length - 1, Math.floor(frac * this.model.sentences.length))
        this.sentenceIndex = Math.max(0, this.sentenceIndex)
        break
      case 'karaoke': {
        const total = this.model.karaokeWordChunks.reduce((a, c) => a + c.length, 0)
        const target = Math.floor(frac * total)
        let acc = 0
        let idx = 0
        let word = 0
        for (let c = 0; c < this.model.karaokeWordChunks.length; c++) {
          const len = (this.model.karaokeWordChunks[c] ?? []).length
          if (acc + len > target) { idx = c; word = target - acc; break }
          acc += len
          idx = c
          word = Math.max(0, len - 1)
        }
        this.karaokeChunkIndex = idx
        // 詞索引也要對到:chunk 是「一整行/一段」,只對到 chunk 會把長段落的中間位置
        // 拉回段首(2026-10-19 bilingualPlayback.test 抓到)
        this.karaokeWordIndex = word
        break
      }
      case 'bullet':
        this.bulletIndex = Math.max(0, Math.min(this.model.bullets.length - 1, Math.floor(frac * this.model.bullets.length)))
        break
    }
  }

  /** 切換顯示模式:游標依「全稿位置比例」換算到新模式(不回到開頭),保留累計時間;bullet 模式一律暫停 */
  setDisplayMode(mode: OverlayDisplayMode): void {
    if (mode === this.displayMode) return
    const frac = this.status === 'idle' ? null : this.positionFraction()
    this.displayMode = mode
    this.sentenceIndex = 0
    this.phraseIndex = 0
    this.karaokeChunkIndex = 0
    this.karaokeWordIndex = 0
    this.bulletIndex = 0
    this.scrollPos = 0
    if (frac !== null) this.applyPositionFraction(frac)
    this.stepElapsedMs = 0
    this.lastTickAt = null
    if (mode === 'bullet') {
      if (this.status === 'playing') this.status = 'paused'
    } else if (this.status === 'completed') {
      this.status = 'paused'
    }
    this.stepDurationMs = this.computeStepDuration()
  }

  // ── 時間推進 ──

  /**
   * 推進引擎到 now(-performance.now() 時間軸)。
   * 呼叫端以 RAF 每幀呼叫一次;回傳本幀的變更等級。
   */
  tick(now: number): TickChange {
    if (this.status !== 'playing') return 'none'

    if (this.lastTickAt === null) {
      this.lastTickAt = now
      return 'none'
    }

    const maxDt = this.opts.maxTickDtMs ?? DEFAULT_MAX_TICK_DT_MS
    const dt = Math.min(maxDt, Math.max(0, now - this.lastTickAt))
    this.lastTickAt = now
    if (dt === 0) return 'none'

    this.elapsedMs += dt
    this.stepElapsedMs += dt

    switch (this.displayMode) {
      case 'phrase':
        return this.tickPhrase()
      case 'karaoke':
        return this.tickKaraoke()
      case 'scroll':
        return this.tickScroll(dt)
      case 'bullet':
        return 'none'
    }
  }

  private tickPhrase(): TickChange {
    if (this.stepElapsedMs >= this.stepDurationMs) {
      if (this.advancePhrase()) {
        // 帶著餘數進下一步(time-based):歸零會讓每一步丟掉 0~1 幀的時間,
        // 30 分鐘、數千步累積成數十秒的漂移(playbackDrift.test.ts 量測)。
        // 一幀最多前進一步;餘數仍超過新步長時下一幀再走,不跳詞。
        const carry = this.stepElapsedMs - this.stepDurationMs
        this.stepDurationMs = this.computeStepDuration()
        this.stepElapsedMs = Math.max(0, carry)
        return 'discrete'
      }
      this.status = 'completed'
      return 'discrete'
    }
    return 'continuous'
  }

  private tickKaraoke(): TickChange {
    if (this.stepElapsedMs >= this.stepDurationMs) {
      if (this.advanceKaraoke()) {
        // 帶著餘數進下一步(time-based):歸零會讓每一步丟掉 0~1 幀的時間,
        // 30 分鐘、數千步累積成數十秒的漂移(playbackDrift.test.ts 量測)。
        // 一幀最多前進一步;餘數仍超過新步長時下一幀再走,不跳詞。
        const carry = this.stepElapsedMs - this.stepDurationMs
        this.stepDurationMs = this.computeStepDuration()
        this.stepElapsedMs = Math.max(0, carry)
        return 'discrete'
      }
      this.status = 'completed'
      return 'discrete'
    }
    return 'continuous'
  }

  private tickScroll(dt: number): TickChange {
    // 尚未量測捲動容器時不推進、也不完成。
    //
    // 為什麼需要這道防線:藥丸(收合)與貼鏡形態沒有捲動容器,量測管線拿不到
    // scrollHeight,opts 裡的 totalH/wrapH 一直是 undefined,而 maxScroll() 對
    // 未量測的退化值是 0 —— `next >= 0` 一幀內就會 completed。
    // 使用者視角試用發現的實際症狀:收合成精簡列後在主視窗換一份講稿,藥丸的狀態點
    // 600ms 就從「播放中」跳成「已播畢」,進度細線只閃一下就永遠消失;接著把藥丸
    // 展開,講稿仍停在頂端、狀態仍是 completed —— 提詞機看起來完全壞掉,而畫面上
    // 沒有任何錯誤訊息告訴使用者發生什麼事。
    //
    // 展開後會重新量測(measureKey 帶上形態,見 useTeleprompterEngine),那時再從
    // 頭捲;收合期間時鐘照常累計(elapsedMs 在 tick() 就加了),不是整段靜止。
    if (this.opts.totalH === undefined || this.opts.wrapH === undefined) return 'continuous'

    // 內容一頁就放得下:不推進、也不完成。
    //
    // 「完成」描述的是「使用者已經把這份稿從頭到尾看完」,而一頁放得下的稿根本
    // 沒有「從頭到尾」這件事 —— 這裡宣告完成等於對一件沒發生過的事結案。
    // 舊行為(尾部緩衝撐出假範圍 → 一幀內 completed)讓
    // 使用者按下去只看見狀態跳成「已播畢」,提詞機看起來像壞掉。
    //
    // 與上一道「尚未量測」防線是同一個處置:時鐘照常累計(elapsedMs 在 tick() 就
    // 加了),只是不從「播完了」的角度前進 —— 使用者自己按暫停或換稿。
    if (!this.hasScrollableOverflow()) return 'continuous'

    const maxScroll = this.maxScroll()
    const next = this.scrollPos + (this.scrollPxPerSec() * dt) / 1000
    if (next >= maxScroll) {
      this.scrollPos = maxScroll
      this.status = 'completed'
      return 'discrete'
    }
    this.scrollPos = next
    return 'continuous'
  }

  // ── 推進原語 ──

  /** 前進到下一短語/下一句;回傳 false 表示已到終點 */
  private advancePhrase(): boolean {
    if (this.model.phrases.length === 0) return false

    const sentencePhrases = this.model.phrases[this.sentenceIndex] ?? []
    if (this.phraseIndex < sentencePhrases.length - 1) {
      this.phraseIndex++
      return true
    }

    if (this.sentenceIndex >= this.model.sentences.length - 1) return false

    this.sentenceIndex++
    this.phraseIndex = 0
    return true
  }

  private advanceKaraoke(): boolean {
    const wordChunks = this.model.karaokeWordChunks
    if (wordChunks.length === 0) return false

    const chunkIndex = Math.min(this.karaokeChunkIndex, wordChunks.length - 1)
    const words = wordChunks[chunkIndex] ?? []

    if (this.karaokeWordIndex < words.length - 1) {
      this.karaokeWordIndex++
      return true
    }
    if (chunkIndex < wordChunks.length - 1) {
      this.karaokeChunkIndex = chunkIndex + 1
      this.karaokeWordIndex = 0
      return true
    }
    return false
  }

  private resetPositions(): void {
    this.sentenceIndex = 0
    this.phraseIndex = 0
    this.karaokeChunkIndex = 0
    this.karaokeWordIndex = 0
    this.bulletIndex = 0
    this.scrollPos = 0
    this.elapsedMs = 0
    this.stepElapsedMs = 0
    this.stepDurationMs = this.computeStepDuration()
  }

  // ── 時長計算(v3 公式)──

  private clampRate(): number {
    return Math.max(0.3, Math.min(this.opts.rate || 1, 8))
  }

  private computeStepDuration(): number {
    switch (this.displayMode) {
      case 'phrase': {
        return this.phraseMs(this.sentenceIndex, this.phraseIndex, this.clampRate())
      }
      case 'karaoke':
        return this.karaokeMs(this.karaokeChunkIndex, this.karaokeWordIndex, this.clampRate())
      case 'scroll':
        return 16.67 // 每幀連續推進
      case 'bullet':
        return Infinity
    }
  }

  private phraseMs(s: number, p: number, rate: number): number {
    const row = this.phraseUnits[s] ?? []
    const units = row[p] ?? 6
    const base = (units * MS_PER_UNIT) / rate
    const isLast = p >= row.length - 1
    return Math.max(MIN_PHRASE_MS, isLast ? base * (1.4 + rate * 0.08) : base)
  }

  private karaokeMs(c: number, w: number, rate: number): number {
    const units = this.karaokeUnits[c]?.[w] ?? 1
    // 單一 CJK 字 = 250ms / rate(舊值 280 → 統一到 240 單位/分)
    return (units * MS_PER_UNIT) / rate
  }

  /** 目前實際使用的捲速(px/s),見 EngineOptions.paceCpm */
  scrollPxPerSec(): number {
    const { paceCpm, timedScrollSec, totalH } = this.opts
    // 定時捲動優先:距離用 maxScroll(不含尾端 40vh spacer 的**可捲動**距離),
    // 「十分鐘報告就是十分鐘」;未量測(藥丸/貼鏡)或放不下時自然退回下面兩條。
    if (timedScrollSec && timedScrollSec > 0 && totalH && totalH > 0 && this.hasScrollableOverflow()) {
      const dist = this.maxScroll()
      if (dist > 0) return dist / timedScrollSec
    }
    if (paceCpm && paceCpm > 0 && totalH && totalH > 0 && this.totalUnits > 0) {
      const sec = (this.totalUnits / paceCpm) * 60
      // 講稿高 ÷ 唸完全稿所需秒數 = 每秒經過導讀線的內容高度(平均密度;
      // 最後一屏在捲動結束後由講者自己唸完,與舊行為相同)。
      // 第十一輪:分子原本是 totalH(含尾端 40vh 留白)—— 留白不用唸,卻被算成內容,
      // 整份稿因此一律捲得偏快。
      const h = this.opts.contentH && this.opts.contentH > 0 ? Math.min(this.opts.contentH, totalH) : totalH
      return h / sec
    }
    return this.opts.scrollSpeed
  }

  /**
   * scroll 模式可表達的捲動上限(px)。
   *
   * 刻意就是 `totalH − wrapH`(瀏覽器 scrollTop 的表達上限)、**不再外加尾部緩衝**:
   * 舊版的 +40px 讓引擎宣稱可以捲到 DOM 表達不了的位置 —— 播放中靠 transform
   * 補位,暫停/播畢清掉 transform 的瞬間內容整塊回跳 40px,且尾端多捲約 4 秒空白。
   * 「讓最後一行滾出導讀線」的留白由 ScrollSurface 尾端的 40vh spacer 承擔
   * (它本來就計入 scrollHeight,也就是 totalH)。
   */
  private maxScroll(): number {
    const totalH = this.opts.totalH ?? 0
    const wrapH = this.opts.wrapH ?? 0
    return Math.max(0, totalH - wrapH)
  }

  /**
   * 內容是否真的超出可視區、值得自動捲動。
   *
   * 為什麼需要這個判斷(使用者視角實測,docs/UX_FINDINGS.md 第四輪 P0-1):
   * 只多溢出幾 px 的稿,maxScroll 雖然 > 0 但捲起來等於沒動,卻會被 tickScroll
   * 在一秒內宣告 completed,畫面寫「已播畢」。
   *
   * 預設浮層 720×260 扣掉工具列約只剩 4 行,所以約 96 字以內的稿開箱即中 ——
   * 而 3~4 行的開場白正是「我剛開口」最常見的稿長。
   *
   * 這與「尚未量測捲動容器」(藥丸形態)是**同一個症狀的兩個成因**,那半邊由
   * tickScroll 開頭的防線擋住;engine.test.ts 原本 8 個案例全部是長稿
   * (totalH: 1000 / wrapH: 200),所以這個成因從來沒被測過。
   *
   * 門檻是「至少有一行在可視區下面」,不是「> 0」:只多溢出 5px 的稿捲起來
   * 等於沒動,同樣不該在一秒內宣告結束。
   */
  private hasScrollableOverflow(): boolean {
    const totalH = this.opts.totalH ?? 0
    const wrapH = this.opts.wrapH ?? 0
    const lineH = this.opts.lineHeightPx ?? DEFAULT_LINE_HEIGHT_PX
    return totalH - wrapH >= lineH
  }

  // ── 查詢 ──

  /**
   * scroll 模式的捲動範圍是否已知(容器量測過)。
   * 藥丸/貼鏡形態沒有捲動容器,所以這裡會是 false —— 呼叫端據此決定
   * 「現在能不能顯示一條有意義的進度」,而不是畫一條永遠 0% 的線。
   */
  get measured(): boolean {
    return this.opts.totalH !== undefined && this.opts.wrapH !== undefined
  }

  /**
   * 這份稿是否需要(也適合)自動捲動。
   *
   * 呼叫端用它決定要不要說清楚「這一頁就放得下」—— 沒有講的話,使用者按
   * 「開始提詞」只會看到狀態停在「播放中」卻什麼都沒動,那和壞掉難以區分。
   * 實測症狀與驗收見 docs/UX_FINDINGS.md 第四輪 P0-1。
   */
  get scrollable(): boolean {
    return this.measured && this.hasScrollableOverflow()
  }

  getState(): EngineState {
    return {
      status: this.status,
      sentenceIndex: this.sentenceIndex,
      phraseIndex: this.phraseIndex,
      karaokeChunkIndex: this.karaokeChunkIndex,
      karaokeWordIndex: this.karaokeWordIndex,
      bulletIndex: this.bulletIndex,
      scrollPos: this.scrollPos,
      elapsedMs: this.elapsedMs,
      stepDurationMs: this.stepDurationMs,
      stepElapsedMs: this.stepElapsedMs
    }
  }

  /** 估計剩餘時間(ms);bullet 模式為手動推進,回傳 null */
  getRemainingMs(): number | null {
    switch (this.displayMode) {
      case 'phrase': {
        let total = 0
        const rate = this.clampRate()
        for (let s = this.sentenceIndex; s < this.model.phrases.length; s++) {
          const sentencePhrases = this.model.phrases[s] ?? []
          const startP = s === this.sentenceIndex ? this.phraseIndex : 0
          for (let p = startP; p < sentencePhrases.length; p++) total += this.phraseMs(s, p, rate)
        }
        return Math.max(0, total - this.stepElapsedMs)
      }
      case 'karaoke': {
        let units = 0
        const ku = this.karaokeUnits
        for (let c = this.karaokeChunkIndex; c < ku.length; c++) {
          const row = ku[c] ?? []
          for (let w = c === this.karaokeChunkIndex ? this.karaokeWordIndex : 0; w < row.length; w++) units += row[w] ?? 0
        }
        return Math.max(0, (units * MS_PER_UNIT) / this.clampRate() - this.stepElapsedMs)
      }
      case 'scroll': {
        // 放得下就沒有「剩多少」:回傳 null 讓時間列只印「已播 X」,而不是
        // 從一個 0 上限算出必然歸零的倒數 → 又變成「已播畢」。
        // (null 的既有語意是「這個模式沒有剩餘時間可估」,bullet 也是 null。)
        if (!this.hasScrollableOverflow()) return null
        const remain = this.maxScroll() - this.scrollPos
        const v = this.scrollPxPerSec()
        if (v <= 0) return null
        return Math.max(0, (remain / v) * 1000)
      }
      case 'bullet':
        return null
    }
  }

  get progress(): number {
    if (this.displayMode === 'scroll') {
      // 放得下時進度沒有意義(永遠 0%,因為不推進),明確回 0 而不是拿
      // scrollPos / 0 算出 NaN 或一條會跳動的假進度。
      if (!this.hasScrollableOverflow()) return 0
      const max = this.maxScroll()
      return max > 0 ? Math.min(1, this.scrollPos / max) : 0
    }
    if (this.displayMode === 'phrase') {
      const totalSentences = this.model.sentences.length
      if (totalSentences === 0) return 0
      const perSentence = 1 / totalSentences
      const sentencePhrases = this.model.phrases[this.sentenceIndex] ?? []
      const phraseFrac =
        sentencePhrases.length > 0
          ? Math.min(1, (this.phraseIndex + 1) / sentencePhrases.length)
          : 1
      return Math.min(1, this.sentenceIndex * perSentence + phraseFrac * perSentence)
    }
    if (this.displayMode === 'karaoke') {
      const totalWords = this.model.karaokeWordChunks.reduce((a, c) => a + c.length, 0)
      if (totalWords === 0) return 0
      let done = 0
      for (let c = 0; c < this.karaokeChunkIndex; c++) done += (this.model.karaokeWordChunks[c] ?? []).length
      done += this.karaokeWordIndex + 1
      return Math.min(1, done / totalWords)
    }
    // bullet
    const max = Math.max(0, this.model.bullets.length - 1)
    return max > 0 ? Math.min(1, this.bulletIndex / max) : 0
  }
}
