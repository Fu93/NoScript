/**
 * brand.ts — 產品名稱單一出處(2026-10-19 由「AI 提詞機」改名)。
 *
 * - 顯示名稱:真詞 ScriptZen(視窗標題、系統匣、安裝捷徑)
 * - productName / 執行檔 / 安裝檔:ScriptZen(ASCII,避免路徑與 NSIS 編碼問題)
 * - userData 資料夾**刻意維持** `ai-teleprompter`:保留改名前的講稿、設定與金鑰(見 main/index.ts)
 * - appId 維持 `tw.fu93.ai-teleprompter`:改 appId 會讓 Windows 視為另一個 App,
 *   新舊版並存、兩個解除安裝項目,升級也不會移除舊版。
 */
export const APP_NAME_ZH = '真詞'
export const APP_NAME_EN = 'ScriptZen'
export const APP_DISPLAY_NAME = '真詞 ScriptZen'
export const USER_DATA_DIR_NAME = 'ai-teleprompter'
export const APP_ID = 'tw.fu93.ai-teleprompter'
