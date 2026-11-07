import { describe, expect, it, vi } from 'vitest'
import { createInitialSnapshot } from '../initialSnapshot'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

describe('IPC 初始快照與推播順序', () => {
  it('較新的講稿推播先到時，晚回的舊快照不能覆蓋它', async () => {
    const apply = vi.fn()
    const gate = createInitialSnapshot(apply)
    const oldRead = deferred<string>()
    const load = gate.load(() => oldRead.promise)

    gate.update('新講稿')
    oldRead.resolve('舊講稿')
    await load
    expect(apply.mock.calls).toEqual([['新講稿']])
  })

  it('沒有推播時採用初始設定；卸載後晚回的讀取不再更新畫面', async () => {
    const apply = vi.fn()
    const gate = createInitialSnapshot(apply)
    await gate.load(async () => '初始設定')
    expect(apply.mock.calls).toEqual([['初始設定']])

    const lateRead = deferred<string>()
    const load = gate.load(() => lateRead.promise)
    gate.dispose()
    lateRead.resolve('卸載後的設定')
    await load
    expect(apply.mock.calls).toEqual([['初始設定']])
  })
})
