import { describe, expect, it, vi } from 'vitest'
import { createScriptWriteQueue } from '../scriptWriteQueue'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: Error) => void } {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

describe('scriptWriteQueue', () => {
  it('較新的儲存要等舊寫入完成，不能被慢的舊值蓋掉', async () => {
    const queue = createScriptWriteQueue()
    const first = deferred<void>()
    const order: string[] = []
    const oldWrite = queue.run(async () => { order.push('old-start'); await first.promise; order.push('old-done') })
    const newWrite = queue.run(async () => { order.push('new-start'); order.push('new-done') })
    await vi.waitFor(() => expect(order).toEqual(['old-start']))
    first.resolve()
    await Promise.all([oldWrite, newWrite])
    expect(order).toEqual(['old-start', 'old-done', 'new-start', 'new-done'])
  })

  it('先前寫入失敗後，下一份講稿仍能存檔', async () => {
    const queue = createScriptWriteQueue()
    const failed = queue.run(async () => { throw new Error('QuotaExceededError') })
    const next = queue.run(async () => 'saved')
    await expect(failed).rejects.toThrow('QuotaExceededError')
    await expect(next).resolves.toBe('saved')
  })
})
