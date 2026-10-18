import { describe, expect, it } from 'vitest'
import { pickExpandedForCompact, pickExpandedForLens, planExitLens } from '../morphPlan'

const O = { width: 720, height: 260, compact: false }

describe('pickExpandedForCompact:進入藥丸前的展開尺寸基準', () => {
  it('優先用最後定案的展開尺寸', () => {
    expect(pickExpandedForCompact({ w: 800, h: 300 }, { w: 640, h: 170 }, O)).toEqual({ w: 800, h: 300 })
  })
  it('沒有定案時,直接從貼鏡進來 → 用貼鏡前的尺寸', () => {
    expect(pickExpandedForCompact(null, { w: 640, h: 170 }, O)).toEqual({ w: 640, h: 170 })
  })
  it('貼鏡前尺寸含 null(進貼鏡前本來是藥丸)→ 視為沒有,退回設定值', () => {
    expect(pickExpandedForCompact(null, { w: null, h: null }, O)).toEqual({ w: 720, h: 260 })
    expect(pickExpandedForCompact(null, { w: 640, h: null }, O)).toEqual({ w: 720, h: 260 })
  })
  it('都沒有 → 設定值', () => {
    expect(pickExpandedForCompact(null, null, O)).toEqual({ w: 720, h: 260 })
  })
})

describe('pickExpandedForLens:進入貼鏡前的展開尺寸基準', () => {
  it('優先用定案尺寸', () => {
    expect(pickExpandedForLens({ w: 900, h: 320 }, { w: 500, h: 100 }, { ...O, compact: true })).toEqual({ w: 900, h: 320 })
  })
  it('藥丸狀態(compact)下用暫存的展開尺寸', () => {
    expect(pickExpandedForLens(null, { w: 500, h: 100 }, { ...O, compact: true })).toEqual({ w: 500, h: 100 })
  })
  it('非藥丸狀態不採用暫存(可能是過期值)→ 設定值', () => {
    expect(pickExpandedForLens(null, { w: 500, h: 100 }, O)).toEqual({ w: 720, h: 260 })
  })
  it('compact 但沒有暫存 → 設定值', () => {
    expect(pickExpandedForLens(null, null, { ...O, compact: true })).toEqual({ w: 720, h: 260 })
  })
})

describe('planExitLens:退出貼鏡回到哪個形態', () => {
  it('有展開尺寸 → 回展開', () => {
    expect(planExitLens({ w: 800, h: 300 })).toEqual({ kind: 'expanded', size: { w: 800, h: 300 } })
  })
  it('進貼鏡前本來是藥丸(w/h 為 null)→ 回藥丸,不強制展開', () => {
    expect(planExitLens({ w: null, h: null })).toEqual({ kind: 'pill' })
  })
  it('沒有紀錄(null)→ 回藥丸', () => {
    expect(planExitLens(null)).toEqual({ kind: 'pill' })
  })
  it('只有一邊為 null 的壞資料 → 回藥丸', () => {
    expect(planExitLens({ w: 800, h: null })).toEqual({ kind: 'pill' })
  })
})