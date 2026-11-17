import { useCallback, useEffect, useRef, useState } from 'react'
import { SpringAnimator, SPRING_PRESETS } from '../lib/spring'
import { pickExpandedForCompact, pickExpandedForLens, planExitLens } from '../lib/morphPlan'
import type { AppSettings } from '@shared/types'
import { clampPillScale, LENS_SIZE, PILL_SIZE, pillRadiusOf, pillSizeOf } from '@shared/overlayShapes'

/** 形態旗標寫入的選項：後面緊接尺寸動畫，視窗尺寸由彈簧每幀接手（見 main 的 applyOverlayWindowSettings keepSize） */
const MORPH_PATCH = { morph: true } as const

/** 進入藥丸/貼鏡模式前的視窗尺寸(morph 動畫的還原基準;module-level 供切頁保留) */
const expandedSize = { current: null as { w: number; h: number } | null }
const lensPrevSize = { current: null as { w: number | null; h: number | null } | null }

/**
 * 藥丸與貼鏡模式的視窗尺寸。
 *
 * 唯一定義:進入/退出的 morph 與「啟動時還原上次形態」都要用同一組數字,
 * 否則還原出來的尺寸會與切換後的尺寸差幾px,變成看起來像疊影的兩條邊。
 *
 * 現在真正的定義在 @shared/overlayShapes:main 端要用同一組數字去設視窗最小尺寸,
 * 而「動畫的目標」與「視窗的下限」分開寫一定會漂移(那就是上一輪的 bug)。
 * 這裡保留 re-export,呼叫端不必改 import 路徑(PILL_SIZE 是 1.00× 的相容常數;
 * 實際使用的尺寸一律走 pillSizeOf(設定的倍率))。
 */
export { PILL_SIZE, LENS_SIZE }

export interface UseMorphParams {
  /** opts.morph：這次寫入緊接著會有一段尺寸動畫，main 不要先一步把視窗跳到新形態的尺寸 */
  patchOverlay: (patch: Partial<AppSettings['overlay']>, opts?: { morph?: boolean }) => Promise<void>
}

export interface UseMorphResult {
  /** 以彈簧把視窗從目前尺寸 morph 到 (toW,toH);isOpening 決定阻尼(open 有彈/close 無彈)。
   *  settleSize = 收斂時寫入設定的展開尺寸(退出藥丸/貼鏡時要還原的大小);
   *  capsule = 目標形態是不是膠囊(藥丸),fromCapsule = 目前形態是不是膠囊 ——
   *  兩者用來驅動輪廓半徑的插值(見下方 --morph-p);
   *  pillScale = 藥丸倍率(只影響膠囊半徑的插值基準,未給時沿用上一次)。 */
  morphSize: (
    toW: number,
    toH: number,
    isOpening: boolean,
    settleSize: { w: number; h: number },
    capsule: boolean,
    fromCapsule: boolean,
    pillScale?: number
  ) => void
  enterCompact: (o: AppSettings['overlay']) => void
  exitCompact: () => void
  enterLens: (o: AppSettings['overlay']) => void
  exitLens: (o: AppSettings['overlay']) => void
  /** morph 彈簧仍在跑。呼叫端據此:停用折射(morph 途中材質重設會把底色打回白色,見 windows.ts createOverlayWindow 的實測註記)、
   *  套用輪廓半徑插值 class。 */
  morphing: boolean
}

interface Springs {
  w: SpringAnimator
  h: SpringAnimator
  /** 0 = 面板圓角(22px)、1 = 藥丸圓角(h/2 = 24px),由 CSS 的 .is-shape-morphing 插值。 */
  shape: SpringAnimator
}

