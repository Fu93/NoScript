/**
 * errorActionSections.test.ts — 錯誤碼表的「前往設定」必須指向真的存在的區塊。
 *
 * ── 這條在防什麼 ──
 *
 *   好幾條錯誤訊息的句子裡就寫著哪一區(「檢查『設定 → AI 助理』的 Base URL」、
 *   「檢查『設定 → 語音辨識』」),所以它們的 toast 按鈕現在會**帶著區塊 id**
 *   跳頁。而那個 id 是一個從錯誤碼表傳到 ToastHost、再傳到 App、最後交給
 *   SettingsPage 做 `getElementById` 的**字串**。
 *
 *   打錯一個字母的後果是:使用者按下「前往 AI 助理設定」,畫面停在設定頁最頂端
 *   (或停在上一區),沒有錯誤、沒有紅字 —— `getElementById` 就是回 null 然後
 *   `return`。這與「這顆鈕根本沒接上」在畫面上完全一樣,而它正是這一輪在修的
 *   那一類問題(做不到的建議),所以不能由我自己重新引入。
 *
 *   兩個獨立的性質,各自都可能壞:
 *     1. **id 存在**(與 SETTINGS_SECTIONS 對帳)—— 防打錯字。
 *     2. **訊息與目的地一致** —— 訊息說 AI 助理、按鈕卻帶到語音辨識,是另一種
 *        欺騙,而且它不會讓任何斷言變紅。
 *
 *   第二點用「訊息裡出現的區塊名稱」去推:只要某條 action 帶了 section,而它的
 *   訊息裡寫著「設定 → X」,那 X 就必須對應同一個 section。設定頁標題是唯一
 *   的出處(拷貝 SETTINGS_SECTIONS 的 label),所以這裡用 label 反查。
 */
import { describe, expect, it } from 'vitest'
import { ERROR_CODES } from '@shared/errorCodes'
import { SETTINGS_SECTIONS, isSettingsSectionId } from '../settingsSections'

const gotoActions = (): Array<{ code: string; page?: string; section?: string; message: string }> =>
  Object.values(ERROR_CODES).flatMap((info) =>
    (info.actions ?? []).flatMap((a) =>
      a.kind === 'goto'
        ? [{ code: info.code, page: a.page, section: a.section, message: info.message }]
        : []
    )
  )

describe('錯誤碼表的設定頁目的地', () => {
  it('每一個 section 都是設定頁真的有的區塊', () => {
    const withSection = gotoActions().filter((a) => a.section !== undefined)
    // 反過來也要有東西被驗:一條都沒有的話這支測試會變成永遠綠的擺設
    expect(withSection.length, '這一輪之後應該至少有一條 action 帶著區塊').toBeGreaterThan(0)
    for (const a of withSection) {
      expect(a.page, `${a.code} 帶了 section 但目的頁不是設定頁`).toBe('settings')
      expect(
        isSettingsSectionId(a.section),
        `${a.code} 指向不存在的區塊 ${String(a.section)}(按了會停在頁首,像壞掉)`
      ).toBe(true)
    }
  })

  it('訊息裡寫了「設定 → X」時,按鈕必須帶到 X 那一區', () => {
    for (const a of gotoActions()) {
      const m = a.message.match(/設定\s*→\s*(.+?)(?:」|的|$)/)
      if (!m) continue
      const label = m[1].trim()
      const hit = SETTINGS_SECTIONS.find((s) => label.startsWith(s.label) || s.label.startsWith(label))
      if (!hit) continue // 訊息裡指的是 Windows 設定之類的非本頁目標
      expect(
        a.section,
        `${a.code} 的訊息說「設定 → ${label}」,按鈕卻帶到 ${String(a.section)}(建議與行為不一致)`
      ).toBe(hit.id)
    }
  })
})
