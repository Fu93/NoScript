import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * 為什麼這組測試存在。
 *
 * globalShortcut.register() 在 accelerator 已被其他程式佔住時**回傳 false,
 * 不丗例外**。原來的寫法是整段包在 try/catch 裡,結果是註冊失敗完全靜默:
 * 使用者按了熱鍵沒反應,App 不會說一句話,診斷快照裡也沒有任何線索。
 *
 * 這組測試把「註冊失敗必須被看見」變成契約,而不是靠人記得去檢查回傳值。
 *
 * 同時它也是 e2e 那個 flake 的機制說明:每個測試實例啟動都會註冊 5 個
 * OS 層級的熱鍵,前一個實例還沒完全退出時,後一個就會拿到 false —— 熱鍵
 * 從此不觸發,而測試看到的是「element not found」,完全看不出真正原因。
 */
const registerMock = vi.fn<(acc: string, cb: () => void) => boolean>()
const unregisterAllMock = vi.fn()
const unregisterMock = vi.fn<(acc: string) => void>()
const isRegisteredMock = vi.fn<(acc: string) => boolean>(() => false)
/** ipcMain.handle 的實作由測試自己裝,才能攔到「handler 參數有沒有被弄丟」。 */
const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('electron', () => ({
  globalShortcut: {
    register: (acc: string, cb: () => void) => registerMock(acc, cb),
    unregisterAll: () => unregisterAllMock(),
    unregister: (acc: string) => unregisterMock(acc),
    isRegistered: (acc: string) => isRegisteredMock(acc)
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  },
  app: { getPath: vi.fn(() => '/tmp'), getVersion: () => '0.2.0-test', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  dialog: {},
  screen: { getAllDisplays: () => [] },
  // 這組測試要能真的註冊 IPC handler(才能攔到診斷報告的參數有沒有被弄丟),
  // 所以 mock 裡要有 registerIpc() 會碰到的那些模組。session 曾經掛著
  // setDisplayMediaRequestHandler(main 核准螢幕擷取用),那一支已經移除 ——
  // 留一個空的 defaultSession 是因為權限 handler 仍然住在 session 上。
  session: { defaultSession: {} },
  shell: {}
}))// windows 只需要在 import 階段不爆,行為與本組無關
// (`applyOverlayWindowSettings` 是穿透那一組要斷言的:
//  「解除穿透有沒有真的套用到原生視窗」)
vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  setOverlayVisible: vi.fn(),
  ensureOverlayOnScreen: vi.fn(),
  applyOverlayWindowSettings: vi.fn()
}))

import type { BrowserWindow } from 'electron'
import { registerHotkeys, registerIpc, syncOverlayHotkeys } from '../ipc'
import { applyOverlayWindowSettings, setOverlayVisible } from '../windows'
import { state } from '../state'
import { recentEvents, __resetEventState } from '../events'
import { DEFAULT_SETTINGS, IPC } from '@shared/types'

