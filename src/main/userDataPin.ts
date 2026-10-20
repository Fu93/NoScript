/**
 * userDataPin.ts — 改名後釘住 userData 的條件(純函式,方便單元測試)。
 *
 * 2026-10-20 Windows 真機上抓到的缺陷:index.ts 原本只要不是 e2e 隔離就無條件
 * `app.setPath('userData', %APPDATA%\ai-teleprompter)` —— 連命令列明確給了
 * `--user-data-dir=...` 也被蓋掉。後果:
 *   - e2e/settings-persistence(刻意不設 AI_TP_E2E、改用 --user-data-dir)與
 *     scripts/smoke-installer / smoke-unpacked 全部寫進**使用者真實的**設定與 keys.enc;
 *   - 使用者自己用 --user-data-dir 開第二份設定檔(例如示範用)也做不到。
 * 規則:有 --user-data-dir 就尊重它;e2e 隔離另有處理;其餘才釘到舊資料夾。
 */
export function shouldPinUserData(opts: { isolated: boolean; hasUserDataDirSwitch: boolean }): boolean {
  return !opts.isolated && !opts.hasUserDataDirSwitch
}
