import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { recentlyCountedDown } from '../lib/oneTimeHints'
import { blankHeadingLines } from '../lib/teleprompter/chapterText'
import { countUnits, dominantLang, emPerUnit, formatPace } from '@shared/speechUnits'
import { clampGuidePos, clampGuideWidth } from '@shared/scrollPace'
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  FlipHorizontal2,
  Loader2,
  Maximize2,
  MicOff,
  Minimize2,
  MousePointerClick,
  Pause,
  Play,
  ScanEye,
  ScanFace,
  X,
  Crosshair,
  AppWindow,
} from 'lucide-react'
import type { AppSettings, OverlayDisplayMode } from '@shared/types'
import type { OverlayShowPayload } from '@shared/api'
import { cn, degrade, formatDuration, formatTransport } from '../lib/utils'
import { speedStepTarget, stepRate } from '../lib/speedStep'
import {
  DEFAULT_PACE_CPM,
  PACE_STEP_CPM,
  READABLE_PACE_CPM,
  clampPace,
  paceReadability,
  scrollLayout,
  speedFromPace,
  stepPace,
} from '@shared/scrollPace'
import { PhraseVisuals } from '../lib/teleprompter/constants'
import { effectiveEngineRate } from '../lib/calibration'
import { useTeleprompterEngine } from './useTeleprompterEngine'
import { useFollowMode } from './useFollowMode'
import { createInitialSnapshot } from '../lib/initialSnapshot'
import { MoreMenu } from './MoreMenu'
import { parseChapters } from '../lib/import/chapters'
import { chapterTargets, stepChapter } from '../lib/teleprompter/chapterNav'
import { CHAPTER_JUMP_OFFSET_PX, locateChapter } from '../lib/teleprompter/chapterPosition'
import { overlayHotkeyLabels } from '../lib/overlayHotkeyLabels'
import { topForCharOffset } from '../lib/teleprompter/domOffsets'
import { OVERLAY_STATE_TEXT, overlayStateOf, playButtonText, type OverlayState } from '../lib/overlayStatus'
import { flushWarmBlocks } from './lazyBlocks'
import type { MoreMenuItem } from './MoreMenu'
import { LENS_SIZE, useMorph } from './useMorph'
import {
  bottomBarOwnerOf,
  pillFitOf,
  pillKeywordCharsOf,
  pillSizeOf,
  statusBarFits,
  toolbarTierOf,
} from '@shared/overlayShapes'
import { overlayMirrorStyle } from './mirror'
import { gazeFallbackMessage, shouldTeachLensAnchor } from './gazeCopy'
import {
  clickThroughBarText,
  clickThroughTitle,
  clickThroughToggleTitle,
  usableEscapeKeys,
} from '../lib/clickThroughCopy'
import { useHotkeyConflicts, watchHotkeyConflicts } from '../lib/hotkeys'
import { OverlayDebugRoot } from './DebugHud'
import { registerAuditControl } from '../lib/auditBridge'
import { Segmented } from '../components/Segmented'
import {
  BulletSurface,
  Divider,
  KaraokeSurface,
  LensSurface,
  MODES,
  PhraseSurface,
  ScrollSurface,
  GuideLine,
  ToolBtn,
} from './Surfaces'

