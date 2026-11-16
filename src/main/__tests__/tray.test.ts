/**
 * tray.test.ts — 系統匣圖示:穿透的**最後一道出口**。
 *
 * 為什麼這一組要存在(2026-10-16 的回報:滑鼠穿透「卡死」):
 *   穿透中浮層收不到任何滑鼠事件,所以浮層上那句話是**讀得到但按不到**的。原有的
 *   出口全都預設「主視窗還活著」(熱鍵、設定頁開關、主視窗的「提詞」鈕),而主視窗
 *   被關掉、被最小化、或在另一台螢幕上時,使用者只剩強制結束程式一途。
 *   系統匣不受這些前提影響,是唯一作業系統層級的出口。
 *
 * 為什麼驗這幾件事而不是只驗「有沒有建立 Tray」:
 *   1. 「有建立」不代表叫得回滑鼠 —— 選單項目可能指向錯的動作(例如把「取回滑鼠」
 *      接到「隱藏浮層」,那在穿透下看起來很像成功:浮層消失、滑鼠回來,但設定裡
 *      還是穿透中)。所以下面量的是**接到哪一個動作**,而且最後一條用真的 state 驗效果。
 *   2. 匣圖示的建立失敗必須是**降級**而不是崩潰:它跑在啟動路徑上,而它依賴一個
 *      圖示檔。載不到就丟出去的話,症狀是「App 打不開」。
 *
 * 落盤走 mock:這裡要驗的是「有沒有要求落盤」,不是檔案內容(也不該在測試裡寫磁碟)。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import { DEFAULT_SETTINGS } from '@shared/types'

// 這一組驗的是 Windows 路徑:.ico 圖示 + resize(16px) 的匣圖示。tray.ts 依 process.platform 分支
// (darwin 會呼叫 setTemplateImage,這裡的 nativeImage mock 沒有它),所以把平台固定成 win32,
// 讓測試在 Windows / macOS / Linux 的 CI 上都量同一條路徑。macOS 匣圖示行為**未**在這裡驗證。
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
})
afterEach(() => {
  Object.defineProperty(process, 'platform', realPlatform)
})

const saveSettingsMock = vi.fn()
const saveSettingsThrottledMock = vi.fn()
vi.mock('../settings', () => ({
  saveSettings: (s: unknown) => saveSettingsMock(s),
  saveSettingsThrottled: (s: unknown) => saveSettingsThrottledMock(s)
}))

const logMock = vi.fn()
vi.mock('../logging', () => ({
  logMain: (level: string, msg: string) => logMock(level, msg),
  logDir: vi.fn(),
  logFromRenderer: vi.fn()
}))

beforeEach(() => {
  saveSettingsMock.mockReset()
  saveSettingsThrottledMock.mockReset()
  logMock.mockReset()
})

/** 浮層視窗的 stub:`setIgnoreMouseEvents` 是「滑鼠拿不拿得回來」在原生層的動作。 */
function makeWindowStub() {
  const instances: Array<Record<string, unknown>> = []
  class StubWindow {
    static getAllWindows = (): unknown[] => instances
    visible = true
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
    isVisible = () => this.visible
    showInactive = vi.fn()
    hide = vi.fn()
    getPosition = () => [0, 0]
    setPosition = vi.fn()
    getBounds = () => ({ x: 0, y: 0, width: 720, height: 260 })
    loadFile = vi.fn()
    loadURL = vi.fn()
    constructor() {
      instances.push(this as unknown as Record<string, unknown>)
    }
  }
  return { StubWindow, instances }
}

interface TrayEnvOptions {
  /** 圖示載不到(安裝版漏了 extraResources 的形狀) */
  imageEmpty?: boolean
  /** `new Tray()` 丟例外(平台不支援匣) */
  trayThrows?: boolean
  /** 連圖示路徑都出事(createFromPath 丟例外,而不是回空圖) */
  imageThrows?: boolean
  /** 「錄音中」那一張載不到(只有它 —— 常態圖是好的) */
  recordingIconEmpty?: boolean
}

/**
 * 建立測試環境:mock 掉 electron、載入 tray 模組,並把 state 設成一份預設設定。
 *
 * 為什麼要 mock 整個 electron 而不是只 mock 用到的那幾個:模組載入時 tray.ts 會取值
 * (Menu/Tray/app/nativeImage),windows.ts 更在**模組層**就讀 app.isPackaged —— 少一個
 * 都會在 import 階段就炸,而那時的錯誤訊息不會指向「我漏了 stub」。
 *
 * 為什麼每次都 resetModules:同一個測試裡第二次呼叫它(例如先量預設、再量圖示空掉)
 * 必須拿到**重新求值**的模組,否則第二次會沿用第一次的 electron mock 與舊 state。
 */
