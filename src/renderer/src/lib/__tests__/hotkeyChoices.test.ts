import { describe, expect, it } from 'vitest'
import { hotkeyChoices } from '../hotkeys'

describe('hotkeyChoices', () => {
  it('目前的值在清單裡：照原清單', () => {
    expect(hotkeyChoices(['Alt+.', 'Alt+PageDown'], 'Alt+PageDown')).toEqual(['Alt+.', 'Alt+PageDown'])
  })
  it('目前的值不在清單裡（Mac 預設、舊版留下的組合）：補在最前面，下拉才不會顯示成別的鍵', () => {
    expect(hotkeyChoices(['Alt+.', 'Alt+PageDown'], 'Control+Alt+Right')).toEqual(['Control+Alt+Right', 'Alt+.', 'Alt+PageDown'])
  })
  it('空值（未設定）不補', () => {
    expect(hotkeyChoices(['Alt+.'], '')).toEqual(['Alt+.'])
  })
})
