import { formatPace, WORD_UNITS } from '@shared/speechUnits'
import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Camera,
  CameraOff,
  Check,
  ChevronRight,
  Download,
  Eye,
  Loader2,
  Mic,
  Ruler,
  Square,
  Volume2
} from 'lucide-react'
import type { PersonalProfile } from '@shared/types'
import { useSettings } from '../lib/store'
import { describeError, type ErrorContext } from '../lib/describeError'
import { cn } from '../lib/utils'
import {
  CONFIDENCE_LABEL,
  plainConfidence,
  EYE_MOUTH_MM,
  OUTER_EYE_WIDTH_MM,
  crossCheckMulti,
  focalPxFromHfov,
  hfovFromTrack,
  median,
  type MultiCheck
} from '../lib/distanceCrossCheck'
import { StepBar } from '../components/calibration/StepBar'
import { ScreenSizeCard, type ScreenSummary } from '../components/calibration/ScreenSizeCard'
import { GazeAnchorCard, type GazeSummary } from '../components/calibration/GazeAnchorCard'
import { SummaryCard, type SummaryRow } from '../components/calibration/SummaryCard'
import { aggregateIpd, ipdMmFromIris, type IpdMeasurement } from '../lib/ipdMeasure'
import {
  CAMERA_FIRST_FRAME_TIMEOUT_MS,
  shouldShowNoFaceHint,
  DEFAULT_HFOV_DEG,
  MAX_IPD_MM,
  MAX_VIEWING_DISTANCE_CM,
  MIN_IPD_MM,
  MIN_VIEWING_DISTANCE_CM,
  MIN_STABLE_RATE_SEGMENTS,
  RATE_CV_UNSTABLE,
  clampFontSize,
  describeDistanceSource,
  clampIpdMm,
  clampViewingDistanceCm,
  countReadableChars,
  CALIBRATION_PASSAGES,
  type CalibrationPassageLang,
  estimateDistanceCm,
  fontSizeFromDistance,
  isCameraDeliveringFrames,
  isPlausibleRate,
  pooledCharsPerMin,
  trimmedReadingSecs,
  rateDispersion,
  visualAngleDeg
} from '../lib/calibration'
import { Ema, detectIris, getFaceLandmarker } from '../lib/faceLandmarker'
import { shouldRunDetection } from '../lib/detectionCadence'
import { FRONTAL_GATE } from '../lib/facePose'
import { PHRASE_BASELINE_CHARS_PER_MIN } from '../lib/promptPace'
import { PACE_STEP_CPM, scrollLayout, snapPace, speedFromPace } from '@shared/scrollPace'

/**
 * 沒量到語速時用的假設值(字/分)。
 *
 * 刻意**不**自己寫一個 240:它是「這個 App 假設一個人講話多快」的同一個數字,
 * 而那個假設在逐句/逐詞模式的推進基準也在用(見 lib/promptPace.ts 的檔頭,
 * 那裡把 120 WPM × 約 2 字/詞的推導寫下來了)。兩處各寫一份的話,
 * 調了一邊就會出現「校準調出來的速度」與「估時說的話」不一致 ——
 * 而使用者只會覺得這兩個數字其中一個在騙他。
 */
const DEFAULT_CHARS_PER_MIN = PHRASE_BASELINE_CHARS_PER_MIN

import { WhisperClient, WHISPER_MODELS, type WhisperModelKey } from '../lib/audio/whisperClient'
import { createModelProgressTracker } from '../lib/audio/modelProgress'
import { toast } from '../lib/toast'
import { reportError, reportEvent } from '../lib/reportError'
import { encodeWav } from '../lib/audio/wav'
import { registerAuditControl } from '../lib/auditBridge'
import { useEscape } from '../lib/useEscape'

/**
 * 取消一個「計時器持有在 ref 裡」的逾時。
 *
 * 為什麼是**模組層級**而不是元件內的一個函式或 useCallback:
 * `react-hooks/exhaustive-deps` 會把元件內宣告的函式視為「只有當它的整條
 * 呼叫鏈都是穩定的時候才算穩定」。原本 stopCamera 與 loop 都只呼叫彼此與
 * setState/ref,所以它們被判定穩定、不進依賴列;一旦它們開始呼叫一個**元件內**
 * 宣告的新函式,那條鏈就不再可證明穩定,於是 exhaustive-deps 會要求把
 * stopCamera / loop 放進 `[]` 的依賴列 —— 而那會讓相機在每次 render 都關掉。
 *
 * 把這個函式放在模組層級就不會進入那條鏈的「穩定性」計算,也不需要任何
 * 依賴(它只操作傳進來的 ref)。這不是為了躲 lint:那個 warning 一旦接受,
 * 真正的後果是相機被反覆關掉。
 */
function clearTimerRef(ref: { current: ReturnType<typeof setTimeout> | null }): void {
  if (ref.current !== null) {
    clearTimeout(ref.current)
    ref.current = null
  }
}

type Step = 0 | 1 | 2