async function loadTray(opts: TrayEnvOptions = {}) {
  vi.resetModules()
  const win = makeWindowStub()
  const trays: Array<Record<string, unknown>> = []
  const menus: Array<Array<Record<string, unknown>>> = []
  const imageMock = {
    isEmpty: () => opts.imageEmpty === true,
    resize: vi.fn((size: { width: number; height: number }) => ({ ...size, resized: true }))
  }
  /** 「錄音中」那一張必須是**不同**的物件,否則「有沒有換圖」這件事就無從斷言。 */
  const recordingMock = {
    isEmpty: () => opts.recordingIconEmpty === true,
    resize: vi.fn((size: { width: number; height: number }) => ({ ...size, resized: true }))
  }
  /**
   * 用真的 class 而不是 `vi.fn()`:`new (vi.fn())()` 在 vitest 不是可建構的 ——
   * 呼叫會被記下來,但**實作不會執行**,於是 createTray 一律走 catch 分支回 null。
   * 那個症狀很誤導(每條測試都說「建立失敗」,而看不出失敗在哪)。
   */
  class StubTray {
    setToolTip = vi.fn()
    setImage = vi.fn()
    on = vi.fn()
    popUpContextMenu = vi.fn()
    destroy = vi.fn()
    isDestroyed = (): boolean => false
    constructor() {
      if (opts.trayThrows) throw new Error('no tray on this platform')
      trays.push(this as unknown as Record<string, unknown>)
    }
  }

  vi.doMock('electron', () => ({
    app: {
      isPackaged: false,
      getPath: vi.fn(() => '/tmp'),
      getVersion: () => '0.2.0-test',
      quit: vi.fn()
    },
    BrowserWindow: win.StubWindow,
    Tray: StubTray,
    Menu: {
      buildFromTemplate: (template: Array<Record<string, unknown>>) => {
        menus.push(template)
        return { template }
      }
    },
    nativeImage: {
      createFromPath: (p: string) => {
        if (opts.imageThrows) throw new Error('bad icon path')
        return p.includes('tray-recording') ? recordingMock : imageMock
      }
    },
    dialog: { showMessageBox: vi.fn() },
    screen: {
      getAllDisplays: () => [
        {
          bounds: { x: 0, y: 0, width: 1000, height: 800 },
          workArea: { x: 0, y: 0, width: 1000, height: 800 }
        }
      ],
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } })
    },
    shell: {}
  }))

  const tray = await import('../tray')
  const state = await import('../state').then((m) => m.state)
  state.settings = structuredClone(DEFAULT_SETTINGS)
  state.mainWindow = null
  state.overlayWindow = null
  state.tray = null
  return { tray, state, win, trays, menus, imageMock, recordingMock }
}

type MenuItem = { label?: string; enabled?: boolean; type?: string; click?: () => void }
const labelsOf = (items: MenuItem[]): string[] => items.filter((i) => i.label).map((i) => String(i.label))

const baseActions = {
  showOverlay: vi.fn(),
  hideOverlay: vi.fn(),
  releaseClickThrough: vi.fn(),
  showMainWindow: vi.fn(),
  quit: vi.fn()
}

beforeEach(() => {
  for (const fn of Object.values(baseActions)) fn.mockReset()
})

describe('匣圖示的路徑(dev 與安裝版是兩個不同的地方)', () => {
  it('dev:讀專案裡的 resources/,不是 out/ 也不是 asar 內的位置', async () => {
    const { tray } = await loadTray()
    const p = tray.trayIconPath({
      isPackaged: false,
      dirname: join('proj', 'out', 'main'),
      resourcesPath: join('proj', 'resources')
    })
    expect(p).toBe(join('proj', 'resources', 'icon.ico'))
    expect(p.includes('out'), 'dev 版不該把 out/ 當成資源根').toBe(false)
  })

  it('打包版:讀 process.resourcesPath(app.asar 內沒有 resources/)', async () => {
    const { tray } = await loadTray()
    const p = tray.trayIconPath({
      isPackaged: true,
      dirname: join('proj', 'out', 'main'),
      resourcesPath: join('installed', 'resources')
    })
    expect(p).toBe(join('installed', 'resources', 'icon.ico'))
    expect(p.includes('app.asar'), '打包版載不到 asar 內的路徑 —— 症狀是匣裡什麼都沒有').toBe(false)
  })
})