describe('registerHotkeys —— 註冊失敗必須看得見', () => {
  beforeEach(() => {
    registerMock.mockReset()
    unregisterAllMock.mockReset()
    ipcHandlers.clear()
    __resetEventState()
    state.settings = structuredClone(DEFAULT_SETTINGS)
    state.hotkeyConflicts = []
  })

  it('測試模式(AI_TP_E2E_NO_GLOBAL_HOTKEYS=1)完全不向 OS 註冊,也不算衝突', () => {
    registerMock.mockReturnValue(true)
    process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS'] = '1'
    try {
      registerHotkeys()
    } finally {
      delete process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS']
    }
    expect(registerMock).not.toHaveBeenCalled()
    expect(state.hotkeyConflicts).toEqual([])
  })

  it('全部註冊成功時,衝突清單是空的', () => {
    registerMock.mockReturnValue(true)
    registerHotkeys()
    expect(state.hotkeyConflicts).toEqual([])
  })

  it('register 回傳 false 時要記下來(這是原本完全漏掉的情況)', () => {
    // 預設全部成功,只有第二個被別的程式佔住
    registerMock.mockReturnValue(true)
    registerMock.mockReturnValueOnce(true).mockReturnValueOnce(false)
    registerHotkeys()
    expect(state.hotkeyConflicts).toHaveLength(1)
    expect(state.hotkeyConflicts[0]).toBe(DEFAULT_SETTINGS.hotkeys.hideOverlay)
  })

  it('五個全部被佔住時五個都要被記下來,不是只記第一個', () => {
    registerMock.mockReturnValue(false)
    registerHotkeys()
    expect(state.hotkeyConflicts).toHaveLength(7)
  })

  it('先 unregisterAll —— 否則同一個實例重複註冊時會自我衝突', () => {
    registerMock.mockReturnValue(true)
    registerHotkeys()
    expect(unregisterAllMock).toHaveBeenCalled()
  })

  it('register 丗例外時也要記下來,而不是讓整組熱鍵中止', () => {
    // 第二個丗例外,後面的仍要繼續註冊 —— 否則一個壞的設定讓其他熱鍵全部失效
    registerMock.mockReturnValue(true)
    registerMock
      .mockReturnValueOnce(true)
      .mockImplementationOnce(() => {
        throw new Error('bad accelerator')
      })
    registerHotkeys()
    expect(state.hotkeyConflicts).toHaveLength(1)
    // 原本的 try/catch 會讓這個 throw 中止整段,後面的熱鍵全部沒註冊
    expect(registerMock.mock.calls.length).toBeGreaterThan(3)
  })

  it('設定為空字串的熱鍵不註冊,也不記成衝突', () => {
    registerMock.mockReturnValue(true)
    state.settings.hotkeys.hideOverlay = ''
    registerHotkeys()
    expect(state.hotkeyConflicts).toEqual([])
    expect(registerMock.mock.calls.map((c) => c[0])).not.toContain('')
  })

  /**
   * 熱鍵衝突必須**進得了事件日誌**,而不只是 state 裡的一個陣列。
   *
   * 理由:state.hotkeyConflicts 只活在這個程序裡,而使用者能拿到的證據
   * 是診斷報告 —— 那是從事件日誌組出來的。所以「記在 state」與「記得到」是
   * 兩件事,而後者才會被使用者看到。
   *
   * 這一組測試寫在補上呼叫端之後:`startup_hotkey_conflict` 這個事件名
   * 在 shared/observability.ts 裡宣告了很久卻沒有任何發射者 ——
   * 一個沒有人發的事件名,與一個不存在的契約長得一模一樣。
   */
  describe('startup_hotkey_conflict 事件', () => {
    it('有衝突時發出事件,數量與 state 一致', () => {
      registerMock.mockReturnValue(false)
      registerHotkeys()
      const ev = recentEvents().filter((e) => e.name === 'startup_hotkey_conflict')
      expect(ev).toHaveLength(1)
      // 數量在 metrics 而不是 fields —— 兩者用途不同:metrics 只放數字。
      expect(ev[0].metrics?.count).toBe(7)
      expect(ev[0].metrics?.total).toBe(7)
      // accelerator 字串完全不出現(理由見下一條)。
      expect(ev[0].fields).toBeUndefined()
    })

    it('全部註冊成功時**不**發事件(沒衝突不是問題,不是新聞)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      expect(recentEvents().filter((e) => e.name === 'startup_hotkey_conflict')).toHaveLength(0)
    })

    it('事件裡不得出現 accelerator 字串本身', () => {
      // 反向斷言。日誌會隨著「回報問題時附上」而離開這台電腦,
      // 而 accelerator 是使用者自己設定的字串。診斷只需要
      // 「有幾個被佔走 / 總共幾個」兩個數字。
      registerMock.mockReturnValue(false)
      registerHotkeys()
      const text = JSON.stringify(recentEvents())
      expect(text).not.toContain(DEFAULT_SETTINGS.hotkeys.toggleOverlay)
      expect(text).not.toContain(DEFAULT_SETTINGS.hotkeys.hideOverlay)
      expect(text).not.toContain('Alt')
      expect(text).not.toContain('Ctrl')
    })

    it('metrics 進得了記憶體(診斷報告是從記憶體組的)', () => {
      // 釘住本輪修掉的一個真缺陷:metrics 原本只寫進日誌**檔案**、不進記憶體。
      // 後果是「啟動花了 4.2 秒」寫進了檔案,使用者複製報告時卻看不到 ——
      // 而那份報告才是他會貼給我們的東西。
      registerMock.mockReturnValue(false)
      registerHotkeys()
      const ev = recentEvents().find((e) => e.name === 'startup_hotkey_conflict')
      expect(ev?.metrics?.count).toBe(7)
    })
  })

  /**
   * 診斷報告的**呼叫端**必須真的把衝突數傳進去。
   *
   * 為什麼需要這一層:上面那組只證明「給了數字就會寫進報告」,
   * 而真正的缺陷在**呼叫端** —— 它從來不傳,預設值 0。
   *
   * 而 typecheck 抓不到這一類:少傳一個有預設值的選項是完全合法的型別。
   * 實測過 —— 把呼叫端改回 `buildDiagnosticsReport(state.settings)`,
   * `npm run typecheck` 仍然 exit 0。也就是說「報告永遠寫衝突數 0」
   * 這種會讓我們**主動排除**最高頻問題假設的缺陷,型別系統完全看不見。
   *
   * 所以這裡呼叫的是**被註冊的 IPC handler**,不是那個函式本身:
   * 這是唯一能攔到「參數在傳遞途中被弄丟」的位置。
   */
  describe('診斷報告的 IPC handler 必須帶上真實衝突數', () => {
    beforeEach(() => {
      registerIpc()
    })

    it('五個熱鍵全被佔走時,診斷報告說 5 而不是 0', () => {
      registerMock.mockReturnValue(false)
      registerHotkeys()
      const h = ipcHandlers.get('util:diagnostics-report')
      expect(h).toBeTypeOf('function')
      const report = h?.({}, {}) as { settings: Record<string, unknown> }
      expect(report.settings.hotkey_conflict_count).toBe(7)
    })

    it('全部註冊成功時報告裡是 0(這一欄不是壞的,是會變的)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const h = ipcHandlers.get('util:diagnostics-report')
      const report = h?.({}, {}) as { settings: Record<string, unknown> }
      expect(report.settings.hotkey_conflict_count).toBe(0)
    })
  })

  /**
   * 熱鍵**回調**做的是它宣告的事(之十五限制 1 的閉合)。
   *
   * 上面所有組都只看「註冊有沒有成功」,沒有任何一條看過「按下去之後
   * 到底發生什麼」。而 e2e 走的是稽核橋(CDP 到不了 RegisterHotKey),
   * 也就是說 `speedUp → 廣播 dir=1`、`浮層不可見時不廣播` 這兩條接線
   * **原本在任何測試裡都不會紅** —— 哪天 main 端把方向送反,或把可見性
   * 守衛拿掉,綠燈照舊。
   *
   * 這裡攔的是 `globalShortcut.register` 掛上去的**同一個回調**:
   * 入口是假的(直接呼叫),但函式本體、守衛、廣播頻道全是產品碼。
   */
  describe('熱鍵回調的行為', () => {
    beforeEach(() => {
      state.overlayWindow = null
    })

    /** 某顆熱鍵註冊時掛上去的回調(照 accel 對)。 */
    const callbackOf = (accel: string): (() => void) | undefined =>
      registerMock.mock.calls.find((c) => c[0] === accel)?.[1]

    /** 造一個浮層視窗,把 `webContents.send` 攔下來。 */
    const installOverlay = (opts: { visible?: boolean; destroyed?: boolean } = {}): ReturnType<typeof vi.fn> => {
      const send = vi.fn()
      state.overlayWindow = {
        isVisible: () => opts.visible ?? true,
        isDestroyed: () => opts.destroyed ?? false,
        webContents: { send }
      } as unknown as BrowserWindow
      return send
    }

    it('五顆熱鍵每一顆都真的掛上了回調(漏掛 = 按了什麼都不會發生)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      for (const [name, accel] of Object.entries(DEFAULT_SETTINGS.hotkeys)) {
        expect(callbackOf(accel), `熱鍵 ${name}(${accel})沒有回調`).toBeTypeOf('function')
      }
    })

    it('speedUp 廣播 +1(方向反了,使用者按「+」看到的是變慢)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay()
      callbackOf(DEFAULT_SETTINGS.hotkeys.speedUp)!()
      expect(send.mock.calls).toEqual([[IPC.OverlaySpeedStep, 1]])
    })

    it('nextChapter / prevChapter 廣播 +1 / -1 給浮層', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay()
      callbackOf(DEFAULT_SETTINGS.hotkeys.nextChapter)!()
      callbackOf(DEFAULT_SETTINGS.hotkeys.prevChapter)!()
      expect(send.mock.calls).toEqual([
        [IPC.OverlayChapterStep, 1],
        [IPC.OverlayChapterStep, -1]
      ])
    })

    it('浮層不可見時章節熱鍵不廣播', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay({ visible: false })
      callbackOf(DEFAULT_SETTINGS.hotkeys.nextChapter)!()
      callbackOf(DEFAULT_SETTINGS.hotkeys.prevChapter)!()
      expect(send.mock.calls).toEqual([])
    })
    it('speedDown 廣播 -1', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay()
      callbackOf(DEFAULT_SETTINGS.hotkeys.speedDown)!()
      expect(send.mock.calls).toEqual([[IPC.OverlaySpeedStep, -1]])
    })

    it('浮層不可見時三顆都不廣播(刻意:可見性由 setOverlayVisible 管,見 ipc.ts)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay({ visible: false })
      callbackOf(DEFAULT_SETTINGS.hotkeys.speedUp)!()
      callbackOf(DEFAULT_SETTINGS.hotkeys.speedDown)!()
      callbackOf(DEFAULT_SETTINGS.hotkeys.playPause)!()
      expect(send.mock.calls).toEqual([])
    })

    it('浮層已摧毀時不廣播(對著死視窗 send 會丟例外)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay({ destroyed: true })
      callbackOf(DEFAULT_SETTINGS.hotkeys.speedUp)!()
      expect(send.mock.calls).toEqual([])
    })

    it('playPause 可見時廣播,而且不帶負載(訊號本身就是事件)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      const send = installOverlay()
      callbackOf(DEFAULT_SETTINGS.hotkeys.playPause)!()
      expect(send.mock.calls).toEqual([[IPC.OverlayPlayPause]])
    })

    it('toggleOverlay 拿當前可見性取反:浮層在時按一下是「藏起來」', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      installOverlay({ visible: true })
      callbackOf(DEFAULT_SETTINGS.hotkeys.toggleOverlay)!()
      expect(vi.mocked(setOverlayVisible)).toHaveBeenCalledWith(false)
    })

    it('toggleOverlay 在沒有浮層視窗時是「叫出來」(不是反向操作把唯一入口關掉)', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      callbackOf(DEFAULT_SETTINGS.hotkeys.toggleOverlay)!()
      expect(vi.mocked(setOverlayVisible)).toHaveBeenCalledWith(true)
    })

    it('hideOverlay 收起浮層', () => {
      registerMock.mockReturnValue(true)
      registerHotkeys()
      callbackOf(DEFAULT_SETTINGS.hotkeys.hideOverlay)!()
      expect(vi.mocked(setOverlayVisible)).toHaveBeenCalledWith(false)
    })
  })

  /**
   * 穿透是**單向門**,而熱鍵是它的門把。
   *
   * 為什麼這一組必須存在(2026-10-16 的回報:開了穿透之後「卡死」,只能強制結束程式):
   *   `setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件 —— 連自己底欄那行字都只能讀、
   *   不能按。而**「設定裡有值」不等於「按下去會動」**:`globalShortcut.register` 被別的
   *   程式佔住時回傳 false。也就是說「逃生熱鍵」在這一側是可以靜默失效的,而失效的那一刻,
   *   浮層上那句話(「按 X 取回滑鼠」)就變成了一句謊 —— 使用者會照著按,然後確信
   *   整個 App 壞了。
   *
   * 而熱鍵的名單是**註冊結果的副產品** —— 它會在使用者改設定、或啟動讀到舊設定時變動,
   * 所以規則寫在註冊之後:那一刻沒有任何一顆逃生熱鍵能用時,已經開著的穿透要關掉
   * (理由與兩條進入路徑的說明在 ipc.ts 的 escapeHotkeyForClickThrough)。
   */
  describe('穿透的逃生熱鍵(單向門的門把)', () => {
    beforeEach(() => {
      registerIpc()
      vi.mocked(applyOverlayWindowSettings).mockClear()
    })

    /** 只有「隱藏浮層」那顆註冊成功 —— 其餘被別的程式佔走。 */
    const onlyHideRegisters = (): void => {
      registerMock.mockImplementation((acc: string) => acc === DEFAULT_SETTINGS.hotkeys.hideOverlay)
    }

    it('逃生熱鍵失效時,已經開著的穿透會被關掉(而不是留在卡死狀態)', () => {
      // 使用者先把穿透開好,之後才把熱鍵改成被佔用的組合(SettingsSet → 重新註冊)
      state.settings.overlay.clickThrough = true
      registerMock.mockReturnValue(false)

      registerHotkeys()

      expect(state.settings.overlay.clickThrough).toBe(false)
      expect(
        vi.mocked(applyOverlayWindowSettings),
        '旗標關了但沒告訴原生視窗的話,滑鼠還是穿透的'
      ).toHaveBeenCalled()
      const ev = recentEvents().find((e) => e.name === 'overlay_click_through_released')
      expect(ev, '「我的穿透自己跑掉了」只有日誌能回答').toBeTruthy()
      expect(ev?.metrics?.conflicts).toBe(7)
    })

    it('還有一顆能用時,不動使用者已經開好的穿透(這是偏好,不是危險)', () => {
      state.settings.overlay.clickThrough = true
      onlyHideRegisters()

      registerHotkeys()

      expect(state.settings.overlay.clickThrough).toBe(true)
      expect(recentEvents().filter((e) => e.name === 'overlay_click_through_released')).toHaveLength(0)
    })

    it('沒開穿透時什麼都不做(不寫設定、不記事件)', () => {
      registerMock.mockReturnValue(false)
      registerHotkeys()
      expect(recentEvents().filter((e) => e.name === 'overlay_click_through_released')).toHaveLength(0)
    })
  })
})
/**
 * 第十一輪:播放/語速/章節熱鍵只在浮層顯示時佔住按鍵。
 *
 * 原本 App 一開著就把 Alt+←/→ 等全域註冊 —— 浮層根本沒開,使用者在瀏覽器按
 * Alt+← 回上一頁也被吃掉。這組釘住:浮層藏著時這五顆被放掉(開關/隱藏浮層兩顆照掛),
 * 浮層顯示時掛回去,而且衝突仍然看得見。
 */