export default function Calibration({ onDone }: { onDone: () => void }): JSX.Element {
  // 欄位選擇器(理由同其他頁):校準頁的 rAF 偵測迴圈與 store 廣播不該互相放大。
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const [step, setStep] = useState<Step>(0)

  /**
   * 稽核用:直接指定步驟。
   *
   * 為什麼不能只靠腳本點「下一步」:step 0 的前進按鈕要有相機或手動距離才會渲染,
   * step 1 的前進按鈕要等麥克風量出語速 —— 稽核環境兩者都沒有。
   * 上一輪的腳本用文字 regex 找不到就靜默 no-op,於是 step1/step2 兩張截圖
   * 與原始頁面 sha256 完全相同,而報告看起來「全清」。
   */
  useEffect(() => {
    const u1 = registerAuditControl('calibration.step', (arg) => {
      const v = Number(arg)
      if (v !== 0 && v !== 1 && v !== 2) return false
      setStep(v as Step)
      return true
    })
    const u2 = registerAuditControl('calibration.finalPhase', (arg) => {
      const v = Number(arg)
      if (v !== 0 && v !== 1 && v !== 2) return false
      setFinalPhase(v)
      return true
    })
    return () => { u1(); u2() }
  }, [])

  /**
   * 稽核用:強制進入 step 0 / step 1 裡「會改變版面」的狀態。
   *
   * `calibration.step` 只能換步驟,但步驟內的狀態從來沒被量過:
   *   - cameraError:沒有攝影機的使用者會看到的那行提示
   *   - modelProgress:首次使用時的下載進度條
   *   - rateResult:語速結果卡(含「數值少見,建議再測一次」分支)
   *
   * 這三個的觸發條件分別是 getUserMedia 失敗、Whisper 進度回呼、
   * 麥克風量測 —— headless 一個都走不到。沒量過的結果是:
   * 語速結果卡上那句「建議再測一次」從來沒有被任何規則掃到過。
   */
  useEffect(
    () =>
      registerAuditControl('calibration.branchState', (arg) => {
        const want = typeof arg === 'string' ? arg : 'camera-error'
        if (want === 'camera-error') {
          setCameraError('NotFoundError: Requested device not found')
          return true
        }
        if (want === 'model-progress') {
          setModelProgress(37)
          return true
        }
        if (want === 'rate-implausible') {
          setRateResult({ charsPerMin: 12, chars: 7, secs: 35 })
          return true
        }
        if (want === 'rate-plausible') {
          setRateResult({ charsPerMin: 268, chars: 224, secs: 50 })
          return true
        }
        return false
      }),
    []
  )

  // Step 1: IPD + 視距
  const [ipdMm, setIpdMm] = useState(63)
  /** 輸入中的草稿:null = 未在編輯(顯示已夾限的 ipdMm)。
   *  為什麼需要:原寫法 `Number(e.target.value) || 63` 會在清空的瞬間把欄位彈回 63,
   *  使用者永遠沒辦法「刪掉重打」;且 631 這種超出 min/max 的值會原樣進入距離估算
   *  (type=number 的 min/max 屬性擋不住鍵盤輸入)。輸入中不強迫值,blur 時才夾限提交。 */
  const [ipdDraft, setIpdDraft] = useState<string | null>(null)
  /** 相機估計的瞳距(虹膜尺度,多幀中位數)。與下面的「距離」是兩個不同的量 */
  const [ipdEstimate, setIpdEstimate] = useState<IpdMeasurement | null>(null)
  /** 目前 ipdMm 的來源;手填或相機估計。只有套用估計值後才是 measured */
  const [ipdSource, setIpdSource] = useState<'measured' | 'manual' | 'default'>('default')
  /** 給 rAF 迴圈讀的鏡像:手動覆蓋後,量測結果不得再自動蓋回去 */
  const ipdSourceRef = useRef<'measured' | 'manual' | 'default'>('default')
  const [ipdErrorMm, setIpdErrorMm] = useState<number | undefined>(undefined)
  const ipdSamplesRef = useRef<number[]>([])
  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [distanceCm, setDistanceCm] = useState<number | null>(null)
  /** 步驟 2(套用)內的子階段:0 螢幕尺寸 → 1 凝視錨點 → 2 摘要與套用 */
  const [finalPhase, setFinalPhase] = useState(0)
  const [screenSummary, setScreenSummary] = useState<ScreenSummary | null>(null)
  const [gazeSummary, setGazeSummary] = useState<GazeSummary | null>(null)
  /** 水平視角:相機 track 有明確 FOV 才用 'track',否則是假設值(單一來源,見 hfovFromTrack) */
  const hfovRef = useRef<number>(DEFAULT_HFOV_DEG)
  const [hfovSource, setHfovSource] = useState<'track' | 'assumed'>('assumed')
  const [crossCheck, setCrossCheck] = useState<MultiCheck | null>(null)
  const crossBufRef = useRef<{ ipd: number[]; outer: number[]; mouth: number[] }>({ ipd: [], outer: [], mouth: [] })
  const [stable, setStable] = useState(false)
  /** 頭歪掉被拒框(W3):只影響提示,不影響存下來的值。 */
  const [poseOffAxis, setPoseOffAxis] = useState(false)
  const [manualDistance, setManualDistance] = useState<number | null>(null)
  /**
   * 手動觀看距離的草稿:null = 未在編輯(顯示已夾限的 manualDistance)。
   *
   * 與 ipdDraft 同一套(理由見那裡):輸入中不強迫改值 —— 打「6」(想打成 60)
   * 的過程中若立刻夾限,欄位會在第二個字還沒打之前就被改成 25。
   * 但 IPD 那一輪漏了「值的合法性」這半:這欄原本直接把 `Number(...) || null`
   * 當成最終值,而它的下游是**要存進 profile 的** viewingDistanceCm / derivedFontSize /
   * derivedSpeed(見 clampViewingDistanceCm 的說明)。
   */
  const [manualDraft, setManualDraft] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef(0)
  /**
   * rAF 回圈本體。startCamera 是 useCallback([], ...)（它建立相機與計時器，
   * 每次重建會把正在跑的那一個換掉），所以它**不能**直接抓 loop —— 那會抓到
   * 第一個 render 的閉包並永遠用它。透過這個 ref 呼叫則兩個問題一起消失:
   * 依賴列真的是空的(exhaustive-deps 會如實說「少了 loop」)，
   * 而且不論當下是哪一次 render，跑的都是最新那個閉包。
   */
  const loopRef = useRef<(attempt: number) => void>(() => {})
  const emaRef = useRef(new Ema(0.12))
  const historyRef = useRef<number[]>([])
  /** 最近一格量到的瞳孔像素距離（px）。一次性校正要拿它當參考（W4）。 */
  const lastPixelIpdRef = useRef(0)
  /**
   * 每一次 startCamera 的世代編號。取消(或離頁)之後,晚到的 await 必須自己發現
   * 「我已經不是當前的這一代」—— 否則在 `await getFaceLandmarker()` 預熱期間按 Esc
   * 會留下一個永遠沒有 stream 的 rAF 迴圈(每秒 60 次 detectIris 掃一個空的 video),
   * 指示燈雖滅但 CPU 一路燒到離頁。與 Record/Practice 的 startAttemptRef 同一套。
   */
  const camAttemptRef = useRef(0)
  const confirmedDistanceRef = useRef<number | null>(null)

  // Step 2: 語速
  const [recording, setRecording] = useState(false)
  const [recSecs, setRecSecs] = useState(0)
  const [transcribing, setTranscribing] = useState(false)
  const [modelProgress, setModelProgress] = useState<number | null>(null)
  const readingAttemptRef = useRef(0)
  const [rateResult, setRateResult] = useState<{ charsPerMin: number; chars: number; secs: number } | null>(null)
  // 朗讀文語言:預設跟辨識語言;量到的值一律存「唸稿單位/分」(= 中文字/分),顯示依語言換成 wpm
  const [passageLang, setPassageLang] = useState<CalibrationPassageLang>('zh')
  const passageLangTouched = useRef(false)
  useEffect(() => {
    if (!passageLangTouched.current && settings?.stt.language?.startsWith('en')) setPassageLang('en')
  }, [settings?.stt.language])
  const paceText = (cpm: number): string => {
    const f = formatPace(cpm, passageLang)
    return `${f.value} ${f.unit}`
  }
  /**
   * 多段語速取樣（W6）。每一段朗讀是一筆樣本，`rateResult` 顯示的是它們的
   * 時間加權 pooled 值 —— 單一段取樣不代表個人速率。ref 是同一份資料
   * 「不必等重繪」的版本：stopReading 裡的 setState 之後讀 state 會是舊的。
   *
   * 樣本**只在這一輪校準內**累加，刻意不從 profile 帶回來：沒有「清除取樣」
   * 這種控制項的話，跨次帶回來的壞樣本（中途咳嗽、讀錯行）會永久留在平均
   * 裡，而使用者沒有任何辦法移除它。加那顆按鈕要同時登記進 effect-inventory
   * 並補上探針（見 W6 的說明），比這個好處貴。
   */
  const [rateSamples, setRateSamples] = useState<Array<{ chars: number; secs: number }>>([])
  const rateSamplesRef = useRef<Array<{ chars: number; secs: number }>>([])
  const [level, setLevel] = useState(0)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Float32Array[]>([])
  const recStartRef = useRef(0)
  const whisperRef = useRef<WhisperClient | null>(null)

  // Step 3: 套用
  const [fontSizeAdj, setFontSizeAdj] = useState(0)

  const modelKey = (settings?.stt.localModel ?? 'base') as WhisperModelKey

  useEffect(() => {
    return () => {
      readingAttemptRef.current += 1
      stopCamera()
      clearTimerRef(firstFrameTimerRef)
      stopAudioPipeline()
      // Whisper worker 帶著數百 MB 模型,離頁一併釋放(Cache API 快取仍在,重進免重新下載)
      whisperRef.current?.dispose()
      whisperRef.current = null
      // 臉部模型刻意**不**在離頁時釋放:試過 FaceLandmarker.close(),Windows 實測離頁後 renderer
      // private 一樣多(約 +100 MB,wasm 線性記憶體不會縮),只換來重進時多等約 1 秒(2026-10-20 stress-resources)。
    }
    // (這裡原本有一行 eslint-disable-next-line react-hooks/exhaustive-deps。
    //  有了 lint 之後才發現它是多餘的:這個 effect 只讀 refs,而 refs 不進依賴列。
    //  留著它會讓人以為這裡有什麼沒交代清楚的依賴問題。)
  }, [])

  // ---------- Step 1: 攝影機 ----------
  /**
   * 「開了相機卻永遠等不到第一格」的逾時計時器。
   *
   * 為什麼需要:**不是每一種失敗都會讓 `getUserMedia` 丟錯。
   * 「驅動被別的程式占住、USB hub 掉電、驅動卡住」這三種會**成功**拿到
   * stream,然後永遠送不出第一格影像。沒有逾時的話使用者的體驗是:
   *
   *   按「開啟攝影機偵測」→ 預覽全黑 + 燈亮著 + 按鈕寫「等待距離穩定…」→
   *   永遠是那一句。
   *
   * 那比直接報錯還糟:報錯至少會告訴他「換手動輸入」,而這個畫面只告訴他
   * 「再等一下」—— 而他等不到。
   *
   * 逾時長度(CAMERA_FIRST_FRAME_TIMEOUT_MS)與「什麼算真的有影」
   * (isCameraDeliveringFrames)都在 lib/calibration.ts,因為那兩件事是這個
   * 計時器最該被驗的行為,而它們得能在沒有相機的機器上被測。
   */
  const firstFrameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A3:有影無臉的提示(見 lib/calibration.ts CAMERA_NO_FACE_HINT_MS)
  const cameraOnAtRef = useRef(0)
  const lastFaceAtRef = useRef<number | null>(null)
  const [noFaceHint, setNoFaceHint] = useState(false)
  const startCamera = useCallback(async (): Promise<void> => {
    // 嘗試要有痕跡:「他按了但相機沒開起來」與「他從沒按過」在報告裡必須不同。
    reportEvent('calibration_started', { message: '眼距校準：開啟攝影機偵測', fields: { step: 'camera' } })
    clearTimerRef(firstFrameTimerRef)
    setCameraError(null)
    setPoseOffAxis(false)
    // 每一次開啟相機都重新問一次「這台機器到底有沒有姿態矩陣」——
    // 它與前一次失敗的可能原因不同(換了模型、換了 delegate)。
    poseUnavailableNotifiedRef.current = false
    historyRef.current = []
    emaRef.current = new Ema(0.12)
    setDistanceCm(null)
    setCrossCheck(null)
    crossBufRef.current = { ipd: [], outer: [], mouth: [] }
    setStable(false)
    const attempt = ++camAttemptRef.current
    const isCurrent = (): boolean => attempt === camAttemptRef.current
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: 'user' },
        audio: false
      })
      if (!isCurrent()) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      {
        const tr = stream.getVideoTracks()[0]
        const caps = (tr?.getCapabilities?.() ?? undefined) as Record<string, unknown> | undefined
        const h = hfovFromTrack(tr?.getSettings?.() as Record<string, unknown> | undefined, caps, DEFAULT_HFOV_DEG)
        hfovRef.current = h.hfovDeg
        setHfovSource(h.source)
      }
      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        await video.play()
      } else {
        throw new Error('攝影機預覽尚未就緒，請再試一次')
      }
      if (!isCurrent()) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      setCameraOn(true)
      cameraOnAtRef.current = performance.now()
      lastFaceAtRef.current = null
      setNoFaceHint(false)

      // 拿到 stream 不代表真的有影像會來。從這裡開始計時:逾時且還沒有
      // 任何一格,就當作「相機開得起來但不送影」—— 這是 getUserMedia 丟錯
      // 抓不到的那一類失敗。
      firstFrameTimerRef.current = setTimeout(() => {
        firstFrameTimerRef.current = null
        // 世代檢查:逾時期間使用者可能已經重按一次或離頁,那時這次的計時器
        // 不該再去拆掉別人剛建立的相機。
        if (!isCurrent()) return
        const v = videoRef.current
        if (v && isCameraDeliveringFrames(v)) return // 影來了,只是慢
        stopCamera()
        setCameraError('攝影機開啟了，但完全沒有畫面。可能被其他程式占用。')
        // 這一類失敗抓不到 Error 物件(getUserMedia 是成功的,只是不送影),
        // 所以不套錯誤碼。碼表的分類是「我們知道這是哪一種失敗」,而這裡只
        // 知道「沒有畫面」—— 塞進相機族的任一個都是把猜測寫成權威。
        // step/reason 進 fields、人話進 message(純文字報告只印 message)。
        reportEvent('calibration_failed', {
          message: '眼距校準失敗：攝影機開啟了，但完全沒有畫面',
          fields: { step: 'camera', reason: 'no-frame' }
        })
      }, CAMERA_FIRST_FRAME_TIMEOUT_MS)

      await getFaceLandmarker() // 預熱模型
      // 預熱是最久的一段 await:使用者很可能就在這裡按 Esc 或直接切到下一步
      if (!isCurrent()) return
      loopRef.current(attempt)
    } catch (err) {
      clearTimerRef(firstFrameTimerRef)
      if (!isCurrent()) {
        streamRef.current?.getTracks().forEach((t) => t.stop())
        streamRef.current = null
        if (videoRef.current) videoRef.current.srcObject = null
        return
      }
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
      setCameraOn(false)
      // 裝置要講清楚:相機被拒與麥克風被拒在 Windows 上是**兩個不同的開關**
      // (設定 → 隱私權與安全性 → 相機 / 麥克風),少了 device 就會被歸到
      // E_MIC_* 那一族,把使用者帶去改麥克風權限 —— 而他要改的是相機。
      setCameraError(describeError(err, { device: 'camera' }))
      // quiet:inline 的 cameraError 已經在同一個畫面上,不加第二個 toast —
      // 但事件必須寫,否則相機失敗在診斷報告裡是隱形的(本輪修的就是這個)。
      reportError('眼距校準失敗', err, {
        event: 'calibration_failed',
        device: 'camera',
        fields: { step: 'camera' },
        quiet: true
      })
    }
    // 依賴列真的是空的:這個回呼只讀 refs(含 loopRef,見它的說明)與穩定的
    // setState。它以前直接呼叫 loop(),於是 lint 對它報 missing dependency 'loop'
    // —— 那個回報**是對的**(抓到的是第一個 render 的閉包)。改用 loopRef 才是修因。
  }, [])

  const stopCamera = (preserveMeasurement = false): void => {
    camAttemptRef.current += 1 // 讓所有在飛的 await 與 rAF 迴圈自我作廢
    clearTimerRef(firstFrameTimerRef) // 否則逾時會在相機已經關掉後才炸,然後報一個已經過時的錯
    cancelAnimationFrame(rafRef.current)
    if (videoRef.current) videoRef.current.srcObject = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (!preserveMeasurement) {
      historyRef.current = []
      emaRef.current = new Ema(0.12)
      setDistanceCm(null)
      setStable(false)
    }
    setCameraOn(false)
  }

  /**
   * 步驟切換的唯一入口。
   *
   * 為什麼不是各自 setStep:離開步驟 0 時必須關掉相機。原本兩顆「下一步」按鈕
   * (相機距離確認、手動距離繼續)都只呼叫 setStep(1),於是相機、rAF 迴圈與
   * 攝影機指示燈會一路亮到步驟 2 結束或離頁 —— 沒有人在步驟 1/2 看得到它,
   * 使用者只知道「鏡頭燈一直亮著」。
   */
  const cancelReading = (): void => {
    readingAttemptRef.current += 1
    stopAudioPipeline()
    void whisperRef.current?.dispose()
    whisperRef.current = null
    chunksRef.current = []
    setRecording(false)
    setTranscribing(false)
    setModelProgress(null)
  }

  const goToStep = (next: Step, confirmedDistanceOverride?: number | null): void => {
    if (step === 0 && next !== 0) {
      // 離開步驟 0 的那一顆鈕自己決定「剛剛確認的是哪個距離」。
      //
      // 為什麼要傳進來而不是在這裡推導:原本寫的是 `manualDistance ?? (stable ? distanceCm : null)`,
      // 於是只要使用者**先打過**手動值再去用相機,相機那顆「距離 60 cm，確認」
      // 按下去存進 profile 的其實是**手動的那個數字** —— 一顆按鈕確認了它沒有
      // 寫在上面的東西。按鈕的文字是承諾,值就不該由另一條路徑決定。
      confirmedDistanceRef.current =
        confirmedDistanceOverride !== undefined
          ? confirmedDistanceOverride
          : manualDistance ?? (stable ? distanceCm : null)
      if (camAttemptRef.current > 0) stopCamera(true)
    }
    if (step === 1 && next !== 1) cancelReading()
    if (next === 2) setFinalPhase(0)
    setStep(next)
  }

  /**
   * Esc 的行為必須跟著「這個步驟看得到什麼」:
   *   步驟 0 有相機 → 關相機(佔用裝置 + 亮燈的狀態要有鍵盤退出路徑)
   *   步驟 1 有錄音 → 停止朗讀(不然麥克風與指示燈留著)
   *   步驟 2 沒有佔用裝置 → 不攔 Esc
   * 原本寫成 `if (cameraOn) stopCamera(); else if (recording) stopReading()`,
   * 而相機在進入步驟 1 後仍是開的,所以在錄音中按 Esc 會去關一個「這一頁根本
   * 看不到的」相機,錄音照跑、畫面毫無變化 —— 使用者只會覺得 Esc 壞了。
   */
  useEscape(() => {
    if (step === 0) {
      if (cameraOn) stopCamera()
    } else if (step === 1 && recording) {
      void stopReading()
    }
  }, step === 0 ? cameraOn : step === 1 && recording)

  // 每秒檢查一次「有影無臉」:rAF 迴圈在沒臉時不會更新任何 state,所以要獨立的計時
  useEffect(() => {
    if (!cameraOn) {
      setNoFaceHint(false)
      return
    }
    const t = setInterval(() => {
      const now = performance.now()
      setNoFaceHint(
        shouldShowNoFaceHint({
          cameraOn: true,
          msSinceCameraOn: now - cameraOnAtRef.current,
          msSinceLastFace: lastFaceAtRef.current === null ? null : now - lastFaceAtRef.current
        })
      )
    }, 1000)
    return () => clearInterval(t)
  }, [cameraOn])

  const loop = (attempt: number): void => {
    let lastUiUpdate = 0
    let lastDetectAt: number | null = null
    const tick = (): void => {
      if (attempt !== camAttemptRef.current) return
      rafRef.current = requestAnimationFrame(tick)
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas) return
      // 第一格真的到了 → 逾時沒有存在的理由了,收回它。
      // 放在這裡而不是「play() 之後」:play() 回傳只代表開始請求播放,
      // readyState >= 2 才代表真的有影(frame 2 = 有當前影格)。
      if (firstFrameTimerRef.current !== null && isCameraDeliveringFrames(video)) {
        clearTimerRef(firstFrameTimerRef)
      }
      // 偵測上限 30 次/秒(= 攝影機速率);rAF 跟著螢幕更新率跑,高更新率螢幕上原本會重複偵測同一格(見 detectionCadence.ts)
      const tNow = performance.now()
      if (!shouldRunDetection(tNow, lastDetectAt)) return
      lastDetectAt = tNow
      const landmarkerReady = getFaceLandmarker()
      void landmarkerReady.then((lm) => {
        // 等待模型的期間相機可能已經關了(離頁/Esc):作廢,也不碰已釋放的模型
        if (attempt !== camAttemptRef.current) return
        const det = detectIris(lm, video)
        const ctx = canvas.getContext('2d')
        if (ctx) {
          // 只在尺寸真的變了才設 width/height:每次指定都會重配整塊畫布(即使值相同)
          const cw = det?.frameWidth ?? video.videoWidth
          const ch = det?.frameHeight ?? video.videoHeight
          if (canvas.width !== cw) canvas.width = cw
          if (canvas.height !== ch) canvas.height = ch
          ctx.clearRect(0, 0, canvas.width, canvas.height)
        }
        if (det) {
          lastFaceAtRef.current = performance.now()
          setNoFaceHint(false)
        }
        if (!det || !ctx) {
          if (!det) {
            historyRef.current = []
            setStable(false)
          }
          return
        }
        // 標記（顯示有鏡像：x 翻轉）
        const w = det.frameWidth
        ctx.fillStyle = '#8f8cfa'
        for (const p of [det.left, det.right]) {
          ctx.beginPath()
          ctx.arc(w - p.x, p.y, Math.max(4, w * 0.012), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.strokeStyle = '#2dd4a7'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(w - det.left.x, det.left.y)
        ctx.lineTo(w - det.right.x, det.right.y)
        ctx.stroke()

        // W3:頭歪掉的畫格視同**沒有量測**。
        //
        // 為什麼不是「乘上一個 cos 補償」:那個補償要跟 W4 的一次性校正相乘,
        // 而 W4 的參考對是在某個 yaw 下量的 —— 同一個誤差會被修兩次(見
        // lib/facePose.ts 檔頭)。拒框不需要知道使用者的真實距離,也不與 W4 衝突。
        //
        // 走的就是 !det 那條路:清掉穩定度歷史(不讓轉頭的畫格參與「距離穩定」
        // 的判定),而且**不餵** EMA。另外把上一個像素瞳距歸零 —— 否則轉頭時
        // 量到的那個偏短的値會被 W4 當成「已知距離下的參考」記下來。
        if (det.frontal === false) {
          historyRef.current = []
          lastPixelIpdRef.current = 0
          setStable(false)
          setPoseOffAxis(true)
          return
        }
        if (det.frontal === null) notePoseUnavailable()
        setPoseOffAxis(false)

        // 距離估計（EMA + 穩定度）
        // 記下這一格的瞳孔像素距離：一次性校正的參考對就是「一個已知距離
        // ↔ 當時的像素瞳距」（見 docs/plan-calibration-accuracy.md 的 W4）。
        lastPixelIpdRef.current = det.normalizedIpd * det.frameWidth
        {
          const b = crossBufRef.current
          b.ipd.push(lastPixelIpdRef.current)
          b.outer.push(det.outerEyePx)
          b.mouth.push(det.eyeMouthPx)
          for (const a of [b.ipd, b.outer, b.mouth]) if (a.length > 30) a.shift()
        }
        // 真正的瞳距樣本:像素瞳距 ÷ 虹膜直徑 × 11.7mm(只收正面畫格;滑動視窗 60 格)
        if (det.irisDiameterPx > 0) {
          const s = ipdMmFromIris({ pixelIpd: lastPixelIpdRef.current, irisDiameterPx: det.irisDiameterPx })
          const buf = ipdSamplesRef.current
          buf.push(s)
          if (buf.length > 60) buf.shift()
        }
        const d = estimateDistanceCm({
          normalizedIpd: det.normalizedIpd,
          frameWidthPx: det.frameWidth,
          ipdMm: ipdRef.current,
          hfovDeg: hfovRef.current,
          // 有校正就用校正（乘積吸收掉 f_x 與瞳距假設），沒有才走 65° 公式。
          scaleRef: scaleRefRef.current ?? undefined
        })
        const smoothed = emaRef.current.push(d)
        const now = performance.now()
        if (now - lastUiUpdate > 200) {
          lastUiUpdate = now
          setDistanceCm(smoothed)
          {
            const b = crossBufRef.current
            setCrossCheck(
              crossCheckMulti({
                focalPx: focalPxFromHfov(det.frameWidth, hfovRef.current),
                routes: [
                  { name: 'ipd', label: `瞳距 ${ipdRef.current.toFixed(0)}mm`, realMm: ipdRef.current, px: median(b.ipd) },
                  { name: 'outerEye', label: `外眼角寬 ${OUTER_EYE_WIDTH_MM}mm`, realMm: OUTER_EYE_WIDTH_MM, px: median(b.outer) },
                  { name: 'eyeMouth', label: `眼-嘴 ${EYE_MOUTH_MM}mm`, realMm: EYE_MOUTH_MM, px: median(b.mouth) }
                ]
              })
            )
          }
          const est = aggregateIpd(ipdSamplesRef.current)
          setIpdEstimate(est)
          // 單一來源:量測成功就直接寫入(除非使用者手動覆蓋過);不用再按「採用」
          if (est.status === 'ok' && est.ipdMm != null && ipdSourceRef.current !== 'manual') {
            ipdSourceRef.current = 'measured'
            setIpdMm(est.ipdMm)
            setIpdSource('measured')
            setIpdErrorMm(est.errorMm)
          }
          const hist = historyRef.current
          hist.push(smoothed)
          if (hist.length > 25) hist.shift()
          const stableNow =
            hist.length >= 20 && Math.max(...hist) - Math.min(...hist) < 3 && smoothed > 20 && smoothed < 130
          setStable(stableNow)
        }
      })
    }
    rafRef.current = requestAnimationFrame(tick)
  }
  // 每次 render 都把最新那個閉包放進去（與下方 ipdRef.current = ipdMm 同一套做法）。
  loopRef.current = loop

  const ipdRef = useRef(63)
  ipdRef.current = ipdMm

  /**
   * 「離開步驟 0」的兩顆按鈕各自把它**宣告的那個值**交給 goToStep。
   *
   * 為什麼不讓 goToStep 自己推導優先序:兩顆按鈕的文字是兩句不同的承諾
   * (「距離 60 cm，確認」/「用手動距離繼續」),而值不該由第三條規則決定 ——
   * 見 goToStep 的參數說明,那裡原本就是這個缺陷的所在。
   */

  /** 相機那顆「距離 N cm，確認」:以鏡頭量到的為準,所以先把手動值清掉。 */
  const confirmCameraDistance = (): void => {
    if (distanceCm === null) return
    // 不清掉的話,下面的 effectiveDistance 會讓剛剛確認的數字被先前打過的
    // 手動值蓋掉(按鈕寫 60cm,存進 profile 的卻是 90cm)。
    setManualDistance(null)
    setManualDraft(null)
    goToStep(1, distanceCm)
  }

  /** 夾限後提交草稿。回傳提交後的值(未在編輯時就是已提交的 manualDistance)。 */
  const commitManualDistance = (): number | null => {
    if (manualDraft == null) return manualDistance
    const next = clampViewingDistanceCm(Number(manualDraft))
    setManualDistance(next)
    setManualDraft(null)
    return next
  }

  /** 「用手動距離繼續」:先提交再前進,而且用**提交後**的值 —— 否則草稿還在飛時
   *  按下去,存進 profile 的是上一個值(畫面顯示 90、存下來的是 60)。 */
  const continueWithManualDistance = (): void => {
    const d = commitManualDistance()
    if (d === null) return
    // 這裡是唯一能產生一次性校正的地方：使用者宣告了一個**他量過的**距離，
    // 而相機同時正在量 —— 這一刻的像素瞳距才是校正的參考。
    captureScaleRef(d)
    goToStep(1, d)
  }

  /** 欄位現在代表的值(草稿優先)。繼續鈕的可用性看它,不看已提交值。 */
  const manualDistanceNow =
    manualDraft != null ? clampViewingDistanceCm(Number(manualDraft)) : manualDistance

  const effectiveDistance = manualDistance ?? (stable ? distanceCm : null)

  /**
   * 一次性鏡頭校正（W4，見 docs/plan-calibration-accuracy.md）。
   *
   * 為什麼參考對必須來自**外部已知距離**：相機自己算出來的距離不能當校正參考
   * —— 那是同一條公式的輸出，拿它校正等於咬自己的尾巴，65° 假設原封不動。
   * 所以參考對只在「使用者宣告了一個他量過的距離、而相機同時正在量」時成立。
   */
  const scaleRefCaptureRef = useRef<{ distanceCm: number; pixelIpd: number } | null>(null)

  /** 使用者宣告的距離 + 當下的像素瞳距（給畫面預覽用）。 */
  const pendingScaleRef =
    cameraOn && stable && manualDistanceNow != null && lastPixelIpdRef.current > 0
      ? { distanceCm: manualDistanceNow, pixelIpd: lastPixelIpdRef.current }
      : null

  const poseUnavailableNotifiedRef = useRef(false)

  /**
   * 「這台機器拿不到姿態矩陣」的回報,每次開相機**只送一次**。
   *
   * 為什麼一串事件比沉默好:沒有姿態矩陣時,把關**不會發生**(見 loop() 裡
   * det.frontal 的分支),而畫面上一切正常 —— 使用者不可能發現,回報時也說不出來。
   * 報告裡的這一筆是唯一能區分「這台機器沒把關」與「使用者從來沒把頭轉開」的東西,
   * 而兩者要採取的行動相反。每幀送一筆會把日誌洗掉,所以用一個一次的門閂。
   */
  // useCallback 且依賴列真的是空的:它只讀一個 ref 與模組常數。
  // 這**不是**為了消 warning 而加的:loop() 會引用它,而 loop() 是由第一個 render
  // 的 startCamera 閉包呼叫的 —— 一個每次 render 重建的函式被那個閉包抓到,
  // 就是這條 lint 規則在講的那件事(實測:不包起來時 exhaustive-deps 會對
  // startCamera 報 missing dependency 'loop')。
  const notePoseUnavailable = useCallback((): void => {
    if (poseUnavailableNotifiedRef.current) return
    poseUnavailableNotifiedRef.current = true
    reportEvent('camera_pose_unavailable', {
      message: '臉部模型沒有回傳姿態矩陣，校準期間的頭部姿態把關無法進行',
      // 門檻由常數組出來,不寫字面:報告裡那一行是唯一能回答「當時擋多嚴」的地方。
      fields: { gate: `yaw${FRONTAL_GATE.yawDeg}/pitch${FRONTAL_GATE.pitchDeg}` }
    })
  }, [])

  const captureScaleRef = (knownDistanceCm: number): void => {
    // 三個條件缺一不可：相機在跑（才有像素量測）、距離已穩定（否則記到的是
    // 晃動中的值）、而且當下真的量到了瞳距。缺任一個就**不記** —— 一個壞的
    // 參考對比 65° 假設更糟，因為它讓之後每一格都錯得一致。
    if (!cameraOn || !stable || lastPixelIpdRef.current <= 0) return
    scaleRefCaptureRef.current = { distanceCm: knownDistanceCm, pixelIpd: lastPixelIpdRef.current }
  }

  /** 上次校準留下的參考對（沒有一次性校正的舊 profile → null → 走 65° 假設）。 */
  const savedProfile = settings?.personal.profile
  const profileScaleRef: { distanceCm: number; pixelIpd: number } | null =
    savedProfile?.scaleRefDistanceCm != null && savedProfile.scaleRefPixelIpd != null
      ? { distanceCm: savedProfile.scaleRefDistanceCm, pixelIpd: savedProfile.scaleRefPixelIpd }
      : null

  /** 這一輪剛捕捉到的優先於上次留下的。 */
  const scaleRefRef = useRef<{ distanceCm: number; pixelIpd: number } | null>(null)
  scaleRefRef.current = scaleRefCaptureRef.current ?? profileScaleRef

  // ---------- Step 2: 語速 ----------
  const startAudioPipeline = async (attempt: number): Promise<void> => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true }
    })
    if (attempt !== readingAttemptRef.current) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    micStreamRef.current = stream
    const ctx = new AudioContext({ sampleRate: 16000 })
    audioCtxRef.current = ctx
    let processor: ScriptProcessorNode | null = null
    try {
      await ctx.resume()
      if (attempt !== readingAttemptRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        await ctx.close().catch(() => undefined)
        if (audioCtxRef.current === ctx) audioCtxRef.current = null
        if (micStreamRef.current === stream) micStreamRef.current = null
        return
      }
      const source = ctx.createMediaStreamSource(stream)
      processor = ctx.createScriptProcessor(4096, 1, 1)
      processor.onaudioprocess = (e) => {
        const buf = e.inputBuffer.getChannelData(0)
        chunksRef.current.push(buf.slice())
        let sum = 0
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 6))
      }
      source.connect(processor)
      processor.connect(ctx.destination)
      processorRef.current = processor
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop())
      processor?.disconnect()
      if (processorRef.current === processor) processorRef.current = null
      await ctx.close().catch(() => undefined)
      if (audioCtxRef.current === ctx) audioCtxRef.current = null
      if (micStreamRef.current === stream) micStreamRef.current = null
      throw err
    }
  }

  const stopAudioPipeline = (): void => {
    processorRef.current?.disconnect()
    void audioCtxRef.current?.close()
    processorRef.current = null
    audioCtxRef.current = null
    // 麥克風 track 也要收:「唸完了」之後指示燈持續亮著就是這漏的
    // (與 Record/Practice 的同族修法一致)
    micStreamRef.current?.getTracks().forEach((t) => t.stop())
    micStreamRef.current = null
    setLevel(0)
  }

  const startReading = async (): Promise<void> => {
    // 雲端引擎未設定就 fail-fast:原本要等使用者唸完整段、錄音結束後逐段失敗才知道
    // (與 Record/Practice 同一修法)
    if (settings?.stt.engine === 'cloud' && (!settings.stt.cloud.baseUrl || !settings.stt.cloud.model)) {
      toast.error('請先在設定頁填入雲端語音 API 的 Base URL 與模型')
      return
    }
    // 進場先置位:按鈕 disabled={transcribing} 由此關閉模型載入/麥克風的連點競態窗
    // (原本只在「本地模型需要載入」分支才置位,雲端/已載入路徑整段 await 期間可再按)
    const attempt = ++readingAttemptRef.current
    setTranscribing(true)
    reportEvent('calibration_started', { message: '語速量測：開始朗讀', fields: { step: 'reading' } })
    try {
      // 先探測麥克風,再碰模型:沒有麥克風/權限被拒的人原本要等 ~145MB 模型下載完才被告知
      // (旅程體驗 2026-10-18)。探測的 stream 立刻放掉,真正錄音在模型就緒後才開。
      // 失敗直接丟進下面的 catch,走 describeError 的麥克風文案。
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach((t) => t.stop())
      if (attempt !== readingAttemptRef.current) return
      if (!whisperRef.current) whisperRef.current = new WhisperClient()
      const client = whisperRef.current
      // 多檔下載合併成單一、不倒退的百分比(lib/audio/modelProgress)
      const tracker = createModelProgressTracker()
      client.onProgress = (p) => {
        const pct = tracker.push(p)
        if (attempt === readingAttemptRef.current && pct !== null) setModelProgress(pct)
      }
      if (settings?.stt.engine === 'local') {
        if (!client.isLoaded()) {
          setModelProgress(0)
          await client.load(modelKey)
        }
      }
      if (attempt !== readingAttemptRef.current) return
      chunksRef.current = []
      recStartRef.current = Date.now()
      setRecSecs(0)
      await startAudioPipeline(attempt)
      if (attempt === readingAttemptRef.current && micStreamRef.current) setRecording(true)
    } catch (err) {
      if (attempt === readingAttemptRef.current) {
        stopAudioPipeline()
        chunksRef.current = []
        setRecording(false)
        reportError('開始語速量測失敗', err, { event: 'calibration_failed', fields: { step: 'reading' } })
      }
    } finally {
      if (attempt === readingAttemptRef.current) setTranscribing(false)
    }
  }

  useEffect(() => {
    if (!recording) return
    const t = setInterval(() => setRecSecs((Date.now() - recStartRef.current) / 1000), 300)
    return () => clearInterval(t)
  }, [recording])

  const stopReading = async (): Promise<void> => {
    if (transcribing || !recording) return
    const attempt = readingAttemptRef.current
    stopAudioPipeline()
    setRecording(false)
    setTranscribing(true)
    try {
      const secs = (Date.now() - recStartRef.current) / 1000
      const total = chunksRef.current.reduce((a, b) => a + b.length, 0)
      if (secs < 5 || total === 0) throw new Error('朗讀時間太短，請至少唸 5 秒')
      // 分母用「有效朗讀秒數」(去掉開頭/結尾靜音),見 lib/calibration.ts trimmedReadingSecs
      const spokenSecs = trimmedReadingSecs(chunksRef.current, 16000, secs)
      const audio = new Float32Array(total)
      let off = 0
      for (const c of chunksRef.current) {
        audio.set(c, off)
        off += c.length
      }
      chunksRef.current = []

      let transcript = ''
      if (settings && settings.stt.engine === 'local') {
        transcript = await whisperRef.current!.transcribe(audio, passageLang === 'en' ? 'en' : settings.stt.language)
      } else if (settings) {
        const { baseUrl, apiKey, model } = settings.stt.cloud
        if (!baseUrl || !model) throw new Error('請先在設定頁設定雲端語音 API')
        const res = await window.api.cloudTranscribe({
          baseUrl,
          apiKey,
          model,
          audio: encodeWav(audio, 16000),
          language: passageLang === 'en' ? 'en' : settings.stt.language
        })
        if (!res.ok) throw new Error(res.error ?? '辨識失敗')
        transcript = res.text ?? ''
      }
      if (attempt !== readingAttemptRef.current) return
      const chars = countReadableChars(transcript)
      if (chars < 20) throw new Error(`只聽到 ${Math.round(chars)} 個字（單位），請確認麥克風與音量後再試一次`)
      // 多段取樣（W6）：每一段都是一筆樣本，顯示與存檔用**時間加權**的 pooled
      // 值 —— 單一段取樣不代表個人速率（見 CALIBRATION_ACCURACY_RESEARCH.md §9）。
      // 所以「再測一次」是**累加**樣本，而不是覆蓋上一次的結果。
      const samples = [...rateSamplesRef.current, { chars, secs: Math.max(1, Math.round(spokenSecs)) }]
      rateSamplesRef.current = samples
      setRateSamples(samples)
      setRateResult({
        charsPerMin: pooledCharsPerMin(samples),
        chars: samples.reduce((n, s) => n + s.chars, 0),
        secs: samples.reduce((n, s) => n + s.secs, 0)
      })
    } catch (err) {
      if (attempt === readingAttemptRef.current) {
        // 雲端引擎的失敗多半是連不上/金鑰;本地引擎的失敗多半是模型或音量,
        // 兩種要給的下一步完全不同。
        const ctx: ErrorContext | undefined =
          settings?.stt.engine === 'cloud' ? { provider: 'cloud-api' } : undefined
        // 「朗讀時間太短」是使用者自己按太早 —— 不是系統失敗。照 reportError
        // 檔頭的原則,使用者自己的失敗不該被記成錯誤(報告裡只該有他沒感覺
        // 到的那種失敗);它照舊只顯示提示、不寫事件。
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('朗讀時間太短')) toast.error(describeError(err, ctx))
        else reportError('語速量測轉錄失敗', err, { event: 'calibration_failed', fields: { step: 'transcribe' }, ...ctx })
      }
    } finally {
      if (attempt === readingAttemptRef.current) {
        setTranscribing(false)
        setModelProgress(null)
      }
    }
  }

  // ---------- Step 3: 套用 ----------
  const baseDistance = effectiveDistance ?? confirmedDistanceRef.current ?? distanceCm ?? 60
  const baseFontSize = clampFontSize(fontSizeFromDistance(baseDistance) + fontSizeAdj)
  /**
   * 這個字/分是**從哪裡來的**。
   *
   * 為什麼必須分開(這是這一輪在使用者旅程上找到的一句不誠實的話):
   * 使用者按「跳過語速量測」時,`cpm` 會退回一個**程式裡的假設值**,而不是他
   * 量到的任何東西 —— 但畫面無條件寫著「由 {cpm} 字/分 語速推導」,
   * 把我們自己的預設講成他的實測。而它不是唯讀的裝飾:同一個值會被
   * finish() 寫進 personal.profile.charsPerMin 並換算成 overlay.paceCpm,
   * 所以他沒有任何線索可以發現那個數字不是他的。
   */
  // 「上次校準的量到的值」與「上次也跳過量測、所以那也是假設值」必須分得開 ——
  // 分法就在 profile 裡:樣本秒數 > 0 才是真的量過(sampleSeconds 是那個
  // profile 自己記的取樣長度,見型別)。少了這一步,一個從來沒量過的使用者
  // 會在校準第二次時看到「沿用上次校準的 240 字/分」—— 那依然是我們的話。
  const profileCpm = settings?.personal.profile?.charsPerMin
  const profileWasMeasured = (settings?.personal.profile?.sampleSeconds ?? 0) > 0
  const cpmSource: 'measured' | 'previous' | 'assumed' = rateResult
    ? 'measured'
    : profileCpm && profileWasMeasured
      ? 'previous'
      : 'assumed'
  const cpm = rateResult?.charsPerMin ?? profileCpm ?? DEFAULT_CHARS_PER_MIN
  /**
   * 真正會被套用的語速 = 量到的值吸附到設定頁滑桿的格線。
   *
   * 為什麼不能直接寫 `clampPace(cpm)`:量到的 470 不是滑桿到得了的值
   * (min 60 / step 20 → 只有 60+20k)。存進 470 的話,Chrome 會把滑桿的
   * DOM value 吸附成 480,而讀數仍顯示 470 —— 拇指與數字不一致,按「←」
   * 還會讓讀數變大(實測,見 shared/scrollPace.ts 的 snapPace)。
   *
   * 量測值本身不變:`profile.charsPerMin` 記的仍是 470(那是他講出來的),
   * 只有**旋鈕**落在格線上。兩者不同時,下面預覽與「語速推導」那一段會把
   * 對齊後的數字講出來,而不是讓他以為存的是 470。
   */
  const appliedPace = snapPace(cpm)
  /**
   * 由語速推導的捲動速度(px/s):**依實際版面**算(視窗寬、字級、行高)。
   *
   * 舊式 `cpm ÷ 60 × 字級` 少了行高與每行字數,在真實版面上差約 13 倍
   * (實測:預設值 60 px/s 其實是 1553 字/分) —— 所以它連「螢幕上要推多快」
   * 都答錯了,而推導出來的數字會直接寫進設定。推導與文獻出處見 shared/scrollPace.ts。
   */
  const derivedLayout = scrollLayout({
    width: settings?.overlay.width ?? 720,
    fontSize: baseFontSize,
    lineHeight: settings?.overlay.lineHeight ?? 1.7
  })
  // 用「會被套用的值」推導速度,而不是用「量到的值」:預覽上的 px/s 與
  // 套用後的實際捲動速度必須是同一個數,否則這一屏就在展示一個不會發生的事
  const derivedSpeed = speedFromPace(appliedPace, derivedLayout)

  /**
   * 這一輪語速取樣的散布。
   *
   * pooled 值是時間加權平均,而**平均不告訴你它有多準**:兩段 260/280 與兩段
   * 120/430 的 pooled 都是 274,但第二種數字不是任何一次真實朗讀的描述。
   * 所以除了 pooled 值之外,這裡把它自己的可靠度也顯示出來(單段時是
   * 「無從判斷」而不是「很穩定」,見 lib/calibration.ts 的 rateDispersion)。
   */
  const rateSpread = rateDispersion(rateSamples)

  const finish = async (): Promise<void> => {
    if (!settings) return
    const profile: PersonalProfile = {
      calibratedAt: Date.now(),
      ipdMm,
      ipdSource,
      ...(ipdSource === 'measured' && ipdErrorMm != null ? { ipdErrorMm } : {}),
      viewingDistanceCm: Math.round(baseDistance),
      // 手動距離或一次性校正都已經把 FOV 假設换掉了（前者使用者自己講、後者由
      // 乘積吸收），只有兩者都沒有的情況才真的在用 65°。留著這個欄位的
      // 意義是讓設定頁能說清楚「這個距離是怎麼來的」。
      hfovDeg: manualDistance == null && scaleRefRef.current == null ? hfovRef.current : 0,
      // 一次性鏡頭校正：在已知距離量到的像素瞳距。沒有就不寫（選填欄位）。
      ...(scaleRefRef.current
        ? {
            scaleRefDistanceCm: scaleRefRef.current.distanceCm,
            scaleRefPixelIpd: scaleRefRef.current.pixelIpd
          }
        : {}),
      charsPerMin: cpm,
      sampleSeconds: rateResult?.secs ?? 0,
      sampleChars: rateResult?.chars ?? 0,
      // 多段樣本（W6）：pooled 值寫在 charsPerMin，各段原始數字留在這裡，
      // 讓下一次「再測一次」能把它們一起算進來（而不是只信最後一段）。
      rateSamples: rateSamples.length > 0 ? rateSamples : undefined,
      derivedFontSize: baseFontSize,
      derivedSpeed
    }
    try {
      await update({
        personal: { profile },
        // 寫進去的旋鈕是**語速**(字/分),不是 px/s —— 使用者的語速不該隨字級
        // 而變;px/s 是浮層依當下版面算出來的產物(見 shared/scrollPace.ts)。
        overlay: { fontSize: baseFontSize, paceCpm: appliedPace }
      })
    } catch (err) {
      // 寫入失敗(磁碟滿等)要有聲:留在原頁讓使用者重試,而不是靜默留在 step 2
      reportError('個人化設定儲存失敗', err, { event: 'calibration_failed', fields: { step: 'save' } })
      return
    }
    reportEvent('calibration_succeeded', { message: '校準完成，已套用個人化設定', fields: { step: 'apply' } })
    // 完成後回**總覽**(原先是設定頁頁首 —— 旅程終點是死路,剛配好的字級與
    // 「下一步去試」之間沒有任何線),並用帶數值的 toast 把價值時刻說出來。
    toast.success(`已套用個人化設定：字級 ${baseFontSize}px、語速 ${appliedPace} 字/分 —— 到「提詞講稿」開始試跑一次提詞。`)
    onDone()
  }

  const distTag = describeDistanceSource({ manual: manualDistance != null, hasScaleRef: scaleRefRef.current != null, ipdMm, ipdSource }).tag
  const summaryRows: SummaryRow[] = [
    {
      key: 'distance',
      label: '視距（臉到螢幕）',
      value: `${baseDistance.toFixed(0)} cm`,
      tag: manualDistance != null ? '手動' : effectiveDistance != null || confirmedDistanceRef.current != null ? '量測' : '預設',
      note: crossCheck && manualDistance == null ? plainConfidence(crossCheck) + `（來源：${distTag}）` : `來源：${distTag}`,
      onRedo: () => goToStep(0),
      redoLabel: '重新量測 / 手動修改'
    },
    {
      key: 'ipd',
      label: '瞳距（IPD）',
      value: `${ipdMm.toFixed(0)} mm`,
      tag: ipdSource === 'measured' ? '量測' : ipdSource === 'manual' ? '手動' : '預設',
      note: ipdSource === 'measured' ? `虹膜尺度估計${ipdErrorMm != null ? `，誤差約 ±${ipdErrorMm.toFixed(1)} mm` : ''}` : ipdSource === 'manual' ? '你手動輸入' : '成人平均值，尚未量測',
      onRedo: () => goToStep(0),
      redoLabel: '重新量測 / 手動修改'
    },
    {
      key: 'pace',
      label: '語速',
      value: paceText(appliedPace),
      tag: cpmSource === 'measured' ? '量測' : cpmSource === 'previous' ? '沿用' : '預設',
      note: cpmSource === 'assumed' ? '沒有量到語速，暫用程式預設值' : undefined,
      onRedo: () => goToStep(1)
    },
    {
      key: 'screen',
      label: '螢幕實體尺寸',
      value: screenSummary?.text ?? '讀取中…',
      tag: screenSummary?.tag ?? '預設',
      note: screenSummary && !screenSummary.ok ? '讀不到螢幕尺寸，視線偏角以 96 dpi 假設估算' : undefined,
      onRedo: () => setFinalPhase(0),
      redoLabel: '修改'
    },
    {
      key: 'gaze',
      label: '凝視錨點（貼鏡）',
      value: gazeSummary?.text ?? '讀取中…',
      tag: gazeSummary?.calibrated ? '手動' : '預設',
      note: gazeSummary?.calibrated ? '依你鎖定的浮層位置' : '尚未校正，可之後在設定補做',
      onRedo: () => setFinalPhase(1),
      redoLabel: gazeSummary?.calibrated ? '重新校正' : '去校正'
    }
  ]

  const steps = ['相機/臉部', '瞳距', '視距', '語速', '螢幕尺寸', '凝視錨點', '完成']
  const stepIndex =
    step === 0
      ? !cameraOn || distanceCm == null
        ? manualDistance != null || ipdSource === 'manual' ? 1 : 0
        : ipdSource === 'default'
          ? 1
          : 2
      : step === 1
        ? 3
        : 4 + finalPhase

  return (
    <div className="mx-auto max-w-2xl px-8 py-8">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">個人化校準</h1>
      <p className="mb-6 text-balance text-xs text-ink-400">
        幾個小測驗量出你的瞳距、觀看距離、語速與螢幕尺寸，自動產出最適合你的提詞字級與滾動速度。每一步都可以跳過，或改成手動填寫。
      </p>

      <StepBar labels={steps} current={stepIndex} />

      {/* ============ Step 0: 眼距 ============ */}
      {step === 0 && (
        <div className="card space-y-4 p-6">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Eye size={15} className="text-ink-400" /> 你的瞳距（IPD）
          </div>
          <div className="flex items-center gap-3">
            <input
              type="number"
              aria-label="瞳距（IPD），單位毫米"
              min={MIN_IPD_MM}
              max={MAX_IPD_MM}
              value={ipdDraft ?? String(ipdMm)}
              onChange={(e) => setIpdDraft(e.target.value)}
              onKeyDown={(e) => {
                // type=number 按 Enter 不會 blur;不 blur 草稿就不會提交,
                // 距離估算與 step 3 存檔用的仍是舊 ipdMm,畫面卻顯示新草稿。
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
              onBlur={() => {
                if (ipdDraft == null) return
                setIpdMm(clampIpdMm(Number(ipdDraft)))
                // 手改 = 手填來源,不再宣稱是量測值
                setIpdSource('manual')
                ipdSourceRef.current = 'manual'
                setIpdErrorMm(undefined)
                setIpdDraft(null)
              }}
              className="input w-24"
            />
            {/*
              這一行是「我填多少才對」的唯一提示,所以它的數字要有出處(2026-10-16 查證):
                成人整體 62.5 ± 4.1mm(n=756,19–89 歲)、女性 61.4 ± 3.7、男性 63.9 ± 4.4
                [Yildirim et al., 2015, PMC4529256];跨族群統合(243 篇、128,100 人)
                各群平均 62.3–62.8mm,性別差 2.0–3.3mm [Zehra et al., 2026, PMC13199723]。
              也就是說「63」在每個族群/性別的平均值附近(差 0.2–0.7mm),而提示性別
              比提示一個平均值更有用:用 63 對一位 61mm 的人反推距離只差 +2.6%。
              真正該做的仍然是「自己量」或讓 W4 的一次性校正把 IPD 整個消掉。
            */}
            <span className="text-xs text-ink-400">
              mm（成人平均 63；女性約 61、男性約 64；眼鏡行或鏡子量測最準）
            </span>
          </div>

          {/* 這一格是攝影棚,不是書房:它顯示的是一個**正在進行的相機畫面**,
              所以用 studio 那一組(黑底、細線),而不是紙面的面板。 */}
          {/* 兩個不同的量,分開顯示:(a) 瞳距(兩眼之間的實體距離,mm,估計);(b) 臉到相機的距離(cm) */}
          <div className="rounded-lg border border-rule bg-ink-950 p-3 text-xs" data-testid="ipd-estimate">
            <div className="font-medium text-ink-100">瞳距（估計值）</div>
            {!cameraOn ? (
              <div className="mt-1 text-ink-400">開啟攝影機後，會用虹膜大小（成人平均 11.7mm）估計你的瞳距。</div>
            ) : ipdEstimate?.status === 'ok' ? (
              <div className="mt-1 space-y-1">
                <div className="text-ink-100">
                  約 {ipdEstimate.ipdMm} mm（±{ipdEstimate.errorMm} mm，估計）
                </div>
                <div className="text-ink-400">
                  依據 {ipdEstimate.kept} 個正面畫格的中位數（剔除 {ipdEstimate.rejected} 個離群值）。誤差主要來自虹膜大小的個體差，約 ±4%；不能取代驗光或尺量。
                </div>
              </div>
            ) : ipdEstimate?.status === 'out-of-range' ? (
              <div className="mt-1 text-warn-600">
                量到約 {ipdEstimate.rawMedianMm} mm，超出成人合理範圍（54–74 mm），不採用。請正面對鏡頭、拿掉遮住眼睛的東西後重試，或手動填寫。
              </div>
            ) : (
              <div className="mt-1 text-ink-400">量測中…請正面看鏡頭、保持不動（需要足夠的有效畫格）。</div>
            )}
            <div className="mt-1 text-ink-400">
              目前採用：{ipdMm} mm（{ipdSource === 'measured' ? `相機估計 ±${ipdErrorMm ?? '?'}mm` : ipdSource === 'manual' ? '手動輸入，已覆蓋量測' : '預設值，尚未量測'}）。
              {ipdSource !== 'default' && (
                <button
                  type="button"
                  className="btn-ghost ml-2"
                  onClick={() => {
                    ipdSourceRef.current = 'default'
                    ipdSamplesRef.current = []
                    setIpdEstimate(null)
                    setIpdMm(63)
                    setIpdSource('default')
                    setIpdErrorMm(undefined)
                    setIpdDraft(null)
                  }}
                >
                  重新量測 / 還原預設
                </button>
              )}
            </div>
            <div className="mt-1 text-pretty text-ink-400">下方的「距離」是臉到相機的距離（cm），不是瞳距。</div>
          </div>

          <div className="studio rounded-[14px] border border-studio-rule bg-studio-900 p-3">
            <div className="relative mx-auto aspect-4/3 w-full max-w-sm overflow-hidden rounded-lg bg-studio-950">
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-full w-full scale-x-[-1] object-cover"
              />
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
              {!cameraOn && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
                  <CameraOff size={22} className="text-studio-400" />
                  <div className="text-xs text-studio-400">開啟攝影機，面向鏡頭保持自然坐姿</div>
                </div>
              )}
              {cameraOn && stable && (
                <div className="absolute left-2 top-2 rounded-md bg-ok-600 px-2 py-1 text-[11px] font-medium text-white">
                  距離穩定：{distanceCm?.toFixed(0)} cm
                </div>
              )}
              {cameraOn && !stable && distanceCm != null && (
                <div className="absolute left-2 top-2 rounded-md bg-studio-800 px-2 py-1 text-[11px] text-studio-300">
                  量測中… {distanceCm.toFixed(0)} cm（保持不動）
                </div>
              )}
            </div>
            <div className="mt-3 flex justify-center gap-2">
              {!cameraOn ? (
                <button className="btn-primary text-xs" onClick={startCamera}>
                  <Camera size={13} /> 開啟攝影機偵測
                </button>
              ) : (
                <button
                  className="btn-primary text-xs"
                  disabled={!stable}
                  onClick={confirmCameraDistance}
                >
                  {stable ? (
                    <>
                      <Check size={13} /> 距離 {distanceCm?.toFixed(0)} cm，確認
                    </>
                  ) : (
                    '等待距離穩定…'
                  )}
                </button>
              )}
            </div>
          </div>

          {cameraOn && noFaceHint && distanceCm == null && (
            // 8 秒沒找到臉:講出最常見的兩個原因,並把退路(手動輸入)指給他看
            <div
              role="status"
              data-testid="no-face-hint"
              className="rounded-lg border border-warn-600/40 px-3 py-2 text-xs text-warn-600"
            >
              還是沒偵測到人臉。請正對鏡頭、讓臉部有足夠的光線（避免背光、不要只開螢幕光）。
              不想等的話，可以直接在下方「手動輸入距離」。
            </div>
          )}
          {cameraOn && poseOffAxis && (
            // 為什麼要說出「距離會偏高」而不是只說「請正面對鏡頭」:使用者的下一步
            // 取決於他知道還是不知道後果(歪臉 → 距離偏高 → 字級偏大)。
            <div className="text-xs text-warn-600">
              偵測到頭部轉向。請正面對鏡頭 —— 斜著臉量到的瞳距會偏短，反推出來的距離會偏高。
            </div>
          )}
          {pendingScaleRef && (
            // 這一輪會用「你宣告的距離」+「現在量到的像素瞳距」當校正參考。
            // 明講出來，因為它的成立條件是使用者**坐在他填的那個距離上** ——
            // 填了別的數字會把校正帶偏，而這是他唯一能發現的時機。
            <div className="text-xs text-ok-600">
              可校正鏡頭：現在量到 {pendingScaleRef.pixelIpd.toFixed(0)} px 瞳距。若你正坐在
              {' '}{pendingScaleRef.distanceCm} cm 處，按「用手動距離繼續」會把它記成參考 ——
              之後的距離就不依賴 65° 視場角假設。
            </div>
          )}
          {cameraError && (
            // 這一行原本是「攝影機不可用（{cameraError}）。可改用下方手動輸入。」。
            // 外框那句在 errorCodes 的相機文案出來之後變成重複 —— 訊息本身已經
            // 回答了「發生什麼 + 下一步」,而且兩句相接會排出「…）。可改用…」的
            // 雙重句號。退路並沒有消失:它就是下方那顆標著「沒有攝影機？直接填
            // 你平常的觀看距離」的欄位。
            <div className="text-xs text-warn-600">攝影機不可用（{cameraError}）</div>
          )}

          <div
            data-testid="manual-distance-block"
            className={cn(
              'border-t border-rule pt-4',
              noFaceHint && cameraOn && distanceCm == null && 'rounded-lg border border-ink-300/60 px-3 pb-3'
            )}
          >
            <div className="mb-1 text-[11px] text-ink-400" data-testid="distance-source">
              視距來源【{describeDistanceSource({ manual: manualDistance != null, hasScaleRef: scaleRefRef.current != null, ipdMm, ipdSource }).tag}】
              {describeDistanceSource({ manual: manualDistance != null, hasScaleRef: scaleRefRef.current != null, ipdMm, ipdSource }).text}
            </div>
            {cameraOn && crossCheck && manualDistance == null && (
              <div className="mb-2 text-[11px] text-ink-400" data-testid="distance-crosscheck">
                多路徑交叉驗證(信心：{CONFIDENCE_LABEL[crossCheck.confidence]}):
                {crossCheck.routes.map((r) => ` ${r.label} → ${r.cm.toFixed(0)} cm`).join('；')}。
                綜合約 {crossCheck.meanCm.toFixed(0)} ± {crossCheck.errCm.toFixed(0)} cm（估計）。
                視角 {hfovRef.current.toFixed(0)}°【{hfovSource === 'track' ? '相機回報' : '假設'}】
                {hfovSource === 'assumed' ? '——視角錯誤會讓各路徑同比例偏移，交叉驗證抓不到。' : '。'}
                {crossCheck.advice && <span className="text-warn" data-testid="distance-crosscheck-advice"> {crossCheck.advice}</span>}
              </div>
            )}
            <div className="label">
              視距（由 IPD 推導，估計值；可手動覆蓋）：
              {manualDistance != null
                ? '手動輸入，已覆蓋量測'
                : cameraOn && stable
                  ? `相機量測（估計）約 ${distanceCm?.toFixed(0)} cm`
                  : cameraOn
                    ? '相機量測中…'
                    : '尚未量測（開啟攝影機自動量測，或在下方手動填入）'}
            </div>
            <div className="flex items-center gap-2">
              <input
                aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分" type="number"
                min={MIN_VIEWING_DISTANCE_CM}
                max={MAX_VIEWING_DISTANCE_CM}
                placeholder="例如 60"
                value={manualDraft ?? (manualDistance == null ? '' : String(manualDistance))}
                onChange={(e) => setManualDraft(e.target.value)}
                onKeyDown={(e) => {
                  // 與瞳距欄位同一套:type=number 按 Enter 不會 blur,不 blur 草稿
                  // 就不會提交,而畫面看起來已經填好了。
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                }}
                onBlur={() => {
                  commitManualDistance()
                }}
                className="input w-28"
              />
              {/* 範圍寫出來:超出範圍的值會被夾限,而「被默默改成別的數字」
                  比照著做更讓人困惑 —— 先講清楚可接受的區間。 */}
              <span className="text-xs text-ink-400">
                cm（{MIN_VIEWING_DISTANCE_CM}–{MAX_VIEWING_DISTANCE_CM}）
              </span>
              <button
                className="btn-outline ml-auto whitespace-nowrap text-xs"
                disabled={manualDistanceNow == null}
                /* 旅程卡點:輸入後直接點這顆時,mousedown 會先讓欄位 blur → 提交草稿 → 旁邊出現「清除」鈕,
                   ml-auto 讓這顆往左跳,mouseup 落在空地,第一下點擊被吞掉。阻止 mousedown 的焦點轉移,
                   click 時由 continueWithManualDistance 自己提交草稿(值不變)。 */
                onMouseDown={(e) => e.preventDefault()}
                onClick={continueWithManualDistance}
              >
                <Ruler size={13} /> 用手動距離繼續
              </button>
              {manualDistance != null && (
                <button
                  className="btn-ghost whitespace-nowrap text-xs"
                  onClick={() => {
                    setManualDistance(null)
                    setManualDraft(null)
                  }}
                >
                  清除手動、改用量測
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============ Step 1: 語速 ============ */}
      {step === 1 && (
        <div className="card space-y-4 p-6">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Volume2 size={15} className="text-ink-400" /> 用自然語速朗讀下面這段文字
          </div>
          <div className="flex items-center gap-1.5 text-xs" data-calib-passage-lang={passageLang}>
            <span className="text-ink-400">朗讀文語言</span>
            {(['zh', 'en', 'mixed'] as const).map((l) => (
              <button
                key={l}
                type="button"
                disabled={recording || transcribing}
                aria-pressed={passageLang === l}
                className={cn('rounded-md border px-2 py-1 min-h-[28px]', passageLang === l ? 'border-ink-100 text-ink-100' : 'border-rule text-ink-400')}
                onClick={() => {
                  passageLangTouched.current = true
                  setPassageLang(l)
                }}
              >
                {l === 'zh' ? '中文' : l === 'en' ? 'English' : '中英混排'}
              </button>
            ))}
            <span className="text-ink-500">（英文以 wpm 顯示；1 詞 ≈ 1.6 字，估計換算）</span>
          </div>
          <div className="tp-text rounded-[14px] border border-rule bg-ink-850 p-5 text-lg leading-loose" lang={passageLang === 'en' ? 'en' : 'zh-Hant'}>
            {CALIBRATION_PASSAGES[passageLang]}
          </div>

          {recording && (
            // 錄音中不是「正在播出」—— 這是本機的量測,所以它是墨而不是紅。
            // 全系統唯一允許上色的狀態是 on-air(見 global.css 檔頭)。
            <div className="flex items-center gap-3 text-sm text-ink-200">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-ink-100" />
              錄音中 {recSecs.toFixed(0)} 秒
              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-ink-800">
                <div className="h-full bg-ink-100 transition-[width] duration-100" style={{ width: `${level * 100}%` }} />
              </div>
            </div>
          )}
          {modelProgress != null && (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-ink-300">
                <span className="flex items-center gap-2">
                  <Download size={12} /> 下載語音模型 {modelProgress.toFixed(0)}%（只需一次）
                </span>
                {/* 取消 = 停在這一步、下次從頭下載(模型下載沒有續傳,如實標注);
                    不共用「跳過語速量測」—— 那顆的語意是「這一步整個不要了」。 */}
                <button
                  className="btn-outline shrink-0 px-2 py-1 text-[11px] min-h-[28px]"
                  onClick={() => {
                    cancelReading()
                    setModelProgress(null)
                    toast.info('已取消下載。需要時再按「開始朗讀」—— 下次會從頭下載。')
                  }}
                >
                  取消下載
                </button>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                <div className="h-full bg-ink-100 transition-[width]" style={{ width: `${modelProgress}%` }} />
              </div>
            </div>
          )}
          {transcribing && modelProgress == null && (
            <div className="flex items-center gap-2 text-xs text-ink-300">
              <Loader2 size={13} className="animate-spin" /> 辨識中…
            </div>
          )}
          {rateResult && (
            <div
              className={cn(
                'rounded-lg border px-4 py-3 text-sm',
                isPlausibleRate(rateResult.charsPerMin)
                  ? 'border-ok-500/40 bg-ok-100 text-ok-600'
                  : 'border-warn-500/40 bg-warn-100 text-warn-600'
              )}
            >
              你的語速：<b className="tabular-nums" data-calib-rate>{paceText(rateResult.charsPerMin)}</b>
              <span className="ml-2 text-xs text-ink-400">
                （{rateResult.secs} 秒、{passageLang === 'en' ? `${Math.round(rateResult.chars / WORD_UNITS)} 詞` : `${Math.round(rateResult.chars)} 字`}）
                {!isPlausibleRate(rateResult.charsPerMin) && ' — 數值少見，建議再測一次'}
              </span>
            </div>
          )}
          {rateSamples.length > 0 && (
            // 把每一段攤開來：pooled 值要能被檢查，否則「你的語速 274 字/分」
            // 是一個使用者無法複驗的數字。只有一段時也顯示，讓累加看得見。
            // 這一塊刻意**沒有互動控制項** —— 「再測一次」就是加入下一段的入口，
            // 而新增一顆按鈕會動到稽核登記表（見 W6 的說明）。
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-ink-400">
                {rateSamples.map((s, i) => (
                  <span
                    key={`${i}-${s.chars}-${s.secs}`}
                    className="rounded border border-rule px-1.5 py-0.5 tabular-nums"
                  >
                    第 {i + 1} 段 {paceText(Math.round((s.chars / s.secs) * 60))}（{s.secs} 秒）
                  </span>
                ))}
                {rateSamples.length > 1 && (
                  <span className="tabular-nums">
                    合計 {paceText(rateResult?.charsPerMin ?? 0)}
                    {rateSpread.sdCpm != null && ` ・各段散布 ±${Math.round(rateSpread.sdCpm)}`}
                  </span>
                )}
              </div>
              {/*
                可靠度，與 pooled 值並排顯示。

                pooled 值是時間加權**平均**，而平均不告訴你它有多準 —— 兩段
                260/280 與兩段 120/430 的平均都是 274，但第二種不是任何一次
                真實朗讀的描述。所以單段時說「無從判斷」而不說穩定（一段沒有
                散布可言，寫 0 會被讀成「很穩定」），段數夠但散布大時明說它大到
                不像同一個人的語速。門檻的出處見 lib/calibration.ts 的
                RATE_CV_UNSTABLE（IReST 跨人 CV ≈ 0.11）。
              */}
              <div
                // 量測鉤子:這一塊只有在真的量過語速時才存在(rateSamples 靠真實
                // 收音累加,稽核橋造不出來),所以 e2e 只能靠文字加上來認它。
                // 加這個屬性後它可以被定位,"這行字有沒有出現在畫面上"才驗得起來。
                data-effect-id="rate-spread"
                className={cn(
                  'text-[11px] leading-relaxed',
                  rateSpread.segments >= 2 && !rateSpread.stable ? 'text-warn-600' : 'text-ink-500'
                )}
              >
                {rateSpread.segments < 2
                  ? '目前只有一段取樣 —— 平均值是對的，但它的散布還無從判斷；再測一段就能看出來。'
                  : rateSpread.segmentsShort > 0
                    ? `已 ${rateSpread.segments} 段，再測 ${rateSpread.segmentsShort} 段會更穩（${MIN_STABLE_RATE_SEGMENTS} 段以上才看得出散布是否穩定）。`
                    : rateSpread.stable
                      ? `${rateSpread.segments} 段，各段散布在合理範圍內（±${Math.round(rateSpread.sdCpm ?? 0)} 字/分，變異係數 ${(rateSpread.cv ?? 0).toFixed(2)} ≤ ${RATE_CV_UNSTABLE}）。`
                      : `各段差異偏大（±${Math.round(rateSpread.sdCpm ?? 0)} 字/分，變異係數 ${(rateSpread.cv ?? 0).toFixed(2)} > ${RATE_CV_UNSTABLE}）—— 這個平均值比較像某一次朗讀，而不是你的語速。`}
              </div>
            </div>
          )}

          {/* F6:145MB 的一次性下載是這一步最大的意外 —— 按下去之前就說清楚
              大小、一次性、之後離線,與「沒有網路」的退出條(跳過 + 設定可換 tiny)。 */}
          {!recording && rateResult == null && (
            <p className="text-[11px] leading-relaxed text-ink-400">
              首次朗讀前會先下載語音模型（約 {Math.round(WHISPER_MODELS[modelKey].bytes / 1024 / 1024)}MB，只需一次，之後完全離線）；
              沒有網路或不想等，可以「跳過語速量測」，之後可在設定改用更小的模型。
            </p>
          )}
          <div className="flex gap-2">
            {!recording ? (
              <button className="btn-primary flex-1" onClick={startReading} disabled={transcribing}>
                <Mic size={14} /> {rateResult ? '再測一次' : '開始朗讀'}
              </button>
            ) : (
              <button className="btn-primary flex-1" onClick={stopReading}>
                <Square size={14} /> 唸完了
              </button>
            )}
            {rateResult == null ? (
              // 沒有麥克風(或權限被拒)的人拿不到量測,唯一的路被 disabled 堵死
              // 就永遠卡在這一步;已校準過、只想重校眼距的人同樣被逼著重新朗讀。
              // finish() 本來就有 cpm 備援(先前校準值,或沒量過時的假設值
              // DEFAULT_CHARS_PER_MIN),所以這裡直接放行 —— 而 step 2 會把那張
              // 卡片寫成「尚未量測語速」,不假裝那是他量到的。
              <button className="btn-outline text-xs" onClick={() => goToStep(2)}>
                跳過語速量測 <ChevronRight size={13} />
              </button>
            ) : (
              <button className="btn-outline text-xs" onClick={() => goToStep(2)}>
                下一步 <ChevronRight size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ============ Step 2a/2b: 螢幕尺寸、凝視錨點 ============ */}
      {step === 2 && finalPhase === 0 && <ScreenSizeCard onNext={() => setFinalPhase(1)} onResolved={setScreenSummary} />}
      {step === 2 && finalPhase === 1 && (
        <GazeAnchorCard viewingDistanceCm={baseDistance} onNext={() => setFinalPhase(2)} onResolved={setGazeSummary} />
      )}
      {/* ============ Step 2: 套用 ============ */}
      {step === 2 && finalPhase === 2 && (
        <div className="card space-y-5 p-6">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Check size={15} className="text-ink-400" /> 個人化參數預覽
          </div>

          <SummaryCard
            rows={summaryRows}
            advanced={
              crossCheck && manualDistance == null
                ? [
                    ...crossCheck.routes.map((r) => `${r.label} → ${r.cm.toFixed(0)} cm`),
                    `綜合 ${crossCheck.meanCm.toFixed(0)} ± ${crossCheck.errCm.toFixed(0)} cm（估計）；視角 ${hfovRef.current.toFixed(0)}°【${hfovSource === 'track' ? '相機回報' : '假設'}】`
                  ]
                : undefined
            }
          />

          {/* 縮小版提詞預覽。它是攝影棚的畫面(黑底 + studio 細線),
              不是紙面面板 —— 這一段是這個 App 裡唯一會出現在別人螢幕上的東西。 */}
          <div className="studio overflow-hidden rounded-[14px] border border-studio-rule bg-studio-900">
            {/* 四個讀數各自一格、用間隔分開 —— 而不是用全形空格或中點串成
                一句「A·B·C」的 meta 字串。間隔由版面負責,分隔符就不必存在
                (而且全形空格會被 eslint 的 no-irregular-whitespace 擋下來)。 */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-studio-rule px-4 py-2 text-[11px] text-studio-400">
              <span>浮層預覽</span>
              <span>視距 {baseDistance.toFixed(0)}cm</span>
              <span title="文字高度在你眼睛處張開的角度 = 2·atan（字高 ÷ 2 ÷ 視距）。由視距與字級算出的設計值（目標約 0.9°），不是量測，也不是視線與鏡頭的夾角。">字高視角 {visualAngleDeg(baseDistance, baseFontSize).toFixed(2)}°（推導）</span>
              <span>{paceText(appliedPace)}</span>
            </div>
            <div className="px-5 py-4">
              <div
                // 量測鉤子:字級微調的探針要讀的是**這一段預覽文字的** computed font-size。
                // 沒有這個屬性時,探針只能從「文字包含這句話的元素」裡挑 ——
                // 而最外層的容器也包含它,於是量到的是繼承來的 16px,
                // 兩顆真的有效的按鈕被記成「按了沒效果」。
                data-effect-id="font-preview"
                className="font-medium leading-relaxed text-studio-100"
                style={{ fontSize: Math.min(28, baseFontSize * 0.6), lineHeight: 1.5 }}
              >
                各位好，今天我想跟大家分享三個重點，第一是我們的進度。
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-rule bg-ink-850 p-4">
              <div className="text-[11px] text-ink-400">自動字級</div>
              {/* 讀數是這一頁最重的字:墨色、等寬數字、緊字距。 */}
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-ink-100">
                {baseFontSize}px
              </div>
              <div className="mt-1 text-[11px] text-ink-400">由 {baseDistance.toFixed(0)}cm 視距推導</div>
            </div>
            <div className="rounded-lg border border-rule bg-ink-850 p-4">
              <div className="text-[11px] text-ink-400">自動滾動速度</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums text-ink-100">
                {derivedSpeed}px/s
              </div>
              <div className="mt-1 text-[11px] text-ink-400">
                {cpmSource === 'measured'
                  ? `由量測到的 ${cpm} 字/分 語速推導`
                  : cpmSource === 'previous'
                    ? `沿用上次校準量到的 ${cpm} 字/分 語速推導`
                    : `尚未量測語速 — 暫以 ${cpm} 字/分 推導，可回上一步量測`}
                {/* 量到的值不是滑桿格點時,套用的是對齊後的值 —— 這一句是
                    那個落差的唯一說明。沒有它,使用者會在設定頁看到一個
                    他從沒量過的數字,而沒有任何線索解釋它從哪來。 */}
                {appliedPace !== cpm &&
                  `（套用時對齊滑桿格線：每格 ${PACE_STEP_CPM} 字/分 → ${appliedPace}）`}
              </div>
            </div>
          </div>

          <div>
            <div className="label">字級微調（視覺感受優先）</div>
            <div className="flex items-center gap-3">
              <button className="btn-outline h-8 w-10" onClick={() => setFontSizeAdj((a) => a - 2)}>
                −
              </button>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-800">
                <div
                  className="h-full bg-ink-100"
                  style={{ width: `${((baseFontSize - 16) / (72 - 16)) * 100}%` }}
                />
              </div>
              <button className="btn-outline h-8 w-10" onClick={() => setFontSizeAdj((a) => a + 2)}>
                +
              </button>
            </div>
          </div>

          <button className="btn-primary w-full" onClick={finish}>
            <Check size={14} /> 套用個人化設定
          </button>
          <div className="text-center text-[11px] text-ink-400">
            之後仍可在浮層工具列隨時微調；重新校準會覆蓋。
          </div>
        </div>
      )}

      {step > 0 && (
        <button
          className="btn-ghost mt-4 text-xs"
          onClick={() => (step === 2 && finalPhase > 0 ? setFinalPhase(finalPhase - 1) : goToStep((step - 1) as Step))}
        >
          回上一步
        </button>
      )}
    </div>
  )
}
