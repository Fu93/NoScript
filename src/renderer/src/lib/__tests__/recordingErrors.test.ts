import { describe, expect, it } from 'vitest'
import { describeRecordingStartError } from '../recordingErrors'

const err = (name: string, message = 'x'): DOMException => new DOMException(message, name)
const both = { camera: true, mic: true }

describe('describeRecordingStartError(錄影開不起來時的那一句話)', () => {
  it('不再借用校準頁的文案(沒有「開啟攝影機偵測」「手動填觀看距離」)', () => {
    for (const n of ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'Weird']) {
      const m = describeRecordingStartError(err(n), both, 'win32')
      expect(m).not.toContain('攝影機偵測')
      expect(m).not.toContain('觀看距離')
      expect(m).not.toContain('校準')
      expect(m).toContain('開始提詞')
    }
  })
  it('權限被拒:Windows 與 Mac 各指到自己的設定位置,相機與麥克風都提', () => {
    const w = describeRecordingStartError(err('NotAllowedError'), both, 'win32')
    expect(w).toContain('Windows')
    expect(w).toContain('麥克風')
    expect(describeRecordingStartError(err('NotAllowedError'), both, 'darwin')).toContain('系統設定')
  })
  it('找不到裝置:講清楚缺的是哪一個', () => {
    expect(describeRecordingStartError(err('NotFoundError'), { camera: true, mic: false }, 'win32')).toContain('找不到可用的麥克風')
    expect(describeRecordingStartError(err('NotFoundError'), { camera: false, mic: true }, 'win32')).toContain('找不到可用的相機')
    expect(describeRecordingStartError(err('NotFoundError'), { camera: false, mic: false }, 'win32')).toContain('相機和麥克風')
    expect(describeRecordingStartError(err('NotFoundError'), { camera: null, mic: null }, 'win32')).toContain('相機或麥克風')
  })
  it('被占用:點名常見的程式', () => {
    expect(describeRecordingStartError(err('NotReadableError'), both, 'win32')).toContain('OBS')
  })
  it('不認得的錯誤:帶原文', () => {
    expect(describeRecordingStartError(new Error('boom'), both, 'win32')).toContain('boom')
  })
})
