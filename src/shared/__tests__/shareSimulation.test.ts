import { describe, expect, it } from 'vitest'
import { planShareShots, type SimDisplay } from '../shareSimulation'

const D1: SimDisplay = { id: 101, primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
const D2: SimDisplay = { id: 202, primary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } }
const D3: SimDisplay = { id: 303, primary: false, bounds: { x: -1280, y: 0, width: 1280, height: 1024 } }
const src = (id: string | number, tag = String(id)): { displayId: string; dataUrl: string } => ({ displayId: String(id), dataUrl: `data:${tag}` })

describe('planShareShots:涵蓋全部螢幕,浮層所在螢幕排第一', () => {
  it('單螢幕:一張,標為主螢幕+浮層所在', () => {
    const r = planShareShots([src(101)], [D1], { x: 600, y: 20, width: 720, height: 260 })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ dataUrl: 'data:101', primary: true, hasOverlay: true })
  })
  it('雙螢幕且浮層在第二螢幕:兩張都回,浮層所在螢幕排第一', () => {
    const r = planShareShots([src(101), src(202)], [D1, D2], { x: 2200, y: 20, width: 720, height: 260 })
    expect(r.map((s) => s.dataUrl)).toEqual(['data:202', 'data:101'])
    expect(r[0].hasOverlay).toBe(true)
    expect(r[1].hasOverlay).toBe(false)
    expect(r[0].label).toMatch(/浮層/)
    expect(r[1].label).toMatch(/主螢幕/)
  })
  it('浮層跨兩個螢幕:取重疊面積大的那個為浮層所在', () => {
    const r = planShareShots([src(101), src(202)], [D1, D2], { x: 1700, y: 0, width: 800, height: 260 })
    // 左側 220px、右側 580px → 螢幕 2
    expect(r[0].dataUrl).toBe('data:202')
  })
  it('沒有浮層(尚未顯示)→ 主螢幕第一,沒有任何 hasOverlay', () => {
    const r = planShareShots([src(202), src(101)], [D1, D2], null)
    expect(r[0].dataUrl).toBe('data:101')
    expect(r.some((s) => s.hasOverlay)).toBe(false)
  })
  it('三螢幕:全部回傳,編號依 displays 順序', () => {
    const r = planShareShots([src(101), src(202), src(303)], [D1, D2, D3], { x: -1000, y: 10, width: 700, height: 260 })
    expect(r).toHaveLength(3)
    expect(r[0].dataUrl).toBe('data:303')
    expect(r.map((s) => s.label).join('|')).toMatch(/螢幕 3/)
  })
  it('source 沒有 display_id(空字串)→ 依順序對應 displays', () => {
    const r = planShareShots([{ displayId: '', dataUrl: 'data:a' }, { displayId: '', dataUrl: 'data:b' }], [D1, D2], { x: 2000, y: 0, width: 700, height: 260 })
    expect(r.map((s) => s.dataUrl)).toEqual(['data:b', 'data:a'])
  })
  it('source 與 display 對不上的(多出來的)仍然保留,不遺失;最多 8 張', () => {
    const many = Array.from({ length: 12 }, (_, i) => src(900 + i))
    const r = planShareShots(many, [D1], null)
    expect(r).toHaveLength(8)
  })
  it('沒有 source → 空陣列', () => {
    expect(planShareShots([], [D1], null)).toEqual([])
  })
})