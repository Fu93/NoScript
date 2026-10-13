/**
 * gazeCopy.test.ts — 貼鏡凝視提示的教學條件與退回文案(UX_FINDINGS 之七)。
 *
 * 釘的是「邏輯」這一側:
 *   - 教學只給未錨定的人(已錨定卻還被教,等於一邊吸附一邊叫人去校正);
 *   - 兩種退回(stale / 未鎖定)是兩句不同的話,而且都說得出「接下來該做什麼」。
 * 「接線」那一側(誰呼叫、提示有沒有真的畫出來)由 audit-effects 的
 * ④⑤ 探針在真機上量 —— 與 overlayMirror.test.ts 檔頭是同一套分工。
 */
import { describe, expect, it } from 'vitest'
import { gazeFallbackMessage, shouldTeachLensAnchor } from '../../overlay/gazeCopy'

describe('shouldTeachLensAnchor', () => {
  it('未鎖定 → 要教學(正常的第一天)', () => {
    expect(shouldTeachLensAnchor(null)).toBe(true)
  })

  it('已鎖定 → 不要教學(視窗剛被自動停靠,再叫人去校正自相矛盾)', () => {
    expect(
      shouldTeachLensAnchor({ x: 120, y: 8, displayId: 1, cameraLabel: '稽核攝影機' })
    ).toBe(false)
  })
})

describe('gazeFallbackMessage', () => {
  it('stale(螢幕已拔)→ 說「重新鎖定」', () => {
    const msg = gazeFallbackMessage(true)
    expect(msg).toContain('重新鎖定')
  })

  it('未鎖定 → 說怎麼鎖(與 stale 是不同的話)', () => {
    const msg = gazeFallbackMessage(false)
    expect(msg).toContain('◎ 鎖定')
    expect(msg).not.toBe(gazeFallbackMessage(true))
  })
})
