import { describe, it, expect, vi } from 'vitest'
import { probeWebGpu } from '../webgpuProbe'

describe('probeWebGpu', () => {
  it('沒有 navigator.gpu → false(不會丟錯)', async () => {
    expect(await probeWebGpu(undefined)).toBe(false)
    expect(await probeWebGpu({})).toBe(false)
  })
  it('requestAdapter 回 null → false(舊顯卡、虛擬機、遠端桌面)', async () => {
    expect(await probeWebGpu({ gpu: { requestAdapter: async () => null } })).toBe(false)
  })
  it('requestAdapter 丟錯 → false', async () => {
    expect(await probeWebGpu({ gpu: { requestAdapter: async () => { throw new Error('driver') } } })).toBe(false)
  })
  it('拿到轉接器 → true', async () => {
    expect(await probeWebGpu({ gpu: { requestAdapter: async () => ({}) } })).toBe(true)
  })
  it('壞驅動讓 requestAdapter 永遠不回 → 在時限內放棄,視為沒有 GPU', async () => {
    vi.useFakeTimers()
    try {
      const p = probeWebGpu({ gpu: { requestAdapter: () => new Promise(() => {}) } }, 3000)
      await vi.advanceTimersByTimeAsync(3000)
      expect(await p).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
