import { useCallback, useEffect, useRef, useState } from 'react'
import { blankHeadingLines } from '../lib/teleprompter/chapterText'
import type { AppSettings } from '@shared/types'
import { buildChunks, followScrollTarget, normalizeForMatch, type FollowChunk } from '../lib/follow'
import { AudioSegmenter } from '../lib/audio/segmenter'
import { WhisperClient, type WhisperModelKey } from '../lib/audio/whisperClient'
import { createModelProgressTracker } from '../lib/audio/modelProgress'
import { cloudFollowConfigError, createCloudTranscriber, type SegmentTranscriber } from '../lib/audio/followTranscriber'
import { debugLog } from '../lib/debug'
import { canStartFollow, carryFollowPos, clampFollowOffset, evaluateFollowTranscript, nextToggleAction } from '../lib/followSession'
import { FOLLOW_MIN_SILENCE_MS, transcribeFailureMessage } from '../lib/followNotice'
import type { TeleprompterControls } from './useTeleprompterEngine'

export type FollowStatus = 'idle' | 'loading' | 'listening' | 'error'

export interface UseFollowModeParams {
  settings: AppSettings | null
  /** 引擎控制存 ref:startFollow 時暫停自動捲動(controls 在呼叫端較晚宣告,延後到執行期存取) */
  controlsRef: React.MutableRefObject<TeleprompterControls | null>
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** 我方開口(≥2 字或填充詞)→ 即時收掉「該你說話了」提示 */
}

export interface UseFollowModeResult {
  followStatus: FollowStatus
  /** 一次性 effect(自動播放)讀最新狀態用,避免閉包捕獲 stale 值 */
  followStatusRef: React.MutableRefObject<FollowStatus>
  followMsg: string
  /** 模型載入的合併進度(0–99,不倒退);非載入中為 null */
  followLoadPct: number | null
  lastHeard: string
  activeChunk: number
  followProgress: number
  /** 跟讀中高亮的 chunk 清單;非跟讀時為 null(scroll surface 退回純文字) */
  followChunks: FollowChunk[] | null
  /** 即時輸入音量(0~1),藥丸音柱 rAF 直寫用 */
  followLevelRef: React.MutableRefObject<number>
  chunkElsRef: React.MutableRefObject<Map<number, HTMLSpanElement>>
  startFollow: () => Promise<void>
  stopFollow: () => void
  toggleFollow: () => void
  /** 跟隨中滾輪微調:調整偏移而非直接捲動,下次自動對位仍尊重使用者的視線位置 */
  adjustFollowOffset: (deltaY: number) => void
  /** content effect:重建跟讀索引(維持原 effect 順序與其餘副作用) */
  rebuildIndex: (content: string, opts?: { carry?: boolean }) => void
  clearActiveChunk: () => void
  /** 換稿(onOverlayLoadScript):高亮與進度一起歸零 */
  resetProgress: () => void
}

/**
 * 語音跟讀(scroll 模式限定):Whisper 本地轉錄 + chunk 對位,唸到哪、捲到哪。
 * 自 OverlayApp 抽出;effect 順序敏感的部分(rebuildIndex/resetProgress)由呼叫端
 * 在原 effect 內以函數呼叫,行為不變。
 */
