// MediaPipe FaceLandmarker 封裝：本地 wasm + 本地模型，離線可用
// 用途：量測兩瞳孔（虹膜中心）的像素距離，供校準精靈推算觀看距離
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision'
import { APP_ASSET_MEDIAPIPE_BASE } from '@shared/appOrigin'
import {
  IRIS_CENTER_MODEL_LEFT,
  IRIS_CENTER_MODEL_RIGHT,
  createWithDelegateFallback,
  type FaceDelegate
} from './faceLandmarkerConfig'
import { isFrontalMatrix } from './facePose'
import { irisScaleFromLandmarks } from './ipdMeasure'
import { reportEvent } from './reportError'

let landmarkerPromise: Promise<FaceLandmarker> | null = null

/**
 * 實際用來建起模型的那一個 delegate;模型還沒建起來時為 null。
 *
 * 為什麼要留這個值:使用者回報「校準很慢 / 很耗電 / 風扇一直轉」時,第一個要
 * 回答的問題就是「他走的是 GPU 還是 CPU」—— 沒有這個值,那只能靠猜。
 */
let activeFaceDelegate: FaceDelegate | null = null

/**
 * mediapipe 資源的載入來源。
 *
 * dev:走 dev server 的 http(`/mediapipe/wasm`),fetch 對 http 沒有任何限制。
 * 打包:頁面以 file:// 載入,而 Chromium 拒絕 file: scheme 的 fetch —— 原本
 * 的相對路徑在安裝版直接失敗(dev 測得到、打包沒人驗過)。改由 main 端註冊的
 * privileged scheme 提供同一批本地檔案(app://bundle,見 src/main/appProtocol.ts),
 * 語意不變:本地資源、離線可用,只不過協定從 file 換成了能被 fetch 的 app。
 *
 * 打包分支的來源**不在這裡寫字面量**:main 願不願意服務這個路徑,取決於
 * @shared/appOrigin 的同一組常數(它先前是三份拷貝,而只有打包版會對不上)。
 */
function localBase(): string {
  if (import.meta.env.DEV) {
    const base = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/')
    return `${base}mediapipe`
  }
  return APP_ASSET_MEDIAPIPE_BASE
}

function wasmBase(): string {
  return `${localBase()}/wasm`
}

function modelUrl(): string {
  return `${localBase()}/models/face_landmarker.task`
}

export async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async (): Promise<FaceLandmarker> => {
      const fileset = await FilesetResolver.forVisionTasks(wasmBase())
      // 先試 GPU,建不起來才退回 CPU。**不能**只寫 delegate:'GPU' 然後期待
      // MediaPipe 自己退:官方不保證 web task 有自動退回(見
      // docs/CALIBRATION_ACCURACY_RESEARCH.md §3),而依賴一個不存在的保證,
      // 症狀是「部分機器上校準完全量不到」。
      const { landmarker, delegate } = await createWithDelegateFallback(
        fileset,
        modelUrl(),
        (fs, options) => FaceLandmarker.createFromOptions(fs, options)
      )
      activeFaceDelegate = delegate
      if (delegate !== 'GPU') {
        // 這**不是**失敗 —— 量測照常進行。但它是「為什麼這台機器的校準比較慢、
        // 比較耗電」的唯一答案,而這個問題在使用者回報時只能從日誌回答:
        // 沒有這一筆,GPU 與 CPU 兩條路徑在診斷報告裡長得一模一樣。
        reportEvent('camera_delegate_fallback', {
          message: `臉部模型退回 ${delegate} delegate（GPU 不可用）`,
          fields: { delegate }
        })
      }
      return landmarker
    })()
    landmarkerPromise.catch(() => {
      landmarkerPromise = null // 允許重試
    })
  }
  return landmarkerPromise
}

/**
 * 釋放臉部模型(離開校準頁時呼叫)。下一次 getFaceLandmarker() 會重建。
 * 還在建立中的也會在建好後立即關掉 —— 呼叫端已經不要它了。
 */
export function releaseFaceLandmarker(): void {
  const p = landmarkerPromise
  landmarkerPromise = null
  activeFaceDelegate = null
  void p?.then(
    (lm) => {
      try {
        lm.close()
      } catch {
        // 已經關過/環境不支援:沒有東西要放
      }
    },
    () => undefined
  )
}

/** 目前實際使用的 delegate;模型還沒建起來(或建失敗)時為 null。 */
export function activeDelegate(): FaceDelegate | null {
  return activeFaceDelegate
}

