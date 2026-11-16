/**
 * WebGPU 起不來時,client 要丟掉被汙染的 worker、用乾淨的 worker 以 CPU 重載(見 webgpuProbe.ts)。
 * 呼叫端等的是同一個 load() promise —— 不能 reject,也不能卡住。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { WhisperClient } from '../whisperClient'

interface FakeWorker {
  listeners: Array<(e: MessageEvent) => void>
  posted: Array<{ type: string; device?: string; generation: number }>
  terminate: ReturnType<typeof vi.fn>
  addEventListener: (t: string, fn: (e: MessageEvent) => void) => void
  removeEventListener: (t: string, fn: (e: MessageEvent) => void) => void
  postMessage: (m: { type: string; device?: string; generation: number }) => void
  emit: (data: unknown) => void
}
function makeWorker(): FakeWorker {
  const w: FakeWorker = {
    listeners: [],
    posted: [],
    terminate: vi.fn(),
    addEventListener(t, fn) { if (t === 'message') w.listeners.push(fn) },
    removeEventListener(t, fn) { if (t === 'message') w.listeners = w.listeners.filter((f) => f !== fn) },
    postMessage(m) { w.posted.push(m) },
    emit(data) { for (const fn of [...w.listeners]) fn({ data } as MessageEvent) }
  }
  return w
}

afterEach(() => vi.unstubAllGlobals())

describe('WhisperClient: WebGPU 失敗 → 乾淨 worker 以 CPU 重載', () => {
  it('收到 retryCpu 的失敗:舊 worker 被終止、新 worker 收到 device=wasm,原本的 load() 最後成功', async () => {
    const workers: FakeWorker[] = []
    vi.stubGlobal('Worker', vi.fn(function () { const w = makeWorker(); workers.push(w); return w }))
    const client = new WhisperClient()
    const p = client.load('tiny')
    expect(workers).toHaveLength(1)
    expect(workers[0].posted[0].device).toBe('webgpu')

    workers[0].emit({ type: 'error', id: null, generation: workers[0].posted[0].generation, retryCpu: true, message: 'webgpu died' })
    await Promise.resolve()
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    expect(workers).toHaveLength(2)
    expect(workers[1].posted[0].device).toBe('wasm')

    workers[1].emit({ type: 'ready', device: 'wasm', generation: workers[1].posted[0].generation })
    await expect(p).resolves.toBe('wasm')
    client.dispose()
  })

  it('一般載入失敗(沒有 retryCpu)照舊 reject,不偷偷重試', async () => {
    const workers: FakeWorker[] = []
    vi.stubGlobal('Worker', vi.fn(function () { const w = makeWorker(); workers.push(w); return w }))
    const client = new WhisperClient()
    const p = client.load('tiny')
    workers[0].emit({ type: 'error', id: null, generation: workers[0].posted[0].generation, message: '模型下載失敗：offline' })
    await expect(p).rejects.toThrow(/offline/)
    expect(workers).toHaveLength(1)
    client.dispose()
  })

  it('已經指定 CPU(preferGpu=false)時就算收到 retryCpu 也不再重試(避免無窮迴圈)', async () => {
    const workers: FakeWorker[] = []
    vi.stubGlobal('Worker', vi.fn(function () { const w = makeWorker(); workers.push(w); return w }))
    const client = new WhisperClient()
    const p = client.load('tiny', false)
    workers[0].emit({ type: 'error', id: null, generation: workers[0].posted[0].generation, retryCpu: true, message: 'x' })
    await expect(p).rejects.toThrow('x')
    expect(workers).toHaveLength(1)
    client.dispose()
  })
})
