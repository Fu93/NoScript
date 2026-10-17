import { describe, expect, it } from 'vitest'
import { CAMERA_NO_FACE_HINT_MS, CAMERA_FIRST_FRAME_TIMEOUT_MS, shouldShowNoFaceHint } from '../calibration'

/**
 * A3:相機有影像但 8 秒找不到人臉 → 要有提示。
 *
 * calibration.ts 的 CAMERA_FIRST_FRAME_TIMEOUT_MS 沒觸發是**設計如此**:它只管「相機不送影」,
 * 而旅程體驗中相機一直有送影(只是沒有人臉),所以 isCameraDeliveringFrames 為 true、逾時被收回。
 * 「有影無臉」是另一種卡住,需要自己的判定 —— 就是這個函式。
 */
describe('shouldShowNoFaceHint', () => {
  it('門檻與首幀逾時同為 8 秒(使用者不耐煩的時間點)', () => {
    expect(CAMERA_NO_FACE_HINT_MS).toBe(8000)
    expect(CAMERA_NO_FACE_HINT_MS).toBe(CAMERA_FIRST_FRAME_TIMEOUT_MS)
  })
  it('相機沒開 → 不提示', () => {
    expect(shouldShowNoFaceHint({ cameraOn: false, msSinceCameraOn: 99_000, msSinceLastFace: null })).toBe(false)
  })
  it('開了 7.9 秒仍沒人臉 → 還不提示;8 秒 → 提示', () => {
    expect(shouldShowNoFaceHint({ cameraOn: true, msSinceCameraOn: 7_900, msSinceLastFace: null })).toBe(false)
    expect(shouldShowNoFaceHint({ cameraOn: true, msSinceCameraOn: 8_000, msSinceLastFace: null })).toBe(true)
  })
  it('曾經有臉、但最近 8 秒又不見 → 提示(以最後一次看到臉起算)', () => {
    expect(shouldShowNoFaceHint({ cameraOn: true, msSinceCameraOn: 60_000, msSinceLastFace: 3_000 })).toBe(false)
    expect(shouldShowNoFaceHint({ cameraOn: true, msSinceCameraOn: 60_000, msSinceLastFace: 8_500 })).toBe(true)
  })
})