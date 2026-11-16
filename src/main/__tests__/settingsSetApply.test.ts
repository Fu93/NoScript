import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, IPC } from '@shared/types'
import { patchTouchesOverlayWindow } from '@shared/overlayShapes'
import { state } from '../state'
import { registerIpc } from '../ipc'

/**
 * settingsSetApply.test.ts — SettingsSet 的「原生視窗套用閘」。
 *
 * ## 這裡守的是哪個缺陷
 * 設定頁每敲一個字都是一次 SettingsSet,而 main 端原本**無條件**呼叫
 * applyOverlayWindowSettings —— 每次 3 個原生視窗呼叫(setContentProtection /
 * setIgnoreMouseEvents / setAlwaysOnTop)加尺寸比對,與 patch 內容無關也照跑。
 * 第十輪真機實測:10 次不相干寫入 = 10/10/10 次原生呼叫。
 *
 * ## 為什麼測 handler 而不只是 predicate
 * typecheck 把閘寫錯(或乾脆刪掉)都完全看不見 —— 與診斷報告那組測試同一課:
 * 契約要攔在**被註冊的 IPC handler** 上。這裡同時反向釘住:閘不能連
 * 「真的該套用」的視窗鍵也擋掉(那會讓 clickThrough/形態變更靜默失效),
 * 也不能擋掉 broadcast(renderer 收不到資料比多打一次原生呼叫嚴重得多)。
 */
const m = vi.hoisted(() => ({
  apply: vi.fn(),
  sent: [] as Array<{ channel: string; payload: unknown }>,
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  fakeWin: {
    // broadcastSettings 會查 isDestroyed(防「已銷毀視窗」競態,見 state.ts)
    isDestroyed: (): boolean => false,
    webContents: {
      send: (channel: string, payload: unknown): void => {
        m.sent.push({ channel, payload })
      }
    }
  }
}))

vi.mock('electron', () => ({
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn(), isRegistered: vi.fn(() => false), unregisterAll: vi.fn() },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      m.ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  },
  app: { getPath: vi.fn(() => ''), getVersion: () => '0.2.0-test', isPackaged: false },
  // broadcastSettings 直接對每扇視窗 send:給一扇假視窗,閘就不能連帶擋掉 broadcast
  BrowserWindow: { getAllWindows: () => [m.fakeWin] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  dialog: {},
  screen: { getAllDisplays: () => [] },
  session: { defaultSession: {} },
  shell: {}
}))

vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  applyOverlayWindowSettings: () => m.apply(),
  setOverlayVisible: vi.fn(),
  ensureOverlayOnScreen: vi.fn()
}))

/** 每次都重新註冊:清掉上一輪的 handler 與呼叫紀錄。 */
function callSettingsSet(patch: unknown): unknown {
  const h = m.ipcHandlers.get(IPC.SettingsSet)
  expect(h, 'settings:set handler 必須已註冊').toBeTypeOf('function')
  return h?.({}, patch)
}

describe('SettingsSet 的原生視窗套用閘', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    m.apply.mockClear()
    m.sent.length = 0
    m.ipcHandlers.clear()
    state.settings = structuredClone(DEFAULT_SETTINGS)
    registerIpc()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('與視窗無關的 patch:不碰原生視窗,但設定照改、broadcast 照發', () => {
    for (const patch of [{ stt: { language: 'ja' } }, { personal: { fontSize: 26 } }]) {
      m.apply.mockClear()
      m.sent.length = 0
      const returned = callSettingsSet(patch) as typeof DEFAULT_SETTINGS
      expect(m.apply, `不該為 ${JSON.stringify(patch)} 跑原生視窗套用`).not.toHaveBeenCalled()
      expect(m.sent.length, 'broadcast 不能被閘擋掉(renderer 要的資料照發)').toBeGreaterThan(0)
      expect(m.sent[0].channel).toBe(IPC.OverlaySettingsChanged)
      expect(returned).toBe(state.settings)
    }
    expect(state.settings.stt.language, 'handler 必須真的完成(不是被閘中斷)').toBe('ja')
  })

  it('overlay 的 renderer-only 鍵(rate/fontPx/displayMode):不碰原生視窗', () => {
    for (const patch of [{ rate: 1.2 }, { fontSize: 24 }, { displayMode: 'page' }]) {
      m.apply.mockClear()
      callSettingsSet({ overlay: patch })
      expect(m.apply, `overlay.${Object.keys(patch)[0]} 不影響視窗`).not.toHaveBeenCalled()
    }
  })

  it('overlay 的視窗鍵:每一鍵都必須照常套用(閘不能過度)', () => {
    const windowKeys = [
      'captureProtected',
      'macPrivateCapture',
      'clickThrough',
      'alwaysOnTop',
      'compact',
      'lensMode',
      'pillScale',
      'width',
      'height'
    ]
    for (const k of windowKeys) {
      m.apply.mockClear()
      callSettingsSet({ overlay: { [k]: ['pillScale', 'width', 'height'].includes(k) ? 1 : true } })
      expect(m.apply, `overlay.${k} 影響原生視窗,必須套用`).toHaveBeenCalledTimes(1)
    }
  })

  it('規格之外的 patch 形狀:閘回 false(不因形狀髒就誤觸原生呼叫)', () => {
    expect(patchTouchesOverlayWindow(null)).toBe(false)
    expect(patchTouchesOverlayWindow([1, 2])).toBe(false)
    expect(patchTouchesOverlayWindow('x')).toBe(false)
    expect(patchTouchesOverlayWindow({ overlay: null })).toBe(false)
    expect(patchTouchesOverlayWindow({ overlay: 'compact' })).toBe(false)
  })

  it('predicate 與 handler 同側:不相干頂層鍵一律 false', () => {
    expect(patchTouchesOverlayWindow({ stt: { language: 'ja' } })).toBe(false)
    expect(patchTouchesOverlayWindow({ ai: { provider: 'groq' } })).toBe(false)
    expect(patchTouchesOverlayWindow({ hotkeys: { speedUp: 'F9' } })).toBe(false)
    expect(patchTouchesOverlayWindow({ overlay: { rate: 1.2 } })).toBe(false)
  })
})
