/**
 * closeGuard.test.ts — 「先沖刷,再決定問不問」的判斷規則(node 環境,驅動真實原始碼)。
 *
 * ## 這個檔案在釘什麼
 *
 * 第十一輪的修法把守衛從「有 blocker 就問」改成三段判斷(見 closeGuard.ts 檔頭):
 *   1. 有 flush 的守衛先沖刷 —— 成功 = 沒有東西會掉 → **不問**
 *   2. 沖刷失敗(或沒登記 flush)→ 對話框照舊
 *   3. 多個守衛併存時,成功的那個被跳過、**失敗的那個仍然要問**
 *
 * 第 3 點是最容易寫錯的:只看「有沒有任何 flush 成功」的話,「講稿已存但
 * 錄音還在飛」會被誤判成可以靜默關窗 —— 整場會議就這樣沒了。e2e 造不出
 * 「錄音中還有 pending 講稿」的組合(beginRecording 會先存稿),所以這條
 * 只能在這裡釘。
 *
 * ## 為什麼不假裝有 DOM
 *
 * 專案是 `environment: 'node'`(見 vitest.config.ts),沒有 jsdom —— 這裡不
 * 假裝有 DOM,而是用 useEscape.test 同一套做法:vi.mock 把 useEffect 換成
 * 確定性的 runner,驅動**真實的 hook 原始碼**;window 則給一個只有 api 的
 * 替身(產品碼對 window 的使用就只到 window.api 為止)。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── hook runtime(與 useEscape.test 同一套,理由見那邊的檔頭) ──
interface Cell {
  deps?: readonly unknown[]
  cleanup?: (() => void) | void
}
const cells: Cell[] = []
let cellIndex = 0

function resetHookRuntime(): void {
  cells.length = 0
  cellIndex = 0
}

function renderPass(fn: () => void): void {
  cellIndex = 0
  fn()
}

function mockUseEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void {
  const cell = cells[cellIndex++] ?? (cells[cellIndex - 1] = {} as Cell)
  const same =
    cell.deps !== undefined &&
    deps !== undefined &&
    cell.deps.length === deps.length &&
    cell.deps.every((d, i) => Object.is(d, deps[i]))
  if (same) return
  if (typeof cell.cleanup === 'function') cell.cleanup()
  cell.deps = deps
  cell.cleanup = fn()
}

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, useEffect: mockUseEffect }
})

/** 與 lib/confirm.ts 的 ConfirmOptions 同形(只取斷言用得到的欄位) */
interface ConfirmOpts {
  title: string
  body?: string
  confirmLabel?: string
  variant?: string
}

const confirmDialogMock = vi.hoisted(() =>
  vi.fn<(opts: ConfirmOpts) => Promise<boolean>>(async () => true)
)
vi.mock('../confirm', () => ({ confirmDialog: confirmDialogMock }))

// ── window.api 替身 ──
interface ApiMock {
  setCloseBlocker: ReturnType<typeof vi.fn>
  confirmClose: ReturnType<typeof vi.fn>
  cancelClose: ReturnType<typeof vi.fn>
  logFromRenderer: ReturnType<typeof vi.fn>
  onCloseRequested: (cb: (blocker: string) => void) => void
}

let api: ApiMock
/** installCloseGuard 登記的「有人想關視窗」回呼;由測試親手觸發 */
let closeRequested: ((blocker: string) => void) | null
const originalWindow = (globalThis as { window?: unknown }).window

let closeGuard: typeof import('../closeGuard')