export function useFollowMode(params: UseFollowModeParams): UseFollowModeResult {
  const { settings, controlsRef, scrollRef } = params

  const [followStatus, setFollowStatus] = useState<FollowStatus>('idle')
  // 給一次性 effect(onOverlayLoadScript 自動播放)讀最新值用,避免閉包捕獲 stale 'idle'
  const followStatusRef = useRef<FollowStatus>('idle')
  followStatusRef.current = followStatus
  const [followMsg, setFollowMsg] = useState('')
  const [followLoadPct, setFollowLoadPct] = useState<number | null>(null)
  const [lastHeard, setLastHeard] = useState('')
  const [activeChunk, setActiveChunk] = useState(-1)
  const [followProgress, setFollowProgress] = useState(0)
  /**
   * 目前的 chunk 清單。
   *
   * 為什麼要在 state 而不能只放在 followRef:對位用的索引(readFollowTranscript 裡的
   * chunkAtPosition)是同步從 ref 讀的,而**畫面**上的 highlight 清單是 render 時讀的。
   * 換稿時 rebuildIndex 只換 ref 的話不會觸發 re-render,那一格畫面就必須等一個
   * 「無關的」state 變動才會追上 —— 而換稿當下的第一句話已經先到了:
   * chunkElsRef 裡還掛著**上一份稿**的 span,索引卻是新稿算出來的,
   * 於是捲到錯誤的位置、highlight 落在錯的字上(下一次對位才自己修正)。
   */
  const [chunks, setChunks] = useState<FollowChunk[]>([])

  const whisperRef = useRef<WhisperClient | null>(null)
  const segmenterRef = useRef<AudioSegmenter | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const followRef = useRef<{ chunks: FollowChunk[]; norm: string; pos: number }>({
    chunks: [],
    norm: '',
    pos: 0
  })
  const chunkElsRef = useRef<Map<number, HTMLSpanElement>>(new Map())
  // 跟隨模式的手動滾輪偏移:使用者滾動後,自動對位仍以此偏移為基準(不回彈)
  const followOffsetRef = useRef(0)
  const followLevelRef = useRef(0)
  /** 取消模型載入或麥克風授權中的啟動;晚到的 getUserMedia 必須立即停軌 */
  const startAttemptRef = useRef(0)
  /** 目前狀態條上的訊息是不是「轉錄失敗」(成功一段就清掉,但不誤清其他訊息) */
  const transcribeErrorShownRef = useRef(false)

  // 除錯事件流:跟讀狀態轉換(idle → loading → listening / error)是追「跟讀為什麼沒動」
  // 的第一手線索,而它偏偏最難人工重現(要麥克風 + 下載模型 + 開口唸稿)。
  const lastFollowStatusRef = useRef<FollowStatus>('idle')
  useEffect(() => {
    if (lastFollowStatusRef.current === followStatus) return
    debugLog('follow', `狀態 ${lastFollowStatusRef.current} → ${followStatus}`, {
      msg: followMsg,
      lastHeard: lastHeard.slice(0, 40)
    })
    lastFollowStatusRef.current = followStatus
  }, [followStatus, followMsg, lastHeard])

  useEffect(() => {
    return () => {
      startAttemptRef.current += 1
      // 視窗關閉時清理音訊
      segmenterRef.current?.stop(false)
      segmenterRef.current = null
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      whisperRef.current?.dispose()
      whisperRef.current = null
    }
  }, [])

  const clearActiveChunk = useCallback((): void => {
    setActiveChunk(-1)
  }, [])

  const resetProgress = useCallback((): void => {
    setActiveChunk(-1)
    setFollowProgress(0)
  }, [])

  const rebuildIndex = useCallback((text: string, opts?: { carry?: boolean }): void => {
    const next = buildChunks(text)
    const norm = normalizeForMatch(blankHeadingLines(text))
    const prev = followRef.current
    // 同稿改版(OverlaySync):對位游標接手,不歸零(carryFollowPos 的說明)
    const pos = opts?.carry && prev ? carryFollowPos(prev.norm, prev.pos, norm) : 0
    followRef.current = { chunks: next, norm, pos }
    // ref 給對位演算法(同步讀),state 給畫面(re-render 才會換掉 highlight 清單)
    setChunks(next)
  }, [])

  const scrollToChunk = useCallback((idx: number): void => {
    const el = scrollRef.current
    const target = chunkElsRef.current.get(idx)
    if (!el || !target) return
    // 落點與進度必須一起算:見 lib/follow.ts 的 followScrollTarget
    // (進度取自落點而不是 el.scrollTop —— 平滑捲動是動畫,讀 scrollTop 拿到的是舊位置,
    //  那會讓進度條永遠慢一次對位,而且永遠到不了 100%)。
    const { top, progress } = followScrollTarget({
      chunkTop: target.offsetTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      offset: followOffsetRef.current
    })
    el.scrollTo({ top, behavior: 'smooth' })
    setFollowProgress(progress)
  }, [scrollRef])

  const handleFollowTranscript = useCallback(
    (text: string): void => {
      const f = followRef.current
      // 兩段式 + 單調前進(見 lib/follow.ts locateSpeech;判斷本體在 lib/followSession 以便單元測試)
      const hit = evaluateFollowTranscript(f, text)
      if (hit) {
        f.pos = hit.pos
        const idx = hit.chunkIndex
        setActiveChunk(idx)
        scrollToChunk(idx)
        setLastHeard(text.slice(0, 60))
        debugLog('follow', `對位 chunk ${idx}`, { heard: text.slice(0, 40), pos: f.pos, kind: hit.kind })
      }
    },
    [scrollToChunk]
  )

  // 跟隨中滾輪微調:調整偏移而非直接捲動,下次自動對位仍尊重使用者的視線位置
  const adjustFollowOffset = useCallback(
    (deltaY: number): void => {
      if (followStatus !== 'listening') return
      followOffsetRef.current = clampFollowOffset(followOffsetRef.current, deltaY)
    },
    [followStatus]
  )

  const startFollow = useCallback(async (): Promise<void> => {
    if (!settings || !canStartFollow(followStatusRef.current)) return
    const attempt = ++startAttemptRef.current
    const isCurrentAttempt = (): boolean => attempt === startAttemptRef.current
    // 跟讀時暫停自動捲動,讓位給語音對齊
    controlsRef.current?.pause()
    followOffsetRef.current = 0
    setFollowMsg('')
    followStatusRef.current = 'loading'
    setFollowStatus('loading')
    let stream: MediaStream | null = null
    let segmenter: AudioSegmenter | null = null
    try {
      // 先探測麥克風再碰模型:沒有麥克風/權限被拒的人不該先等模型下載(旅程體驗 A2)。
      // 探測的 stream 立刻放掉;錯誤走下面既有的 catch。
      // 雲端引擎但設定沒填齊:連麥克風都不用碰,直接說要去哪裡補(不然會變成
      // 每一段都上傳失敗、狀態條輪流跳錯)。
      const cloudConfigError = cloudFollowConfigError(settings.stt)
      if (cloudConfigError) throw new Error(cloudConfigError)
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach((t) => t.stop())
      if (!isCurrentAttempt()) return
      let client: SegmentTranscriber
      if (settings.stt.engine === 'cloud') {
        // 選了雲端就真的走雲端:不下載本地模型(第十一輪前一律走本地 Whisper)
        client = createCloudTranscriber(settings.stt, (args) => window.api.cloudTranscribe(args))
      } else {
        if (!whisperRef.current) whisperRef.current = new WhisperClient()
        const whisper = whisperRef.current
        // 多檔下載的進度合併成單一、不倒退的百分比(lib/audio/modelProgress)
        const tracker = createModelProgressTracker()
        setFollowLoadPct(null)
        whisper.onProgress = (p) => {
          const pct = tracker.push(p)
          if (isCurrentAttempt() && pct !== null) {
            setFollowLoadPct(pct)
            setFollowMsg(`載入語音模型 ${pct}%`)
          }
        }
        whisper.onStatus = (m) => {
          if (isCurrentAttempt()) setFollowMsg(m)
        }
        await whisper.load((settings.stt.localModel ?? 'base') as WhisperModelKey)
        if (!isCurrentAttempt()) return
        client = { needsModel: true, transcribe: (audio, lang) => whisper.transcribe(audio, lang) }
      }
      const failureCtx = settings.stt.engine === 'cloud' ? ({ provider: 'cloud-api' } as const) : undefined

      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      if (!isCurrentAttempt()) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      segmenter = new AudioSegmenter({
        // sr 不需要:transcribe 只需要 PCM 資料本身,取樣率由 whisperClient 從
// audio 的長度推回。帶著它只是把一個用不到的參數帶進閉包。
        onSegment: (audio) => {
          void client
            .transcribe(audio, settings.stt.language)
            .then((text) => {
              if (!isCurrentAttempt()) return
              if (transcribeErrorShownRef.current) {
                transcribeErrorShownRef.current = false
                setFollowMsg('')
              }
              handleFollowTranscript(text)
            })
            .catch((err: unknown) => {
              // 不再吞錯:顯示在跟讀狀態條與島模式藥丸(overlay 視窗沒有 ToastHost,
              // 狀態條就是這裡「現有的」使用者可見提示機制)。單段失敗不中止跟讀。
              if (!isCurrentAttempt()) return
              const msg = transcribeFailureMessage(err, failureCtx)
              transcribeErrorShownRef.current = true
              setFollowMsg(msg)
              debugLog('follow', '轉錄失敗', { error: msg })
            })
        },
        onLevel: (r) => {
          followLevelRef.current = r
        },
        threshold: 0.01,
        minSilenceMs: FOLLOW_MIN_SILENCE_MS
      })
      segmenterRef.current = segmenter
      await segmenter.start(stream)
      if (!isCurrentAttempt()) {
        segmenter.stop(false)
        stream.getTracks().forEach((t) => t.stop())
        if (segmenterRef.current === segmenter) segmenterRef.current = null
        if (streamRef.current === stream) streamRef.current = null
        return
      }
      followStatusRef.current = 'listening'
      setFollowStatus('listening')
      transcribeErrorShownRef.current = false
      setFollowMsg('')
    } catch (err) {
      segmenter?.stop(false)
      stream?.getTracks().forEach((t) => t.stop())
      if (!isCurrentAttempt()) return
      segmenterRef.current = null
      streamRef.current = null
      followStatusRef.current = 'error'
      setFollowStatus('error')
      setFollowMsg(err instanceof Error ? err.message : String(err))
    }
  }, [settings, handleFollowTranscript, controlsRef])

  const stopFollow = useCallback((): void => {
    startAttemptRef.current += 1
    const wasLoading = followStatusRef.current === 'loading'
    segmenterRef.current?.stop()
    segmenterRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    // 使用者在模型下載/初始化中取消時中止 worker,避免背景繼續下載大型模型。
    if (wasLoading) {
      whisperRef.current?.dispose()
      whisperRef.current = null
    }
    followOffsetRef.current = 0
    followStatusRef.current = 'idle'
    setFollowStatus('idle')
    setFollowMsg('')
    setActiveChunk(-1)
  }, [])

  const toggleFollow = useCallback((): void => {
    if (nextToggleAction(followStatus) === 'start') {
      void startFollow()
    } else {
      stopFollow()
    }
  }, [followStatus, startFollow, stopFollow])

  return {
    followStatus,
    followStatusRef,
    followMsg,
    followLoadPct,
    lastHeard,
    activeChunk,
    followProgress,
    followChunks: followStatus === 'listening' ? chunks : null,
    followLevelRef,
    chunkElsRef,
    startFollow,
    stopFollow,
    toggleFollow,
    adjustFollowOffset,
    rebuildIndex,
    clearActiveChunk,
    resetProgress
  }
}
