import { describe, expect, it } from 'vitest'
import { testMediaSwitches } from '../testMedia'

describe('testMediaSwitches —— 測試環境絕不開真的攝影機/麥克風', () => {
  it('一般使用者:沒有任何旗標', () => {
    expect(testMediaSwitches({})).toEqual([])
    expect(testMediaSwitches({ AI_TP_E2E: '0' })).toEqual([])
  })
  it('AI_TP_E2E=1 或 AI_TP_E2E_FAKE_MEDIA=1:假裝置 + 自動允許(不跳權限框)', () => {
    for (const env of [{ AI_TP_E2E: '1' }, { AI_TP_E2E_FAKE_MEDIA: '1' }]) {
      expect(testMediaSwitches(env)).toEqual(['use-fake-device-for-media-stream', 'use-fake-ui-for-media-stream'])
    }
  })
})