/** px 彈簧的收斂門檻用 0.2px(0.001px 會拖長尾端);圓角程度用 0.002 */
function sizeCfg(isOpening: boolean): { stiffness: number; damping: number; precision: number } {
  return {
    ...(isOpening ? SPRING_PRESETS.open : SPRING_PRESETS.close),
    precision: 0.2
  }
}
function shapeCfg(isOpening: boolean): { stiffness: number; damping: number; precision: number } {
  return {
    ...(isOpening ? SPRING_PRESETS.open : SPRING_PRESETS.close),
    precision: 0.002
  }
}

/**
 * 藥丸/貼鏡 morph:彈簧驅動視窗尺寸(開合分離阻尼)。
 *
 * 這一版把「每次 morph 都重建動畫器」改成**三個長壽命彈簧**(寬、高、圓角程度),
 * 改道一律走 setTarget() —— spring.ts 的 setTarget 會保留當前速度,所以連續點擊
 * 「收合成精簡列 / 展開」時是平滑改道,而不是速度歸零後重新起步(那是看得出來的頓點)。
 *
 * 尺寸用絕對像素(不是 0→1 的正規化進度):正規化進度在不同目標之間沒有共同座標,
 * 改道時速度就失去意義 —— 這正是舊版「stop + new」的根因。
 * 每幀 overlaySetSizeLive(不落盤),三條彈簧都收斂時才以 overlaySetSize 定案(寫入設定)。
 * 另外每幀把輪廓插值寫進 CSS 變數(--morph-p / --pill-r),藥丸與展開共用同一條曲線。
 *
 * 注意:此 hook 必須在呼叫端的 early return 之前呼叫(hook 數一致性,React #310)。
 */
