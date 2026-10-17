import { describe, expect, it } from 'vitest'
import { shouldShowOverlayHint } from '../overlayHint'

describe('shouldShowOverlayHint(B7 首次啟動指路)', () => {
  it('全新使用者(沒關過、浮層沒顯示、沒開過稿)→ 顯示', () => {
    expect(shouldShowOverlayHint({ dismissed: false, overlayVisible: false, everPrompted: false })).toBe(true)
  })
  it('關掉過 → 不再顯示', () => {
    expect(shouldShowOverlayHint({ dismissed: true, overlayVisible: false, everPrompted: false })).toBe(false)
  })
  it('浮層已經顯示著(他找到了)→ 不顯示', () => {
    expect(shouldShowOverlayHint({ dismissed: false, overlayVisible: true, everPrompted: false })).toBe(false)
  })
  it('已經把稿推上過浮層(成就達成)→ 不顯示', () => {
    expect(shouldShowOverlayHint({ dismissed: false, overlayVisible: false, everPrompted: true })).toBe(false)
  })
})