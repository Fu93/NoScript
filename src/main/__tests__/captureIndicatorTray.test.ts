/**
 * captureIndicatorTray.test.ts — 環境指示訊號的**三個表面**,以及主視窗缺席時的那一個。
 *
 * ## 這裡守的是哪個缺陷
 *
 * `IPC.WindowCaptureIndicator` 進來之後有三件事要做:視窗標題、工作列閃爍、系統匣圖示。
 * 前兩件需要主視窗,第三件**不需要** —— 而「錄影中把主視窗關掉」正是使用者真的會做的事
 * (簡報中關掉主視窗是這個 App 的常見用法,見 UX_FINDINGS 第三輪 P0-2)。
 *
 * 把匣圖示寫在 `if (!win) return` 之後的話,那一刻三個表面會**同時**消失,而全世界
 * 只剩「匣圖示」還說得出「還在錄」。那個缺陷在單元測試裡不會自己現身:把匣那一行
 * 搬到守衛後面,所有既有的測試仍然是綠的 —— 除非有一條測試專門問這個順序。
 *
 * 為什麼測被註冊的 handler(而不是測 tray.ts 的函式):接線的順序只存在於 handler 裡。
 * 這一組與 settingsSetApply.test.ts 同一個理由 —— 契約要攔在註冊的那一層。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/types'

const m = vi.hoisted(() => ({
  trayIndicator: vi.fn(),
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn(), isRegistered: vi.fn(() => false), unregisterAll: vi.fn() },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      m.ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  },
  app: { getPath: vi.fn(() => ''), getVersion: () => '0.2.0-test', isPackaged: false, quit: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  dialog: {},
  screen: { getAllDisplays: () => [] },
  session: { defaultSession: {} },
  shell: {},
  powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: () => true }
}))

/** windows.ts 的視窗操作在這一組不需要真的發生(handler 只碰 state.mainWindow 那個 stub)。 */
vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  applyOverlayMinSize: vi.fn(),
  applyOverlayWindowSettings: vi.fn(),
  setOverlayVisible: vi.fn(),
  recenterOverlay: vi.fn(),
  cancelCloseRequest: vi.fn(),
  forceCloseMainWindow: vi.fn(),
  showMainWindow: vi.fn()
}))

/** 匣端只驗「有沒有被叫、叫了什麼」—— 換圖與 tooltip 的行為在 tray.test.ts 裡。 */
vi.mock('../tray', () => ({
  setTrayCaptureIndicator: (active: boolean, label?: string) => m.trayIndicator(active, label)
}))

const { state } = await import('../state')
const { registerIpc } = await import('../ipc')

interface WindowStub {
  isDestroyed: () => boolean
  setTitle: ReturnType<typeof vi.fn>
  flashFrame: ReturnType<typeof vi.fn>
}

function windowStub(destroyed = false): WindowStub {
  return { isDestroyed: () => destroyed, setTitle: vi.fn(), flashFrame: vi.fn() }
}

/** 每次都重新註冊:清掉上一輪的 handler 與呼叫紀錄。 */
function fireIndicator(payload: { active: boolean; label?: string }): void {
  m.ipcHandlers.clear()
  m.trayIndicator.mockReset()
  registerIpc()
  const handler = m.ipcHandlers.get(IPC.WindowCaptureIndicator)
  if (!handler) throw new Error('WindowCaptureIndicator 沒有被註冊')
  handler({}, payload)
}

beforeEach(() => {
  m.trayIndicator.mockReset()
  m.ipcHandlers.clear()
  state.mainWindow = null
})

describe('環境指示:視窗在的時候', () => {
  it('三個表面都動:標題、工作列閃爍、匣圖示', () => {
    const win = windowStub()
    state.mainWindow = win as never

    fireIndicator({ active: true, label: '● 錄影中 — 真詞 ScriptZen' })

    expect(win.setTitle).toHaveBeenCalledWith('● 錄影中 — 真詞 ScriptZen')
    expect(win.flashFrame).toHaveBeenCalledWith(true)
    expect(m.trayIndicator).toHaveBeenCalledWith(true, '● 錄影中 — 真詞 ScriptZen')
  })

  it('結束時標題還原,匣指示帶著 active=false 送出去', () => {
    const win = windowStub()
    state.mainWindow = win as never

    fireIndicator({ active: false })

    expect(win.setTitle).toHaveBeenCalledWith('真詞 ScriptZen')
    expect(win.flashFrame).toHaveBeenCalledWith(false)
    expect(m.trayIndicator).toHaveBeenCalledWith(false, undefined)
  })
})

describe('環境指示:主視窗不在了(錄影中關掉主視窗)', () => {
  it('匣圖示仍然要被更新 —— 它是那一刻唯一還說得出「還在錄」的地方', () => {
    state.mainWindow = null

    fireIndicator({ active: true, label: '● 錄影中 — 真詞 ScriptZen' })

    expect(
      m.trayIndicator,
      '主視窗缺席時整條指示被 return 掉了:使用者會以為錄影已經停止'
    ).toHaveBeenCalledWith(true, '● 錄影中 — 真詞 ScriptZen')
  })

  it('視窗存在但已經被銷毀時也一樣', () => {
    state.mainWindow = windowStub(true) as never

    fireIndicator({ active: true, label: '● 錄音中 — 真詞 ScriptZen' })

    expect(m.trayIndicator).toHaveBeenCalledWith(true, '● 錄音中 — 真詞 ScriptZen')
  })
})
