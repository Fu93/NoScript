import { describe, expect, it, vi } from 'vitest'
import { createMacCaptureController, parseWindowId, type PrivateCaptureFfi } from '../macCapture'

/** 假的 ffi:記錄每一次呼叫,可指定各種失敗。 */
function fakeFfi(over: Partial<PrivateCaptureFfi> = {}): PrivateCaptureFfi & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    mainConnectionId: () => (calls.push('cid'), 7),
    createRegion: (w, h) => (calls.push(`region ${w}x${h}`), { r: 1 }),
    releaseRegion: () => void calls.push('release'),
    setExcludeShape: (cid, wid, region) => (calls.push(`set ${cid} ${wid} ${region ? 'region' : 'null'}`), 0),
    ...over
  }
}
const base = { platform: 'darwin', isMas: false, buildEnabled: true, log: () => undefined }
const target = { windowId: 42, width: 720, height: 260 }

describe('parseWindowId:Electron getMediaSourceId 的 window:<id>:<n>', () => {
  it('取出 CGWindowID', () => {
    expect(parseWindowId('window:12345:0')).toBe(12345)
  })
  it('格式不對 → null', () => {
    for (const s of ['', 'screen:1:0', 'window:abc:0', 'window:0:0', 'window:-5:0', 'x']) expect(parseWindowId(s)).toBeNull()
  })
})

describe('macCapture controller:安全邊界', () => {
  it('非 darwin:不載入、不呼叫 ffi,狀態 unsupported/not-darwin', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, platform: 'win32', loadFfi })
    const s = await c.apply(target, true)
    expect(loadFfi).not.toHaveBeenCalled()
    expect(s).toMatchObject({ state: 'unsupported', reason: 'not-darwin' })
  })
  it('Linux 同樣不呼叫', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, platform: 'linux', loadFfi })
    await c.apply(target, true)
    expect(loadFfi).not.toHaveBeenCalled()
  })
  it('Mac App Store(process.mas):即使開關為開也完全不載入、不呼叫', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, isMas: true, loadFfi })
    const s = await c.apply(target, true)
    expect(loadFfi).not.toHaveBeenCalled()
    expect(s).toMatchObject({ state: 'unsupported', reason: 'mas-build' })
  })
  it('建置旗標關閉(MAS 建置會關):不載入、不呼叫', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, buildEnabled: false, loadFfi })
    const s = await c.apply(target, true)
    expect(loadFfi).not.toHaveBeenCalled()
    expect(s).toMatchObject({ state: 'unsupported', reason: 'disabled-by-build' })
  })
  it('開關關閉且從未啟用過:完全不碰 ffi', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, loadFfi })
    const s = await c.apply(target, false)
    expect(loadFfi).not.toHaveBeenCalled()
    expect(s).toMatchObject({ state: 'off', reason: 'user-off' })
  })
})

describe('macCapture controller:啟用與關閉', () => {
  it('啟用:以視窗大小建立區域、呼叫 setExcludeShape、釋放區域,回報 enabled', async () => {
    const ffi = fakeFfi()
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    const s = await c.apply(target, true)
    expect(s).toMatchObject({ state: 'enabled', reason: 'applied' })
    expect(ffi.calls).toEqual(['cid', 'region 720x260', 'set 7 42 region', 'release'])
    expect(c.status().state).toBe('enabled')
  })
  it('ffi 只載入一次(重複套用、改尺寸重套都共用)', async () => {
    const loadFfi = vi.fn(async () => fakeFfi())
    const c = createMacCaptureController({ ...base, loadFfi })
    await c.apply(target, true)
    await c.apply({ ...target, width: 800 }, true)
    expect(loadFfi).toHaveBeenCalledTimes(1)
  })
  it('啟用過再關閉:以 null 區域清除(只清一次),回報 off', async () => {
    const ffi = fakeFfi()
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    await c.apply(target, true)
    ffi.calls.length = 0
    const s = await c.apply(target, false)
    expect(ffi.calls).toEqual(['cid', 'set 7 42 null'])
    expect(s.state).toBe('off')
    ffi.calls.length = 0
    await c.apply(target, false)
    expect(ffi.calls).toEqual([])
  })
})

describe('macCapture controller:失敗一律降級、不拋出', () => {
  it('找不到符號 → unavailable/symbol-missing', async () => {
    const c = createMacCaptureController({
      ...base,
      loadFfi: async () => {
        throw new Error('symbol-missing:CGSSetWindowCaptureExcludeShape')
      }
    })
    const s = await c.apply(target, true)
    expect(s).toMatchObject({ state: 'unavailable', reason: 'symbol-missing' })
    expect(s.detail).toContain('CGSSetWindowCaptureExcludeShape')
  })
  it('原生模組載入失敗(例如該架構的二進位不存在)→ unavailable/ffi-load-failed', async () => {
    const c = createMacCaptureController({
      ...base,
      loadFfi: async () => {
        throw new Error("Cannot find module 'koffi'")
      }
    })
    expect(await c.apply(target, true)).toMatchObject({ state: 'unavailable', reason: 'ffi-load-failed' })
  })
  it('載入失敗只嘗試一次,不會每次設定變更都重試', async () => {
    const loadFfi = vi.fn(async () => {
      throw new Error('boom')
    })
    const c = createMacCaptureController({ ...base, loadFfi })
    await c.apply(target, true)
    await c.apply(target, true)
    expect(loadFfi).toHaveBeenCalledTimes(1)
  })
  it('沒有視窗 id → failed/no-window-id,且不呼叫私有符號', async () => {
    const ffi = fakeFfi()
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    const s = await c.apply({ ...target, windowId: null }, true)
    expect(s).toMatchObject({ state: 'failed', reason: 'no-window-id' })
    expect(ffi.calls).toEqual([])
  })
  it('CGError 非 0 → failed/cg-error(附錯誤碼),並釋放區域', async () => {
    const ffi = fakeFfi({ setExcludeShape: () => 1001 })
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    const s = await c.apply(target, true)
    expect(s).toMatchObject({ state: 'failed', reason: 'cg-error' })
    expect(s.detail).toContain('1001')
  })
  it('呼叫途中丟例外 → failed/exception,不向外拋', async () => {
    const ffi = fakeFfi({
      setExcludeShape: () => {
        throw new Error('segfault-ish')
      }
    })
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    await expect(c.apply(target, true)).resolves.toMatchObject({ state: 'failed', reason: 'exception' })
  })
  it('清除時丟例外也不向外拋', async () => {
    let n = 0
    const ffi = fakeFfi({
      setExcludeShape: () => {
        if (++n === 2) throw new Error('x')
        return 0
      }
    })
    const c = createMacCaptureController({ ...base, loadFfi: async () => ffi })
    await c.apply(target, true)
    await expect(c.apply(target, false)).resolves.toMatchObject({ state: 'failed' })
  })
  it('失敗與降級都會留日誌', async () => {
    const log = vi.fn()
    const c = createMacCaptureController({ ...base, log, loadFfi: async () => { throw new Error('nope') } })
    await c.apply(target, true)
    expect(log).toHaveBeenCalled()
  })
})