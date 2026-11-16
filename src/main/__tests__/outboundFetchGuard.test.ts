import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/types'
import { registerIpc } from '../ipc'

/**
 * outboundFetchGuard.test.ts — 出站政策**真的擋在 fetch 之前**。
 *
 * ── 這條測試原本測的是三個 ollama 函式與 chatCompletion(LLM 供應商)──
 *
 * 那些呼叫端隨「面試/會議」功能一起移除之後,這一條可以整檔刪掉 —— 但那個
 * 安全性質沒有跟著消失,它只是換了主人:現在全 App 只剩**一條**會把資料送出
 * 本機的路徑,就是 `IPC.CloudTranscribe`(雲端語音辨識,會 POST 使用者的錄音)。
 *
 * 所以這裡改測 ipc.ts 的那個 handler,而不是刪掉測試。理由與原本相同:
 * outboundEndpoint 的純函式測試已經證明「政策本身是對的」,但證明不了
 * 「handler 有沒有真的呼叫它」—— 而後者是可以整段刪掉、測試仍然全綠的那一半。
 *
 * handler 是 ipcMain.handle 的閉包,單元測試觸不到 —— 除了像
 * settingsSetApply.test.ts 那樣把 ipcMain.handle 收進一張表,再照 IPC 通道叫它。
 * 這裡用同一招。
 */
const m = vi.hoisted(() => ({
  fetched: [] as string[],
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
  app: { getPath: vi.fn(() => ''), getVersion: () => '0.2.0-test', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  dialog: {},
  screen: { getAllDisplays: () => [] },
  session: { defaultSession: {} },
  shell: {},
  // 金鑰儲存:這個測試不碰它,但 secureKeys 會問「能不能加密」
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: vi.fn(),
    decryptString: vi.fn()
  }
}))

vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  applyOverlayWindowSettings: vi.fn(),
  setOverlayVisible: vi.fn(),
  ensureOverlayOnScreen: vi.fn()
}))

/** 每次重新註冊,然後直接呼叫 CloudTranscribe 的 handler。 */
async function cloudTranscribe(baseUrl: string): Promise<{ ok: boolean; error?: string }> {
  m.ipcHandlers.clear()
  registerIpc()
  const handler = m.ipcHandlers.get(IPC.CloudTranscribe)
  if (!handler) throw new Error(`IPC handler 沒有註冊:${IPC.CloudTranscribe}`)
  return (await handler({}, {
    baseUrl,
    apiKey: 'sk-test-SECRET-KEY-DO-NOT-LEAK',
    model: 'whisper-large-v3',
    audio: new Uint8Array([1, 2, 3])
  })) as { ok: boolean; error?: string }
}

describe('雲端語音辨識的出站端點在 fetch 之前就被擋', () => {
  beforeEach(() => {
    m.fetched = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        m.fetched.push(String(url))
        return new Response(JSON.stringify({ text: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('metadata 位址被擋,而且一個請求都沒有送出去', async () => {
    const res = await cloudTranscribe('http://169.254.169.254/v1')
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/metadata|保留網段/)
    expect(m.fetched, `被擋的位址卻送出了請求:${m.fetched.join(', ')}`).toEqual([])
  })

  /**
   * 本專案真的踩過的洞:`new URL()` 會把 `[::ffff:169.254.169.254]` 正規化成
   * hex 形狀 `[::ffff:a9fe:a9fe]`,只比點號形狀的防護在這裡是空的。
   */
  it('URL 正規化後的 IPv4-mapped metadata 一樣被擋', async () => {
    const res = await cloudTranscribe('http://[::ffff:169.254.169.254]/v1')
    expect(res.ok).toBe(false)
    expect(m.fetched).toEqual([])
  })

  it('未指定位址(0.0.0.0 = 本機所有介面卡)被擋', async () => {
    const res = await cloudTranscribe('http://0.0.0.0:8000/v1')
    expect(res.ok).toBe(false)
    expect(m.fetched).toEqual([])
  })

  /** 被擋時的訊息要能回答「我該改什麼」,而不是一句泛用的失敗。 */
  it('被擋時的訊息說得出是網址的問題', async () => {
    const res = await cloudTranscribe('http://169.254.169.254/v1')
    expect(res.error).toMatch(/metadata|保留網段/)
  })

  /**
   * 政策是黑名單:區網自架的 Whisper 服務(vLLM / LM Studio / Tailscale、
   * 或同一個 NAT 下的機器)必須照常通,否則就是把產品弄壞。
   */
  it('公網 http 被擋(金鑰與錄音不走明文),一個請求都沒送出', async () => {
    const res = await cloudTranscribe('http://api.example.com/v1')
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/https/)
    expect(m.fetched).toEqual([])
  })

  it('fetch 以 redirect:error 送出(不跟隨轉址到 metadata/內網)', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: 'ok' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await cloudTranscribe('https://api.example.com/v1')
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.redirect).toBe('error')
  })

  it('畸形參數(音訊不是位元組、model 空)在 fetch 前被拒', async () => {
    m.ipcHandlers.clear()
    registerIpc()
    const h = m.ipcHandlers.get(IPC.CloudTranscribe)!
    const r1 = (await h({}, { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'w', audio: 'oops' })) as { ok: boolean }
    const r2 = (await h({}, { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: '', audio: new Uint8Array(1) })) as { ok: boolean }
    const r3 = (await h({}, null)) as { ok: boolean }
    expect([r1.ok, r2.ok, r3.ok]).toEqual([false, false, false])
    expect(m.fetched).toEqual([])
  })

  it('區網自架照常送出', async () => {
    const res = await cloudTranscribe('http://192.168.1.20:8000/v1')
    expect(res.ok).toBe(true)
    expect(m.fetched).toEqual(['http://192.168.1.20:8000/v1/audio/transcriptions'])
  })
})