describe('匣選單的語意(純函式:標籤必須說出真正的狀態)', () => {
  it('穿透中:出口排在**第一項**,而且按下去呼叫的是「只關穿透」', async () => {
    const { tray } = await loadTray()
    const items = tray.trayMenuItems(
      { clickThrough: true, overlayVisible: true },
      baseActions
    ) as MenuItem[]

    expect(labelsOf(items)[0], '卡住時打開選單,第一眼要是出口').toContain('取回滑鼠')
    expect(labelsOf(items)[0]).toContain('關閉滑鼠穿透')
    expect(items[0].enabled, '穿透中時它必須是按得下去的').not.toBe(false)
    items[0].click?.()
    expect(baseActions.releaseClickThrough).toHaveBeenCalledTimes(1)
    // 接到 hideOverlay 會「看起來」成功(浮層消失、滑鼠回來)但設定裡仍是穿透中
    expect(baseActions.hideOverlay).not.toHaveBeenCalled()
  })

  it('沒開穿透:那一項退成一句狀態(disabled),而不是消失或變成死鈕', async () => {
    const { tray } = await loadTray()
    const items = tray.trayMenuItems(
      { clickThrough: false, overlayVisible: true },
      baseActions
    ) as MenuItem[]

    const entry = items.find((i) => String(i.label).includes('滑鼠穿透'))
    expect(entry, '「滑鼠穿透」這一項必須留在選單裡 —— 找不到等於卡住時沒有出口').toBeTruthy()
    expect(entry!.label).toContain('未開啟')
    expect(entry!.enabled).toBe(false)
    expect(entry!.click, 'disabled 的項目不得帶動作').toBeUndefined()
    expect(baseActions.releaseClickThrough).not.toHaveBeenCalled()
  })

  it('浮層可見給「隱藏」、不可見給「顯示」,兩者都走 setOverlayVisible(那條路才會解除穿透)', async () => {
    const { tray } = await loadTray()
    const visible = tray.trayMenuItems({ clickThrough: false, overlayVisible: true }, baseActions) as MenuItem[]
    const hidden = tray.trayMenuItems({ clickThrough: false, overlayVisible: false }, baseActions) as MenuItem[]

    expect(String(visible[0].label)).toContain('隱藏浮層')
    expect(String(hidden[0].label)).toContain('顯示浮層')
    visible[0].click?.()
    hidden[0].click?.()
    expect(baseActions.hideOverlay).toHaveBeenCalledTimes(1)
    expect(baseActions.showOverlay).toHaveBeenCalledTimes(1)
  })

  it('叫回主視窗與結束都在選單裡(匣是主視窗關掉之後唯一的入口)', async () => {
    const { tray } = await loadTray()
    const items = tray.trayMenuItems({ clickThrough: false, overlayVisible: false }, baseActions) as MenuItem[]

    items.find((i) => String(i.label).includes('叫回主視窗'))!.click?.()
    items.find((i) => String(i.label).includes('結束'))!.click?.()

    expect(baseActions.showMainWindow).toHaveBeenCalledTimes(1)
    expect(baseActions.quit).toHaveBeenCalledTimes(1)
    expect(items.filter((i) => i.type === 'separator'), '只該有一條分隔線').toHaveLength(1)
  })
})

