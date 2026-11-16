import { describe, it, expect } from 'vitest'
import { createPendingShow } from '../pendingShow'

describe('pendingShow', () => {
  it('浮層就緒前送出的顯示:第一次取稿時回報「有未播放的顯示」,只報一次', () => {
    const p = createPendingShow()
    p.onShow()
    expect(p.onSubscribe()).toBe(true)
    expect(p.onSubscribe()).toBe(false)
  })
  it('浮層已就緒時送出的顯示由事件本身處理,取稿不帶旗標', () => {
    const p = createPendingShow()
    p.onSubscribe()
    p.onShow()
    expect(p.onSubscribe()).toBe(false)
  })
  it('頁面重新載入後就緒狀態歸零:重載期間送出的顯示會被補上', () => {
    const p = createPendingShow()
    p.onSubscribe()
    p.onLoadStart()
    p.onShow()
    expect(p.onSubscribe()).toBe(true)
  })
  it('沒有任何顯示時取稿不帶旗標(崩潰重載後單純還原內容,不該自動開講)', () => {
    const p = createPendingShow()
    expect(p.onSubscribe()).toBe(false)
    p.onLoadStart()
    expect(p.onSubscribe()).toBe(false)
  })
})
