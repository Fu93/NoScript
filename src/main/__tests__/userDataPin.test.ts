import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shouldPinUserData } from '../userDataPin'

describe('userData 釘住條件', () => {
  it('一般啟動:釘到 ai-teleprompter(改名不搬資料)', () => {
    expect(shouldPinUserData({ isolated: false, hasUserDataDirSwitch: false })).toBe(true)
  })
  it('命令列給了 --user-data-dir:尊重它(否則測試/冒煙腳本會寫進使用者真實設定)', () => {
    expect(shouldPinUserData({ isolated: false, hasUserDataDirSwitch: true })).toBe(false)
  })
  it('e2e 隔離:不釘(隔離自己設路徑)', () => {
    expect(shouldPinUserData({ isolated: true, hasUserDataDirSwitch: false })).toBe(false)
  })
  it('index.ts 真的用這個條件,且檢查的是 user-data-dir 開關', () => {
    const src = readFileSync('src/main/index.ts', 'utf8')
    expect(src).toMatch(/shouldPinUserData\(\{ isolated: !!isolation, hasUserDataDirSwitch: app\.commandLine\.hasSwitch\('user-data-dir'\) \}\)/)
  })
})
