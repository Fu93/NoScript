import { describe, expect, it } from 'vitest'
import { DEMO_SCRIPT_CONTENT, DEMO_SCRIPT_TITLE } from '../demoScript'

// scripts/audit-journey.mjs 與 scripts/audit-effects.mjs 用「歡迎來到這一集」辨認浮層帶到了範例稿；
// 改範例稿文案時這裡先紅，提醒一起改稽核的特徵字串（第十輪 CI 就是這樣漏掉的）。
describe('demoScript', () => {
  it('內文含稽核用的特徵字串', () => {
    expect(DEMO_SCRIPT_CONTENT).toContain('歡迎來到這一集')
  })
  it('有標題與至少兩個章節', () => {
    expect(DEMO_SCRIPT_TITLE.length).toBeGreaterThan(0)
    expect(DEMO_SCRIPT_CONTENT.match(/^# /gm)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })
})
