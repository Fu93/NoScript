/**
 * settingsSections.ts — 設定頁的區塊目錄(2026-10-03 新增)。
 *
 * 為什麼要它:這一頁有九個區塊疊成一個長捲動頁(實測 1099 行),而「快速鍵」
 * 是第七個 —— 使用者為了改一顆熱鍵要一路捲過五個與他無關的區塊。
 * 每一個區塊單獨看都合格,合起來就是一頁找不到東西。幾何/對比/覆蓋那類稽核
 * 永遠不會報這件事(它不屬於任何單一元素的屬性)。
 *
 * 文字是區塊的正式標題,不是簡寫 —— 目錄與卡片寫不同詞會讓人懷疑自己看錯頁。
 * id 用固定字串(而不是把中文標題轉 id):中文標題會微調,id 不該跟著動。
 *
 * 為什麼從 SettingsPage.tsx 搬出來:這份清單不只被那一頁用。側欄的熱鍵衝突鈕、
 * 開始前檢查卡(PreflightCard / preflight.ts)都會「指定區塊地」導航,而它們
 * 傳字串。打錯一個字母的後果是一個**按了完全沒反應**的按鈕 —— 沒有錯誤、
 * 沒有紅字,只有一個看起來壞掉的 App。搬成純模組之後,單元測試可以把它們
 * 對起來(見 lib/__tests__/settingsSections.test.ts),而且不必為此把整個
 * 設定頁(1352 行、含 React 與所有子元件)拖進測試環境。
 */
export interface SettingsSection {
  id: string
  label: string
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'calibration', label: '個人化校準' },
  { id: 'overlay', label: '提詞浮層' },
  { id: 'stt', label: '語音辨識' },
  { id: 'preflight', label: '開始之前' },
  { id: 'ai', label: 'AI 助理' },
  { id: 'hotkeys', label: '快速鍵' },
  { id: 'data-trust', label: '你的資料去了哪裡' },
  { id: 'backup', label: '資料備份' },
  { id: 'troubleshoot', label: '疑難排解' }
]

/** 這個 id 是不是設定頁的一個區塊?導航前的守門用(見上方說明)。 */
export function isSettingsSectionId(id: string | null | undefined): boolean {
  return !!id && SETTINGS_SECTIONS.some((s) => s.id === id)
}
