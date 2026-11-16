/**
 * useTeleprompterEngine.ts — 把 TeleprompterEngine 接上 React 的薄層
 *
 * 職責:
 * - 以 RAF 驅動 engine.tick(performance.now())
 * - 離散變更立即 re-render;連續變更(scroll 位移/elapsed)節流至 5Hz
 * - scroll 模式每幀把 scrollPos 直接寫入 DOM(不經過 React,保持 60fps)
 * - 量測 scroll 容器尺寸餵給引擎(ResizeObserver;容器只存在於展開/貼鏡形態,
 *   所以呼叫端要把形態一起放進 measureKey,展開時才會重新量測)
 */

import { applySubpixelScroll, clearSubpixelScroll } from './subpixelScroll'

/** 版面參數變更後,播放中暫停寫入捲動位置的時間(ms);見下方 holdScrollWritesUntilRef */
export const LAYOUT_SETTLE_HOLD_MS = 150
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { TeleprompterEngine } from '../lib/teleprompter/engine'
import type { EngineState } from '../lib/teleprompter/engine'
import { buildScriptModel } from '../lib/teleprompter/scriptModel'
import type { ScriptModel } from '../lib/teleprompter/scriptModel'
import type { OverlayDisplayMode } from '@shared/types'
import { debugLog } from '../lib/debug'

const CONTINUOUS_NOTIFY_INTERVAL_MS = 200

export interface UseTeleprompterEngineParams {
  content: string
  displayMode: OverlayDisplayMode
  rate: number
  scrollSpeed: number
  /** 目標語速(字/分 = 唸稿單位/分);給了就由內容高度推得捲速,見 EngineOptions.paceCpm */
  paceCpm?: number
  /** 定時捲動的目標時長(秒);見 EngineOptions.timedScrollSec */
  timedScrollSec?: number
  scrollElRef: RefObject<HTMLDivElement | null>
  /**
   * 影響 scroll 幾何的摘要(字體/行高,以及捲動容器這次存不存在)。
   * 變更時重新量測容器尺寸 —— 藥丸形態沒有容器,展開時量測才會發生,
   * 少了這一段引擎會一直以為「沒東西可捲」並把講稿標成 completed。
   */
  measureKey?: string
  /**
   * 下一次 content 變化是「同一份稿改版」:新引擎從舊引擎接手位置與狀態
   * (engine.carryFrom)。消費一次就歸 false。
   */
  carryOverRef?: { current: boolean }
  /**
   * 現在的形態。藥丸(compact)沒有捲動容器,所以量測必須知道「現在該不該量、
   * 量到的東西屬不屬於當前形態」(見量測 effect 的說明)。
   */
  surface: 'expanded' | 'lens' | 'pill'
}

export interface TeleprompterControls {
  play(): void
  pause(): void
  toggle(): void
  restart(): void
  /** 章節跳轉(scroll 用像素,其餘用索引) */
  seekTo(t: { scrollPos?: number; sentence?: number; karaokeChunk?: number; bullet?: number }): void
  next(): void
  prev(): void
}

export interface UseTeleprompterEngineResult {
  model: ScriptModel
  state: EngineState | null
  remainingMs: number | null
  progress: number
  /** scroll 模式的捲動容器是否已量測(藥丸/貼鏡形態為 false) */
  measured: boolean
  /**
   * 這份稿是否需要自動捲動。false = 一頁就放得下。
   *
   * 為什麼要往上帶:引擎對「放得下」不宣告完成(否則使用者按下去會看到一秒內
   * 「已播畢」,docs/UX_FINDINGS.md 第四輪 P0-1),但那會留下另一個問題 ——
   * 狀態停在「播放中」而畫面完全不動。**不說清楚的話,那和壞掉難以區分。**
   */
  scrollable: boolean
  controls: TeleprompterControls
}

