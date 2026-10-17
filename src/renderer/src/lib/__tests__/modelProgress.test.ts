import { describe, expect, it } from 'vitest'
import { createModelProgressTracker } from '../audio/modelProgress'

/**
 * B1/B2:模型下載由多個檔案組成(config / tokenizer / encoder / decoder),
 * transformers.js 對每個檔案各自回報 0-100% —— 原本直接把那個數字顯示出來,
 * 使用者看到 0→100→0→37→100 的進度條不斷倒退。合併成單一、不倒退的百分比。
 */
describe('createModelProgressTracker', () => {
  it('單一檔案:照比例', () => {
    const t = createModelProgressTracker()
    expect(t.push({ status: 'progress', file: 'a', loaded: 25, total: 100 })).toBe(25)
    // 還在載入中最多顯示 99:100% 只在呼叫端確認 load() 完成時由 UI 自己給
    expect(t.push({ status: 'progress', file: 'a', loaded: 100, total: 100 })).toBe(99)
  })
  it('多檔案:以位元組加權合併,不是各檔百分比平均', () => {
    const t = createModelProgressTracker()
    t.push({ status: 'initiate', file: 'small' })
    t.push({ status: 'initiate', file: 'big' })
    // big 已 initiate 但還不知道大小:這時 small 的 100% 不能當成整體進度(否則一開始就衝到 99)
    expect(t.push({ status: 'progress', file: 'small', loaded: 10, total: 10 })).toBeNull()
    expect(t.push({ status: 'progress', file: 'big', loaded: 0, total: 990 })).toBe(1) // 10 / 1000
    expect(t.push({ status: 'progress', file: 'big', loaded: 495, total: 990 })).toBe(50)
  })
  it('新檔案晚出現讓總量變大時,顯示值不倒退', () => {
    const t = createModelProgressTracker()
    expect(t.push({ status: 'progress', file: 'a', loaded: 100, total: 100 })).toBe(99)
    const next = t.push({ status: 'progress', file: 'b', loaded: 0, total: 900 })
    expect(next).toBe(99) // 總量變大也不得低於先前顯示值
  })
  it('一連串事件的輸出單調不減,且在 [0,100]', () => {
    const t = createModelProgressTracker()
    const files = ['a', 'b', 'c']
    let last = -1
    for (let step = 0; step <= 10; step++) {
      for (const f of files) {
        const v = t.push({ status: 'progress', file: f, loaded: step * 10, total: 100 })
        expect(v).not.toBeNull()
        expect(v as number).toBeGreaterThanOrEqual(last)
        expect(v as number).toBeLessThanOrEqual(99)
        last = v as number
      }
    }
  })
  it('沒有 total 的事件(initiate/download/ready)不產生數字', () => {
    const t = createModelProgressTracker()
    expect(t.push({ status: 'initiate', file: 'a' })).toBeNull()
    expect(t.push({ status: 'ready' })).toBeNull()
  })
  it('done 事件把該檔補滿(仍受 99 上限)', () => {
    const t = createModelProgressTracker()
    t.push({ status: 'progress', file: 'a', loaded: 50, total: 100 })
    expect(t.push({ status: 'done', file: 'a' })).toBe(99)
  })
})