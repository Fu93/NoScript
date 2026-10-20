import { describe, expect, it } from 'vitest'
import { pickTestDisplay, placeOnDisplay } from '../testDisplay'

const D = [
  { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 852 } },
  { id: 2, workArea: { x: 1440, y: 70, width: 1280, height: 752 } }
]

describe('e2e 測試螢幕(AI_TP_E2E_DISPLAY)', () => {
  it('external → 第一個非主螢幕;只有一台 → null(不介入)', () => {
    expect(pickTestDisplay('external', D, 1)?.id).toBe(2)
    expect(pickTestDisplay('external', [D[0]!], 1)).toBeNull()
  })
  it('x,y → 包含該點的螢幕;不在任何螢幕上 / 格式錯 / 未設定 → null', () => {
    expect(pickTestDisplay('1500,100', D, 1)?.id).toBe(2)
    expect(pickTestDisplay(' 10 , 10 ', D, 1)?.id).toBe(1)
    expect(pickTestDisplay('-5000,0', D, 1)).toBeNull()
    expect(pickTestDisplay('left', D, 1)).toBeNull()
    expect(pickTestDisplay(undefined, D, 1)).toBeNull()
  })
  it('placeOnDisplay:落在工作區內、過大時縮到工作區', () => {
    const b = placeOnDisplay(D[1]!, 1180, 780, 'center')
    expect(b).toEqual({ x: 1440 + 50, y: 70, width: 1180, height: 752 })
    const o = placeOnDisplay(D[1]!, 720, 260, 8)
    expect(o).toEqual({ x: 1440 + 280, y: 78, width: 720, height: 260 })
  })
})