export function useTeleprompterEngine(params: UseTeleprompterEngineParams): UseTeleprompterEngineResult {
  const { content, displayMode, rate, scrollSpeed, paceCpm, timedScrollSec, scrollElRef, measureKey, surface, carryOverRef } = params

  const [, setVersion] = useState(0)
  const versionRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const lastContinuousNotifyRef = useRef(0)
  const engineRef = useRef<TeleprompterEngine | null>(null)
  /** 除錯事件流用:只在狀態真的變化時記一筆(不是每幀) */
  const lastStatusRef = useRef<string | null>(null)

  // 講稿加工(純函數);content 變更時重建
  const model = useMemo(() => buildScriptModel(content), [content])

  const bump = useCallback((): void => {
    versionRef.current += 1
    setVersion(versionRef.current)
  }, [])

  // 引擎實例:模型換了才重建(保留同一實例的播放狀態跨 re-render)
  if (!engineRef.current || engineRef.current.model !== model) {
    const prev = engineRef.current
    engineRef.current = new TeleprompterEngine(model, { rate, scrollSpeed, paceCpm, timedScrollSec }, displayMode)
    if (prev && carryOverRef?.current) {
      carryOverRef.current = false
      engineRef.current.carryFrom(prev)
    }
  }

  // ── RAF 迴圈 ──
  const tickFrame = useCallback(
    (now: number): void => {
      const engine = engineRef.current
      if (!engine) {
        rafRef.current = null
        return
      }

      const change = engine.tick(now)
      const st = engine.getState()

      // 除錯事件流:狀態轉換是「什麼時候發生什麼」的主時間軸。
      // 只在真的變化時記(每幀記會把 200 筆緩衝瞬間灌滿,反而看不到事件)。
      // 未啟用除錯時 debugLog 是 no-op。
      if (st.status !== lastStatusRef.current) {
        lastStatusRef.current = st.status
        debugLog('engine', `狀態 → ${st.status}`, {
          mode: engine.displayMode,
          elapsedMs: Math.round(st.elapsedMs),
          sentence: st.sentenceIndex
        })
      }

      // scroll 模式:每幀直寫 DOM,不觸發 React render
      if (engine.displayMode === 'scroll' && scrollElRef.current) {
        // 次像素:整數部分寫 scrollTop、小數用 transform 補(見 subpixelScroll.ts)
        if (st.status === 'playing') {
          if (now >= holdScrollWritesUntilRef.current) applySubpixelScroll(scrollElRef.current, st.scrollPos)
        } else {
          scrollElRef.current.scrollTop = st.scrollPos
          clearSubpixelScroll(scrollElRef.current)
        }
      }

      const shouldNotify =
        change === 'discrete' ||
        (change === 'continuous' && now - lastContinuousNotifyRef.current >= CONTINUOUS_NOTIFY_INTERVAL_MS)
      if (shouldNotify) {
        lastContinuousNotifyRef.current = now
        bump()
      }

      if (st.status === 'playing') {
        rafRef.current = requestAnimationFrame(tickFrame)
      } else {
        rafRef.current = null
      }
    },
    [scrollElRef, bump]
  )

  const ensureLoop = useCallback((): void => {
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(tickFrame)
    }
  }, [tickFrame])

  const stopLoop = useCallback((): void => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  // ── 改字級/行高/欄寬:播放中暫停寫入捲動位置一小段 ──
  // 2026-10-20 box 量測:10 萬字稿播放中改字級,主執行緒 layout 只要 ~10ms,
  // 卻有一個 ~100ms 長幀;暫停時同樣的改字級沒有長幀。差別在播放中每幀都改捲動位置,
  // 合成器要等整片重排後的文字光柵化完才能出下一幀。先停寫 LAYOUT_SETTLE_HOLD_MS,
  // 讓光柵化在背景跑完再接手(引擎時間照走,恢復時位置自然追上)。
  const holdScrollWritesUntilRef = useRef(0)
  const lastMeasureKeyRef = useRef(measureKey)
  useEffect(() => {
    if (lastMeasureKeyRef.current === measureKey) return
    lastMeasureKeyRef.current = measureKey
    holdScrollWritesUntilRef.current = performance.now() + LAYOUT_SETTLE_HOLD_MS
  }, [measureKey])

  // ── 同步選項與模式 ──
  useEffect(() => {
    engineRef.current?.setOptions({ rate, scrollSpeed, paceCpm, timedScrollSec })
  }, [rate, scrollSpeed, paceCpm, timedScrollSec])

  useEffect(() => {
    engineRef.current?.setDisplayMode(displayMode)
    bump()
  }, [displayMode, bump])

  // scroll 容器尺寸 → 引擎(內容/字體/行高/模式變更時重新量測)
  useEffect(() => {
    const el = scrollElRef.current
    if (!el) return
    const update = (): void => {
      const engine = engineRef.current
      const node = scrollElRef.current
      // 只量「現在真的掛在畫面上、而且屬於當前形態」的那個捲動容器。
      //
      // 為什麼需要這道防線(實測抓到的兩種幽靈幾何):
      //   - 收合成精簡列時這個 effect 仍會重跑一次(形態是 measureKey 的一部分),
      //     而此時 scrollRef.current 還指著剛被卸載的節點 —— 分離的節點沒有佈局,
      //     scrollHeight/clientHeight 都是 0,餵進引擎會讓 maxScroll 退化成 0,
      //     播放不到 100ms 就被標成 completed,進度條一次跳到底。
      //   - morph 途中容器還連著,但視窗已經被形狀彈簧縮到藥丸尺寸,量到的是
      //     過渡幾何(寬度變窄 → 文字重排 → scrollHeight 反而暴增)。
      // 兩者都不是「使用者正在看的那個版面」,量了比不量更糟。
      if (!engine || !node || !node.isConnected) return
      const host = node.closest('[data-overlay-surface]')?.getAttribute('data-overlay-surface')
      if (host !== surface) return
      // lineHeightPx 取自捲動容器內那塊正文的 computed line-height,而不是設定值换算。
      // 為什麼要真量:字級與行高都是使用者可調的(預設 30px × 1.5 = 45px),
      // 把字級調小後門檻就該跟著變小 —— 用寫死的常數會在調小時把短稿誤判成長稿。
      // computed 的 line-height 在 px 下會解析成實際數值;若是 'normal' 等關鍵字
      // parseFloat 會得到 NaN,那時不傳,引擎用保守預設值。
      const textEl = node.firstElementChild as HTMLElement | null
      const lineH = textEl ? parseFloat(getComputedStyle(textEl).lineHeight) : NaN
      // 語速換算捲速用的是**講稿本身**的高度:scrollHeight 還含尾端 40vh 留白,
      // 把它算進去等於整份稿都捲得太快(一般稿約快 7%,短稿可以快一倍)。
      const tail = node.querySelector<HTMLElement>(':scope > [data-scroll-tail]')
      const contentH = node.scrollHeight - (tail?.offsetHeight ?? 0)
      engine.setOptions({
        totalH: node.scrollHeight,
        wrapH: node.clientHeight,
        ...(contentH > 0 ? { contentH } : {}),
        ...(Number.isFinite(lineH) && lineH > 0 ? { lineHeightPx: lineH } : {})
      })
      // 暫停中 RAF 不跑:引擎按比例換算後的位置要自己寫回 DOM,否則畫面停在舊像素,
      // 一按播放就跳(engine.setOptions 的說明)
      const st = engine.getState()
      // 播放中改版面的停寫期間(holdScrollWritesUntilRef)也先寫一次整數位置,
      // 不然那 150ms 畫面停在舊像素 = 內容跳一下再跳回來
      const holding = st.status === 'playing' && performance.now() < holdScrollWritesUntilRef.current
      if (engine.displayMode === 'scroll' && (st.status !== 'playing' || holding) && Math.abs(node.scrollTop - st.scrollPos) > 1) {
        if (holding) clearSubpixelScroll(node)
        node.scrollTop = st.scrollPos
      }
      // 量測完成要讓畫面知道:進度線能不能顯示取決於「捲動範圍是否已知」,
      // 而這是一個 effect 內的 mutation,不 bump 的話 UI 永遠停在未量測那一帧。
      bump()
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    // 正文本身的高度也要觀察:超長稿的分段容器是分幀暖機(lazyBlocks.ts),
    // scrollHeight 會在改字級後的數十幀內逐步更新,容器本身的尺寸卻沒變
    const inner = el.firstElementChild
    if (inner) ro.observe(inner)
    return () => ro.disconnect()
  }, [scrollElRef, model, displayMode, measureKey, surface, bump])

  // ── 反向同步:暫停/跟讀期間,容器上的捲動位置要寫回引擎 ──
  //
  // 播放中的方向是引擎 → DOM(上面的 RAF 每幀直寫);暫停時 DOM 是唯一真相。
  // 沒有這條反向同步,使用者暫停後捲去核對後文、一按播放,第一幀就會被
  // engine.scrollPos 的舊值拉回暫停前的位置 ——「我剛捲到哪」被吃掉。
  // 跟讀(useFollowMode)以 el.scrollTo 對位捲動,同樣經這條路寫回引擎,
  // 停止跟讀後接播放才會從聽到的地方繼續。
  // 播放中引擎也在寫 DOM → 同樣會觸發 scroll 事件,以 status !== 'playing' 擋掉,
  // 不然兩邊互相覆寫(引擎寫 → 事件 → 寫回 → 引擎下一幀又寫)。
  useEffect(() => {
    const el = scrollElRef.current
    if (!el) return
    const onScroll = (): void => {
      const engine = engineRef.current
      if (!engine || engine.getState().status === 'playing') return
      engine.seekScroll(el.scrollTop)
      bump()
    }
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
    // model/displayMode 也要在依賴裡(2026-10-19 e2e 抓到的既有 bug):浮層先以「沒有稿」
    // 開啟時捲動容器還不存在,這個 effect 只在掛載時跑一次 → 監聽器從來沒裝上,
    // 暫停中手動捲到後面、按播放就被拉回暫停前的位置。換稿/換模式會重新掛載容器,要重新綁。
  }, [scrollElRef, surface, bump, model, displayMode])

  // 換稿接手播放中的狀態時,確保 RAF 迴圈在跑(舊迴圈若剛好停了,新引擎會卡在 playing 不動)
  useEffect(() => {
    if (engineRef.current?.getState().status === 'playing') ensureLoop()
  }, [model, ensureLoop])

  // 卸載清理
  useEffect(
    () => () => {
      stopLoop()
    },
    [stopLoop]
  )

  // ── 控制介面 ──
  const controls = useMemo<TeleprompterControls>(
    () => ({
      play: () => {
        engineRef.current?.play()
        ensureLoop()
        bump()
      },
      pause: () => {
        engineRef.current?.pause()
        stopLoop()
        clearSubpixelScroll(scrollElRef.current)
        bump()
      },
      toggle: () => {
        const engine = engineRef.current
        if (!engine) return
        engine.toggle()
        if (engine.getState().status === 'playing') ensureLoop()
        else {
          stopLoop()
          clearSubpixelScroll(scrollElRef.current)
        }
        bump()
      },
      seekTo: (t) => {
        const engine = engineRef.current
        if (!engine) return
        engine.seekTo(t)
        if (t.scrollPos !== undefined && scrollElRef.current) {
          // 跳章:先回到純 scrollTop(定位以 DOM 為準),播放中的下一幀再接手次像素
          clearSubpixelScroll(scrollElRef.current)
          scrollElRef.current.scrollTop = engine.getState().scrollPos
        }
        if (engine.getState().status === 'playing') ensureLoop()
        bump()
      },
      restart: () => {
        engineRef.current?.restart()
        ensureLoop()
        bump()
      },
      next: () => {
        engineRef.current?.manualNext()
        bump()
      },
      prev: () => {
        engineRef.current?.manualPrev()
        bump()
      }
    }),
    [ensureLoop, stopLoop, bump, scrollElRef]
  )

  const engine = engineRef.current
  return {
    model,
    state: engine.getState(),
    remainingMs: engine.getRemainingMs(),
    progress: engine.progress,
    measured: engine.measured,
    scrollable: engine.scrollable,
    controls
  }
}
