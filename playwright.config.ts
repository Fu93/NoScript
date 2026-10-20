import { defineConfig } from '@playwright/test'

// e2e 隔離:main 以 AI_TP_E2E=1 重導 userData 到暫存目錄,測試資料
// (講稿/會議/設定)不會寫進真實使用者資料庫,也不會跟使用者正在跑的
// 實例搶單一實例鎖。
//
// 這裡必須直接改 process.env,不能寫成設定檔的 `env` 欄位 ——
// Playwright 的 TestConfig 沒有頂層 env 欄位,寫上去不會報錯但完全無效,
// 結果就是測試其實寫進了真實的使用者資料。測試檔與 Electron 子程序都跑在
// 同一個 Node 程序下,由這裡設定後子程序會繼承。
process.env.AI_TP_E2E = '1'
// 測試視窗一律開在外接(非主)螢幕,不佔使用者主螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_DISPLAY ??= 'external'
// 測試期間不向 OS 註冊全域熱鍵(Alt+←/→ 等會攔走使用者在其他程式的按鍵);e2e 走稽核橋
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1'
// 測試絕不開真的攝影機/麥克風(main 收到這個就加 Chromium 假裝置旗標,見 src/main/testMedia.ts)
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1'

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  reporter: 'list',
  // 每個測試自行以 _electron.launch 啟動 app,不需要 webServer
  workers: 1
})
