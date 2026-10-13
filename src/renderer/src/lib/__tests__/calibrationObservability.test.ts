import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * calibrationObservability.test.ts — 校準旅程的失敗必須留痕(來源合約)。
 *
 * ## 為什麼是字串掃描
 *
 * 這條契約管的是**每個 catch 有沒有接線**,而不是接線之後的行為 —— 行為由
 * reportError.test(分類/順序)與 e2e/calibration-observability.spec(真的被拒、
 * 報告真的看得到)守住;這裡守的是「下一次有人在這一頁加一個 catch 時,
 * 不會又繞回 bare toast」。渲染測試對「catch 裡呼叫了什麼」天生沒有感覺,
 * 而這正是上一輪查出來的缺口形狀:五個失敗點全都只有 toast/inline 文字,
 * 診斷報告的錯誤統計對整條校準旅程是 `(無)` —— 與「使用者從沒試過」
 * 長得一模一樣(見 docs/UX_FINDINGS.md 之十六)。
 *
 * 與 copyConsistency.test.ts 同一族:規則管的是**字面**(呼叫了哪個入口),
 * 不是渲染結果。
 *
 * ## 允許留在原地的兩處 toast.error(刻意,不是遺漏)
 *
 *   1. 雲端 Base URL 的 fail-fast 驗證:前置條件不滿足,還沒開始任何作業。
 *   2. 「朗讀時間太短」:使用者自己按太早 —— 照 reportError 檔頭的原則,
 *      使用者自己的失敗不該被記成錯誤,否則報告裡會堆滿他根本沒感覺的東西。
 */
const HERE = dirname(fileURLToPath(import.meta.url))
/** 這裡是 src/renderer/src/lib/__tests__ → 兩層上來是 src/renderer/src */
const RENDERER_SRC = join(HERE, '..', '..')
const src = readFileSync(join(RENDERER_SRC, 'pages', 'Calibration.tsx'), 'utf-8')

describe('校準旅程的可觀測性(來源合約)', () => {
  it('裸 toast.error 只剩兩處,而且都是允許的那兩種(驗證/使用者按太早)', () => {
    const count = (src.match(/toast\.error\(/g) ?? []).length
    expect(
      count,
      `Calibration.tsx 出現 ${count} 處 toast.error —— 作業失敗應該走 reportError(留下錯誤碼與事件),` +
        '只允許「Base URL fail-fast」與「朗讀時間太短」留在原地'
    ).toBe(2)
    expect(src, '雲端 fail-fast 是允許的那處之一').toContain('請先在設定頁填入雲端語音 API 的 Base URL')
    expect(src, '「朗讀時間太短」是使用者按太早,允許不記事件').toContain('朗讀時間太短')
  })

  it('四個帶錯誤物件的失敗點都接上 calibration_failed,step 各就各位', () => {
    const count = (src.match(/event: 'calibration_failed'/g) ?? []).length
    expect(count, '四個 catch:相機啟動/量測啟動/轉錄/儲存').toBe(4)
    // step 是「哪一步失敗」的唯一結構化線索;message 只有人話前綴。
    for (const step of ['camera', 'reading', 'transcribe', 'save']) {
      expect(src, `缺 step=${step} 的失敗事件`).toContain(`step: '${step}'`)
    }
  })

  it('相機第一幀逾時(沒有 Error 物件的那種失敗)也留痕,且不硬套錯誤碼', () => {
    const count = (src.match(/reportEvent\('calibration_failed'/g) ?? []).length
    expect(count, '合成失敗只有第一幀逾時一處').toBe(1)
    expect(src).toContain('reason: ' + "'no-frame'")
    expect(src, 'step 上下文要進 message —— 純文字報告不印 fields').toContain(
      "message: '眼距校準失敗: 攝影機開啟了,但完全沒有畫面'"
    )
  })

  it('嘗試與完成都有事件(「他按了沒反應」與「他成功了」必須可分辨)', () => {
    expect((src.match(/reportEvent\('calibration_started'/g) ?? []).length).toBe(2) // 相機 + 量測兩個入口
    expect((src.match(/reportEvent\('calibration_succeeded'/g) ?? []).length).toBe(1) // 套用完成
    expect(src, '入口沒有接 reportError/reportEvent 的話,這行 import 會被 lint 刪掉').toContain(
      "from '../lib/reportError'"
    )
  })

  it('相機失敗用 quiet:inline 錯誤已經在同一個畫面上,不加第二個 toast', () => {
    const count = (src.match(/quiet: true/g) ?? []).length
    expect(count, '只有相機 catch 是 quiet(其他三個取代原本的 toast,提示不能少)').toBe(1)
  })
})
