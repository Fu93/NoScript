/**
 * testMedia.ts — 測試時一律用 Chromium 的假攝影機/假麥克風。
 *
 * 為什麼在 main 裡做,而不是靠每支測試自己加 `--use-fake-device-for-media-stream`:
 * 那個旗標原本散在一半的 spec/腳本裡,另一半沒加 —— 只要其中一支走到眼距校準或跟讀,
 * 就會打開使用者**真的**攝影機與麥克風(2026-10-20 安全邊界:測試絕不碰真實裝置)。
 * 集中在這裡,只要是測試環境(AI_TP_E2E=1 或 AI_TP_E2E_FAKE_MEDIA=1)就一定是假裝置。
 * 一般使用者兩個環境變數都沒有,回傳空陣列,行為不變。
 */
export function testMediaSwitches(env: Record<string, string | undefined>): string[] {
  if (env['AI_TP_E2E'] === '1' || env['AI_TP_E2E_FAKE_MEDIA'] === '1') {
    return ['use-fake-device-for-media-stream', 'use-fake-ui-for-media-stream']
  }
  return []
}
