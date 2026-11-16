import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/types'
import { registerIpc } from '../ipc'
import { state } from '../state'

const m = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  sources: [] as Array<{ display_id: string; thumbnail: { toDataURL: () => string } }>,
  getSourcesArgs: [] as unknown[]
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
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: {
    getSources: vi.fn(async (opts: unknown) => {
      m.getSourcesArgs.push(opts)
      return m.sources
    })
  },
  dialog: {},
  screen: {
    getAllDisplays: () => [
      { id: 101, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 202, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }
    ],
    getPrimaryDisplay: () => ({ id: 101 })
  },
  session: { defaultSession: {} },
  shell: {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: vi.fn(), decryptString: vi.fn() }
}))

vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  applyOverlayWindowSettings: vi.fn(),
  setOverlayVisible: vi.fn(),
  ensureOverlayOnScreen: vi.fn()
}))

const shot = (id: string): { display_id: string; thumbnail: { toDataURL: () => string } } => ({ display_id: id, thumbnail: { toDataURL: () => `data:${id}` } })

async function run(): Promise<{ ok: boolean; dataUrl?: string; shots?: Array<{ dataUrl: string; hasOverlay: boolean }>; error?: string }> {
  m.ipcHandlers.clear()
  registerIpc()
  return (await m.ipcHandlers.get(IPC.ShareSimulation)!({})) as never
}

describe('IPC.ShareSimulation:涵蓋全部螢幕', () => {
  beforeEach(() => {
    m.sources = [shot('101'), shot('202')]
    m.getSourcesArgs = []
    ;(state as { overlayWindow: unknown }).overlayWindow = {
      isDestroyed: () => false,
      getBounds: () => ({ x: 2200, y: 20, width: 720, height: 260 })
    }
  })

  it('浮層在第二螢幕:回傳兩張,dataUrl(相容欄位)是浮層所在螢幕', async () => {
    const r = await run()
    expect(r.ok).toBe(true)
    expect(r.shots?.map((s) => s.dataUrl)).toEqual(['data:202', 'data:101'])
    expect(r.dataUrl).toBe('data:202')
    expect(r.shots?.[0].hasOverlay).toBe(true)
  })
  it('只向 desktopCapturer 要 screen 類型', async () => {
    await run()
    expect((m.getSourcesArgs[0] as { types: string[] }).types).toEqual(['screen'])
  })
  it('沒有任何螢幕來源 → no-screen', async () => {
    m.sources = []
    expect(await run()).toMatchObject({ ok: false, error: 'no-screen' })
  })
  it('浮層視窗不存在 → 仍回傳全部螢幕(主螢幕在前)', async () => {
    ;(state as { overlayWindow: unknown }).overlayWindow = null
    const r = await run()
    expect(r.shots).toHaveLength(2)
    expect(r.dataUrl).toBe('data:101')
  })
})