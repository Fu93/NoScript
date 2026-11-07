import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * 回歸(2026-10-19,pill-scale 偶發失敗的根因):受控滑桿在 IPC 往返期間被拉回舊值,
 * 連按方向鍵會吃掉步進。update() 必須立即反映 patch,且途中的舊廣播不得覆蓋。
 */
describe('useSettings.update — 樂觀更新與在途廣播', () => {
  let resolvers: Array<(s: unknown) => void>
  let push: ((s: unknown) => void) | null
  let server: { overlay: { pillScale: number; fontSize: number }; hotkeys: Record<string, string> }

  beforeEach(() => {
    vi.resetModules()
    resolvers = []
    push = null
    server = { overlay: { pillScale: 1.3, fontSize: 30 }, hotkeys: {} }
    ;(globalThis as Record<string, unknown>).window = {
      api: {
        getSettings: async () => structuredClone(server),
        overlayIsVisible: async () => false,
        setSettings: (patch: { overlay?: Partial<typeof server.overlay> }) => {
          server = { ...server, overlay: { ...server.overlay, ...(patch.overlay ?? {}) } }
          const snap = structuredClone(server)
          return new Promise((r) => resolvers.push(() => r(snap)))
        },
        onSettingsChanged: (cb: (s: unknown) => void) => {
          push = cb
          return () => undefined
        },
        onOverlayVisibility: () => () => undefined
      }
    }
  })

  it('連續快速更新:每一步都從最新值算起,不被 IPC 往返拉回', async () => {
    const { useSettings } = await import('../store')
    await useSettings.getState().load()
    const step = (): Promise<void> => {
      const cur = useSettings.getState().settings!.overlay.pillScale
      return useSettings.getState().update({ overlay: { pillScale: Math.round((cur - 0.05) * 100) / 100 } })
    }
    const ps: Promise<void>[] = []
    for (let i = 0; i < 10; i++) ps.push(step()) // IPC 都還沒回來
    expect(useSettings.getState().settings!.overlay.pillScale).toBe(0.8)
    // 途中的舊廣播(例如第 3 步的快照)不得覆蓋
    push!({ overlay: { pillScale: 1.15, fontSize: 30 }, hotkeys: {} })
    expect(useSettings.getState().settings!.overlay.pillScale).toBe(0.8)
    resolvers.forEach((r) => r(null))
    await Promise.all(ps)
    expect(useSettings.getState().settings!.overlay.pillScale).toBe(0.8)
    expect(useSettings.getState().settings!.overlay.fontSize).toBe(30) // 其他欄位沒被合併掉
  })

  it('沒有在途更新時,廣播照常套用', async () => {
    const { useSettings } = await import('../store')
    await useSettings.getState().load()
    push!({ overlay: { pillScale: 1.0, fontSize: 40 }, hotkeys: {} })
    expect(useSettings.getState().settings!.overlay.fontSize).toBe(40)
  })

  it('IPC 回覆亂序時,較早請求的舊快照不覆蓋最後修改', async () => {
    const { useSettings } = await import('../store')
    await useSettings.getState().load()

    const first = useSettings.getState().update({ overlay: { pillScale: 1.2 } })
    const second = useSettings.getState().update({ overlay: { pillScale: 1.1 } })
    expect(useSettings.getState().settings!.overlay.pillScale).toBe(1.1)

    resolvers[1](null)
    await second
    resolvers[0](null)
    await first
    expect(useSettings.getState().settings!.overlay.pillScale).toBe(1.1)
  })

  it('mergeSettingsPatch:巢狀物件遞迴合併,陣列整個取代', async () => {
    const { mergeSettingsPatch } = await import('../store')
    expect(mergeSettingsPatch({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] })).toEqual({ a: { b: 1, c: 3 }, l: [9] })
  })
})
