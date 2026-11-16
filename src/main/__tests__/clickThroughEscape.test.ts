/**
 * clickThroughEscape.test.ts — 滑鼠穿透的**出口**。
 *
 * 為什麼這幾條要存在(2026-10-16 的真實回報:開啟穿透後「卡死」,只能強制結束程式):
 *   穿透是**單向門** —— `setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件,
 *   工具列 / 狀態點 / 底欄全部到不了。原本唯一的解除入口是主視窗設定頁的那顆開關,
 *   而它在真實情境裡等於不存在:浮層蓋在簡報軟體上、主視窗在另一台螢幕或最小化,
 *   使用者當下的處置就是工作管理員。
 *   現在兩顆熱鍵都算出口 —— 任何一次「把浮層藏起來或叫出來」都取回滑鼠。
 *
 * 為什麼驗行為而不是驗原始碼字串:問的是**真的傳進 Electron 的那個旗標**
 * (`setIgnoreMouseEvents` 的參數)、有沒有落盤、有沒有廣播給浮層。
 * 字串檢查會在搬函式或改寫法的時候安靜地變成假綠。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { DEFAULT_SETTINGS, IPC } from '@shared/types'

/** 落盤走 mock:這一組要驗的是「有沒有要求落盤」,不是檔案內容(而且不該在測試裡寫磁碟)。
 *  releaseClickThrough 走節流版(事件路徑不能同步 throw,見 windows.ts);退出時
 *  will-quit 的 flushSettingsSave 會把 pending 沖出去,「活過重啟」的不變量不變。 */
const saveSettingsMock = vi.fn()
const saveSettingsThrottledMock = vi.fn()
vi.mock('../settings', () => ({
  saveSettings: (s: unknown) => saveSettingsMock(s),
  saveSettingsThrottled: (s: unknown) => saveSettingsThrottledMock(s)
}))

beforeEach(() => {
  vi.resetModules()
  saveSettingsMock.mockReset()
  saveSettingsThrottledMock.mockReset()
})

/**
 * 浮層視窗的 stub。`setIgnoreMouseEvents` 與 `hide` / `showInactive` 都被攔下來 ——
 * 它們正是「滑鼠拿不拿得回來」在原生層的兩個動作。
 */
function makeStub() {
  const instances: Array<Record<string, unknown>> = []
  class StubWindow {
    static getAllWindows = (): unknown[] => instances
    static created: Array<Record<string, unknown>> = []
    visible = false
    webContents = { send: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn() }
    on = vi.fn()
    once = vi.fn()
    isDestroyed = () => false
    setAlwaysOnTop = vi.fn()
    setContentProtection = vi.fn()
    setIgnoreMouseEvents = vi.fn()
    setBackgroundColor = vi.fn()
    setMinimumSize = vi.fn()
    getSize = () => [720, 260]
    setSize = vi.fn()
    isResizable = () => true
    setResizable = vi.fn()
    /** 這一組的重點之一:視窗「在不在畫面上」 */
    isVisible = () => this.visible
    showInactive = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    getPosition = () => [0, 0]
    setPosition = vi.fn()
    getBounds = () => ({ x: 0, y: 0, width: 720, height: 260 })
    loadFile = vi.fn()
    loadURL = vi.fn()
    constructor(options: Record<string, unknown>) {
      StubWindow.created.push(options)
      instances.push(this as unknown as Record<string, unknown>)
    }
  }
  return { StubWindow, instances }
}

/** 建好浮層視窗,回傳模組、state、實際的視窗 stub。 */
async function createOverlay(stub: ReturnType<typeof makeStub>) {
  vi.resetModules()
  vi.doMock('electron', () => ({
    app: {
      isPackaged: false,
      getPath: vi.fn(() => '/tmp'),
      getVersion: () => '0.2.0-test',
      quit: vi.fn()
    },
    BrowserWindow: stub.StubWindow,
    dialog: { showMessageBox: vi.fn() },
    screen: {
      // 一台覆蓋滿整個工作區的螢幕:ensureOverlayOnScreen 會直接放行
      getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 0, width: 1000, height: 800 } }],
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } })
    },
    shell: {}
  }))
  const windows = await import('../windows')
  const state = await import('../state').then((m) => m.state)
  state.settings = structuredClone(DEFAULT_SETTINGS)
  state.mainWindow = null
  state.overlayWindow = null
  windows.createOverlayWindow()
  const win = stub.instances[0] as unknown as {
    setIgnoreMouseEvents: { mock: { calls: unknown[][] } }
    webContents: { send: { mock: { calls: unknown[][] } } }
    hide: { mock: { calls: unknown[][] } }
  }
  return { windows, state, win }
}

