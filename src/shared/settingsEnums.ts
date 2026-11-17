/**
 * settingsEnums.ts — 字串列舉型設定值的合法清單（第十二輪 P3-5）。
 *
 * 第十二輪實測：settings.json 寫 `stt.engine='banana'`、`language='klingon'`、
 * `localModel='huge-xl'` 都被照單全收；`localModel` 之後會直接當成模型名稱去下載。
 * 型別（string）由 validateSettingsPatch 保證，這裡處理的是「是字串但不是選項之一」：
 * 載入、IPC 寫入、備份還原三個入口都把它夾回預設值。
 */
import type { AppSettings } from './types'

export const STT_ENGINES = ['local', 'cloud'] as const
export const STT_LOCAL_MODELS = ['tiny', 'base', 'small'] as const
export const STT_LANGUAGES = ['zh', 'en', 'auto'] as const // 設定頁提供的選項
/** 語言碼：設定頁只列 zh／en／auto，但 Whisper／雲端服務接受任何 ISO 639 碼（'ja'、'ko'…），所以接受 2–3 個小寫字母（可加地區）。 */
export const LANGUAGE_CODE_RE = /^([a-z]{2,3}(-[A-Za-z]{2,4})?|auto)$/
export const OVERLAY_DISPLAY_MODES = ['scroll', 'phrase', 'karaoke', 'bullet'] as const

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback

/** 就地把列舉型欄位夾回合法值，回傳被改掉的欄位路徑（給日誌用）。 */
export function sanitizeSettingsEnums(settings: AppSettings, defaults: AppSettings): string[] {
  const fixed: string[] = []
  const fix = <T extends string>(path: string, cur: unknown, allowed: readonly T[], fallback: T, set: (v: T) => void): void => {
    const v = pick(cur, allowed, fallback)
    if (v !== cur) {
      set(v)
      fixed.push(path)
    }
  }
  fix('stt.engine', settings.stt.engine, STT_ENGINES, defaults.stt.engine, (v) => { settings.stt.engine = v })
  fix('stt.localModel', settings.stt.localModel, STT_LOCAL_MODELS, defaults.stt.localModel, (v) => { settings.stt.localModel = v })
  if (typeof settings.stt.language !== 'string' || !LANGUAGE_CODE_RE.test(settings.stt.language)) {
    settings.stt.language = defaults.stt.language
    fixed.push('stt.language')
  }
  fix('overlay.displayMode', settings.overlay.displayMode, OVERLAY_DISPLAY_MODES, defaults.overlay.displayMode, (v) => { settings.overlay.displayMode = v })
  return fixed
}