beforeEach(async () => {
  vi.clearAllMocks()
  resetHookRuntime()
  closeRequested = null
  confirmDialogMock.mockResolvedValue(true)
  api = {
    setCloseBlocker: vi.fn(async () => undefined),
    confirmClose: vi.fn(async () => undefined),
    cancelClose: vi.fn(async () => undefined),
    logFromRenderer: vi.fn(async () => undefined),
    onCloseRequested: vi.fn((cb: (blocker: string) => void) => {
      closeRequested = cb
    })
  }
  ;(globalThis as { window?: unknown }).window = { api }
  // 每個測試都要拿到乾淨的模組狀態(guards Map / reported 是模組層變數)
  vi.resetModules()
  closeGuard = await import('../closeGuard')
  closeGuard.installCloseGuard()
})

afterEach(() => {
  vi.useRealTimers()
  ;(globalThis as { window?: unknown }).window = originalWindow
})

const MSG = '「季度簡報」有未儲存的修改。'

describe('useCloseGuard + runCloseFlush — 沖刷入口', () => {
  it('沒登記 flush 的守衛:runCloseFlush 回 false(呼叫端會回到「誠實地問」)', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG))
    expect(await closeGuard.runCloseFlush('scripts-dirty')).toBe(false)
  })

  it('登記了 flush 且成功:true', async () => {
    const flush = vi.fn(async () => true)
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, flush))
    expect(await closeGuard.runCloseFlush('scripts-dirty')).toBe(true)
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('flush 回 false / 丟錯:都當作「存不了」→ false,而且不往外丟例外', async () => {
    renderPass(() => closeGuard.useCloseGuard('a', MSG, async () => false))
    expect(await closeGuard.runCloseFlush('a')).toBe(false)

    renderPass(() => closeGuard.useCloseGuard('b', MSG, async () => Promise.reject(new Error('磁碟滿'))))
    expect(await closeGuard.runCloseFlush('b')).toBe(false)
  })

  it('flush 卡住:2 秒逾時後回 false(不能讓關窗流程等 main 的原生兜底)', async () => {
    vi.useFakeTimers()
    renderPass(() =>
      closeGuard.useCloseGuard('a', MSG, () => new Promise<boolean>(() => {}))
    )
    const p = closeGuard.runCloseFlush('a')
    await vi.advanceTimersByTimeAsync(closeGuard.CLOSE_FLUSH_TIMEOUT_MS + 1)
    expect(await p).toBe(false)
  })

  it('守衛解除(blocker 轉 null)後:flush 與訊息一起消失', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => true))
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', null, async () => true))
    expect(await closeGuard.runCloseFlush('scripts-dirty')).toBe(false)
    expect(api.setCloseBlocker).toHaveBeenLastCalledWith(null)
  })
})

