/**
 * captureHealth 的生命週期(2026-10-20 資源量測抓到的兩件事):
 *  1. `devicechange` 監聽只在有軌擷取時掛著 —— 掛著就讓 Chromium 起 Video Capture + Audio Service
 *     兩個工具行程(Windows 實測約 49 MB),不開相機/麥克風的使用者不該付。
 *  2. App 自己 stop() 的軌要移出觀察清單 —— stop() 不觸發 'ended',留著的死軌會讓
 *     睡眠喚醒時對早就結束的擷取跳「中斷」提示。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('../reportError', () => ({ reportEvent: vi.fn() }))

class FakeTrack extends EventTarget {
  kind = 'audio'
  muted = false
  readyState: 'live' | 'ended' = 'live'
  stop(): void {
    this.readyState = 'ended'
  }
  getSettings(): { deviceId: string } {
    return { deviceId: 'mic-1' }
  }
}
const listeners = new Set<unknown>()
let resumed: (() => void) | null = null
const md = {
  addEventListener: (t: string, fn: unknown) => t === 'devicechange' && listeners.add(fn),
  removeEventListener: (t: string, fn: unknown) => t === 'devicechange' && listeners.delete(fn),
  getUserMedia: async () => {
    const tr = new FakeTrack()
    return { getTracks: () => [tr], track: tr }
  },
  enumerateDevices: async () => []
}

let mod: typeof import('../captureHealth')
let toastMod: typeof import('../toast')
beforeAll(async () => {
  vi.stubGlobal('MediaStreamTrack', FakeTrack)
  vi.stubGlobal('navigator', { mediaDevices: md })
  vi.stubGlobal('window', { location: { hash: '' }, api: { onSystemResumed: (fn: () => void) => (resumed = fn) } })
  mod = await import('../captureHealth')
  toastMod = await import('../toast')
  mod.installCaptureHealth()
})

describe('captureHealth 生命週期', () => {
  it('安裝後、還沒有任何擷取:不掛 devicechange', () => {
    expect(mod.__captureHealthState()).toEqual({ live: 0, deviceListener: false })
    expect(listeners.size).toBe(0)
  })

  it('開始擷取才掛;App 自己 stop() 之後移出清單並拔掉監聽', async () => {
    const s = (await navigator.mediaDevices.getUserMedia({ audio: true })) as unknown as { track: FakeTrack }
    await Promise.resolve()
    expect(mod.__captureHealthState()).toEqual({ live: 1, deviceListener: true })
    expect(listeners.size).toBe(1)
    s.track.stop()
    expect(mod.__captureHealthState()).toEqual({ live: 0, deviceListener: false })
    expect(listeners.size).toBe(0)
  })

  it('擷取都結束後睡眠喚醒:不對已結束的擷取跳任何提示', async () => {
    const s = (await navigator.mediaDevices.getUserMedia({ audio: true })) as unknown as { track: FakeTrack }
    await Promise.resolve()
    s.track.stop()
    vi.mocked(toastMod.toast.error).mockClear()
    vi.mocked(toastMod.toast.info).mockClear()
    resumed?.()
    expect(toastMod.toast.error).not.toHaveBeenCalled()
    expect(toastMod.toast.info).not.toHaveBeenCalled()
  })
})
