import { describe, expect, it } from 'vitest'
import {
  captureNotice,
  CAPTURE_EVENT_NAME,
  isTrackDeviceGone,
  type CaptureInterruptionCause,
  type CapturingTrack
} from '../captureNotice'
import { isOverlayWindow } from '../windowRole'

/**
 * captureNotice —— 「擷取被中斷了」要對使用者說的那一句話。
 *
 * 這一組測的是**訊息本身**,不是事件綁定(那是 captureHealth.ts 的職責,
 * 要真的拔一條耳機才驗得到)。會這樣切,是因為真正容易做錯的是「哪一種中斷
 * 要說什麼話」:把音訊的中斷講成錄影、或把「有可能」講成「壞了」,都不會讓
 * 任何東西紅,只會讓使用者下次不再相信這些提示。
 */
describe('captureNotice', () => {
  it('音訊中斷(裝置被系統靜音)必須說出下一步,而且不含裝置名稱', () => {
    const n = captureNotice('interrupted', 'audio', 'device-mute')
    expect(n.toastKind).toBe('error')
    // 「停止」「開始」是使用者唯一做得到的動作;只報告狀態等於叫他發呆。
    expect(n.message).toContain('停止')
    expect(n.message).toContain('開始')
    expect(n.log).toBe(true)
    expect(n.fields).toEqual({ capture: 'audio', cause: 'device-mute' })
  })

  it('視訊中斷說的是錄影,不是逐字稿(共用一句話會把人導去錯的地方)', () => {
    const n = captureNotice('interrupted', 'video', 'source-ended')
    expect(n.message).toContain('錄影')
    expect(n.message).not.toContain('逐字稿')
  })

  it('四種成因各自有自己的訊息(不能四種都回同一句)', () => {
    const causes: CaptureInterruptionCause[] = [
      'device-mute',
      'source-ended',
      'system-resume',
      'device-removed'
    ]
    const msgs = causes.map((c) => captureNotice('interrupted', 'audio', c).message)
    expect(new Set(msgs).size).toBe(4)
  })

  it('「裝置不見了」說出下一步,而且說的是裝置本身而不是音量', () => {
    const n = captureNotice('interrupted', 'audio', 'device-removed')
    expect(n.toastKind).toBe('error')
    expect(n.message).toContain('停止')
    expect(n.message).toContain('開始')
    expect(n.log).toBe(true)
    expect(n.fields).toEqual({ capture: 'audio', cause: 'device-removed' })
  })

  it('成因缺省時落到最常見的「裝置被靜音」,而不是一句沒有下一步的通用話', () => {
    const n = captureNotice('interrupted', 'audio')
    expect(n.fields.cause).toBe('device-mute')
    expect(n.message).toContain('停止')
  })

  it('恢復是成功訊息,而且會記事件(兩者要回答的問題不同)', () => {
    const n = captureNotice('recovered', 'audio')
    expect(n.toastKind).toBe('success')
    expect(n.log).toBe(true)
    expect(n.fields.cause).toBe('recovered')
  })

  it('睡醒但看起來沒事:條件句,而且**不**記事件(不把「有可能」寫進錯誤統計)', () => {
    const n = captureNotice('resume-unverified', 'audio')
    expect(n.toastKind).toBe('info')
    expect(n.log).toBe(false)
    expect(n.message).toContain('若')
  })

  it('事件名與 EventName 契約一致(型別會擋,這裡釘住字串值本身)', () => {
    expect(CAPTURE_EVENT_NAME.interrupted).toBe('capture_interrupted')
    expect(CAPTURE_EVENT_NAME.recovered).toBe('capture_recovered')
  })
})

/**
 * isTrackDeviceGone —— 裝置清單變動之後要不要示警。
 *
 * 這一組是補上「第四種中斷」時最貴的部分。誤報的代價不是「多一句話」:
 * 它會在錄音中途跳一張紅色的卡片,而使用者下次就不相信這些提示了 ——
 * 所以下面這些不該示警的情形與該示警的情形一樣重要。
 */
describe('isTrackDeviceGone', () => {
  const track = (patch: Partial<CapturingTrack> = {}): CapturingTrack => ({
    kind: 'audio',
    deviceId: 'mic-1',
    readyState: 'live',
    muted: false,
    ...patch
  })

  it('軌還活著、而它的裝置不在清單上 → 示警(這是唯一一個沒有事件可聽的情形)', () => {
    expect(isTrackDeviceGone(track(), ['speaker-a', 'mic-2'])).toBe(true)
  })

  it('裝置還在清單上 → 不示警(使用者只是換了預設裝置)', () => {
    expect(isTrackDeviceGone(track(), ['mic-1', 'mic-2'])).toBe(false)
  })

  it('拿不到裝置清單(enumerateDevices 回空/失敗)→ 不示警:那是「看不到」不是「不見了」', () => {
    expect(isTrackDeviceGone(track(), [])).toBe(false)
  })

  it('軌沒有 deviceId(螢幕擷取就是這樣)→ 不示警', () => {
    expect(isTrackDeviceGone(track({ deviceId: '' }), ['mic-2'])).toBe(false)
  })

  it('軌已經 ended / 已經 muted → 不示警(那兩條路各自會示警,重複示警會讓人以為出了很多次事)', () => {
    expect(isTrackDeviceGone(track({ readyState: 'ended' }), ['mic-2'])).toBe(false)
    expect(isTrackDeviceGone(track({ muted: true }), ['mic-2'])).toBe(false)
  })

  it('只有音訊參與判斷:視訊的 deviceId 語意不同(螢幕擷取與攝影機共用同一個 kind)', () => {
    expect(isTrackDeviceGone(track({ kind: 'video' }), ['mic-2'])).toBe(false)
  })
})

describe('isOverlayWindow', () => {
  it('dev 的 #/overlay 與打包的 #overlay 都要認(兩種產生方式不同)', () => {
    expect(isOverlayWindow('#/overlay')).toBe(true)
    expect(isOverlayWindow('#overlay')).toBe(true)
  })

  it('主視窗的各種 hash 都不是浮層', () => {
    for (const h of ['', '#', '#/', '#/settings', '#/record', '#/scripts']) {
      expect(isOverlayWindow(h), h).toBe(false)
    }
  })
})