describe('關窗流程 — 沖刷成功就不問,失敗才問', () => {
  const fire = (blocker = MSG): void => {
    expect(closeRequested, 'installCloseGuard 必須把關窗回呼註冊給 main').toBeTruthy()
    closeRequested?.(blocker)
  }

  it('flush 成功 → 不出對話框,直接 confirmClose(修前:這裡一定問)', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => true))
    fire()
    await vi.waitFor(() => expect(api.confirmClose).toHaveBeenCalled())
    expect(confirmDialogMock).not.toHaveBeenCalled()
    expect(api.cancelClose).not.toHaveBeenCalled()
    // 放行要留痕:「按 X 沒有確認框就關了」在診斷上是預期行為,但沒有這行
    // 下一個人會把它當成守衛失效(第十輪:退出行為必須查得到)
    expect(api.logFromRenderer).toHaveBeenCalledTimes(1)
    expect(String(api.logFromRenderer.mock.calls[0]?.[1])).toContain('直接放行')
  })

  it('flush 失敗 → 對話框照舊,而且訊息就是那個守衛的', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => false))
    fire()
    await vi.waitFor(() => expect(confirmDialogMock).toHaveBeenCalled())
    expect(String(confirmDialogMock.mock.calls[0]?.[0]?.body)).toContain(MSG)
    expect(api.confirmClose).toHaveBeenCalled() // 預設 mockResolvedValue(true)
  })

  it('對話框選「取消」→ cancelClose(守衛仍然擋著)', async () => {
    confirmDialogMock.mockResolvedValueOnce(false)
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => false))
    fire()
    await vi.waitFor(() => expect(api.cancelClose).toHaveBeenCalled())
    expect(api.confirmClose).not.toHaveBeenCalled()
  })

  it('沒有 flush 的守衛(錄音):不沖刷、直接問', async () => {
    renderPass(() => closeGuard.useCloseGuard('record-recording', '正在錄音。請先按「停止並儲存」再關閉。'))
    fire()
    await vi.waitFor(() => expect(confirmDialogMock).toHaveBeenCalled())
    expect(String(confirmDialogMock.mock.calls[0]?.[0]?.body)).toContain('正在錄音')
  })

  it('混合:講稿沖刷成功、錄音沒 flush → **仍然要問**,問的是錄音那句', async () => {
    // 使用者在對話框裡選「取消」:關不關的決定權必須留在他手上
    confirmDialogMock.mockResolvedValueOnce(false)
    const flush = vi.fn(async () => true)
    // 兩個守衛要寫在**同一次** render 裡:runner 以 renderPass 當一次元件 render,
    // 分兩次呼叫會讓第二支 hook 蓋掉第一支的 cell(等於第一個守衛被 unmount)。
    renderPass(() => {
      closeGuard.useCloseGuard('scripts-dirty', MSG, flush)
      closeGuard.useCloseGuard('record-recording', '正在錄音。這場會議不會留下任何逐字稿。')
    })
    fire()
    await vi.waitFor(() => expect(confirmDialogMock).toHaveBeenCalled())
    // 只看「有沒有任何 flush 成功」的實作會在這裡靜默關窗 —— 整場會議沒了
    const body = String(confirmDialogMock.mock.calls[0]?.[0]?.body)
    expect(body).toContain('正在錄音')
    expect(body).not.toContain('未儲存的修改')
    await vi.waitFor(() => expect(api.cancelClose).toHaveBeenCalled())
    expect(api.confirmClose).not.toHaveBeenCalled()
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('main 傳來的 blocker 已過期、renderer 一個守衛都沒有 → 不問,直接放行', async () => {
    // F5 之後 main 端殘留的值(安裝時已清,這裡模擬極端殘留):renderer 手上
    // 沒有東西會掉,再彈一次對話框就是把使用者關不掉程式的老問題請回來
    fire('正在錄音。請先按「停止並儲存」再關閉。')
    await vi.waitFor(() => expect(api.confirmClose).toHaveBeenCalled())
    expect(confirmDialogMock).not.toHaveBeenCalled()
  })
})

describe('退出前的沖刷入口 window.__aiTpFlushPending', () => {
  /** 經 window 存取(與產品碼同路);沒註冊時直接讓測試紅在這裡 */
  async function callFlushHook(): Promise<boolean> {
    const fn = (
      globalThis as unknown as { window: { __aiTpFlushPending?: () => Promise<boolean> } }
    ).window.__aiTpFlushPending
    if (!fn) throw new Error('window.__aiTpFlushPending 未註冊(installCloseGuard 漏了)')
    return fn()
  }

  it('有登記的 flush 全部成功 → resolve(quitGuard 記「完成(成功)」)', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => true))
    await expect(callFlushHook()).resolves.toBe(true)
  })

  it('任何一個 flush 失敗 → **reject**(quitGuard 只認 reject 才會留下失敗痕跡)', async () => {
    renderPass(() => closeGuard.useCloseGuard('scripts-dirty', MSG, async () => false))
    await expect(callFlushHook()).rejects.toThrow(/沖刷失敗/)
  })

  it('沒有任何 flush 守衛(錄音中退出,pending 只是空跑)→ resolve true', async () => {
    renderPass(() => closeGuard.useCloseGuard('record-recording', '正在錄音。'))
    await expect(callFlushHook()).resolves.toBe(true)
  })
})