describe('建立匣圖示', () => {
  it('成功:16px 圖示、tooltip、左鍵與右鍵都開選單,並記一行日誌', async () => {
    const { tray, state, trays, imageMock } = await loadTray()
    const created = tray.createTray()

    expect(created, '圖示載得到時應該建立成功').toBeTruthy()
    expect(trays, '只該建立一個匣圖示').toHaveLength(1)
    // 來源 .ico 只有一個 256×256 的 frame,不縮的話匣裡是一團模糊
    expect(imageMock.resize.mock.calls[0][0], '匣圖示必須縮到 16px').toEqual({ width: 16, height: 16 })
    const t = trays[0]
    expect((t.setToolTip as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe('真詞 ScriptZen')
    expect((t.on as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0])).toEqual([
      'click',
      'right-click'
    ])
    expect(state.tray).toBe(created)
    expect(
      logMock.mock.calls.some(([level, msg]) => level === 'INFO' && String(msg).includes('系統匣圖示已建立')),
      '成功要留痕,驗證與診斷才有東西可查'
    ).toBe(true)
  })

  it('圖示載不到:降級成 null 並留 WARN,不建立 Tray', async () => {
    const { tray, state, trays } = await loadTray({ imageEmpty: true })

    expect(tray.createTray()).toBeNull()
    expect(trays, '圖示是空的就不該建匣圖示').toHaveLength(0)
    expect(state.tray).toBeNull()
    const warn = logMock.mock.calls.find(([level]) => level === 'WARN')
    expect(warn, '載不到圖示必須留痕,否則「我沒有匣圖示」查不到').toBeTruthy()
    expect(String(warn![1])).toContain('系統匣圖示載不到')
  })

  it('平台不支援(建構丟例外):降級成 null,**不得**讓啟動路徑炸掉', async () => {
    const { tray, state } = await loadTray({ trayThrows: true })

    expect(() => tray.createTray(), '匣圖示失敗是降級,不是崩潰').not.toThrow()
    expect(state.tray).toBeNull()
    expect(logMock.mock.calls.some(([level]) => level === 'WARN')).toBe(true)
  })

  it('讀圖示就丟例外:一樣是降級,null 而不是往上炸(那一段也在 try 裡)', async () => {
    const { tray, state } = await loadTray({ imageThrows: true })

    expect(() => tray.createTray(), '讀圖示失敗同樣是降級,不是崩潰').not.toThrow()
    expect(tray.createTray()).toBeNull()
    expect(state.tray).toBeNull()
    expect(logMock.mock.calls.some(([level]) => level === 'WARN')).toBe(true)
  })

  it('重複呼叫只建立一個(啟動與其他路徑都可能叫到它)', async () => {
    const { tray, trays } = await loadTray()
    const first = tray.createTray()
    expect(tray.createTray()).toBe(first)
    expect(trays).toHaveLength(1)
  })

  it('銷毀:收掉圖示並清掉 state;再呼叫一次是 no-op(退出路徑會走兩次)', async () => {
    const { tray, state, trays } = await loadTray()
    tray.createTray()
    tray.destroyTray()
    expect((trays[0].destroy as { mock: { calls: unknown[][] } }).mock.calls).toHaveLength(1)
    expect(state.tray).toBeNull()
    expect(() => tray.destroyTray()).not.toThrow()
    expect((trays[0].destroy as { mock: { calls: unknown[][] } }).mock.calls).toHaveLength(1)
  })
})

describe('錄音/錄影中的匣指示(on-air 紅點)', () => {
  const lastImage = (t: Record<string, unknown>): unknown =>
    (t.setImage as { mock: { calls: unknown[][] } }).mock.calls.slice(-1)[0]?.[0]
  const lastTooltip = (t: Record<string, unknown>): unknown =>
    (t.setToolTip as { mock: { calls: unknown[][] } }).mock.calls.slice(-1)[0]?.[0]

  it('開始錄影:圖示換成 on-air 紅點,tooltip 說出「在錄什麼」', async () => {
    const { tray, trays, recordingMock } = await loadTray()
    tray.createTray()
    const t = trays[0]

    tray.setTrayCaptureIndicator(true, '● 錄影中 — 真詞 ScriptZen')

    expect(lastImage(t), '錄影中必須換成那顆紅點').toBe(recordingMock)
    expect(lastTooltip(t)).toBe('● 錄影中 — 真詞 ScriptZen')
    expect(
      logMock.mock.calls.some(([level, msg]) => level === 'INFO' && String(msg).includes('錄影中')),
      '指示開始要留痕(「它到底有沒有在錄」只有日誌能回答)'
    ).toBe(true)
  })

  it('結束後還原成常態圖與預設 tooltip', async () => {
    const { tray, trays, imageMock } = await loadTray()
    tray.createTray()
    const t = trays[0]
    const idle = imageMock.resize.mock.results[0].value

    tray.setTrayCaptureIndicator(true, '● 錄音中 — 真詞 ScriptZen')
    tray.setTrayCaptureIndicator(false)

    expect(lastImage(t), '結束後要還原成同一顆常態圖').toBe(idle)
    expect(lastTooltip(t)).toBe('真詞 ScriptZen')
  })

  it('同一個狀態再報一次:不動圖、不留日誌(指示是持續性的,不能洗日誌)', async () => {
    const { tray, trays } = await loadTray()
    tray.createTray()
    const t = trays[0]

    tray.setTrayCaptureIndicator(true, '● 錄音中 — 真詞 ScriptZen')
    const afterFirst = (t.setImage as { mock: { calls: unknown[][] } }).mock.calls.length
    const logsAfterFirst = logMock.mock.calls.length

    tray.setTrayCaptureIndicator(true, '● 錄音中 — 真詞 ScriptZen')

    expect((t.setImage as { mock: { calls: unknown[][] } }).mock.calls.length).toBe(afterFirst)
    expect(logMock.mock.calls.length).toBe(logsAfterFirst)
  })

  it('匣還沒建立(或建立失敗)時不丢例外,而且匣一建立就套用最後一次的狀態', async () => {
    const { tray, trays, recordingMock } = await loadTray()

    expect(() => tray.setTrayCaptureIndicator(true, '● 錄影中 — 真詞 ScriptZen')).not.toThrow()

    tray.createTray()
    expect(
      (trays[0].setImage as { mock: { calls: unknown[][] } }).mock.calls.slice(-1)[0]?.[0],
      '匣比指示晚建立時,不能停在常態圖上'
    ).toBe(recordingMock)
  })

  it('錄音圖示載不到:圖示退回常態,tooltip 仍然說出「在錄」,並且不得抛錯', async () => {
    const { tray, trays, imageMock } = await loadTray({ recordingIconEmpty: true })
    tray.createTray()
    const t = trays[0]

    expect(() => tray.setTrayCaptureIndicator(true, '● 錄音中 — 真詞 ScriptZen')).not.toThrow()

    expect(lastImage(t), '沒有紅點時不要留下一顆空圖').toBe(imageMock.resize.mock.results[0].value)
    expect(lastTooltip(t), '圖示少了,但「在錄」這件事還是要說出來').toBe('● 錄音中 — 真詞 ScriptZen')
    expect(
      logMock.mock.calls.some(([level, msg]) => level === 'WARN' && String(msg).includes('錄音樣式載不到')),
      '載不到錄音圖示要留痕(不然它與「指示沒接上」長得一樣)'
    ).toBe(true)
  })
})

describe('匣選單真的接到穿透的出口(端到端:選單 → 設定 → 原生旗標)', () => {
  it('點「取回滑鼠」→ 設定變 false、落盤、原生旗標變 false、並廣播給浮層', async () => {
    const { tray, state, win, menus, trays } = await loadTray()
    // 真的放一個浮層視窗 stub 進 state:applyOverlayWindowSettings 只認這一個
    state.overlayWindow = new win.StubWindow() as never
    state.settings.overlay.clickThrough = true
    state.tray = tray.createTray()

    const t = trays[0]
    // 開選單(左鍵)—— 選單必須在**這一刻**依狀態重建,而不是上次建立的快照
    const clickHandler = (t.on as { mock: { calls: Array<[string, () => void]> } }).mock.calls.find(
      (c) => c[0] === 'click'
    )![1]
    clickHandler()
    expect(menus).toHaveLength(1)
    expect(String(menus[0][0].label), '穿透中時開出來的選單第一項必須是出口').toContain('取回滑鼠')

    ;(menus[0][0] as MenuItem).click?.()

    expect(state.settings.overlay.clickThrough, '設定裡必須變成關的 —— 否則下次顯示時又不能點').toBe(false)
    const latching = (win.instances[0] as unknown as {
      setIgnoreMouseEvents: { mock: { calls: unknown[][] } }
    }).setIgnoreMouseEvents.mock.calls
    expect(latching[latching.length - 1][0], '旗標關了但沒告訴 Windows,滑鼠還是穿透的').toBe(false)
    // 走節流版(事件路徑不能同步 throw);pending 由 will-quit 的 flushSettingsSave 沖出,
    // 「活過重啟」的不變量不變 —— 斷言對象是節流呼叫本身。
    expect(saveSettingsThrottledMock, '取回滑鼠這件事要活過重啟').toHaveBeenCalled()
    expect(
      (win.instances[0] as unknown as { webContents: { send: { mock: { calls: unknown[][] } } } }).webContents.send
        .mock.calls.length,
      '不廣播的話設定頁那顆開關會停在「開」'
    ).toBeGreaterThan(0)
  })
})