describe('浮層專用熱鍵只在浮層顯示時註冊', () => {
  const OVERLAY_KEYS = ['playPause', 'speedUp', 'speedDown', 'nextChapter', 'prevChapter'] as const
  const overlayAccels = (): string[] => OVERLAY_KEYS.map((k) => DEFAULT_SETTINGS.hotkeys[k])
  const setOverlay = (visible: boolean | null): void => {
    state.overlayWindow =
      visible === null
        ? null
        : ({ isVisible: () => visible, isDestroyed: () => false, webContents: { send: vi.fn() } } as unknown as BrowserWindow)
  }

  beforeEach(() => {
    registerMock.mockReset()
    unregisterMock.mockReset()
    isRegisteredMock.mockReset()
    isRegisteredMock.mockReturnValue(false)
    __resetEventState()
    state.settings = structuredClone(DEFAULT_SETTINGS)
    state.hotkeyConflicts = []
  })

  it('預設章節熱鍵不是 Alt+←/→(瀏覽器與檔案總管的上一頁/下一頁)', () => {
    expect(DEFAULT_SETTINGS.hotkeys.nextChapter).not.toBe('Alt+Right')
    expect(DEFAULT_SETTINGS.hotkeys.prevChapter).not.toBe('Alt+Left')
  })

  it('浮層沒開:五顆試註冊後立刻放掉,開關/隱藏浮層兩顆不放', () => {
    setOverlay(null)
    registerMock.mockReturnValue(true)
    registerHotkeys()
    const released = unregisterMock.mock.calls.map((c) => c[0])
    expect(released.sort()).toEqual(overlayAccels().sort())
    expect(released).not.toContain(DEFAULT_SETTINGS.hotkeys.toggleOverlay)
    expect(released).not.toContain(DEFAULT_SETTINGS.hotkeys.hideOverlay)
    expect(state.hotkeyConflicts).toEqual([])
  })

  it('浮層沒開時,被別的程式佔走的組合照樣記成衝突(設定頁的警示不能因此失準)', () => {
    setOverlay(false)
    registerMock.mockImplementation((acc) => acc !== DEFAULT_SETTINGS.hotkeys.nextChapter)
    registerHotkeys()
    expect(state.hotkeyConflicts).toEqual([DEFAULT_SETTINGS.hotkeys.nextChapter])
  })

  it('浮層開著時註冊:五顆都留著', () => {
    setOverlay(true)
    registerMock.mockReturnValue(true)
    registerHotkeys()
    expect(unregisterMock).not.toHaveBeenCalled()
  })

  it('浮層顯示 → 掛回五顆(同一個回調);隱藏 → 再放掉', () => {
    setOverlay(false)
    registerMock.mockReturnValue(true)
    registerHotkeys()
    registerMock.mockClear()
    unregisterMock.mockClear()

    setOverlay(true)
    syncOverlayHotkeys(true)
    expect(registerMock.mock.calls.map((c) => c[0]).sort()).toEqual(overlayAccels().sort())
    // 掛回去的是真的會廣播的回調
    const send = (state.overlayWindow as unknown as { webContents: { send: ReturnType<typeof vi.fn> } }).webContents.send
    registerMock.mock.calls.find((c) => c[0] === DEFAULT_SETTINGS.hotkeys.nextChapter)![1]()
    expect(send.mock.calls).toEqual([[IPC.OverlayChapterStep, 1]])

    setOverlay(false)
    syncOverlayHotkeys(false)
    expect(unregisterMock.mock.calls.map((c) => c[0]).sort()).toEqual(overlayAccels().sort())
  })

  it('浮層顯示時才被別的程式搶走的組合 → 記進衝突名單,不靜默', () => {
    setOverlay(false)
    registerMock.mockReturnValue(true)
    registerHotkeys()
    registerMock.mockImplementation((acc) => acc !== DEFAULT_SETTINGS.hotkeys.playPause)
    setOverlay(true)
    syncOverlayHotkeys(true)
    expect(state.hotkeyConflicts).toEqual([DEFAULT_SETTINGS.hotkeys.playPause])
  })

  it('測試模式(AI_TP_E2E_NO_GLOBAL_HOTKEYS=1)下 sync 也不碰 OS', () => {
    process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS'] = '1'
    try {
      registerHotkeys()
      syncOverlayHotkeys(true)
      syncOverlayHotkeys(false)
    } finally {
      delete process.env['AI_TP_E2E_NO_GLOBAL_HOTKEYS']
    }
    expect(registerMock).not.toHaveBeenCalled()
    expect(unregisterMock).not.toHaveBeenCalled()
  })
})
