import { describe, expect, it } from 'vitest'
import { describeGazeStatus } from '../gazeStatus'
import { gazeOffsetDeg } from '../calibration'

describe('describeGazeStatus', () => {
  it('四種狀態', () => {
    expect(describeGazeStatus(null, 60).state).toBe('overlay-closed')
    expect(describeGazeStatus({ anchored: false } as never, 60).state).toBe('uncalibrated')
    expect(describeGazeStatus({ anchored: true, stale: true } as never, 60).state).toBe('stale')
    expect(describeGazeStatus({ anchored: true, stale: false, offsetPx: 100, cameraLabel: 'Cam' } as never, 60).state).toBe('calibrated')
  })
  it('已校正的角度與 gazeOffsetDeg 同源,並標示估計與來源', () => {
    const r = describeGazeStatus({ anchored: true, stale: false, offsetPx: 200 } as never, 50)
    expect(r.summary).toContain(gazeOffsetDeg(200, 50).toFixed(1))
    expect(r.summary).toContain('估計')
    expect(r.detail).toContain('來源')
  })
  it('沒有視距時用預設 50cm 並標明', () => {
    expect(describeGazeStatus({ anchored: true, stale: false, offsetPx: 100 } as never, undefined).detail).toContain('預設')
  })
})

describe('凝視錨點說明與實際介面一致', () => {
  it('未校正/浮層未開的說明都指向校準頁/設定頁真的存在的按鈕', () => {
    expect(describeGazeStatus({ anchored: false } as never, 60).detail).toContain('鎖定目前浮層位置')
    expect(describeGazeStatus(null, 60).detail).toContain('開啟貼鏡浮層')
    expect(describeGazeStatus({ anchored: false } as never, 60).detail).not.toContain('工具列')
  })
})
