import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOverlayPreview } from '../overlayPreview'

/** B4 最小版即時預覽:浮層隱藏時,調字級/不透明度 → 短暫顯示,停手後自動隱藏;原本就顯示的絕不替他關。 */
function setup(initiallyVisible: boolean) {
  let visible = initiallyVisible
  const calls: string[] = []
  const p = createOverlayPreview({
    isVisible: async () => visible,
    show: async () => {
      visible = true
      calls.push('show')
    },
    hide: async () => {
      visible = false
      calls.push('hide')
    },
    holdMs: 2500
  })
  return { p, calls, isVisible: () => visible }
}

describe('createOverlayPreview', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('隱藏中:ping 顯示,停手 2.5 秒後隱藏', async () => {
    const { p, calls } = setup(false)
    await p.ping()
    expect(calls).toEqual(['show'])
    await vi.advanceTimersByTimeAsync(2400)
    expect(calls).toEqual(['show'])
    await vi.advanceTimersByTimeAsync(200)
    expect(calls).toEqual(['show', 'hide'])
  })
  it('連續調整(拖滑桿):只顯示一次、計時從最後一次起算', async () => {
    const { p, calls } = setup(false)
    await p.ping()
    await vi.advanceTimersByTimeAsync(2000)
    await p.ping()
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls).toEqual(['show'])
    await vi.advanceTimersByTimeAsync(600)
    expect(calls).toEqual(['show', 'hide'])
  })
  it('原本就顯示:什麼都不做、也不會替使用者關掉', async () => {
    const { p, calls, isVisible } = setup(true)
    await p.ping()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(calls).toEqual([])
    expect(isVisible()).toBe(true)
  })
  it('dispose(離開設定頁):立刻收回我們顯示的浮層', async () => {
    const { p, calls } = setup(false)
    await p.ping()
    await p.dispose()
    expect(calls).toEqual(['show', 'hide'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual(['show', 'hide'])
  })
  it('預覽期間使用者自己手動把浮層關了 → 不再多關一次', async () => {
    const { p, calls } = setup(false)
    await p.ping()
    await p.dispose()
    await p.ping()
    expect(calls).toEqual(['show', 'hide', 'show'])
  })
})