/** 把「現在是不是真的穿透」問到底層:最後一次原生呼叫的參數是什麼。 */
const latched = (win: ReturnType<typeof makeStub>['instances'][number]): boolean => {
  const calls = (win as unknown as { setIgnoreMouseEvents: { mock: { calls: unknown[][] } } })
    .setIgnoreMouseEvents.mock.calls
  return calls.length > 0 && calls[calls.length - 1][0] === true
}

describe('穿透的出口:把浮層藏起來或叫出來都取回滑鼠', () => {
  it('隱藏浮層(**一步**的出口)會解除穿透,而且真的傳進原生層', async () => {
    const stub = makeStub()
    const { windows, state, win } = await createOverlay(stub)
    state.settings.overlay.clickThrough = true
    windows.applyOverlayWindowSettings()
    expect(latched(stub.instances[0]), '前提:穿透真的開了').toBe(true)

    windows.setOverlayVisible(false)

    expect(state.settings.overlay.clickThrough, '隱藏之後設定裡仍然是穿透中 → 下次顯示時又不能點').toBe(false)
    expect(latched(stub.instances[0]), '旗標關了但沒告訴 Windows,滑鼠還是穿透的').toBe(false)
    expect(win.hide.mock.calls, '浮層必須真的收起來 —— 它是「浮層一走開滑鼠就回來」的前提').toHaveLength(1)
  })

  it('重新顯示浮層也會解除(原本就有的行為,不能回歸)', async () => {
    const stub = makeStub()
    const { windows, state } = await createOverlay(stub)
    state.settings.overlay.clickThrough = true
    windows.applyOverlayWindowSettings()

    windows.setOverlayVisible(true)

    expect(state.settings.overlay.clickThrough).toBe(false)
    expect(latched(stub.instances[0])).toBe(false)
  })

  it('解除要落盤:取回滑鼠這件事必須活過重啟', async () => {
    const stub = makeStub()
    const { windows, state } = await createOverlay(stub)
    state.settings.overlay.clickThrough = true

    windows.setOverlayVisible(false)

    // 走節流版(事件路徑不能同步 throw);pending 由 will-quit 的 flushSettingsSave 沖出,
    // 所以「會落盤」的斷言對象是節流呼叫本身,值語意不變。
    expect(saveSettingsThrottledMock).toHaveBeenCalledTimes(1)
    const saved = saveSettingsThrottledMock.mock.calls[0][0] as { overlay: { clickThrough: boolean } }
    expect(saved.overlay.clickThrough).toBe(false)
  })

  it('解除要廣播:否則設定頁那顆開關會停在「開」(畫面與事實分歧)', async () => {
    const stub = makeStub()
    const { windows, state, win } = await createOverlay(stub)
    state.settings.overlay.clickThrough = true

    windows.setOverlayVisible(false)

    const sent = win.webContents.send.mock.calls
    expect(sent).toHaveLength(1)
    expect(sent[0][0]).toBe(IPC.OverlaySettingsChanged)
    expect((sent[0][1] as { overlay: { clickThrough: boolean } }).overlay.clickThrough).toBe(false)
  })

  it('沒開穿透時,顯示/隱藏完全不動設定(不是每次開關浮層的副作用)', async () => {
    const stub = makeStub()
    const { windows, state } = await createOverlay(stub)
    expect(state.settings.overlay.clickThrough).toBe(false)

    windows.setOverlayVisible(true)
    windows.setOverlayVisible(false)

    expect(state.settings.overlay.clickThrough).toBe(false)
    expect(saveSettingsMock, '沒東西要解除時不該寫設定檔').not.toHaveBeenCalled()
  })

  it('解除只是把旗標關掉,不重建視窗(浮層上正在跑的東西不能被踢掉)', async () => {
    const stub = makeStub()
    const { windows, state } = await createOverlay(stub)
    state.settings.overlay.clickThrough = true
    const before = state.overlayWindow

    windows.setOverlayVisible(false)
    windows.setOverlayVisible(true)

    expect(state.overlayWindow).toBe(before)
    expect(stub.instances).toHaveLength(1)
    expect(state.settings.overlay.clickThrough).toBe(false)
  })
})
