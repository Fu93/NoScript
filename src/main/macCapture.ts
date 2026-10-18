/**
 * macCapture.ts(main)— 以注入式 ffi 呼叫 CoreGraphics 私有符號,把浮層視窗排除在系統擷取之外。
 *
 * 做法照 Chromium 的 native_widget_ns_window_bridge.mm:
 *   CGSMainConnectionID() → cid
 *   CGRegionCreateWithRect(CGRect{0,0,w,h}) → region(視窗座標、原點 0)
 *   CGSSetWindowCaptureExcludeShape(cid, windowId, region);傳 null 即清除
 *   CFRelease(region)
 *
 * 未實機驗證:開發者沒有 Mac,以上只依 Chromium 原始碼與研究推導,從未在真機執行。
 * 這是私有 API:違反 Mac App Store 審查,因此 mas 建置必須完全不含、不呼叫(見下三道保險)。
 *
 * 安全邊界(全部由單元測試以假 ffi 驗證):
 *   1. 非 darwin → 不載入 ffi。
 *   2. process.mas === true → 不載入 ffi。
 *   3. 建置旗標 buildEnabled === false(MAS 建置的編譯期旗標)→ 不載入 ffi。
 *   4. 使用者開關關閉且從未啟用過 → 不碰 ffi。
 *   5. 任何失敗(符號缺失、載入失敗、CGError、例外)→ 降級並回報狀態,絕不向外拋。
 */
import type { MacCaptureReason, MacCaptureStatus } from '../shared/macCapture'

export interface PrivateCaptureFfi {
  mainConnectionId(): number
  /** 建立原點為 0、大小為 w×h 的區域 */
  createRegion(width: number, height: number): unknown
  releaseRegion(region: unknown): void
  /** 回傳 CGError(0 = 成功);region 為 null 表示清除 */
  setExcludeShape(cid: number, windowId: number, region: unknown | null): number
}

export interface MacCaptureTarget {
  windowId: number | null
  width: number
  height: number
}

export interface MacCaptureDeps {
  platform: string
  isMas: boolean
  /** 編譯期旗標;MAS 建置為 false */
  buildEnabled: boolean
  /** 只會在三道保險都通過、且使用者開啟時才呼叫,且只呼叫一次 */
  loadFfi: () => Promise<PrivateCaptureFfi>
  log: (message: string) => void
}

export interface MacCaptureController {
  apply(target: MacCaptureTarget, enabled: boolean): Promise<MacCaptureStatus>
  status(): MacCaptureStatus
}

/** Electron BrowserWindow.getMediaSourceId() 形如 "window:<CGWindowID>:0" */
export function parseWindowId(sourceId: string): number | null {
  const m = /^window:(\d+):\d+$/.exec(sourceId)
  if (!m) return null
  const n = Number(m[1])
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function createMacCaptureController(deps: MacCaptureDeps): MacCaptureController {
  let ffi: PrivateCaptureFfi | null = null
  let loadError: MacCaptureStatus | null = null
  let appliedWindowId: number | null = null
  let current: MacCaptureStatus

  const st = (state: MacCaptureStatus['state'], reason: MacCaptureReason, detail?: string): MacCaptureStatus => ({
    state,
    reason,
    ...(detail ? { detail } : {})
  })

  function blocked(): MacCaptureStatus | null {
    if (deps.platform !== 'darwin') return st('unsupported', 'not-darwin')
    if (deps.isMas) return st('unsupported', 'mas-build')
    if (!deps.buildEnabled) return st('unsupported', 'disabled-by-build')
    return null
  }
  current = blocked() ?? st('off', 'user-off')

  async function ensureFfi(): Promise<PrivateCaptureFfi | null> {
    if (ffi) return ffi
    if (loadError) return null
    try {
      ffi = await deps.loadFfi()
      return ffi
    } catch (e) {
      const m = msg(e)
      const sym = /^symbol-missing:(.*)$/.exec(m)
      loadError = sym ? st('unavailable', 'symbol-missing', sym[1]) : st('unavailable', 'ffi-load-failed', m)
      deps.log(`[macCapture] 降級:${loadError.reason} ${loadError.detail ?? ''}`)
      return null
    }
  }

  async function apply(target: MacCaptureTarget, enabled: boolean): Promise<MacCaptureStatus> {
    try {
      const b = blocked()
      if (b) return (current = b)

      if (!enabled) {
        if (appliedWindowId === null || !ffi) return (current = st('off', 'user-off'))
        const wid = appliedWindowId
        appliedWindowId = null
        try {
          const err = ffi.setExcludeShape(ffi.mainConnectionId(), wid, null)
          if (err !== 0) {
            deps.log(`[macCapture] 清除回傳 CGError ${err}`)
            return (current = st('failed', 'cg-error', `清除時 CGError ${err}`))
          }
        } catch (e) {
          deps.log(`[macCapture] 清除失敗:${msg(e)}`)
          return (current = st('failed', 'exception', msg(e)))
        }
        return (current = st('off', 'user-off'))
      }

      const f = await ensureFfi()
      if (!f) return (current = loadError as MacCaptureStatus)
      if (target.windowId === null) {
        deps.log('[macCapture] 取不到視窗 id')
        return (current = st('failed', 'no-window-id'))
      }
      let region: unknown = null
      try {
        const cid = f.mainConnectionId()
        region = f.createRegion(Math.max(1, Math.round(target.width)), Math.max(1, Math.round(target.height)))
        const err = f.setExcludeShape(cid, target.windowId, region)
        if (err !== 0) {
          deps.log(`[macCapture] CGSSetWindowCaptureExcludeShape 回傳 CGError ${err}`)
          return (current = st('failed', 'cg-error', `CGError ${err}`))
        }
        appliedWindowId = target.windowId
        return (current = st('enabled', 'applied'))
      } finally {
        if (region) {
          try {
            f.releaseRegion(region)
          } catch (e) {
            deps.log(`[macCapture] 釋放區域失敗:${msg(e)}`)
          }
        }
      }
    } catch (e) {
      deps.log(`[macCapture] 例外:${msg(e)}`)
      return (current = st('failed', 'exception', msg(e)))
    }
  }

  return { apply, status: () => current }
}