export interface IrisDetection {
  /** 兩虹膜中心在影像寬度上的正規化距離 [0,1] */
  normalizedIpd: number
  /**
   * 像素座標（供 UI 標記），座標已按影像實際解析度換算。
   *
   * `left`/`right` 是**觀看者螢幕上的**左右，不是受測者的左右 —— 預覽是鏡像的
   * （CSS `scaleX(-1)`，canvas 也畫在 `w - x`），所以受測者的右眼（landmark 468）
   * 在畫面上落在觀看者的左側。這個對應寫在這裡，因為它是唯一容易讀反的地方。
   */
  left: { x: number; y: number }
  right: { x: number; y: number }
  frameWidth: number
  frameHeight: number
  /**
   * 這個畫格裡的頭是不是正面的(W3)。
   *
   * 三態,不是布林:`null` = 這台機器拿不到姿態矩陣(官方沒給 yaw/pitch 欄位,
   * 只有一個 4×4 矩陣,而且它的 storage 順序沒有權威來源 —— 推導與理由在
   * lib/facePose.ts 的檔頭)。呼叫端對 null 的處理是「不把關,但要留痕」。
   */
  frontal: boolean | null
  /** 兩眼虹膜橫向直徑平均(px);用來估計真正的瞳距 mm(見 lib/ipdMeasure.ts)。取不到 = 0 */
  irisDiameterPx: number
  /** 兩外眼角(landmark 33/263)像素距離;取不到 = 0 */
  outerEyePx: number
  /** 眼中點到嘴中心(13/14 中點)像素距離;取不到 = 0 */
  eyeMouthPx: number
}

/** 對 video 當前幀偵測；找不到臉回傳 null */
export function detectIris(landmarker: FaceLandmarker, video: HTMLVideoElement): IrisDetection | null {
  if (video.readyState < 2) return null
  const now = performance.now()
  const result = landmarker.detectForVideo(video, now)
  const faces = result.faceLandmarks ?? []
  if (faces.length === 0) return null
  const lm = faces[0]
  const modelRight = lm[IRIS_CENTER_MODEL_RIGHT]
  const modelLeft = lm[IRIS_CENTER_MODEL_LEFT]
  if (!modelRight || !modelLeft) return null
  const frameWidth = video.videoWidth
  const frameHeight = video.videoHeight
  const dx = (modelRight.x - modelLeft.x) * frameWidth
  const dy = (modelRight.y - modelLeft.y) * frameHeight
  const pixelIpd = Math.hypot(dx, dy)
  if (pixelIpd <= 0) return null
  // 姿態矩陣是**每一張臉一個**(這裡 numFaces=1),少了它就只能不把關 ——
  // 不是「當成正面」,所以這裡傳的是 null 而不是 true。
  const poseMatrix = (result.facialTransformationMatrixes ?? [])[0]
  const o1 = lm[33]
  const o2 = lm[263]
  const l1 = lm[13]
  const l2 = lm[14]
  const outerEyePx = o1 && o2 ? Math.hypot((o1.x - o2.x) * frameWidth, (o1.y - o2.y) * frameHeight) : 0
  const eyeMouthPx =
    l1 && l2
      ? Math.hypot(
          ((modelRight.x + modelLeft.x) / 2 - (l1.x + l2.x) / 2) * frameWidth,
          ((modelRight.y + modelLeft.y) / 2 - (l1.y + l2.y) / 2) * frameHeight
        )
      : 0
  return {
    outerEyePx,
    eyeMouthPx,
    frontal: isFrontalMatrix(poseMatrix?.data),
    irisDiameterPx: irisScaleFromLandmarks(lm, frameWidth, frameHeight)?.irisDiameterPx ?? 0,
    normalizedIpd: pixelIpd / frameWidth,
    // 受測者右眼(468)在鏡像畫面上是觀看者的左邊 → 這裡的 left/right 已是觀看者座標。
    left: { x: modelRight.x * frameWidth, y: modelRight.y * frameHeight },
    right: { x: modelLeft.x * frameWidth, y: modelLeft.y * frameHeight },
    frameWidth,
    frameHeight
  }
}

/** 指數移動平均：讓距離讀值穩定不跳動 */
export class Ema {
  private value: number | null = null
  constructor(private readonly alpha: number) {}
  push(x: number): number {
    this.value = this.value == null ? x : this.alpha * x + (1 - this.alpha) * this.value
    return this.value
  }
  get(): number | null {
    return this.value
  }
}
