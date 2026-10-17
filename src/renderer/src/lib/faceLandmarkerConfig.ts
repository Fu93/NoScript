/**
 * faceLandmarkerConfig.ts — MediaPipe Face Landmarker 的**純**設定與退回決策。
 *
 * ── 為什麼要與 faceLandmarker.ts 分開 ──
 *   那一支在檔案頂端 import `@mediapipe/tasks-vision`(瀏覽器/Electron 專用的
 *   wasm 包)。只要那一行在,vitest 的 node 環境就進不去 —— 而這裡要釘住的兩件
 *   事(landmark index 的規格、以及「GPU 失敗才退回 CPU」的順序)**都不需要真的
 *   模型、也不需要瀏覽器**。把純的部分抽出來,規則才測得到;真正的接線留在
 *   manager(faceLandmarker.ts)。
 *
 *   這與 calibration.ts(公式是純函式、量測在頁面)、speedStep.ts(決策是純函式、
 *   監聽器在浮層)是同一個分法:凡是「決策」,都應該能在沒有環境的情況下被斷言。
 */

/**
 * 虹膜中心 landmark index(478 點模型,含 refinement)。
 *
 * 出處:官方連接定義
 *   mediapipe/tasks/web/vision/face_landmarker/face_landmarks_connections.ts
 *   - right iris center = 468(環 469–472)
 *   - left  iris center = 473(環 474–477)
 *
 * **左/右是受測者的左右(模型視角)**,不是觀看者螢幕上的左右 —— 這兩個常數
 * 先前標反了(468 寫成「受測者左眼」)。距離量測用 `hypot` 對稱,所以標反不影響
 * 結果,但它會讓下一個讀到的人從錯的前提推理。畫面要翻成使用者看到的左右,靠的是
 * 鏡像(CSS `scaleX(-1)` 與 canvas 的 `w - x`),不是這兩個常數。
 */
export const IRIS_CENTER_MODEL_RIGHT = 468
export const IRIS_CENTER_MODEL_LEFT = 473

/** 建構 FaceLandmarker 時可用的 delegate。 */
export type FaceDelegate = 'GPU' | 'CPU'

/**
 * 建構順序:先試 GPU,失敗才退回 CPU。
 *
 * 為什麼要自己退:官方**不保證** web task 會在 GPU delegate 建不起來時自動退回
 * CPU(見 docs/CALIBRATION_ACCURACY_RESEARCH.md §3 與當地的 GPU delegate 討論)。
 * 依賴一個不存在的保證,症狀是「部分機器上校準完全量不到」。
 */
export const FACE_DELEGATE_ORDER: readonly FaceDelegate[] = ['GPU', 'CPU']

/**
 * 傳給 `FaceLandmarker.createFromOptions` 的選項(**純資料**,與 mediapipe 的
 * 型別結構相容)。抽出來是為了能斷言形狀:例如 `numFaces` 必須是 1,否則
 * MediaPipe 端就不會套用它的時間平滑(見 research §3),而那是一個沒有錯誤訊息
 * 的行為差異。
 */
export interface FaceLandmarkerOptions {
  baseOptions: { modelAssetPath: string; delegate: FaceDelegate }
  runningMode: 'VIDEO'
  numFaces: number
  outputFaceBlendshapes: boolean
  outputFacialTransformationMatrixes: boolean
}

/** 產生 createFromOptions 的選項。純函式:不需要真的建模型就能釘住形狀。 */
export function faceLandmarkerOptions(delegate: FaceDelegate, modelAssetPath: string): FaceLandmarkerOptions {
  return {
    baseOptions: { modelAssetPath, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: false,
    // 頭部姿態把關(W3)唯一的來源:官方只給這一個 4×4 矩陣,沒有 yaw/pitch 欄位。
    // 關掉它**不會報錯** —— 姿態會静默地永遠是 null → 把關静默地不發生,
    // 而畫面上一切正常。所以這個 true 是 facePose.ts 能不能工作的總開關。
    outputFacialTransformationMatrixes: true
  }
}

export interface DelegateFallbackResult<L> {
  landmarker: L
  /** **實際成功**的那一個 delegate —— 不是「我們想要的」。 */
  delegate: FaceDelegate
}

/**
 * 依 `order` 逐一嘗試建立 landmarker,回傳成功的那一個與它的 delegate。
 *
 * `create` 允許回傳值或 Promise:mediapipe 的 `createFromOptions` 是同步的,
 * 但介面留給非同步的實作(也讓測試能注入假的)。
 *
 * fileset 的型別是泛型 `F`,**不寫死 mediapipe 的型別**:這樣這一支就不必 import
 * `@mediapipe/tasks-vision`(node 測試才進得去),呼叫端也不必做任何 cast。
 *
 * 全部失敗時**丟最後一個錯誤**(不吞):呼叫端靠這個錯誤把 promise 重設成 null
 * 以便重試,並讓上層留下可診斷的失敗。吞掉錯誤會讓「模型載不起來」與「還沒試過」
 * 在日誌裡長得一模一樣 —— 那正是這個專案反覆記載的失敗形狀。
 */
export async function createWithDelegateFallback<F, L>(
  fileset: F,
  modelAssetPath: string,
  create: (fileset: F, options: FaceLandmarkerOptions) => L | Promise<L>,
  order: readonly FaceDelegate[] = FACE_DELEGATE_ORDER
): Promise<DelegateFallbackResult<L>> {
  let lastErr: unknown
  for (const delegate of order) {
    try {
      const landmarker = await create(fileset, faceLandmarkerOptions(delegate, modelAssetPath))
      return { landmarker, delegate }
    } catch (err) {
      lastErr = err
    }
  }
  // order 為空時 lastErr 仍是 undefined:這是一個程式錯誤(呼叫端把清單清空了),
  // 回一個明確的錯誤訊息,而不是讓一個 undefined 靜靜傳下去。
  throw lastErr ?? new Error('沒有可用的 delegate 可以建立 FaceLandmarker')
}