export default function OverlayApp(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [payload, setPayload] = useState<OverlayShowPayload>({})

  /**
   * 浮層視窗的實際寬度(px)。
   *
   * 為什麼藥丸/貼鏡需要它:這兩個形態是「固定一列的東西裝進一個可以被拖曳的
   * 視窗」。內容一多就一定有人被裁掉,而裁掉的是最右邊那顆 —— 也就是展開鈕,
   * 藥丸唯一的出口。所以把次要資訊依寬度漸進隱藏:先時計、再「下一個關鍵詞」,
   * 但展開/播放兩顆永遠留著。
   */
  const [winW, setWinW] = useState(() => window.innerWidth)
  /**
   * 視窗高度:只有一個用途 —— 判斷底部讀數 chip 放不放得下(P4)。
   *
   * 為什麼需要它:讀數是**持續型**的絕對定位元件(每 2 秒更新,不會自己退場),
   * 而展開形態的最小高度(EXPANDED_MIN.h = 40px)比它需要的 77px 還小 —— 拖到
   * 最小又在講話時,它會永久蓋住工具列。門檻與三個來源數字見
   * shared/overlayShapes.ts 的 PACE_READOUT_MIN_H。
   */
  const [winH, setWinH] = useState(() => window.innerHeight)
  /**
   * 稽核專用:強制藥丸列的可選內容(見下方 registerAuditControl 的註解)。
   * null = 正常運作,一切走真實狀態。打包版永遠是 null —— initAuditBridge 只在
   * appInfo().audit === true 時才掛 window.__auditForce,而打包版不會是 true。
   */
  const [auditPill, setAuditPill] = useState<{
    keyword: string
    bars: boolean
  } | null>(null)

  /**
   * 稽核控制項:把藥丸列「本來到不了的可選內容」塞進來。
   *
   * 為什麼需要:「關鍵詞 + 跟讀音柱 + 一顆不夠寬的視窗」正是展開鈕被裁掉的那個狀態,
   * 而它**沒有任何 UI 走得到** —— 關鍵詞要真的播放到某個位置才有值,音柱要真的
   * 開著麥克風跟讀才會出現,窄視窗要真的用滑鼠拖。稽核環境三者都不成立,於是這個
   * 狀態從來沒被量過 —— 而它就是被裁掉的那一個。這是本專案第二次栽在
   * 「深狀態從來沒被渲染過」上,所以這次直接把它變成可到達。
   *
   * 這也補上一個結構性缺口:浮層是唯一沒有任何 registerAuditControl 的視窗,
   * 而它恰恰是缺陷最密集的地方。
   *
   * arg: { keyword: string; bars: boolean }。傳 null 復原。
   */
  useEffect(
    () =>
      registerAuditControl('overlay.pillContent', (arg) => {
        const a = arg as { keyword?: unknown; bars?: unknown } | null
        if (a === null || a === undefined) {
          setAuditPill(null)
          return true
        }
        if (typeof a !== 'object') return false
        setAuditPill({
          keyword: String(a.keyword ?? ''),
          bars: Boolean(a.bars),
        })
        return true
      }),
    [],
  )
  // 換稿自動播放旗標:實際 play 延到 content 變化後的 effect(引擎已重建),
  // 立即 play 會落在舊引擎上、隨即被新引擎實例替換吃掉
  const autoPlayRef = useRef(false)

  const scrollRef = useRef<HTMLDivElement | null>(null)

  const content = payload.content ?? ''
  /** 下一次 content 變化是同稿改版(OverlaySync):引擎接手狀態;見 useTeleprompterEngine.carryOverRef */
  const carryOverRef = useRef(false)
  /** 同上,給「內容變化 → 歸零捲動」的 effect 用(兩者消費時機不同,分開記) */
  const carriedContentRef = useRef(false)

  // ---- 四模式定時引擎 ----
  const o = settings?.overlay
  /**
   * 真正全域可用的那一顆。
   *
   * 工具列原本寫的是「暫停(空白鍵)」,而空白鍵只在**浮層自己有焦點**時才送
   * 到這裡 —— 浮層是 `showInactive()` 顯示的(windows.ts),刻意不搶焦點,
   * 否則會打斷使用者正在簡報的那個應用。於是那個提示在真實情境下多半不成立,
   * 而永遠成立的那一顆(全域 playPause 熱鍵)從未在浮層出現過。
   * 同理 bullet 的 ←/→。
   *
   * title 的身分靠 `normalizeTitle` 在 `(` / `（` / `:` 處切斷維持
   * (見 scripts/lib/effect-inventory.mjs),所以把捷徑放進括號裡不會讓
   * 效果稽核的登記表對不上。
   */
  const hotkeyLabels = overlayHotkeyLabels(settings?.hotkeys)
  const playKey = hotkeyLabels.play
  const speedUpKey = hotkeyLabels.speedUp
  const nextChapterKey = hotkeyLabels.nextChapter
  const prevChapterKey = hotkeyLabels.prevChapter
  const speedDownKey = hotkeyLabels.speedDown
  /**
   * 「哪幾顆熱鍵根本沒有註冊成功」(main 的 globalShortcut.register 回 false 的那些)。
   *
   * 為什麼浮層也要知道:穿透期間浮層上那句話是**唯一的出口**,所以它必須是真的 ——
   * 一顆被別的程式佔走的熱鍵寫在上面,使用者會照著按,然後確信整個 App 壞了
   * (而穿透中他連工具列都點不到,沒有別的辦法自己確認)。實測(有一顆常駐軟體佔住
   * Ctrl+Alt+T 的機器):底欄那一行會自己退成「到主視窗設定頁關閉「滑鼠穿透」」。
   *
   * 為什麼不用自己打一份 appInfo:名單與新鮮度(400ms)的規則住在 lib/hotkeys.ts ——
   * 主視窗三個使用端已經因為「同一份判斷寫兩份」吃過一次虧(見該檔檔頭)。
   * 這裡只需要自己呼叫一次 watcher:浮層是另一個 renderer 程序,store 不共用。
   */
  useEffect(() => watchHotkeyConflicts(), [settings?.hotkeys])
  const hotkeyConflicts = useHotkeyConflicts()
  const toggleHint = hotkeyLabels.toggleHint
  /**
   * 穿透的兩顆逃生熱鍵。
   *
   * 為什麼收成一個物件、而且不各自在三個地方寫字串:穿透是**單向門**(浮層收不到
   * 任何滑鼠事件),所以「怎麼出來」只能靠文字講,而需要講的地方有三個(底欄、狀態點
   * 的 title、藥丸)。那句話的單一出處是 lib/clickThroughCopy.ts —— 連「熱鍵被清空時
   * 該怎麼講」都在那裡決定,免得三個地方各自退化。
   *
   * 而「有沒有值」還不夠:被別的程式佔走的組合是**靜默失效**的(globalShortcut.register
   * 回 false 而不丟例外,見 main/ipc.ts),所以名字要先扣掉那幾顆(usableEscapeKeys)。
   * 主視窗那份衝突名單(lib/hotkeys.ts 的 store)到不了浮層的 React 樹,所以下面自己問一次。
   */
  const clickThroughKeys = usableEscapeKeys(
    {
      hideKey: settings?.hotkeys.hideOverlay,
      toggleKey: settings?.hotkeys.toggleOverlay,
    },
    hotkeyConflicts,
  )
  const displayMode = o?.displayMode ?? 'scroll'
  // 貼鏡形態下的實際引擎模式。
  //
  // 為什麼要導一層:連續捲動的推進依賴「捲動容器已量測」(engine.tickScroll 對
  // 未量測直接 return),而貼鏡 640×170 沒有捲動容器 —— 於是 displayMode=scroll
  // 進貼鏡後,時鐘照走、狀態點照亮,但畫面一格都不動:看起來在播、實際凍結,
  // 而且只在錄影當下才看得出來。貼鏡渲染的是索引驅動的 band,其中逐句與
  // scroll 的語意最接近,所以貼鏡 + scroll 一律以 phrase 驅動;游標歸零與
  // 工具列換模式是同一套既有語意(setDisplayMode 本來就會重置游標、保留時間)。
  const engineMode: OverlayDisplayMode = o?.lensMode && displayMode === 'scroll' ? 'phrase' : displayMode
  // 個人化語速基準：已校準時 1×＝使用者自己的語速（引擎固定 120 WPM 基準，換算為有效倍率）
  const personalBaseline = settings?.personal.profile?.charsPerMin ?? PhraseVisuals.DEFAULT_WPM
  // 抽成變數:除錯層要顯示「滑桿倍率 → 實際倍率」的換算,不該重算一份
  const effectiveRate = effectiveEngineRate(
    o?.rate ?? 1,
    settings?.personal.profile?.charsPerMin,
    PhraseVisuals.DEFAULT_WPM,
  )
  /**
   * 連續捲動的 px/s:由**使用者的語速**(字/分)與版面推導,不是設定裡的一個數字。
   *
   * 為什麼要這一層(實測發現):舊模型把 px/s 當成設定值,而 px/s ↔ 字/分的換算
   * 少了行高與每行字數,在預設版面上差 ~13 倍 —— 使用者的字級一改,同一個 px/s
   * 又是另一個字速。現在 engine 拿到的仍然是真的 px/s(它只知道像素),
   * 但那個值是從「240 字/分 + 這個版面」算出來的,所以字級、視窗寬、行高任一改變
   * 都會重新算出正確的 px/s。換算與文獻出處見 shared/scrollPace.ts。
   */
  // 中英文共用的唸稿單位(CJK 字 = 1、英文詞 = 1.6):決定每行裝幾個單位,以及語速讀數用 wpm 還是字/分
  const unitStats = useMemo(() => countUnits(blankHeadingLines(content ?? '')), [content])
  const scriptLang = dominantLang(unitStats)
  const paceLayout = scrollLayout({
    width: o?.width ?? 720,
    fontSize: o?.fontSize ?? 30,
    lineHeight: o?.lineHeight ?? 1.7,
    columnChars: o?.columnChars ?? 0,
    emPerUnit: emPerUnit(unitStats),
  })
  // clampPace 是必要的:設定檔可以被手改成 0 或 5000,而那時 speedFromPace(0) = 0
  // 會讓浮層「在播但不動」—— 與手改壞值的其他欄位同一個防線深度。
  const scrollPxPerSec = speedFromPace(clampPace(o?.paceCpm ?? DEFAULT_PACE_CPM), paceLayout)
  const { state, model, remainingMs, progress, measured, scrollable, controls: engineControls } = useTeleprompterEngine({
    content,
    displayMode: engineMode,
    rate: effectiveRate,
    scrollSpeed: scrollPxPerSec,
    paceCpm: clampPace(o?.paceCpm ?? DEFAULT_PACE_CPM),
    // 夾限:手改 settings.json 的帶外值(負數/超過 30)不會讓滑桿與行為各說各話
    timedScrollSec: o && o.timedScrollMin > 0 ? Math.min(30, o.timedScrollMin) * 60 : undefined,
    scrollElRef: scrollRef,
    // 形態要進 measureKey:藥丸(收合)沒有捲動容器,展開時容器才第一次掛上來。
    // 若只把字體/行高放進來,效果不會重跑 —— 展開後引擎仍然拿著「沒有量測」的
    // 狀態,於是永遠停在 completed(見 engine.ts tickScroll 的說明)。
    measureKey: `${o?.fontSize ?? 30}|${o?.lineHeight ?? 1.7}|${o?.letterSpacing ?? 0}|${o?.columnChars ?? 0}`,
    carryOverRef,
    surface: o?.compact ? 'pill' : o?.lensMode ? 'lens' : 'expanded',
  })

  // 引擎狀態給稽核/e2e 讀(不影響畫面;每次 render 同步)。index 是「模式內的游標」:
  // phrase = 句×100+短語、karaoke = 段×1000+詞、bullet = 重點,scroll 看 scrollTop
  useEffect(() => {
    if (!state) return
    const b = document.body.dataset
    b.engineStatus = state.status
    b.engineElapsed = String(Math.round(state.elapsedMs))
    b.engineRemaining = remainingMs === null ? '' : String(Math.round(remainingMs))
    b.engineIndex = String(
      engineMode === 'phrase' ? state.sentenceIndex * 100 + state.phraseIndex
        : engineMode === 'karaoke' ? state.karaokeChunkIndex * 1000 + state.karaokeWordIndex
          : engineMode === 'bullet' ? state.bulletIndex : Math.round(state.scrollPos)
    )
  })

  // ---- 播放倒數(與錄影前 3-2-1 整合,不重複) ----
  // 只在「從頭開始播放」時倒數;暫停後繼續、逐句/要點手動翻頁都不倒數。
  // 錄影前的 3-2-1(Scripts 頁)剛跑完(15 秒內)就略過這裡,避免用戶連續數兩次。
  const [playCd, setPlayCd] = useState<number | null>(null)
  const cdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelPlayCd = useCallback((): boolean => {
    if (cdTimerRef.current === null) return false
    clearTimeout(cdTimerRef.current)
    cdTimerRef.current = null
    setPlayCd(null)
    return true
  }, [])
  useEffect(() => () => { if (cdTimerRef.current) clearTimeout(cdTimerRef.current) }, [])
  const stateRef = useRef(state)
  stateRef.current = state
  // 「從頭」用位置判斷而不是只看 status:載入時捲動同步會呼叫 seekTo,把 idle 變 paused(位置仍是 0)
  const progressRef = useRef(0)
  progressRef.current = progress ?? 0
  const playCountdownRef = useRef(0)
  playCountdownRef.current = o?.playCountdown ?? 0
  const controls = useMemo(() => {
    const begin = (go: () => void): void => {
      const n = playCountdownRef.current
      const st = stateRef.current?.status
      const atStart = st === 'idle' || st === 'completed' || (st === 'paused' && progressRef.current <= 0.001)
      if (n <= 0 || !atStart || recentlyCountedDown()) {
        go()
        return
      }
      const tick = (left: number): void => {
        if (left <= 0) {
          cdTimerRef.current = null
          setPlayCd(null)
          go()
          return
        }
        setPlayCd(left)
        cdTimerRef.current = setTimeout(() => tick(left - 1), 800)
      }
      tick(n)
    }
    return {
      ...engineControls,
      play: () => {
        if (cancelPlayCd()) return
        begin(engineControls.play)
      },
      pause: () => {
        cancelPlayCd()
        engineControls.pause()
      },
      toggle: () => {
        if (cancelPlayCd()) return
        if (stateRef.current?.status === 'playing') engineControls.toggle()
        else begin(engineControls.toggle)
      },
    }
  }, [engineControls, cancelPlayCd])
  const controlsRef = useRef(controls)
  controlsRef.current = controls

  /**
   * 播放入口的跟讀守衛:跟讀中(引擎已暫停、對位每幾秒 scrollTo 一次)按播放,
   * 引擎與 STT 兩套捲動來源會互相拉扯 — 與貼鏡路徑同一待遇:先停跟讀再說一句。
   * 只守「播放」方向;暫停本來就是跟讀中的自然狀態。
   */
  const guardPlayForFollow = (): void => {
    if (followStatus !== 'idle') {
      stopFollow()
      setFollowNotice('語音跟讀只支援「連續捲動」，已為你停止跟讀；停止後可按播放。')
    }
  }
  // 事件(Alt+K)的 handler 只掛一次:經 ref 拿到最新版
  const guardPlayForFollowRef = useRef(guardPlayForFollow)
  guardPlayForFollowRef.current = guardPlayForFollow

  // ---- 章節:標題行(# …)就是章節;跳章與章節進度 ----
  const chapters = useMemo(() => parseChapters(content), [content])
  const chapterIdx = useMemo(
    () =>
      chapterTargets(
        content,
        chapters,
        model.sentences,
        model.karaokeChunks,
        model.bullets.map((b) => b.title)
      ),
    [content, chapters, model]
  )
  /** 各章在 scroll 容器內的像素位置(需要 DOM;無章節時不量) */
  // 快取:5Hz render 每次都重走全樹 TreeWalker + getClientRects 是最大的非幀熱點。
  // 結果只依賴 DOM 佈局,不依賴播放位置 —— 所以鍵必須涵蓋**所有**會改變佈局的東西:
  // 容器本身(藥丸↔展開會換節點)、內容、章節、字級/行高/字距/欄寬造成的
  // scrollHeight 與寬度變化(含長稿分段暖機時 scrollHeight 的成長)。
  // 只用「章節數|量測狀態」當鍵時,播放中改字級或換同章節數的稿,跳章會落到舊座標。
  const chapterTopsCache = useRef<{ el: HTMLElement; key: string; value: number[] | null } | null>(null)
  const chapterScrollTops = (): number[] | null => {
    const el = scrollRef.current
    if (!el || chapters.length === 0) return null
    const cacheKey = `${content.length}|${chapters.map((c) => c.offset).join(',')}|${measured}|${el.scrollHeight}|${el.clientWidth}`
    const cached = chapterTopsCache.current
    if (cached && cached.el === el && cached.key === cacheKey) return cached.value
    const tops = chapters.map((c) => topForCharOffset(el, c.offset))
    const result = tops.every((t): t is number => t !== null) ? tops : null
    chapterTopsCache.current = { el, key: cacheKey, value: result }
    return result
  }
  // 判斷本體在 lib/teleprompter/chapterPosition(純函式、有單元測試);DOM 量測留在這裡
  const currentChapter = locateChapter({
    mode: engineMode,
    chapterCount: chapters.length,
    scrollTops: engineMode === 'scroll' ? chapterScrollTops() : null,
    scrollTop: scrollRef.current?.scrollTop ?? 0,
    targets: chapterIdx,
    state: state ?? null
  })
  // 換章提示:角落的章節標示短暫亮起(不擋正文、無陰影);第一次定位到章節不算換章
  const [chapterCue, setChapterCue] = useState(false)
  const lastChapterRef = useRef<number | null>(null)
  useEffect(() => {
    const prev = lastChapterRef.current
    lastChapterRef.current = currentChapter.index
    if (prev === null || prev < 0 || currentChapter.index < 0 || prev === currentChapter.index) return
    setChapterCue(true)
    const t = setTimeout(() => setChapterCue(false), 1600)
    return () => clearTimeout(t)
  }, [currentChapter.index])
  const jumpChapter = (dir: 1 | -1): void => {
    if (chapters.length === 0) return
    if (engineMode === 'scroll') {
      // 超長稿分段容器:跳章前把還沒暖機的 block 排完,章節位置才是真的(lazyBlocks.ts)
      flushWarmBlocks(scrollRef.current)
      const tops = chapterScrollTops()
      const el = scrollRef.current
      if (!tops || !el) return
      // 「目前在第幾章」以**此刻**的 scrollTop 現算,不用上一次 render 的 currentChapter:
      // 暫停時不會每幀重繪,連按兩三下跳章(熱鍵自動重複、快速連按)時上一次 render
      // 還停在跳章前,第二下會從舊章節算起 —— 按三下只走一兩章。
      const now = locateChapter({ mode: 'scroll', chapterCount: chapters.length, scrollTops: tops, scrollTop: el.scrollTop, targets: chapterIdx, state: null })
      const target = stepChapter(now.index, chapters.length, dir, now.atStart)
      if (target < 0) return
      controlsRef.current.seekTo({ scrollPos: Math.max(0, tops[target] - CHAPTER_JUMP_OFFSET_PX) })
      return
    }
    const target = stepChapter(currentChapter.index, chapters.length, dir, currentChapter.atStart)
    if (target < 0) return
    const t = chapterIdx[target]
    controlsRef.current.seekTo({ sentence: t.sentence, karaokeChunk: t.karaokeChunk, bullet: t.bullet })
  }
  const jumpChapterRef = useRef(jumpChapter)
  jumpChapterRef.current = jumpChapter
  useEffect(() => window.api.onOverlayChapterStep((dir) => jumpChapterRef.current(dir)), [])
  // 稽核/測試橋:不經全域熱鍵也能走同一條跳章路徑
  useEffect(
    () =>
      registerAuditControl('overlay.chapterStep', (arg) => {
        jumpChapterRef.current(Number(arg) < 0 ? -1 : 1)
        return true
      }),
    []
  )
  // ---- 語音跟讀(scroll 模式限定:Whisper + chunk 對位)----
  const follow = useFollowMode({
    settings,
    controlsRef,
    scrollRef,
  })
  const {
    followStatus,
    followMsg,
    followLoadPct,
    lastHeard,
    activeChunk,
    followProgress,
    followChunks,
    toggleFollow,
    adjustFollowOffset,
  } = follow
  /**
   * 這三個是 useFollowMode 內的 useCallback,身分**永遠不變**。
   *
   * 為什麼要從 follow 物件上拆出來(而不是在依賴裡寫 follow.xxx):follow 是每次
   * render 都新建的物件,寫 follow 會讓 effect 每 render 重跑(訂閱反覆退訂又掛上)。
   * 拆開之後依賴是恆等的 useCallback,依賴陣列可以照實列出去,effect 仍然只會在
   * 該跑的時候跑 —— exhaustive-deps 要的不是「少寫」,是「寫真的」
   */
  const { stopFollow, rebuildIndex, resetProgress } = follow
  const followStatusRef = follow.followStatusRef
  const followLevelRef = follow.followLevelRef
  const chunkElsRef = follow.chunkElsRef

  // 這個 effect 排在 useFollowMode 之後是刻意的:它要呼叫 resetProgress,而那是
  // useFollowMode 內的 useCallback —— 寫在前面會變成「宣告前使用」。順序調整是
  // 安全的:useFollowMode 在掛載時的兩個 effect 分別是除錯日誌與視窗關閉清理,
  // 都不碰這裡建立的 IPC 訂閱;同一個 commit 之內也不可能從中漏掉事件
  // (getSettings 的回應是 microtask,更晚)。
  // ---- 初始化 ----
  useEffect(() => {
    document.body.style.background = 'transparent'
    document.documentElement.style.background = 'transparent'
    const settingsSnapshot = createInitialSnapshot(setSettings)
    const payloadSnapshot = createInitialSnapshot(setPayload)
    const offScript = window.api.onOverlayLoadScript((p) => {
      // 同一份稿改版同步:接手位置與播放狀態,不歸零、不自動播放(2026-10-20 審計)
      carryOverRef.current = !!p.sync
      carriedContentRef.current = !!p.sync
      if (p.sync) {
        payloadSnapshot.update(p)
        return
      }
      payloadSnapshot.update(p)
      resetProgress()
      // 主視窗「開始提詞」= 打開就開始講;實際 play 在 content 變化後的 effect
      autoPlayRef.current = true
    })
    const offSettings = window.api.onSettingsChanged((s) => settingsSnapshot.update(s))
    // 先訂閱再取初始快照；讀取期間若有推播，舊回覆不能蓋掉新狀態。
    void settingsSnapshot.load(() => window.api.getSettings()).catch(() => undefined)
    void payloadSnapshot
      .load(async () => {
        const p = await window.api.overlayGetLastPayload()
        // 「開始提詞」比浮層就緒還早送達(事件被丟掉)時,main 在這裡補上自動播放(見 shared/pendingShow.ts)
        if (p?.autoplay) autoPlayRef.current = true
        return p
      })
      .catch(() => undefined)
    return () => {
      settingsSnapshot.dispose()
      payloadSnapshot.dispose()
      offScript()
      offSettings()
    }
    // resetProgress 恆等,所以這個 effect 仍然只跑一次(訂閱一次,不多不少)。
  }, [resetProgress])

  /**
   * 浮層被隱藏 → 自動停止語音跟讀。
   *
   * 為什麼:隱藏只是把視窗藏起來,renderer 照常執行 —— 跟讀中的 AudioSegmenter 與
   * Whisper worker 會繼續開著麥克風、繼續轉錄使用者的每一句話,而畫面上完全沒有
   * 任何指示(連指示燈都看不到)。使用者按熱鍵「關掉提詞機」時要的是它閉嘴,不是
   * 讓它變成背景錄音機。
   *
   * 恢復顯示時不自動續跟:重新開麥克風必須是一個明確的動作(要再按一次跟讀),
   * 但也不能默默什麼都不說 —— 使用者回來看到跟讀自己停了,會以為是壞掉。所以
   * 記一則提示,在他下次看到浮層時顯示。
   */
  const [followNotice, setFollowNotice] = useState('')
  const pendingFollowNoticeRef = useRef('')
  useEffect(() => {
    const off = window.api.onOverlayVisibility((visible) => {
      if (visible) {
        if (pendingFollowNoticeRef.current) {
          setFollowNotice(pendingFollowNoticeRef.current)
          pendingFollowNoticeRef.current = ''
        }
        return
      }
      const st = followStatusRef.current
      if (st !== 'listening' && st !== 'loading') return
      stopFollow()
      pendingFollowNoticeRef.current = '浮層隱藏時已自動停止語音跟讀（麥克風已關閉）'
    })
    return off
    // stopFollow 是 useCallback([])、followStatusRef 是 ref:兩者都不隨 render 變動,
    // 所以這裡只會訂閱一次。傳整個 follow 物件會每 render 重新訂閱。
  }, [stopFollow, followStatusRef])

  // 提示顯示 6 秒後自行消失(它只是告知,不需要使用者處理)
  useEffect(() => {
    if (!followNotice) return
    const t = setTimeout(() => setFollowNotice(''), 6000)
    return () => clearTimeout(t)
  }, [followNotice])

  // 講稿內容變化 → 重建跟讀索引,並把捲動位置歸零
  // (引擎內部 scrollPos 會重置,但 scroll 模式每幀直寫 DOM,暫停時不會再推,殘影會留在畫面上)
  useEffect(() => {
    const carried = carriedContentRef.current
    carriedContentRef.current = false
    // 跟讀聆聽中存檔:對位游標接手,不從全稿開頭重新比對(2026-10-20)
    rebuildIndex(content, { carry: carried })
    if (scrollRef.current && !carried) scrollRef.current.scrollTop = 0
    // 自動播放:引擎此刻已隨 content 重建,play 才會落在正確的實例上。
    // 語音跟讀進行中則不播:兩套捲動來源(定時引擎 vs STT 對位)會互相拉扯。
    if (autoPlayRef.current) {
      autoPlayRef.current = false
      if (followStatusRef.current === 'idle' && content) controlsRef.current?.play()
    }
    // 三個依賴都恆等 —— 這個 effect 的觸發條件仍然只有「稿子換了」。
  }, [content, rebuildIndex, followStatusRef])

  // ---- 靈動島藥丸:聲音反應層 ----
  // 音量走 ref + rAF 直接寫 CSS 變數,不經過 React render(每幀 setState 會拖累動畫)
  const voiceBarsRef = useRef<HTMLDivElement | null>(null)
  const isCompact = o?.compact ?? false
  useEffect(() => {
    // 音柱元素只掛在藥丸分支:展開/貼鏡形態跟讀時 el 恆為 null,
    // 不擋掉的話 rAF 以 60fps 空轉(每秒 60 次什麼都不做的迴圈)。
    // 以 isCompact 進依賴:morph 到展開時停掉,回藥丸時自動重啟。
    if (followStatus !== 'listening' || !isCompact) return
    let raf = 0
    const tick = (): void => {
      const el = voiceBarsRef.current
      if (el) el.style.opacity = String(0.3 + Math.min(1, followLevelRef.current * 2) * 0.7)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [followStatus, isCompact, followLevelRef])

  // ---- 進度條寬度:rAF 直寫 ----
  //
  // 為什麼不交給 CSS transition:連續變更被引擎節流在 5Hz(CONTINUOUS_NOTIFY_INTERVAL_MS),
  // 而 transition 的長度與節流間隔同量級 —— 播放中的每一幀幾乎都處在「transition 剛被
  // 重新啟動」的狀態,getAnimations() 因此永遠非空。專案的 DOM 稽核規則
  // animation-unsettled 把這種元素判成「量到的是過渡態」,而那不是誤報:截圖真的永遠
  // 拍不到穩定的一帧,稽核腳本只要取樣時剛好在播放就會紅燈(展開形態的進度條本來
  // 就是這個寫法,只是先前的稽核狀態還沒踩到播放中)。
  // 使用者視角試用就是在播放中的藥丸上踩到的。
  //
  // 改為每幀直寫寬度(與 scrollPos / voiceBars 同一套做法):
  //   - 播放/跟讀中 → 60fps 平滑,且不產生任何常駐動畫
  //   - 其他時候 → 由 JSX 的 inline width 決定(React 每次 render 都會寫)
  // 兩個形態共用同一個 ref:藥丸與展開/貼鏡是互斥的分支,同時間只會有一個在畫面上。
  const progressTrackRef = useRef<HTMLDivElement | null>(null)
  const progressValueRef = useRef(0)
  const playing = state?.status === 'playing'
  // 播完:按鈕說清楚「會從頭再播」(旅程審查:播完只剩一顆 ▷,不知道按了會發生什麼)
  const finished = state?.status === 'completed'
  const following = followStatus === 'listening' || followStatus === 'loading'
  const shownProgress = followChunks ? followProgress : progress
  progressValueRef.current = shownProgress
  useEffect(() => {
    if (!playing && !following) return
    let raf = 0
    const tick = (): void => {
      const el = progressTrackRef.current
      if (el) el.style.width = `${progressValueRef.current * 100}%`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, following])

  // ---- 視窗寬度追蹤(排版用,不落盤)----
  useEffect(() => {
    const onResize = (): void => {
      setWinW(window.innerWidth)
      setWinH(window.innerHeight)
    }
    window.addEventListener('resize', onResize)
    onResize()
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // ---- 視窗尺寸同步 ----
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onResize = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        void window.api.overlaySetSize(window.innerWidth, window.innerHeight)
      }, 400)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (timer) clearTimeout(timer)
    }
  }, [])

  const patchOverlay = useCallback(async (patch: Partial<AppSettings['overlay']>, opts?: { morph?: boolean }): Promise<void> => {
    await window.api.setSettings({ overlay: patch }, opts)
  }, [])

  const setMode = useCallback(
    (mode: OverlayDisplayMode): void => {
      if (mode !== 'scroll' && followStatus !== 'idle') {
        stopFollow()
        // 語音跟讀只支援連續捲動:不說一聲就停掉,使用者會以為跟讀壞了
        setFollowNotice('語音跟讀只支援「連續捲動」，已為你停止跟讀；切回連續捲動可再開啟。')
      }
      void patchOverlay({ displayMode: mode })
    },
    [patchOverlay, followStatus, stopFollow],
  )

  const setMirror = useCallback((): void => {
    void patchOverlay({ mirror: !settings!.overlay.mirror })
  }, [patchOverlay, settings])

  // ---- 鍵盤控制(浮層聚焦時)----
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // 焦點在工具列按鈕上時不要把按鍵吃掉:空白鍵會「同時」觸發該按鈕與播放/暫停,
      // 變成一個按鍵做兩件事(例如把「收合成精簡列」連同播放一起切換)。
      // 方向鍵同理 —— 留在按鈕上當作一般的按鈕操作。
      const target = e.target as HTMLElement | null
      if (target?.closest?.('button, input, select, textarea, [role="button"]')) return
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault()
        jumpChapterRef.current(e.key === 'PageDown' ? 1 : -1)
        return
      }
      if (displayMode === 'bullet') {
        if (e.key === 'ArrowRight') controls.next()
        if (e.key === 'ArrowLeft') controls.prev()
      } else if (e.key === ' ') {
        e.preventDefault()
        guardPlayForFollowRef.current?.()
        controls.toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [controls, displayMode])

  /**
   * 工具列圖示的說明列(toolbar legend)。
   *
   * 為什麼不是 tooltip:展開面板的根是 overflow-hidden,而工具列本身是
   * overflow-x-auto —— 任何從按鈕往上長的原生 tooltip 都會被裁掉,而這正是
   * 原本的 title 在「一邊捲一邊看」時失效的原因。島的寬度也不允許把標籤畫在
   * 圖示旁邊(1.00× 的內容預算已經滿載,見 audit-deep 的 note)。
   * 所以說明顯示在**既有的一條底欄**上:滑鼠或鍵盤焦點落在哪一顆就報哪一顆。
   * 那一個位置不會被裁、不佔寬度,而且是滑鼠與鍵盤共用同一條路。
   *
   * 延遲 120ms 才顯示:純鍵盤/滑鼠經過不該讓底欄一直閃(原生 tooltip 的
   * 一秒延遲是在解同一個問題,只是它同時把「想學這一顆是什麼」的人也擋掉了)。
   */
  const [toolbarHint, setToolbarHint] = useState<{
    label: string
    detail: string
  } | null>(null)
  const toolbarHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** 事件委派:讀 ToolBtn 自己宣告的 data 屬性,不必讓 20 個呼叫端各接一個 callback */
  const onToolbarPointer = (e: React.SyntheticEvent): void => {
    const target = e.target as HTMLElement | null
    const btn = target?.closest?.('[data-tooltip-label]')
    if (!btn) return
    const label = btn.getAttribute('data-tooltip-label') ?? ''
    const detail = btn.getAttribute('data-tooltip-detail') ?? ''
    if (!label) return
    if (toolbarHintTimer.current) clearTimeout(toolbarHintTimer.current)
    toolbarHintTimer.current = setTimeout(() => {
      // 同一個標籤不重覆 setState:hover 事件會從子元素冒泡上來,
      // 每一次都換一個新物件等於讓整棵樹白重畫(而這是每秒可能數十次的熱路徑)。
      setToolbarHint((cur) => (cur && cur.label === label && cur.detail === detail ? cur : { label, detail }))
    }, 120)
  }

  const offToolbarPointer = (e: React.SyntheticEvent): void => {
    // 只在真的離開工具列(而不是在兩顆鈕之間移動)時收起
    const next = (e as React.FocusEvent | React.MouseEvent).relatedTarget as HTMLElement | null
    if (next && next.closest?.('[data-toolbar-shell]')) return
    if (toolbarHintTimer.current) clearTimeout(toolbarHintTimer.current)
    setToolbarHint(null)
  }

  useEffect(
    () => () => {
      if (toolbarHintTimer.current) clearTimeout(toolbarHintTimer.current)
    },
    [],
  )

  /**
   * 進入穿透時主動收回說明列。
   *
   * 為什麼需要:穿透過後浮層**真的**不再收到任何滑鼠事件(見 main/windows.ts 的
   * setIgnoreMouseEvents),所以 offToolbarPointer 永遠不會再被呼叫 —— 說明列
   * 若在按下穿透的那一刻還在畫面上,就沒有任何東西能讓它消失。它會一直留在底部,
   * 而那正是「唯一能把它弄掉的按鈕就在它旁邊、但你點不到」的那種狀態。
   */
  useEffect(() => {
    if (!o?.clickThrough) return
    setToolbarHint(null)
  }, [o?.clickThrough])

  // 貼鏡模式提示(開啟後顯示 6 秒)。
  // 只教還沒鎖定凝視錨點的人:已錨定時視窗剛被自動停靠到鏡頭正下方,
  // 同一秒又叫使用者「把這條拖到鏡頭正下方」,是一邊吸附一邊叫人去校正
  // 的自相矛盾(UX_FINDINGS 之七);而且提示在場會壓掉底部預讀行
  // (LensSurface 的 suppressBottom),對已校正的人是每天 6 秒的稅。
  // 條件住在 gazeCopy.ts(shouldTeachLensAnchor),為什麼不寫在 JSX 見該檔檔頭。
  const [lensHint, setLensHint] = useState(false)
  const lensOn = o?.lensMode ?? false
  useEffect(() => {
    if (!lensOn || !shouldTeachLensAnchor(o?.gazeAnchor ?? null)) return
    setLensHint(true)
    const t = setTimeout(() => setLensHint(false), 6000)
    return () => clearTimeout(t)
    // o.gazeAnchor 在依賴裡不是為了重播:鎖定發生在貼鏡**內**(不會離開 lens),
    // 放進來只是讓「帶著舊值 render」不會卡在已不成立的教學態。
  }, [lensOn, o?.gazeAnchor])

  // morphSize 不在這裡解構:那是 useMorph 的內部動作(animate→patch),
  // 組件這層只宣告「進/出 compact、進/出 lens」四個意圖。
  const { enterCompact, exitCompact, enterLens, exitLens, morphing } = useMorph({ patchOverlay })

  // ── 凝視錨點(DESIGN_RESEARCH P0-1):「◎ 鎖定」/「◉ 鏡頭」──
  // gazeHint 與 lensHint 共用同一條底部提示列(絕對定位的同一段高度,疊印
  // 兩行都讀不了 —— 與 suppressBottom 同一條規則),渲染時二選一,gazeHint 優先
  // (它是剛剛的動作回饋,比「每次開啟都播」的教學提示更新鮮)。
  const [gazeHint, setGazeHint] = useState<string | null>(null)
  const gazeHintTimer = useRef<number | null>(null)
  const showGazeHint = (msg: string): void => {
    setGazeHint(msg)
    if (gazeHintTimer.current) clearTimeout(gazeHintTimer.current)
    gazeHintTimer.current = window.setTimeout(() => setGazeHint(null), 6000)
  }
  useEffect(
    () => () => {
      if (gazeHintTimer.current) clearTimeout(gazeHintTimer.current)
    },
    [],
  )

  /**
   * 「◎ 鎖定」:把浮層**目前位置**存成凝視錨點(一次性拖放校正)。
   * 攝影機名稱來自 enumerateDevices,只供設定頁顯示 —— 拿不到 label
   * (未授權/無設備)不擋鎖定,座標才是本體,名字退回「攝影機」。
   */
  const lockGaze = (): void => {
    void (async () => {
      let label = '攝影機'
      try {
        const cams = await navigator.mediaDevices.enumerateDevices()
        label = cams.find((d) => d.kind === 'videoinput')?.label?.trim() || '攝影機'
      } catch {
        // enumerateDevices 失敗不擋鎖定(見 JSDoc)
      }
      // IPC reject(設定落盤失敗等)也要說一句話:靜默的 unhandledRejection 會讓
      // 「按了鎖定卻什麼都沒發生」完全不可診斷。
      try {
        const ok = await window.api.setGazeAnchor(label)
        showGazeHint(ok ? '已鎖定鏡頭錨點 ✓ 之後進貼鏡會自動停靠到這裡' : '鎖定失敗：浮層視窗不存在')
      } catch {
        showGazeHint('鎖定失敗：無法寫入設定')
      }
    })()
  }

  /**
   * 「◉ 鏡頭」:停靠到錨點。未鎖定/螢幕已拔時 main 退回上中角落並回報原因 ——
   * 靜默的退回會讓使用者以為「吸附壞了」,其實只是還沒校正。
   */
  const dockGaze = (): void => {
    void (async () => {
      const r = await window.api.snapOverlayGaze()
      if (!r.docked) showGazeHint(gazeFallbackMessage(r.stale))
    })()
  }

  // ---- 全域熱鍵事件(main 廣播):播放/暫停 + 語速步進 ----
  // 浮層可被滑鼠穿透或失焦,鍵盤控制只剩全域熱鍵這條路
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const applySpeedStep = useCallback((dir: 1 | -1) => {
    const s = settingsRef.current
    if (!s) return
    // 做「畫面上那顆 ± 鈕做的事」—— 三種模式的 title 各自承諾不同的事,
    // 而舊的無條件改 rate 讓其中兩句是假的。映射規則見 lib/speedStep.ts 檔頭。
    const target = speedStepTarget(s.overlay.displayMode, s.overlay.lensMode)
    if (target === 'bullet') {
      if (dir === 1) controlsRef.current.next()
      else controlsRef.current.prev()
      return
    }
    if (target === 'scroll') {
      // 定時捲動開啟時,熱鍵與 ± 按鈕調同一個東西:目標時長(契約見 lib/speedStep.ts
      // 「熱鍵是 ± 鈕的鍵盤版」)—— 不然讀數顯示分鐘、熱鍵卻改字/分,畫面零變化。
      if (s.overlay.timedScrollMin > 0) {
        const next = Math.max(1, Math.min(30, s.overlay.timedScrollMin + dir))
        if (next !== s.overlay.timedScrollMin) void window.api.setSettings({ overlay: { timedScrollMin: next } })
        return
      }
      // 捲動模式的那個旋鈕是**語速**(字/分),不是 px/s —— 同一個 px/s 在不同
      // 字級下是不同的字速(3.5 倍差),而使用者要的是「我的語速」。
      const cur = s.overlay.paceCpm
      const next = stepPace(cur, dir)
      if (next !== cur) void window.api.setSettings({ overlay: { paceCpm: next } })
      return
    }
    const cur = s.overlay.rate
    const next = stepRate(cur, dir)
    if (next !== cur) void window.api.setSettings({ overlay: { rate: next } })
  }, [])
  useEffect(() => {
    const offPlay = window.api.onOverlayPlayPause(() => {
      guardPlayForFollowRef.current?.()
      controlsRef.current.toggle()
    })
    const offStep = window.api.onOverlaySpeedStep(applySpeedStep)
    return () => {
      offPlay()
      offStep()
    }
  }, [applySpeedStep])

  /**
   * 稽核控制項:把**全域語速熱鍵**這條路變成 headless 到得了的地方。
   *
   * 為什麼需要:Windows 上 `globalShortcut` 走 `RegisterHotKey`,只有真的經過
   * OS 輸入佇列的按鍵才會觸發 —— Playwright 的 CDP 按鍵事件送進 renderer 就
   * 停了,永遠到不了 WM_HOTKEY。於是「那顆熱鍵按下去會發生什麼」在 e2e 裡
   * **本來就是量不到的**,而它恰恰是工具列上每一顆 ± 按鈕 title 宣告的那一顆。
   *
   * 這裡掛的是 main 廣播進來之後的**同一個處理函式**(applySpeedStep),
   * 不是另一份等價實作 —— 量的仍然是產品路徑,只是入口從 OS 換成橋。
   * arg: 1(+)或 -1(−)。arg 不合法時回 false(「做不了」,不是「做完了」)。
   */
  useEffect(
    () =>
      registerAuditControl('overlay.speedStep', (arg) => {
        if (arg !== 1 && arg !== -1) return false
        applySpeedStep(arg)
        return true
      }),
    [applySpeedStep],
  )

  /**
   * 啟動時把視窗尺寸對齊還原後的形態。
   *
   * 形態(compact / lensMode)現在會跨啟動保留(見 src/main/settings.ts),
   * 但視窗是在 renderer 掛載之前就以設定裡的 width/height 建好的 ——
   * 而那個寬高存的是「展開時的尺寸」(morph 定案時刻意寫回展開值,
   * 以便退出藥丸時知道要還原到多大)。直接沿用會出現「藥丸的內容裝在展開的
   * 視窗裡」:一顆小藥丸躺在 720×260 的暗色方塊中。
   *
   * 用 overlaySetSizeLive 而不是 overlaySetSize:後者會把藥丸尺寸寫回
   * settings.overlay.width/height,下次「展開」就會展開成精簡列大小。
   * Live 版本只改記憶體中的尺寸,正好符合「這是本次執行的顯示狀態,
   * 不是使用者選的展開尺寸」。
   */
  const restoredShapeRef = useRef(false)

  useEffect(() => {
    if (!o || restoredShapeRef.current) return
    restoredShapeRef.current = true
    // 藥丸尺寸要跟 pillScale 一致:還原時用 1.00× 的常數會讓「上次用了 1.2×」
    // 的藥丸先以一顆小島出現，下一次 morph 才跳到正確大小。
    if (o.compact) {
      const pill = pillSizeOf(o.pillScale)
      void window.api.overlaySetSizeLive(pill.w, pill.h)
    } else if (o.lensMode) void window.api.overlaySetSizeLive(LENS_SIZE.w, LENS_SIZE.h)
  }, [o])

  if (!o || !state) {
    return <div className="h-full" />
  }

  const elapsedSec = state.elapsedMs / 1000
  const isBullet = displayMode === 'bullet'
  /** 定時捲動進行中(scroll 模式):工具列 ± 與讀數調/顯示的是「目標時長」,不是字/分 */
  const timedActive = displayMode === 'scroll' && !isBullet && o.timedScrollMin > 0
  const isTimedMode = engineMode === 'phrase' || engineMode === 'karaoke'
  // 「這條線現在有沒有東西可顯示」。
  //
  // 逐句/卡拉OK 的進度由索引算得,不需要量測;連續捲動不然 —— 使用者視角試用
  // 發現的實際情況:收合成精簡列後換稿(藥丸沒有捲動容器,永遠量不到),播放中仍
  // 讓一條永遠 0% 的線貼在底緣,比完全不畫更糟:它看起來像「講稿還在第一行」,
  // 而畫面上沒有任何東西可以讓使用者發現那是假的。展開後就會量到、線就回來了。
  const progressKnown = engineMode !== 'scroll' || measured

  // 這一頁放得下 → 沒有可捲動的內容。
  //
  // 為什麼需要這個判斷在使用者這一层(而不是只靠引擎不宣告「已播畢」):
  // 引擎那一半修掉的是「一秒內自己播完」這個錯誤結論,但若只做那一步,畫面會變成
  // 狀態停在「播放中」而內容完全不動 —— 使用者按了「開始提詞」卻沒反應,那和壞掉
  // 難以區分,反而換了一種看不懂。所以在時間列旁邊把原因讲清楚。
  //
  // 實測症狀與驗收見 docs/UX_FINDINGS.md 第四輪 P0-1。預設浮層扣掉工具列約 4 行,
  // 約 96 字以內的稿都會命中。
  const fitsOnePage = engineMode === 'scroll' && measured && !scrollable

  // 與下面空狀態分支用**同一個**判斷(content ?)。兩處分開寫就會漂移:空狀態說
  // 「尚未載入講稿」而時間列照樣報時間,那正是 P0-2 的矛盾畫面。
  const hasContent = Boolean(content)

  // 「一頁放得下」的文案放在時間列的位置而不是狀態點的 title:狀態點的 title 只有
  // 滑鼠停在那 6px 的點上才看得到,而這裡正是使用者按完「開始提詞」正在看的地方。
  // 空白時間列在沒有稿時是對的(沒有可報的時間),所以只在真的有稿時加上這句。
  const transportText = fitsOnePage && hasContent ? '這一頁就放得下' : formatTransport(elapsedSec, remainingMs, hasContent)

  // 除錯層(預設關閉;Ctrl+Shift+D 開 HUD)。以 portal 掛到 body,
  // 不參與這裡的 flex 版面 —— 貼鏡模式只有 170px,多任何一層都會把正文擠掉。
  const debugLayer = (
    <OverlayDebugRoot
      data={{
        mode: engineMode,
        compact: o.compact,
        lens: o.lensMode,
        mirror: o.mirror,
        opacity: o.opacity,
        fontSize: o.fontSize,
        status: state.status,
        sentenceIndex: state.sentenceIndex,
        phraseIndex: state.phraseIndex,
        karaokeChunkIndex: state.karaokeChunkIndex,
        bulletIndex: state.bulletIndex,
        elapsedMs: state.elapsedMs,
        scrollPos: state.scrollPos,
        rate: o.rate,
        effectiveRate,
        followStatus,
        followChunk: activeChunk,
        followProgress,
        lastHeard,
        captureProtected: o.captureProtected,
        clickThrough: o.clickThrough,
        alwaysOnTop: o.alwaysOnTop,
        contentLen: content.length,
        sentences: model.sentences.length,
        phrases: model.phrases.length,
        bullets: model.bullets.length,
      }}
    />
  )

  /**
   * 浮層狀態的**單一出處**(藥丸與展開的工具列共用,貼鏡不需要:它的工具列只有四顆)。
   *
   * 為什麼要一個名字:改動前,同一個狀態在兩個地方各寫一串巢狀三元運算式 ——
   * 藥丸的點與展開列標題旁的小點。結果兩處都把「滑鼠穿透」與「已播畢」
   * 畫成同一個色相的兩個明度(amber / amber-80),使用者分不出「我按不到它」
   * 與「它講完了」。更關鍵的是穿透狀態下視窗**收不到任何滑鼠事件**,所以那顆點
   * 上唯一的說明(title)在該狀態永遠不可能顯示 —— 最需要解釋的狀態剛好是最沒
   * 辦法解釋的一個(見 docs/UX_FINDINGS.md P1-1)。
   *
   * 所以:(1) 形狀必須不同(空心環 / 實心圓 / 方塊 / 滑鼠圖示),
   * (2) 穿透狀態必須有文字(島上放「穿透」兩字,見 pill 分支),
   * (3) 狀態值要能被離線稽核讀到(`data-overlay-state`)。
   */
  const overlayState: OverlayState = overlayStateOf({
    clickThrough: !!o.clickThrough,
    following: followStatus === 'listening',
    status: playing ? 'playing' : state.status
  })
  /** 小点的說明文字。四處(藥丸/展開 × 狀態)共用一份(lib/overlayStatus.ts)。 */
  const OVERLAY_STATE_TITLE: Record<OverlayState, string> = {
    // 這句話在穿透狀態下**永遠顯示不出來**(浮層收不到滑鼠,title 無從觸發),
    // 它服務的是「還沒開穿透、想知道這顆點是什麼」的人;真正的出口是底欄那一行。
    clickThrough: clickThroughTitle(clickThroughKeys),
    ...OVERLAY_STATE_TEXT
  }

  const playBtn = playButtonText({ countdown: playCd !== null, playing, finished, key: playKey })

  if (o.compact) {
    // 漸進揭露:pill 顯示「下一個關鍵詞」(各模式游標的下一單元開頭);
    // 精度降級取代截斷:寬度不足時降為前 4 字,永不出現「…」
    const fit = pillFitOf(o.pillScale, winW)
    let nextKeyword = ''
    if (displayMode === 'phrase') {
      const phrases = model.phrases[state.sentenceIndex] ?? []
      const next = phrases[state.phraseIndex + 1] ?? model.sentences[state.sentenceIndex + 1] ?? ''
      // 保留完整文字:字數由這個視窗的寬度預算決定,所以不能在這裡就 degrade
      nextKeyword = (typeof next === 'string' ? next : next.text).trim()
    } else if (displayMode === 'scroll') {
      // scroll 模式的引擎只推進 scrollPos、不碰 sentenceIndex —— 直接用索引會讓
      // 「下一個關鍵詞」永遠凍結在稿首。由進度換算「下一句」的開頭(progress =
      // scrollPos/maxScroll;比例對位對藥丸預覽的精度足夠,且會跟著捲動前進)。
      const total = model.sentences.length
      if (total > 0) {
        const cur = Math.min(total - 1, Math.floor((progress ?? 0) * total))
        nextKeyword = (model.sentences[Math.min(total - 1, cur + 1)] ?? '').trim()
      }
    } else if (displayMode === 'karaoke') {
      nextKeyword = (model.karaokeChunks[state.karaokeChunkIndex + 1] ?? '').trim()
    } else if (displayMode === 'bullet') {
      nextKeyword = (model.bullets[state.bulletIndex + 1]?.title ?? '').trim()
    }
    // 降級順序:關鍵詞縮字數 → 音柱消失 → 三顆按鈕永不動(展開鈕是藥丸唯一的出口)。
    //
    // 這裡**不能**用「設計寬 × 0.94」那種比例門檻:它與實際內容寬度無關,所以
    // 視窗一比設計寬窄就失準 —— 而窄視窗正是內容被擠爆的時候。實測(稽核的
    // overlay.pill.Nx.loaded note):0.8× 的 256px 視窗裡,內容層被壓到 120px
    // 而內容需要 188px,關鍵詞、音柱與標題疊在一起;連預設的 1.00×(320px)都差 4px。
    //
    // 縮字數而不是整個隱藏:1.00× 裝得下五個字(需要 324 但有 320),
    // 用二元的顯示/隱藏會讓預設倍率也失去這個功能。
    // 稽核覆寫只在 auditPill 非 null 時生效(見上方 registerAuditControl 的註解)
    const kwChars = pillKeywordCharsOf(winW)
    const effKeyword = auditPill ? auditPill.keyword : nextKeyword
    const effFollowing = auditPill ? auditPill.bars : followStatus === 'listening'
    const shownKeyword = effKeyword === '' ? '' : degrade(effKeyword, kwChars)
    const showPillKeyword = shownKeyword !== '' && fit.keyword
    const showVoiceBars = effFollowing && fit.voiceBars
    // 藥丸的資訊預算:展開鈕永遠留著,其次才是「下一個關鍵詞」;計時器在展開面板的工具列 ——
    // 島的留白本身就是設計,把能讓的都讓出去比塞滿更像島。
    //
    // 島上只有一條訊息通道(事件主角),所以「跟讀狀態條」的訊息要在這裡補位:
    //   展開面板底部有 followMsg / followNotice,而島模式的药丸不渲染那一區 ——
    //   於是「隱藏時自動停止跟讀（麥克風已關閉）」與「跟讀啟動失敗」對用島的人
    //   來說是完全靜默的（那正是上一輪修隱私問題要解掉的狀況,卻只在藥丸下復發）。
    //   這條通道在島上只服務跟讀訊息:島的寬度已經被資訊預算卡死(展開鈕永遠留著,
    //   其次才是下一個關鍵詞),而跟讀失敗/中斷是「你現在以為在錄,其實沒有」
    //   那一類 —— 它比任何其他訊息都更不能靜默。
    const pillFollowMsg = followNotice
      ? { kind: 'notice' as const, text: followNotice }
      : followStatus === 'error'
        ? { kind: 'error' as const, text: followMsg || '跟讀啟動失敗' }
        : followStatus === 'loading'
          ? { kind: 'loading' as const, text: followMsg || '跟讀載入中…' }
          : followStatus === 'listening' && followMsg
            ? { kind: 'error' as const, text: followMsg } // 聆聽中才會有訊息 = 單段轉錄失敗
            : null
    // drag region 會吞掉滑鼠事件:雙擊展開不再可用,以展開按鈕取代(拖曳價值更高)
    return (
      <div
        data-overlay-surface="pill"
        className={cn(
          'dynamic-island-pill glass-pill lg-rim flex h-full cursor-default select-none items-center gap-2 rounded-full px-3.5',
          // 圓角:藥丸是真膠囊(rounded-full = 高的一半 = pillRadiusOf),展開/貼鏡是
          // 22px(.overlay-radius)。morph 期間 .is-shape-morphing 在兩者之間插值,
          // 終點 --pill-r 與 rounded-full 夾出的半徑相同,切換瞬間形狀不會跳。
          // 公式在 global.css 的 .is-shape-morphing。
          morphing && 'is-shape-morphing',
        )}
        title="拖曳可移動位置（大小：設定頁 → 進階設定 → 精簡列大小）"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        {debugLayer}
        {/* 進度:一條內縮的細線(左右各 24px = 膠囊半徑,離底 4px,圓頭),不貼最外緣 ——
            貼著 border 的亮線會讀成白邊。只在播放/跟讀中出現(待機時 opacity 0),
            不參與 flex 版面。 */}
        <div
          data-pill-progress="1"
          className={cn(
            'pointer-events-none absolute bottom-[4px] left-6 right-6 h-[2px] overflow-hidden rounded-full bg-white/10 transition-opacity duration-200',
            following || (playing && progressKnown) ? 'opacity-100' : 'opacity-0',
          )}
        >
          <div
            ref={progressTrackRef}
            className="h-full rounded-full bg-studio-100"
            style={{ width: `${shownProgress * 100}%` }}
          />
        </div>
        {/* 內容層:形狀切換時新內容的入場(舊內容在切換那一帧已經卸載,所以是單層淡入)。
            這一層絕對不能掛在 root 上:root 帶著 animation `both` + 120ms delay 的話,
            morph 的前 120ms 整顆膠囊是空白的(視窗已經縮小、內容還沒出現)。
            按鈕留在這一層之外:它們是控制項,不該跟著淡入。 */}
        <div className="di-content-in flex min-w-0 flex-1 items-center gap-2">
          {pillFollowMsg ? (
            <div
              className="di-content-in flex min-w-0 flex-1 items-center gap-1.5"
              title={pillFollowMsg.text}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              {pillFollowMsg.kind === 'loading' ? (
                <Loader2 size={12} className="shrink-0 animate-spin text-studio-300" />
              ) : (
                <MicOff
                  size={12}
                  className={cn('shrink-0', pillFollowMsg.kind === 'error' ? 'text-bad-300' : 'text-warn-300')}
                />
              )}
              <span
                className={cn(
                  'truncate text-[12px] font-medium',
                  pillFollowMsg.kind === 'error' ? 'text-bad-300' : 'text-warn-300',
                )}
              >
                {degrade(pillFollowMsg.text, 12)}
              </span>
            </div>
          ) : (
            <>
              <span
                data-pill-dot="1"
                // 狀態用**形狀**區分,顏色只當輔助:
                //   待機 = 空心環、跟讀 = 會呼吸的實心圓、播放 = 實心圓、
                //   已播畢 = 方塊、滑鼠穿透 = 滑鼠圖示(四個形狀互不相同)。
                // 8px 的足跡刻意不變:藥丸在 1.00× 的內容預算是「剛好裝滿」
                // (見 audit-deep 的 overlay.pill.1x.loaded note),放大這顆點
                // 就是從標題身上搶寬度(滑鼠圖示是 10px 的 svg,畫出 8px 的框
                // 之外各 1px,不影響 flex 寬度)。
                data-overlay-state={overlayState}
                className={cn(
                  'flex h-2 w-2 shrink-0 items-center justify-center',
                  // 顏色是訊號:跟讀是唯一「真的在聽你」的狀態,所以只有它是 tally;
                  // 播放中的白是「稿正在跑」(棚內最亮的東西),其餘一律灰階。
                  overlayState === 'following' && 'animate-pulse rounded-full bg-tally-500',
                  overlayState === 'playing' && 'rounded-full bg-studio-100',
                  overlayState === 'completed' && 'rounded-[2px] bg-studio-400',
                  (overlayState === 'idle' || overlayState === 'paused') && 'rounded-full border border-studio-rule',
                )}
                title={OVERLAY_STATE_TITLE[overlayState]}
              >
                {overlayState === 'clickThrough' && <MousePointerClick size={10} className="text-studio-300" />}
              </span>
              {/* 這一列的規則:尺寸固定的內容一律 shrink-0,只有標題可以截斷。
                沒有 min-w 下限時,flex-shrink 會把標題壓成 16px 寬的細條 ——
                max-w 是上限不是下限,給了它等於沒給。視窗拖到最小時實測如此。 */}
              <span
                className="min-w-[3.5rem] max-w-[110px] truncate text-xs font-medium text-studio-100"
                // 標題被截斷的可能仍然存在(使用者可自己把視窗拖寬),給 title 讓滑鼠停留看得到全文;
                // 沒有它就是「顯示了半個字、且使用者永遠不知道被截掉的是什麼」
                title={payload.title || '提詞浮層'}
              >
                {degrade(payload.title || '提詞浮層', 8)}
              </span>
              {showVoiceBars && (
                // 跟讀中的聲音反應:三根小柱,亮度隨輸入音量(rAF 直寫 opacity)
                <div
                  ref={voiceBarsRef}
                  className="di-voice-bars shrink-0 text-tally-500"
                  style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                >
                  <i />
                  <i />
                  <i />
                </div>
              )}
              {o.clickThrough ? (
                // 穿透狀態的文字補位。島上只有這條內容通道讀得到(視窗收不到滑鼠,
                // tooltip 永遠不會出現),所以把字寫在這裡 —— 否則使用者看到的
                // 只有一顆琥珀色的點,而它不會回應任何點擊。
                // 「穿透」兩個字是刻意的寬度選擇:它比預設的計時器(5 字元等寬)
                // 還窄,所以在 1.00× 的滿載預算下不會從標題身上搶寬度。
                <span
                  data-pill-notice="1"
                  className="shrink-0 whitespace-nowrap text-[11px] font-medium text-studio-300"
                  style={{ transform: overlayMirrorStyle(o.mirror) }}
                  title={OVERLAY_STATE_TITLE.clickThrough}
                >
                  穿透
                </span>
              ) : showPillKeyword ? (
                // shrink-0 + nowrap:沒有這兩個時,最小視窗下它被壓到 11px 寬,
                // 每個中文字各佔一行變成 66px 高,直接溢出視窗
                <span
                  className="shrink-0 whitespace-nowrap text-[11px] text-studio-400"
                  style={{ transform: overlayMirrorStyle(o.mirror) }}
                  title={`下一個：${effKeyword}`}
                >
                  {shownKeyword}
                </span>
              ) : (
                // 同一個資訊槽的另一種用途:沒有「下一個關鍵詞」時(講到最後一句、
                // bullet 沒有標題、逐詞模式走到 chunk 尾)那塊本來就是空的 ——
                // 把計時器放回來比留一片空白好(使用者視角試用:島上完全看不到時間)。
                <span className="shrink-0 text-[10px] tabular-nums text-studio-400" title="已播時間">
                  {formatDuration(elapsedSec)}
                </span>
              )}
            </>
          )}
        </div>
        {/* 兩顆按鈕包在 no-drag 的 div 裡(與展開態工具列同一個寫法:app-region 掛在容器上)。
            真正讓藥丸「真實滑鼠點不到」的元兇是 .lg-rim::after,見 global.css 該規則的說明。 */}
        <div className="flex shrink-0 items-center gap-2" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          {/* bullet 為手動翻頁:engine.play() 對 bullet 靜默 return,藥丸的播放鈕按了
              只會跑完 3-2-1 倒數然後什麼都不發生(狀態點不亮、內容不動)。
              比照展開態工具列改顯示前後切換。 */}
          {isBullet ? (
            <>
              <button
                onClick={controls.prev}
                title="上一個重點"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-studio-300 hover:bg-white/10 hover:text-white"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              >
                <ChevronLeft size={13} />
              </button>
              <button
                onClick={controls.next}
                title="下一個重點"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-studio-300 hover:bg-white/10 hover:text-white"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              >
                <ChevronRight size={13} />
              </button>
            </>
          ) : (
            <button
              onClick={playing ? controls.pause : () => { guardPlayForFollow(); controls.play() }}
              title={playing ? `暫停（${playKey}）` : `播放（${playKey}）`}
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-studio-300 hover:bg-white/10 hover:text-white"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
          )}
          <button
            onClick={exitCompact}
            title="展開完整面板"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-studio-300 hover:bg-white/10 hover:text-white"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <Maximize2 size={12} />
          </button>

        </div>
      </div>
    )
  }

  // ── 貼鏡模式渲染:精簡工具列 + camera band ──
  if (o.lensMode) {
    return (
      <div
        data-overlay-surface="lens"
        className={cn(
          'glass-overlay lg-rim relative flex h-full flex-col overflow-hidden overlay-radius',
          // 從藥丸進來時,這一邊要從膠囊半徑起步再收到面板半徑(見 .is-shape-morphing)
          morphing && 'is-shape-morphing',
        )}
        style={{
          background: `rgba(10, 10, 12, ${Math.max(0.25, Math.min(0.9, o.opacity))})`,
          ['--tp-letter-spacing' as never]: `${Math.max(0, Math.min(0.2, Number(o.letterSpacing) || 0))}em`,
        } as React.CSSProperties}
      >
        {debugLayer}
        <div
          className="flex h-9 shrink-0 items-center gap-1 border-b border-studio-rule px-2"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        >
          {/* 貼鏡狀態點:與藥丸/展開同一份狀態(overlayState)與同一套形狀語彙。
              原本這顆只有「播放綠/其他灰」兩色,穿透/跟讀/播畢在貼鏡全靠猜,
              穿透中甚至是一顆看不見的空點(唯一說明靠 title,而穿透收不到滑鼠)。 */}
          <span
            data-overlay-state={overlayState}
            title={OVERLAY_STATE_TITLE[overlayState]}
            className={cn(
              'flex h-1.5 w-1.5 shrink-0 items-center justify-center',
              // 三種形態共用同一套狀態語彙與同一個「顏色 = 訊號」規則:跟讀是 tally,
              // 播放是白,待機是空心環,已播畢是方塊,穿透是滑鼠圖示。
              overlayState === 'following' && 'animate-pulse rounded-full bg-tally-500',
              overlayState === 'playing' && 'rounded-full bg-studio-100',
              overlayState === 'completed' && 'rounded-[1px] bg-studio-400',
              (overlayState === 'idle' || overlayState === 'paused') && 'rounded-full border border-studio-rule',
            )}
          >
            {overlayState === 'clickThrough' && <MousePointerClick size={8} className="text-studio-300" />}
          </span>
          <span className="flex-1" />
          {/* 凝視錨點 + 角落吸附:貼到螢幕上緣,離鏡頭軸線最近。
              貼鏡的寬度下限就是它的設計寬度(640),所以這一段只會在「morph 動畫
              途中」遇到更窄的視窗——那時候先讓位的應該是這五顆位置鈕,而不是
              右邊的退出/pause/隱藏。 */}
          {winW >= 400 && (
            <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
              {/* 可見文字是身分(effects 稽核以文字列舉),**不要**隨狀態改寫 ——
                「◎ 鎖定 → ◎ 已鎖定」會在鎖定後產生一個登記表裡沒有的新身分,
                而那種紅燈出現在幾分鐘後的另一支稽核裡。狀態由顏色與設定頁表達。 */}
              <button
                onClick={lockGaze}
                title="鎖定鏡頭錨點：先把這條拖到攝影機正下方，按我鎖定（下次進貼鏡自動停靠）"
                className={cn(
                  'cursor-pointer whitespace-nowrap rounded-full px-2 py-2 text-[10px] transition-colors',
                  o.gazeAnchor
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-white/8 text-studio-300 hover:bg-white/15',
                )}
              >
                ◎ 鎖定
              </button>
              <button
                onClick={dockGaze}
                title="吸附到鏡頭錨點：停靠到鎖定的攝影機正下方（未鎖定時先吸到上中）"
                className="cursor-pointer whitespace-nowrap rounded-full bg-white/8 px-2 py-2 text-[10px] text-studio-300 transition-colors hover:bg-white/15"
              >
                ◉ 鏡頭
              </button>
              {(
                [
                  { id: 'tl', label: '↖ 左上' },
                  { id: 'tc', label: '↑ 上中' },
                  { id: 'tr', label: '↗ 右上' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  onClick={() => void window.api.snapOverlayCorner(c.id)}
                  title={`浮層吸附到螢幕${c.label.replace(/[^一-龥]/g, '')}`}
                  className="rounded-full bg-white/8 px-2 py-2 text-[10px] text-studio-300 transition-colors hover:bg-white/15 hover:text-white cursor-pointer whitespace-nowrap"
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-0.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <ToolBtn title="退出貼鏡模式" active onClick={() => exitLens(o)}>
              <ScanFace size={13} />
            </ToolBtn>
            <ToolBtn title={playBtn.title} active={playing} onClick={() => { if (!playing) guardPlayForFollow(); controls.toggle() }}>
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </ToolBtn>
            <ToolBtn title={`隱藏（${toggleHint}）`} onClick={() => void window.api.overlayHide()}>
              <X size={13} />
            </ToolBtn>
          </div>
        </div>
        {/* 角落吸附的按鈕改放在上方工具列的空白處(見下方註解) */}
        <LensSurface
          model={model}
          state={state}
          displayMode={engineMode}
          // 預讀行與所有暫態提示是絕對定位的同一段高度:任一條出現都先收起,
          // 否則暫態提示會直接疊印在「下一句」上(與 lensHint 同型缺陷)
          suppressBottom={lensHint || !!gazeHint}
        />
        {/* 位置按鈕(凝視錨點 + 角落吸附)原本是 absolute top-9 浮在正文上方,
            實測把第一行提詞文字整行蓋住;改成把正文往下讓位(pt-8)又會把底部的
            「下一句」擠出 170px 的視窗。貼鏡視窗只有 640x170,扣掉工具列 36px、
            上下文行(上一句 ~23 + 下一句 ~30)後,留給當前句 band 的只剩約 80px
            (2–3 行)—— 沒有任何浮層層能再吃高度。所以這五顆按鈕(◎ 鎖定 /
            ◉ 鏡頭 / 三顆角落)都放進工具列的空白處(flex-1 spacer),
            不占用正文空間。*/}
        {/* 貼鏡只有 170px 高,而兩條提示都在絕對定位的同一段高度上:同時顯示會直接疊印。
            gazeHint 優先——它講的是凝視錨點**現在**怎麼了;lensHint 只是教學提醒,
            而教學提示本身會在下次進貼鏡時再出現一次。 */}
        {lensHint && !gazeHint && (
          // data-overlay-hint:教學提示是純 div,列舉端不收(它不是控制項);
          // 給它穩定的身分是為了讓 audit-effects 的 ④⑤ 探針有得抓 ——
          // 與 data-overlay-card 同一族(「非控制項但需要被量」的標記)。
          <div
            data-overlay-hint="lens"
            className="pointer-events-none absolute inset-x-3 bottom-1.5 z-10 rounded-full bg-studio-950/85 px-3 py-1 text-center text-[10px] text-studio-300"
          >
            把這條拖到攝影機正下方，按「◎ 鎖定」記住位置 — 眼神會自然對準鏡頭
          </div>
        )}
        {gazeHint && (
          <div
            data-overlay-hint="gaze"
            className="pointer-events-none absolute inset-x-3 bottom-1.5 z-10 rounded-full bg-studio-950/85 px-3 py-1 text-center text-[10px] text-studio-300"
          >
            {gazeHint}
          </div>
        )}
      </div>
    )
  }

  // 跟讀狀態條:文字與可見性抽成變數,內容 / title 屬性共用一份 ——
  // 兩處各寫一次三元式遲早分叉,而截斷後沒有 title 就是看不到全文
  const followBarText =
    followStatus === 'idle'
      ? followNotice || ''
      : followMsg ||
        (followStatus === 'listening' ? lastHeard || '聆聽中…' : followStatus === 'error' ? '跟讀啟動失敗' : '')
  // 說明列也佔用同一條底欄:提示 pill 的避讓判斷必須一起看它,
  // 否則 tooltip 出現的那一瞬間,提示条會與它疊印(兩行都讀不了)。
  const followActive = followStatus !== 'idle'
  /**
   * 誰佔用底欄。規則與理由在 overlayShapes 的 bottomBarOwnerOf —— 一句話:
   * 跟讀在跑時它優先,因為「按了跟讀卻看不到任何回饋」會讓使用者再按一次,
   * 而第二次按下去走的是 toggleFollow 的停止分支。
   */
  const barOwner = bottomBarOwnerOf({
    // 穿透一開,工具列的每一顆鈕與狀態點的 title 就全部到不了 —— 底欄是唯一的出口
    clickThrough: !!o.clickThrough,
    // 換章提示(1.6 秒)期間說明列讓位:跳章後最需要看到的就是「第幾章」,
    // 而滑鼠剛按完工具列鈕時說明列幾乎一定在 —— 不讓位的話徽章整個被收掉。
    hint: !!toolbarHint && !chapterCue,
    followActive,
    notice: !!followNotice,
  })
  /** 穿透期間底欄那一行(常駐,不是 6 秒的一次性告知 —— 理由見 lib/clickThroughCopy.ts) */
  const clickThroughText = clickThroughBarText(clickThroughKeys)
  /**
   * 這一刻**真的畫出來**的底部狀態條:高度不足時整條讓位(見 overlayShapes 的
   * statusBarFits —— 它與讀數一樣不會自己退場,而工具列是提詞機的出口)。
   *
   * 讓位之後堆疊不能再被抬起,否則提示條會為了避開一個看不見的東西而被推出
   * 視窗(實測 720x40 時堆疊 top=-40:整個提示條在視窗上緣之外)。
   */
  const bottomBarShown = barOwner !== null && statusBarFits(winH)
  /**
   * 說明列這一刻的內容(null = 說明列不佔底欄)。
   *
   * `barOwner === 'legend'` 已經蘊含 toolbarHint 非 null(見 bottomBarOwnerOf),
   * 但 TS 不會從另一個函式的回傳值窄化 toolbarHint —— 在這裡收斂成一個變數,
   * 比在 JSX 裡再寫一次 `&& toolbarHint` 誠實:後者看起來像第二道條件,
   * 而它其實只是型別的要求。
   */
  const legendHint = barOwner === 'legend' ? toolbarHint : null
  /**
   * 工具列的密度(見 shared/overlayShapes.ts 的 toolbarTierOf)。
   *
   * 為什麼不是 CSS container query:這一條的預算是**加法**算出來的(哪幾顆
   * 留著才 < 280px),不是「讓瀏覽器自己決定」。曾經的替代方案是水平捲動,而
   * 它的失敗就是這一輪的起點:280×40 時捲動壳的寬度是 0 —— 使用者看不到
   * 任何東西可捲,而讀數(說話時唯一要看的數字)就在那裡面。
   *
   * 唯一的已知縫隙(實測,2026-10-17):視窗**隱藏期間**被改變尺寸時,renderer
   * 收不到 resize 事件,分級會停在舊值(例:可見時收成精簡列→隱藏→展開成 720,
   * 此時念的是 bar 級)。視窗本來就沒顯示,所以使用者看不到這個狀態,而按下
   * 顯示的那一刻 resize 會補上(實測:顯示後 19 顆按鈕全部回來)。
   * 那條路上仍然踩到了一次假失敗(audit-effects 在隱藏視窗上點形態鈕),
   * 所以稽核那一邊改成先顯示再量(見 ensureOverlayShown)。
   */
  const toolbarTier = toolbarTierOf(winW)

  // 「更多」選單的內容:次要操作(外觀 / 視窗與形態)。主要操作留在工具列上。
  // title 與舊工具列按鈕逐字相同(e2e 與稽核以 title 前綴定位)。
  const moreItems: MoreMenuItem[] = [
    ...(chapters.length > 0
      ? ([
          {
            id: 'chapter-prev',
            label: '上一章',
            title: `上一章（${prevChapterKey};PageUp）`,
            icon: <span className="text-[12px] font-bold leading-none">«</span>,
            onSelect: () => jumpChapter(-1),
          },
          {
            id: 'chapter-next',
            label: '下一章',
            title: `下一章（${nextChapterKey};PageDown）`,
            icon: <span className="text-[12px] font-bold leading-none">»</span>,
            onSelect: () => jumpChapter(1),
          },
        ] as MoreMenuItem[])
      : []),
    ...(isBullet
      ? []
      : [
          {
            id: 'restart',
            label: '回到開頭',
            title: '回到開頭',
            icon: <span className="text-[12px] font-bold leading-none">↺</span>,
            onSelect: () => { guardPlayForFollowRef.current?.(); controls.restart() },
          },
        ]),
    {
      id: 'font-down',
      label: '字體縮小',
      title: '字體縮小',
      icon: <span className="text-[11px] font-bold leading-none">A-</span>,
      onSelect: () => void patchOverlay({ fontSize: Math.max(16, o.fontSize - 2) }),
    },
    {
      id: 'font-up',
      label: '字體放大',
      title: '字體放大',
      icon: <span className="text-[13px] font-bold leading-none">A+</span>,
      onSelect: () => void patchOverlay({ fontSize: Math.min(72, o.fontSize + 2) }),
    },
    {
      id: 'mirror',
      label: '鏡像',
      title: '鏡像（提詞器反射罩用）',
      icon: <FlipHorizontal2 size={13} />,
      active: o.mirror,
      onSelect: setMirror,
    },
    {
      id: 'recenter',
      label: '浮層置頂置中',
      title: '浮層置頂置中（移到主螢幕上緣正中、靠近鏡頭；找不到浮層時按這裡）',
      icon: <Crosshair size={13} />,
      onSelect: () => void window.api.recenterOverlay(),
    },
    // 叫回主視窗:主視窗關閉後,這條浮層可能就是 App 的全部(見 UX_FINDINGS 第三輪 P0-2)。
    // title 一併把「浮層隱藏後 10 秒 App 會結束」講出來。
    {
      id: 'show-main',
      label: '主視窗',
      title: '開啟主視窗（主視窗關閉後，浮層一旦隱藏 App 會在 10 秒後結束；重新啟動 App 也可回到主視窗）',
      icon: <AppWindow size={13} />,
      effectId: 'overlay-show-main',
      onSelect: () => void window.api.showMain(),
    },
    {
      id: 'lens',
      label: '貼鏡模式',
      title: '貼鏡模式：貼近攝影機 5cm 內，眼神自然對準鏡頭（建議搭配逐句短語）',
      icon: <ScanFace size={13} />,
      active: o.lensMode,
      onSelect: () => {
        // 貼鏡沒有跟讀 UI:帶著麥克風進貼鏡會變成看不到也停不掉的背景錄音,先停跟讀。
        // 與 setMode 同一句話:同一個「停跟讀」動作兩個入口要有同一種告知,
        // 靜默關麥克風正是「看起來在工作/其實停了」的形狀。
        if (followStatus !== 'idle') {
          follow.stopFollow()
          setFollowNotice('語音跟讀只支援「連續捲動」，已為你停止跟讀；切回連續捲動可再開啟。')
        }
        enterLens(o)
        // 凝視錨點的自動停靠;未鎖定/螢幕已拔時 main 會退回上中,退回要說一句話
        // (文案與手動路徑共用 gazeFallbackMessage)。
        if (o.gazeAnchor) {
          void window.api.snapOverlayGaze().then((r) => {
            if (!r.docked) showGazeHint(gazeFallbackMessage(r.stale))
          })
        }
      },
    },
    {
      id: 'capture',
      label: '擷取隱形',
      title: o.captureProtected ? '螢幕擷取隱形：開（分享畫面看不到此視窗）' : '螢幕擷取隱形：關',
      icon: <ScanEye size={13} />,
      active: o.captureProtected,
      onSelect: () => void window.api.overlaySetCaptureProtection(!o.captureProtected),
    },
    {
      id: 'click-through',
      label: '滑鼠穿透',
      // 開啟前唯一讀得到的一句;與設定頁同一份文案(lib/clickThroughCopy)
      title: clickThroughToggleTitle(clickThroughKeys, o.clickThrough),
      icon: <MousePointerClick size={13} />,
      active: o.clickThrough,
      onSelect: () => void window.api.overlaySetClickThrough(!o.clickThrough),
    },
    ...(displayMode === 'scroll' && !isBullet && content
      ? ([
          {
            id: 'timed-scroll',
            label: o.timedScrollMin > 0 ? `定時 ${o.timedScrollMin} 分` : '定時捲動',
            title: '定時捲動：每按一次換下一個目標時長（0 = 關閉，循環回來），速度以「可捲動距離 ÷ 時長」自動換算；實際時間受停頓、重讀影響',
            icon: <span className="text-[11px] font-bold leading-none">⏱</span>,
            active: o.timedScrollMin > 0,
            onSelect: () => {
              // 單一真相:直接讀寫 overlay.timedScrollMin(引擎的速度來源)。舊版
              // 換算成 paceCpm 存 useState — 與設定頁互相覆蓋、重開浮層即忘。
              const presets = [0, 1, 2, 3, 5, 10, 15, 20]
              const cur = o.timedScrollMin > 0 ? o.timedScrollMin : 0
              // 非格點值(± 鈕產生的 7 分等):找下一個更大的 preset,超過尾端回 0
              const idx = presets.indexOf(cur)
              const next = idx >= 0 ? presets[(idx + 1) % presets.length] : (presets.find((p2) => p2 > cur) ?? 0)
              void patchOverlay({ timedScrollMin: next })
              setFollowNotice(next === 0 ? '定時捲動已關閉。' : `定時捲動：${next} 分鐘捲完全稿，速度自動換算。`)
            },
          },
        ] as MoreMenuItem[])
      : []),
  ]
  return (
    <div
      data-overlay-surface="expanded"
      className={cn(
        'glass-overlay lg-rim relative flex h-full flex-col overflow-hidden overlay-radius',
        // 從藥丸進來時,這一邊要從膠囊半徑起步再收到面板半徑(見 .is-shape-morphing)
        morphing && 'is-shape-morphing',
      )}
      style={{
        background: `rgba(12, 14, 20, ${Math.max(0.25, Math.min(0.9, o.opacity))})`,
        // 正文(.tp-text)的字間距;CSS var 讓 Surfaces 不用逐層傳 props
        ['--tp-letter-spacing' as never]: `${Math.max(0, Math.min(0.2, Number(o.letterSpacing) || 0))}em`,
      } as React.CSSProperties}
    >
      {debugLayer}
      {/* 工具列(可拖曳視窗)*/}
      <div
        data-overlay-toolbar="1"
        className="flex h-9 shrink-0 items-center gap-1 border-b border-studio-rule px-2.5"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="mr-1 flex items-center gap-1.5">
          {/* 展開態的狀態點:與藥丸那顆同一份狀態與同一套形狀語彙(見 overlayState)。
              這裡原本是 clickThrough 琥珀、其餘綠/灰的圓點——同樣有「穿透與
              已播畢分不出來」的問題,只是半徑更小(6px)。 */}
          <span
            data-overlay-state={overlayState}
            title={OVERLAY_STATE_TITLE[overlayState]}
            className={cn(
              'flex h-1.5 w-1.5 shrink-0 items-center justify-center',
              // 三種形態共用同一套狀態語彙與同一個「顏色 = 訊號」規則:跟讀是 tally,
              // 播放是白,待機是空心環,已播畢是方塊,穿透是滑鼠圖示。
              overlayState === 'following' && 'animate-pulse rounded-full bg-tally-500',
              overlayState === 'playing' && 'rounded-full bg-studio-100',
              overlayState === 'completed' && 'rounded-[1px] bg-studio-400',
              (overlayState === 'idle' || overlayState === 'paused') && 'rounded-full border border-studio-rule',
            )}
          >
            {/* 穿透狀態在這個形態同樣收不到滑鼠事件,title 不可達:與藥丸同一套
                形狀語彙(琥珀滑鼠圖示),讓「按不到」至少看得出來。 */}
            {overlayState === 'clickThrough' && <MousePointerClick size={8} className="text-studio-300" />}
          </span>
          {/* 標題只在 full 出現:95px 的標題在 280px 的視窗裡就是「讀數被推出
              可見區」的全部原因(bar 級的預算見 toolbarTierOf)。狀態點留著 ——
              它只有 6px,而且它是「現在是跟讀/播放/穿透」的唯一形狀語彙。 */}
          {toolbarTier === 'full' && (
            <span
              className="max-w-[84px] truncate text-xs font-medium text-studio-300"
              style={{ transform: overlayMirrorStyle(o.mirror) }}
              // 藥丸分支同欄位有 title;這裡沒有就是「截斷了但看不到全文」
              // (專案自己的 truncated-no-label 規則,講稿標題可長到 130px 裝不下)
              title={payload.title || '提詞浮層'}
            >
              {payload.title || '提詞浮層'}
            </span>
          )}
        </div>

        {/* 顯示模式切換(iOS 分段控件)。只在 full 出現:它一個人就 160px,而
            compact/bar 的預算要留給「說話時要按的東西」。 */}
        {toolbarTier === 'full' && (
          <div style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <Segmented
              ariaLabel="顯示模式"
              options={MODES.map((m) => ({
                id: m.id,
                label: '',
                icon: <m.icon size={13} />,
                title: `模式：${m.label}`,
              }))}
              value={displayMode}
              onChange={setMode}
            />
          </div>
        )}

        <div className="min-w-0 flex-1" />

        {/* 工具列。預設浮層寬 720px,這裡卻塞了計時器 + 18 顆左右,
            實測需要 551px 而可用空間只有約 422px。根節點是 overflow-hidden,
            多出來的 113px 直接被裁掉——最右側的「速度 +」等按鈕落在視窗外,
            既看不到也點不到。
            外面包一層可橫向捲動的殼,內層用 w-max 撐出 max-content 寬度。
            只加 overflow-x-auto 沒用:捲動容器裡的 block 子元素會被壓成
            容器寬度,而 flex 子項預設可以收縮,於是按鈕被擠成 20px 寬的長條
            而不是捲動——換個方式壞而已。*/}
        <div
          className="min-w-0 shrink overflow-x-auto"
          data-allow-h-scroll="1"
          data-toolbar-shell="1"
          // 說明列的輸入來自這裡(事件委派):mouseover / focus 都掛在同一個壳上,
          // 所以 20 顆按鈕沒有一顆需要記得接線。
          // 用 React 的 onFocus/onBlur 而不是原生 onFocusIn/onFocusOut:React
          // 把這兩個合成事件底層實作成 focusin/focusout(會冒泡),語意一致,
          // 而 JSX 型別面上只有前者存在。
          onMouseOver={onToolbarPointer}
          onMouseOut={offToolbarPointer}
          onFocus={onToolbarPointer}
          onBlur={offToolbarPointer}
          // 垂直滾輪 → 水平捲動:壳裡尾端的貼鏡/擷取/穿透只靠一條看不見的細捲軸才到得了。
          onWheel={(e) => {
            const el = e.currentTarget
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) el.scrollLeft += e.deltaY
          }}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="flex w-max items-center gap-0.5">
            {/* 時間列。文案由 formatTransport 產生(純函式,有測試):
              原本是 `{已播} / -{剩餘}`,播完時顯示 `0:00 / -0:00`。
              負號在這裡讀起來是「負的剩餘」而不是「倒數」,而且剩 0 秒是一個
              沒有意義的敘述——見 docs/UX_FINDINGS.md P0-3。

              三種狀態(第四輪 P0-1 / P0-2):
                - 沒有稿 → 空字串。沒有稿就沒有「播過」(P0-2:舊寫法會讓畫面同時
                  顯示「尚未載入講稿」與「已播畢」,互相矛盾)。
                - 一頁放得下 → 明講原因。引擎不再宣告「已播畢」,但只做那一步會讓
                  狀態停在「播放中」而內容不動,使用者會以為壞掉。
                - 其餘 → 已播 / 剩餘。*/}
            {toolbarTier !== 'bar' && transportText && (
              <span
                className="mr-1.5 select-none whitespace-nowrap text-[10px] tabular-nums text-studio-400"
                title={
                  fitsOnePage
                    ? '這份稿一頁就放得下，沒有需要捲動的內容；可調整浮層尺寸讓它自動捲動'
                    : '已播時間 · 估計剩餘時間'
                }
              >
                {transportText}
              </span>
            )}

            {toolbarTier !== 'bar' && <Divider />}

            {/* 沒有講稿時不顯示跟讀/播放/調速:按了也沒有東西可播(旅程審查 2026-10-19) */}
            {content ? (<>
            {/* ── 群組二:語音跟讀 ──
              跟讀是唯一「會驅動捲動」的開關,與播放控制同組但它自己一段 ——
              它需要麥克風,所以旁邊的按鈕不該讓它看起來像純播放控制。 */}
            {displayMode === 'scroll' && (
              <ToolBtn
                label="語音跟讀"
                title="語音跟讀：唸到哪、捲到哪（需麥克風）"
                active={following}
                onClick={toggleFollow}
              >
                {followStatus === 'loading' ? <Loader2 size={13} className="animate-spin" /> : <AudioLines size={13} />}
              </ToolBtn>
            )}

            {/* 播放控制(bullet 為手動模式,改顯示前後切換)*/}
            {isBullet ? (
              <>
                <ToolBtn
                  label="上一個重點"
                  title={`上一個重點（${speedDownKey}；浮層有焦點時可用 ←）`}
                  onClick={controls.prev}
                >
                  <ChevronLeft size={13} />
                </ToolBtn>
                <ToolBtn
                  label="下一個重點"
                  title={`下一個重點（${speedUpKey}；浮層有焦點時可用 →）`}
                  onClick={controls.next}
                >
                  <ChevronRight size={13} />
                </ToolBtn>
              </>
            ) : (
              <>
                <ToolBtn
                  label={playBtn.label}
                  title={playBtn.title}
                  active={playing}
                  onClick={() => { if (!playing) guardPlayForFollow(); controls.toggle() }}
                >
                  {playing ? <Pause size={13} /> : <Play size={13} />}
                </ToolBtn>
              </>
            )}

            {/* 速度控制:timed 模式調倍率,scroll 模式調語速(字/分) */}
            {isTimedMode ? (
              <>
                <ToolBtn
                  label="語速 −"
                  title={
                    personalBaseline !== PhraseVisuals.DEFAULT_WPM
                      ? `語速 -（${speedDownKey};1×=你的個人語速 ${personalBaseline} 字/分）`
                      : `語速 -（${speedDownKey}）`
                  }
                  // 與全域熱鍵**同一支函式**(lib/speedStep.ts):這顆鈕與那顆鍵是同一個
                  // 行為的兩個入口,而它們的文字(「語速 -」)是同一個承諾。
                  // 先前的兩份算式逐字相同 —— 但「逐字相同」是靠人抄的,改一邊不會紅。
                  onClick={() => void patchOverlay({ rate: stepRate(o.rate, -1) })}
                >
                  <ChevronLeft size={13} />
                </ToolBtn>
                <span className="w-9 select-none text-center text-[10px] tabular-nums text-studio-400">
                  {(o.rate ?? 1).toFixed(1)}×
                </span>
                <ToolBtn
                  label="語速 +"
                  title={
                    personalBaseline !== PhraseVisuals.DEFAULT_WPM
                      ? `語速 +（${speedUpKey};1×=你的個人語速 ${personalBaseline} 字/分）`
                      : `語速 +（${speedUpKey}）`
                  }
                  onClick={() => void patchOverlay({ rate: stepRate(o.rate, 1) })}
                >
                  <ChevronRight size={13} />
                </ToolBtn>
              </>
            ) : !isBullet ? (
              <>
                <ToolBtn
                  label="減速"
                  title={timedActive ? `定時捲動：目標時長 -1 分` : `速度 -（${speedDownKey}；每按一次 ${PACE_STEP_CPM} 字/分）`}
                  onClick={() => {
                    if (timedActive) {
                      void patchOverlay({ timedScrollMin: Math.max(1, o.timedScrollMin - 1) })
                      return
                    }
                    void patchOverlay({ paceCpm: stepPace(o.paceCpm, -1) })
                  }}
                >
                  <ChevronLeft size={13} />
                </ToolBtn>
                {/* 讀數是**字/分**:那是使用者的語速,也是他從「設定」頁看到的那個數字。
                  px/s 留給除錯層——版面上它會隨字級改變,放在工具列只會誤導。

                  讀數本身的顏色也會變:超過實證可讀帶(350 字/分)之後轉 warn,並把
                  那一句話放進 title。浮層是**沒有提詞的時候唯一看得到的地方**,而
                  他很可能是在台上才發現跟不上的——那時唯一能做的事就是把它調慢,
                  所以這個提示必須在浮層上,不是只在設定頁。 */}
                <span
                  className={cn(
                    'w-14 select-none text-center text-[10px] tabular-nums',
                    o.paceCpm > READABLE_PACE_CPM ? 'text-warn-300' : 'text-studio-400',
                  )}
                  title={timedActive ? `定時捲動中：目標 ${o.timedScrollMin} 分鐘，± 調整時長` : `${formatPace(o.paceCpm, scriptLang).detail}。${paceReadability(o.paceCpm).note}`}
                  // 稽核入口:audit-deep 的 overlay/toolbar@minwidth 量它的矩形
                  // 在不在可見區裡 —— 這一格沒有別的穩定選擇器(它不是按鈕)。
                  data-overlay-pace="1"
                >
                  {/*
                   * 單位與數字同級(10px),不是縮小一號的裝飾。
                   *
                   * 先前這裡是 `text-[8px]`,而 `domAudit` 的 `MIN_FONT_PX` 是 10 ——
                   * 它是全 App 唯一一顆低於可讀下限的字,也是 audit:deep 那四筆
                   * tiny-text 的全部來源(同一個元素在四個浮層狀態各被量到一次)。
                   *
                   * 為什麼不把它搬進 title / aria-label 換取空間:使用者在台上看的
                   * 就是這一格,而「240」沒有單位只是一個數字 —— 字/分、px 還是倍率
                   * 分不出來(設定頁的滑桿正是為同一個理由掛上 aria-valuetext)。
                   * 讀數盒是固定 56px(`w-14`);在真實 Electron DOM 量到 720×260 時
                   * 「240字/分」的右緣距離盒子右緣還有 7px(§單位 23.5px),語速上限
                   * 480 也只有三位數,所以拉回下限不會撞到任何東西。
                   */}
                  {/* 英文稿顯示 wpm(1 詞 ≈ 1.6 字換算,估計);中文與混排維持字/分,title 附換算 */}
                  {timedActive ? o.timedScrollMin : formatPace(o.paceCpm, scriptLang).value}
                  <span className="ml-0.5 text-[10px]">{timedActive ? '分鐘' : formatPace(o.paceCpm, scriptLang).unit}</span>
                </span>
                <ToolBtn
                  label="加速"
                  title={timedActive ? `定時捲動：目標時長 +1 分` : `速度 +（${speedUpKey}；每按一次 ${PACE_STEP_CPM} 字/分）`}
                  onClick={() => {
                    if (timedActive) {
                      void patchOverlay({ timedScrollMin: Math.min(30, o.timedScrollMin + 1) })
                      return
                    }
                    void patchOverlay({ paceCpm: stepPace(o.paceCpm, 1) })
                  }}
                >
                  <ChevronRight size={13} />
                </ToolBtn>
              </>
            ) : null}
            </>) : null}

            {/* ── 群組四:視窗與形態(置中 / 收合 / 貼鏡 / 擷取 / 穿透 / 關閉)──
              這六顆是「改變浮層本身」而不是「改變內容」的操作。

              收合與關閉是**每一級都留著**的兩顆——一個把控制項藏起來的版面
              必須自己留出口,否則在小尺寸上就只剩「拖大」一條路(而使用者未必
              知道可以拖)。其餘四顆 full 限定。 */}
          </div>
        </div>
        {/* 出口釘在捲動壳之外(收合 / 關閉):預設 720 寬時壳內容 626px > 壳 507px,
            放在壳裡的話這兩顆會被 overflow 切到視窗外(關閉完全看不見、點下去 = 點到視窗外 =「沒反應」)。
            見 e2e/overlay-exit-reachable.spec.ts。 */}
        <div
          data-toolbar-exits="1"
          className="flex shrink-0 items-center gap-0.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {toolbarTier === 'full' && <MoreMenu items={moreItems} />}
          <ToolBtn label="收成精簡列" title="收合成精簡列（低存在感）" onClick={() => enterCompact(o)}>
            <Minimize2 size={13} />
          </ToolBtn>
          <ToolBtn label="關閉浮層" title={`關閉（${toggleHint}）`} onClick={() => void window.api.overlayHide()}>
            <X size={13} />
          </ToolBtn>
        </div>
      </div>

      {/* 正文(四模式)*/}
      {content ? (
        <div className="relative flex min-h-0 flex-1 flex-col" style={{ transform: overlayMirrorStyle(o.mirror) }}>
          {displayMode === 'scroll' && (
            <ScrollSurface
              model={model}
              settings={o}
              onTogglePlay={() => { if (!playing) guardPlayForFollow(); controls.toggle() }}
              scrollRef={scrollRef}
              followChunks={followChunks}
              activeChunk={activeChunk}
              chunkElRef={(i, el) => {
                if (el) chunkElsRef.current.set(i, el)
                else chunkElsRef.current.delete(i)
              }}
              onWheelAdjust={adjustFollowOffset}
              bottomInset={chapters.length > 0 && !isCompact ? 26 : 0}
            />
          )}
          {displayMode === 'scroll' && o.guideLine && (
            <GuideLine pos={clampGuidePos(o.guideLinePos)} width={clampGuideWidth(o.guideLineWidth)} />
          )}
          {playCd !== null && (
            <div
              data-play-countdown={playCd}
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            >
              {/* 實心暗底圓(無陰影):截圖發現數字直接疊在正文上難讀 */}
              <span className="flex h-24 w-24 items-center justify-center rounded-full bg-studio-950/85 text-6xl font-bold tabular-nums text-warn-300">
                {playCd}
              </span>
            </div>
          )}
          {displayMode === 'phrase' && <PhraseSurface model={model} state={state} fontSize={o.fontSize} />}
          {displayMode === 'bullet' && <BulletSurface model={model} state={state} fontSize={o.fontSize} />}
          {displayMode === 'karaoke' && <KaraokeSurface model={model} state={state} fontSize={o.fontSize} />}

          {/* 工具列說明列 / 跟讀狀態條:同一條底欄的兩個使用者,誰優先見
              barOwner(bottomBarOwnerOf):跟讀在跑時是它,其餘才是說明列。
              舊註解寫的是「說明列一律優先」,而那個規則會在使用者用滑鼠點完
              跟讀鈕(游標停在鈕上)時蓋掉整個載入進度——理由見該函式。 */}
          {/* 穿透那一行**不受 statusBarFits 管**:高度不足時讓位是為了不要壓住內容,
              而這一行是這個狀態唯一的出口——一個說明不了自己的狀態比一行被壓住的
              文字更糟(使用者連怎麼出來都無從得知)。 */}
          {(barOwner === 'clickThrough' || bottomBarShown) &&
            (barOwner === 'clickThrough' ? (
              <div
                data-click-through-bar="1"
                className="pointer-events-none absolute bottom-1.5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-studio-950/85 px-3 py-1 text-[10px] text-studio-300"
              >
                <MousePointerClick size={10} className="shrink-0 text-warn-300" />
                <span className="max-w-[280px] truncate" title={OVERLAY_STATE_TITLE.clickThrough}>
                  {clickThroughText}
                </span>
              </div>
            ) : legendHint ? (
              <div
                data-toolbar-legend="1"
                className="pointer-events-none absolute bottom-1.5 left-1/2 flex max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-full bg-studio-950/85 px-3 py-1 text-[10px] text-studio-300"
              >
                <span className="shrink-0 font-medium text-studio-100">{legendHint.label}</span>
                {legendHint.detail && legendHint.detail !== legendHint.label && (
                  <span className="truncate">{legendHint.detail}</span>
                )}
              </div>
            ) : barOwner === 'follow' ? (
              <div
                data-follow-bar="1"
                className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-studio-950/95 px-3.5 py-1.5 text-xs text-studio-100"
              >
                {followStatus === 'loading' && <Loader2 size={10} className="animate-spin" />}
                {followStatus === 'listening' && <AudioLines size={10} className="text-tally-500" />}
                <span className="max-w-[280px] truncate" title={followBarText || undefined}>
                  {followBarText}
                </span>
                {followStatus === 'loading' && followLoadPct !== null && (
                  // 單一、不倒退的載入進度(多檔合併,見 lib/audio/modelProgress)
                  <span
                    data-follow-load-bar="1"
                    className="h-[3px] w-16 shrink-0 overflow-hidden rounded-full bg-studio-700"
                  >
                    <span
                      className="block h-full rounded-full bg-studio-100 transition-[width] duration-200"
                      style={{ width: `${followLoadPct}%` }}
                    />
                  </span>
                )}
              </div>
            ) : null)}
        </div>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center text-xs leading-relaxed text-studio-300">
          <div>
            尚未載入講稿
            <br />
            到主視窗「提詞講稿」頁按「開始提詞」
          </div>
          {/* 與工具列「主視窗」同一個 data-effect-id(同一個控制項的第二個入口):
              空狀態正是「主視窗可能已經不在」最常撞見的畫面——指示一條到不了
              的路,比沒有指示更糟(見 UX_FINDINGS 第三輪 P0-2)。 */}
          <button
            data-effect-id="overlay-show-main"
            className="cursor-pointer rounded-full bg-white/12 px-3.5 py-1.5 text-studio-100 transition-colors hover:bg-white/20"
            title="開啟主視窗（主視窗關閉後，浮層一旦隱藏 App 會在 10 秒後結束；重新啟動 App 也可回到主視窗）"
            onClick={() => void window.api.showMain()}
          >
            開啟主視窗
          </button>
        </div>
      )}

      {/* 進度條(軌道用暗色;內縮 24px、離底 4px、圓頭,不貼最外緣 —— 貼 border 的亮線
          讀作白邊。離底 4px + 高 2px 仍在底部狀態條(bottom-1.5)之下,不互蓋。
          填充的寬度由 progressTrackRef 每帧直寫,見上面的說明)*/}
      {/* 底部帶互斥:徽章(8-23px)與穿透條/說明列/跟讀條共用同一條帶,bar 在場時
          兩行文字疊印(穿透條還是單向門唯一的出口)—— 收徽章,bar 消失後它回來。
          條件與上面底欄「真的畫出來」的條件一致:高度不足而讓位的 bar 不該連帶收掉徽章。 */}
      {chapters.length > 0 && !isCompact && currentChapter.index >= 0 && !(barOwner === 'clickThrough' || bottomBarShown) && (
        <div
          data-chapter-badge="1"
          data-chapter-cue={chapterCue ? '1' : undefined}
          style={{ transform: overlayMirrorStyle(o.mirror) }}
          className={cn(
            'pointer-events-none absolute bottom-[8px] right-6 max-w-[45%] truncate rounded-full px-2 text-[10px] tracking-wide transition-[color,background-color] duration-500',
            chapterCue ? 'bg-studio-800/90 text-studio-100' : 'bg-transparent text-studio-400',
          )}
        >
          第 {currentChapter.index + 1} / {chapters.length} 章 · {chapters[currentChapter.index].title}
        </div>
      )}
      <div className="pointer-events-none absolute bottom-[4px] left-6 right-6 h-[2px] overflow-hidden rounded-full bg-studio-900">
        <div
          ref={progressTrackRef}
          data-overlay-progress="1"
          className="h-full rounded-full bg-studio-100"
          style={{ width: `${shownProgress * 100}%` }}
        />
      </div>
    </div>
  )
}
