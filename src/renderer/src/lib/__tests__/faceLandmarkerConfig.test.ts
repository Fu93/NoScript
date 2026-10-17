import { describe, expect, it, vi } from 'vitest'
import {
  createWithDelegateFallback,
  FACE_DELEGATE_ORDER,
  IRIS_CENTER_MODEL_LEFT,
  IRIS_CENTER_MODEL_RIGHT,
  faceLandmarkerOptions,
  type FaceLandmarkerOptions
} from '../faceLandmarkerConfig'

/**
 * faceLandmarkerConfig.test.ts — 純設定與退回決策的合約。
 *
 * 這一支刻意**不**匯入 faceLandmarker.ts:那一支在頂端 import
 * `@mediapipe/tasks-vision`,在 node 測試環境裡進不去。把決策抽出來就是為了
 * 這條測試能在沒有瀏覽器、沒有模型的情況下跑。
 */

describe('虹膜中心 landmark index 的規格', () => {
  it('right = 468、left = 473(官方連接定義),而且兩者不同', () => {
    // 這兩個值先前在 faceLandmarker.ts 裡標反了(468 寫成左眼)。
    // 距離量測對稱,所以標反不會有行為差異 —— 但錯的註解會讓下一個人從錯的
    // 前提推理,所以用測試把規格釘住。
    expect(IRIS_CENTER_MODEL_RIGHT).toBe(468)
    expect(IRIS_CENTER_MODEL_LEFT).toBe(473)
    expect(IRIS_CENTER_MODEL_RIGHT).not.toBe(IRIS_CENTER_MODEL_LEFT)
  })
})

describe('faceLandmarkerOptions 的形狀', () => {
  it('把 delegate 與模型路徑放進 baseOptions,其餘旗標是固定的', () => {
    const o = faceLandmarkerOptions('CPU', 'app://bundle/mediapipe/models/face_landmarker.task')
    expect(o.baseOptions.delegate).toBe('CPU')
    expect(o.baseOptions.modelAssetPath).toBe('app://bundle/mediapipe/models/face_landmarker.task')
    expect(o.runningMode).toBe('VIDEO')
    // numFaces 必須是 1:MediaPipe 只在 numFaces===1 時套用它的時間平滑。
    // 改掉這個值不會有任何錯誤訊息,只會讓讀值變抖 —— 所以釘住它。
    expect(o.numFaces).toBe(1)
    expect(o.outputFaceBlendshapes).toBe(false)
    // 姿態矩陣必須開著:它是頭部姿態把關(W3)唯一的輸入,而關掉它不會有任何
    // 錯誤訊息 —— 姿態永遠是 null、把關靜默地不發生。實測過的副作用是
    // 「斜著臉量到的距離全都收下了,而畫面上一切正常」。
    expect(o.outputFacialTransformationMatrixes).toBe(true)
  })

  it('預設建構順序是 GPU 再 CPU', () => {
    expect([...FACE_DELEGATE_ORDER]).toEqual(['GPU', 'CPU'])
  })
})

describe('createWithDelegateFallback 的退回順序', () => {
  /** 造一個「哪些 delegate 會失敗」的假 create,並記錄它被用什麼參數呼叫。 */
  const makeCreate = (failing: Set<string>): {
    calls: FaceLandmarkerOptions[]
    create: (fs: unknown, o: FaceLandmarkerOptions) => { ok: true }
  } => {
    const calls: FaceLandmarkerOptions[] = []
    const create = (_fs: unknown, o: FaceLandmarkerOptions): { ok: true } => {
      calls.push(o)
      if (failing.has(o.baseOptions.delegate)) throw new Error(`${o.baseOptions.delegate} 建不起來`)
      return { ok: true }
    }
    return { calls, create }
  }

  it('GPU 成功時只試一次,並回報 GPU', async () => {
    const { calls, create } = makeCreate(new Set())
    const r = await createWithDelegateFallback('fileset', 'model.task', create)
    expect(r.delegate).toBe('GPU')
    expect(calls.length, '不需要試 CPU').toBe(1)
    expect(calls[0].baseOptions.delegate).toBe('GPU')
  })

  it('GPU 失敗才退回 CPU,並回報**實際成功的** CPU', async () => {
    const { calls, create } = makeCreate(new Set(['GPU']))
    const r = await createWithDelegateFallback('fileset', 'model.task', create)
    expect(r.delegate).toBe('CPU')
    expect(calls.map((c) => c.baseOptions.delegate)).toEqual(['GPU', 'CPU'])
  })

  it('fileset 與模型路徑原樣傳給 create', async () => {
    const seen: Array<{ fs: unknown; model: string }> = []
    await createWithDelegateFallback('THE_FILESET', 'THE_MODEL', (fs, o) => {
      seen.push({ fs, model: o.baseOptions.modelAssetPath })
      return 'L'
    })
    expect(seen).toEqual([{ fs: 'THE_FILESET', model: 'THE_MODEL' }])
  })

  it('全部失敗時丟**最後一個**錯誤,不吞掉', async () => {
    const { create } = makeCreate(new Set(['GPU', 'CPU']))
    await expect(createWithDelegateFallback('fs', 'model.task', create)).rejects.toThrow('CPU 建不起來')
  })

  it('空清單是程式錯誤,丟出明確訊息而不是回傳 undefined', async () => {
    const create = vi.fn()
    await expect(createWithDelegateFallback('fs', 'model.task', create, [])).rejects.toThrow(
      '沒有可用的 delegate'
    )
    expect(create).not.toHaveBeenCalled()
  })

  it('支援非同步的 create(介面不是只能同步)', async () => {
    const r = await createWithDelegateFallback('fs', 'model.task', async () => 'ASYNC_MAKER')
    expect(r.landmarker).toBe('ASYNC_MAKER')
    expect(r.delegate).toBe('GPU')
  })
})
