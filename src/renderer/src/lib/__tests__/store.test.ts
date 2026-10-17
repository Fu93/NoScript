import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * 回歸:load() 曾在每次呼叫時重新註冊 onSettingsChanged/onOverlayVisibility listener
 * 且永不解除——App 啟動 effect 與 SidebarHotkeyHint 的補載 effect 都會呼叫它,
 * 每次啟動至少兩條重複訂閱,同一則廣播被處理多次。修復後綁定只發生一次(load 冪等)。
 */
describe('useSettings store 冪等載入', () => {
  let settingsChangedSubs: number
  let visibilitySubs: number
  let settingsReads: number
  let visibilityReads: number
  let settingsResponse: Promise<unknown> | null
  let visibilityResponse: Promise<boolean> | null
  let pushSettings: ((s: unknown) => void) | null
  let pushVisibility: ((visible: boolean) => void) | null
  let resolveSettings: ((settings: unknown) => void) | null
  let resolveVisibility: ((visible: boolean) => void) | null

  beforeEach(async () => {
    vi.resetModules()
    settingsChangedSubs = 0
    visibilitySubs = 0
    settingsReads = 0
    visibilityReads = 0
    settingsResponse = null
    visibilityResponse = null
    pushSettings = null
    pushVisibility = null
    resolveSettings = null
    resolveVisibility = null
    ;(globalThis as Record<string, unknown>).window = {
      api: {
        getSettings: () => {
          settingsReads += 1
          return settingsResponse ?? Promise.resolve({ overlay: {}, hotkeys: {} })
        },
        setSettings: async (patch: unknown) => ({ overlay: patch, hotkeys: {} }),
        overlayIsVisible: () => {
          visibilityReads += 1
          return visibilityResponse ?? Promise.resolve(false)
        },
        onSettingsChanged: (cb: (s: unknown) => void) => {
          settingsChangedSubs += 1
          pushSettings = cb
          return () => undefined
        },
        onOverlayVisibility: (cb: (visible: boolean) => void) => {
          visibilitySubs += 1
          pushVisibility = cb
          return () => undefined
        }
      }
    }
  })

  it('load() 被呼叫多次只註冊一條廣播訂閱', async () => {
    const { useSettings } = await import('../store')
    await useSettings.getState().load()
    await useSettings.getState().load()
    await useSettings.getState().load()
    expect(settingsChangedSubs).toBe(1)
    expect(visibilitySubs).toBe(1)
    expect(useSettings.getState().loaded).toBe(true)
  })

  it('並行 load 共用同一組啟動 IPC 讀取', async () => {
    settingsResponse = new Promise((resolve) => {
      resolveSettings = resolve
    })
    const { useSettings } = await import('../store')
    const first = useSettings.getState().load()
    const second = useSettings.getState().load()

    expect(settingsReads).toBe(1)
    expect(visibilityReads).toBe(1)
    resolveSettings?.({ overlay: {}, hotkeys: {} })
    await Promise.all([first, second])
  })

  it('初始 IPC 回應較晚時不覆蓋較新的廣播狀態', async () => {
    visibilityResponse = new Promise((resolve) => {
      resolveVisibility = resolve
    })
    settingsResponse = new Promise((resolve) => {
      resolveSettings = resolve
    })
    const { useSettings } = await import('../store')
    const load = useSettings.getState().load()
    const latestSettings = { overlay: { rate: 2 }, hotkeys: {} }

    // 跟 main IPC 對齊:設定變更會廣播,顯示狀態也會廣播。
    pushSettings?.(latestSettings)
    pushVisibility?.(true)
    resolveSettings?.({ overlay: { rate: 1 }, hotkeys: {} })
    resolveVisibility?.(false)
    await load

    expect(useSettings.getState().settings).toEqual(latestSettings)
    expect(useSettings.getState().overlayVisible).toBe(true)
    expect(useSettings.getState().loaded).toBe(true)
  })

  it('廣播到達時 store 同步更新(單一訂閱即可收到)', async () => {
    const { useSettings } = await import('../store')
    await useSettings.getState().load()
    pushSettings?.({ overlay: { rate: 2 }, hotkeys: {} })
    expect((useSettings.getState().settings as unknown as { overlay: { rate: number } }).overlay.rate).toBe(2)
  })
})