export function useMorph(params: UseMorphParams): UseMorphResult {
  const { patchOverlay } = params

  const springsRef = useRef<Springs | null>(null)
  /** 目前跑著的 morph 的識別物:換掉它就等於取消舊的 rAF 迴圈 */
  const runRef = useRef<object | null>(null)
  /** morph 定案後的「原始展開尺寸」;進入貼鏡/藥丸前的還原基準 */
  const settledSizeRef = useRef<{ w: number; h: number } | null>(null)
  const [morphing, setMorphing] = useState(false)
  /** 最後一次 morph 用的藥丸倍率:退出藥丸/貼鏡的路徑手上沒有 settings,靠它算膠囊半徑 */
  const pillScaleRef = useRef(1)

  /** 第一次 morph 才建立(初始值 = 當下的視窗尺寸與形態,不播入場動畫) */
  const ensureSprings = useCallback((fromCapsule: boolean): Springs => {
    if (!springsRef.current) {
      const w = window.innerWidth
      const h = window.innerHeight
      const s = fromCapsule ? 1 : 0
      springsRef.current = {
        w: new SpringAnimator(w, w, sizeCfg(false), () => {}),
        h: new SpringAnimator(h, h, sizeCfg(false), () => {}),
        shape: new SpringAnimator(s, s, shapeCfg(false), () => {})
      }
    }
    return springsRef.current
  }, [])

  /**
   * 輪廓插值:--morph-p(0 = 面板圓角、1 = 藥丸圓角)給 CSS 的 border-radius calc 用,
   * --pill-r 是藥丸的設計半徑(見 overlayShapes 的 pillRadiusOf)。
   *
   * 這裡刻意用**設計尺寸**而不是「目前視窗高度的一半」:morph 的目標一定是藥丸尺寸,
   * 但「藥丸 → 貼鏡」的目標視窗是 640×170 —— 用目前高度來算會得到一個大圓角,
   * 那是錯的。每個 morph 都從同一組數字開始,輪廓才有一致的基準。
   * 每個 morph 都從同一組數字開始,輪廓才有一致的基準。
   */
  const writeShapeVars = useCallback((p: number, pillScale: number): void => {
    const style = document.documentElement.style
    style.setProperty('--morph-p', String(p))
    // 藥丸圓角 = 高的一半(見 overlayShapes 的 pillRadiusOf),隨倍率變化;
    // 與面板半徑(22px)的差由 CSS 的 calc 插值吸收。
    style.setProperty('--pill-r', `${pillRadiusOf(pillScale)}px`)
  }, [])

  // 僅卸載時停掉迴圈與彈簧(不在這裡 setState:元件已在卸載中)
  useEffect(
    () => () => {
      runRef.current = null
      springsRef.current?.w.stop()
      springsRef.current?.h.stop()
      springsRef.current?.shape.stop()
    },
    []
  )

  const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const morphSize = useCallback(
    (
      toW: number,
      toH: number,
      isOpening: boolean,
      settleSize: { w: number; h: number },
      capsule: boolean,
      fromCapsule: boolean,
      pillScale?: number
    ): void => {
      const startW = window.innerWidth
      const startH = window.innerHeight
      const springs = ensureSprings(fromCapsule)
      const targetShape = capsule ? 1 : 0
      const scale = clampPillScale(pillScale ?? pillScaleRef.current)
      pillScaleRef.current = scale

      /**
       * 定案:morph 收斂時把結果寫回去。
       *
       * settleSize 是「展開尺寸」(退出藥丸/貼鏡時要還原的大小),不是目標尺寸 ——
       * 而視窗尺寸現在由 main 按形態決定(non-expanded 形態下 overlaySetSize 只會把
       * 視窗帶到該形態的設計尺寸),所以一次呼叫就夠了:
       * 在藥丸/貼鏡時它不會把視窗撐回展開大小,在展開時它就是使用者要的尺寸。
       * (先前這一擊會觸發 applyOverlayWindowSettings 把視窗撐回展開尺寸,是藥丸
       *  與貼鏡「一收合就彈回 720×260」的原因,探針實測:250ms 421×170 → 500ms 720×260)
       */
      const settle = (): void => {
        settledSizeRef.current = settleSize
        void window.api.overlaySetSize(settleSize.w, settleSize.h)
        writeShapeVars(targetShape, scale)
      }

      // 目標就是目前尺寸與形態:直接定案,不播動畫(定案的順序同 settle 的說明)
      if (startW === toW && startH === toH && Math.abs(springs.shape.value - targetShape) < 0.01) {
        // 這裡是「不需要動畫的早退」,而它有兩件必須一起做的事 —— 不然它會留下
        // 一個**沒有回程**的狀態:
        //   - 把上一圈的 tick 停掉:那一圈的 run 還在 rAF 上,會繼續寫
        //     overlaySetSizeLive,和這裡的 settle 互相打架(尺寸抽一下)。
        //   - setMorphing(false):沒有任何一圈會再負責把它設回去,留在 true 的話
        //     浮層會一直以為自己在做 morph(三個表面的 is-shape-morphing、
        //     玻璃折射的抑制條件都讀它)。
        runRef.current = null
        springs.w.stop()
        springs.h.stop()
        springs.shape.stop()
        settle()
        setMorphing(false)
        return
      }

      if (prefersReducedMotion) {
        // reduced-motion:跳過動畫直接定案(與不需要動畫的早退同一條路)
        runRef.current = null
        springs.w.stop(); springs.h.stop(); springs.shape.stop()
        settle()
        setMorphing(false)
        return
      }
      settledSizeRef.current = null
      springs.w.setTarget(toW, sizeCfg(isOpening))
      springs.h.setTarget(toH, sizeCfg(isOpening))
      springs.shape.setTarget(targetShape, shapeCfg(isOpening))

      const run = {}
      runRef.current = run
      setMorphing(true)

      // 這一圈只負責「把彈簧的當前值寫出去」與「三個都收斂時定案」。
      // 積分由每個 SpringAnimator 自己的 rAF 負責(setTarget 會惰性啟動,
      // 收斂時自己停)—— 兩邊都 advance 的話等於每帧前進两格,
      // morph 會快一倍,而且尺寸與寫入的時序完全失控。
      const tick = (): void => {
        if (runRef.current !== run) return // 已被新的 morph 取代
        writeShapeVars(springs.shape.value, scale)
        void window.api.overlaySetSizeLive(Math.round(springs.w.value), Math.round(springs.h.value))
        if (springs.w.settled && springs.h.settled && springs.shape.settled) {
          runRef.current = null
          settle()
          setMorphing(false)
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    [ensureSprings, writeShapeVars, prefersReducedMotion]
  )

  const enterCompact = useCallback(
    (o: AppSettings['overlay']): void => {
      // 原始展開尺寸:從「最後定案的展開尺寸」取;直接從貼鏡進來時用 lensPrevSize,
      // 都沒有才用設定值(morph 途中 o.width/height 尚未定案,不可用)
      const expanded = pickExpandedForCompact(settledSizeRef.current, lensPrevSize.current, o)
      expandedSize.current = expanded
      // 藥丸要多大由設定的 pillScale 決定(0.8×–1.3×),不是常數 —— 見 overlayShapes.ts
      const pill = pillSizeOf(o.pillScale)
      void patchOverlay({ compact: true }, MORPH_PATCH)
      morphSize(pill.w, pill.h, false, expanded, true, false, o.pillScale)
    },
    [patchOverlay, morphSize]
  )

  const exitCompact = useCallback((): void => {
    const size = expandedSize.current ?? settledSizeRef.current ?? { w: 720, h: 260 }
    void patchOverlay({ compact: false }, MORPH_PATCH)
    morphSize(size.w, size.h, true, size, false, true)
  }, [patchOverlay, morphSize])

  const enterLens = useCallback(
    (o: AppSettings['overlay']): void => {
      const expanded = pickExpandedForLens(settledSizeRef.current, expandedSize.current, o)
      lensPrevSize.current = expanded
      void patchOverlay({ lensMode: true, compact: false }, MORPH_PATCH)
      morphSize(LENS_SIZE.w, LENS_SIZE.h, false, expanded, false, o.compact, o.pillScale)
      // 凝視錨點的自動停靠**不在這裡**:它搬到呼叫端(OverlayApp 的貼鏡鈕)——
      // 「磁吸」的兌現沒有變,但退回(未鎖定/螢幕已拔)必須對使用者說一句話,
      // 而提示是 UI 的事,尺寸動畫不該吞掉 IPC 的結果(第七輪,UX_FINDINGS 之七:
      // 這裡原本 `void` 丟棄結果,stale 退回是靜默的)。移動 = 磁吸,通報 = 提示列。
    },
    [patchOverlay, morphSize]
  )

  const exitLens = useCallback(
    (o: AppSettings['overlay']): void => {
      // 進貼鏡前本來就是藥丸 → 還原回藥丸而非強制展開(決策在 lib/morphPlan)
      const plan = planExitLens(lensPrevSize.current)
      if (plan.kind === 'pill') {
        const pill = pillSizeOf(pillScaleRef.current)
        void patchOverlay({ lensMode: false, compact: true }, MORPH_PATCH)
        // settleSize 是「之後展開要還原的尺寸」:必須是**使用者設定的展開尺寸**,
        // 不能硬編 720×260 —— 那會污染 settledSizeRef,「啟動即貼鏡 → 退成藥丸 →
        // 展開」這條序列會展開成預設尺寸(expandedSize 只在 enterCompact 賦值,
        // 這條路徑沒走過)。與 enterCompact 同一個 pickExpanded 來源。
        const expanded = pickExpandedForCompact(settledSizeRef.current, lensPrevSize.current, o)
        morphSize(pill.w, pill.h, true, expanded, true, false)
        return
      }
      const size = plan.size
      void patchOverlay({ lensMode: false }, MORPH_PATCH)
      morphSize(size.w, size.h, true, size, false, false)
    },
    [patchOverlay, morphSize],
  )

  return { morphSize, enterCompact, exitCompact, enterLens, exitLens, morphing }
}
