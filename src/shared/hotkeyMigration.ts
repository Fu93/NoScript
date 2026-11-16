/**
 * hotkeyMigration.ts — 舊預設熱鍵的一次性遷移（第十一輪，2026-11-16）。
 *
 * 0.3.0-beta.2 以前，章節跳轉的預設是 Alt+← / Alt+→。那是瀏覽器、檔案總管、
 * VS Code 的「上一頁／下一頁」：全域註冊之後，使用者在瀏覽器按 Alt+← 回上一頁會失靈。
 * 新預設改成 Alt+, / Alt+.（鍵帽上就是 ‹ ›），見 types.ts 的 DEFAULT_SETTINGS。
 *
 * 規則：
 *   - 只遷移「仍是舊預設值」的欄位；使用者自己改過的組合（含 Mac 的 Control+Option+…）一律不動。
 *   - 設定檔帶 `hotkeyRev >= HOTKEY_REV` 就代表已經遷移過 —— 之後使用者若自己再選回
 *     Alt+←，那是他的選擇，不再改回去。
 *   - 備份還原走同一個函式：舊備份裡的 Alt+← 不能把舊問題帶回來。
 */
import { DEFAULT_SETTINGS, HOTKEY_REV } from './types'

export const LEGACY_CHAPTER_HOTKEYS = { nextChapter: 'Alt+Right', prevChapter: 'Alt+Left' } as const

type ChapterKey = keyof typeof LEGACY_CHAPTER_HOTKEYS

/**
 * 就地遷移一份設定物件（落盤的 JSON 或備份裡的 settings）。回傳被改掉的欄位名稱；
 * 沒改任何東西時回空陣列。不認得的形狀（沒有 hotkeys 物件）原樣放過。
 */
export function migrateLegacyHotkeys(settings: unknown): ChapterKey[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const s = settings as { hotkeyRev?: unknown; hotkeys?: unknown }
  if (typeof s.hotkeyRev === 'number' && s.hotkeyRev >= HOTKEY_REV) return []
  const h = s.hotkeys
  if (!h || typeof h !== 'object' || Array.isArray(h)) return []
  const hk = h as Record<string, unknown>
  const changed: ChapterKey[] = []
  for (const key of Object.keys(LEGACY_CHAPTER_HOTKEYS) as ChapterKey[]) {
    if (hk[key] === LEGACY_CHAPTER_HOTKEYS[key]) {
      hk[key] = DEFAULT_SETTINGS.hotkeys[key]
      changed.push(key)
    }
  }
  return changed
}
