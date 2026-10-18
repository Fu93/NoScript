# AI 提詞機

在重要場合自信開口的桌面工具。

- **提詞浮層**：永遠置頂的玻璃質感浮層，邊演講邊看稿，螢幕分享時可完全隱形。四種顯示模式（連續捲動／逐句短語／重點要點／逐詞卡拉OK）、可收合成一行藥丸、貼鏡模式讓你看稿像直視鏡頭。
- **語音跟讀**：浮層聽你唸到哪裡，自動跟著捲（本地 Whisper 完全離線，或填自己的 OpenAI 相容端點換更快更準）。
- **錄影提詞**：用攝影機錄下這一段的同時看稿，浮層對錄影隱形。
- **個人化校準**：兩個小測驗量你的眼距與語速，字級、捲動速度與預估時長自動配成你的最適值。
- **資料在你手上**：講稿只存在這台電腦；備份是一個你決定放哪裡的 JSON 檔；「刪除所有本機資料」真的把每一項刪乾淨。

![浮層](docs/screenshots/15-overlay-refraction.png)
![藥丸](docs/screenshots/14-pill-refraction.png)

## 系統需求

- **Windows 10 22H2 或 Windows 11**（已驗證；玻璃材質效果需 Win11 22H2+，不支援時自動降級）
- **macOS（arm64 / x64）**：有 dmg 建置設定與 CI，但**尚未在 Mac 實機驗證**；螢幕擷取隱形在 Mac 只能盡力而為、不保證（見 [docs/PLATFORMS.md](docs/PLATFORMS.md)）
- 麥克風（語音跟讀需要）

## 安裝

從 [GitHub Releases](https://github.com/Fu93/ai-teleprompter/releases) 下載：

- Windows：`AI-Teleprompter-Setup-x.x.x-x64.exe`（安裝版）或 `AI-Teleprompter-Portable-x.x.x-x64.exe`（免安裝）
- macOS（未實機驗證）：`AI-Teleprompter-x.x.x-arm64.dmg` / `-x64.dmg`

> 安裝程式未做數位簽章，Windows SmartScreen 可能顯示「Windows 已保護您的電腦」——點「更多資訊」→「仍要執行」即可。macOS 未簽章/未公證的 dmg 需在 Finder 對 App 按右鍵 →「打開」。這是開源專案省下憑證費用的取捨，安裝包本身可在本 repo 以 `npm run dist` 重新建置驗證。簽章與公證的 CI secrets 見 [docs/PLATFORMS.md](docs/PLATFORMS.md)。

## 使用前準備

| 功能 | 需要 | 預設 |
|---|---|---|
| 提詞浮層／錄影提詞 | 開箱即用 | — |
| 語音跟讀 | 語音辨識引擎 | 本地 Whisper base（~145MB，首次使用自動下載一次，之後離線） |
| 更快更準的跟讀 | 雲端 API（可選） | 設定頁填 Groq/OpenAI 相容端點 |

第一次使用建議走完「個人化校準」（兩個小測驗量眼距與語速），字級與滾動速度會自動配成你的最適值。

## 常見問題

**全域熱鍵沒反應？** 其他應用可能佔用了同一組合，到設定頁換一顆；兩顆熱鍵選同一組合時設定頁會顯示警告。

**分享畫面時觀眾會看到浮層嗎？** 不會——工具列的「螢幕擷取隱形」預設開啟；用「分享前模擬測試」可以先看效果。

**麥克風指示燈在跟讀結束後還亮著？** 正常情況不會。若遇到請回報並附上記錄檔（設定頁 → 疑難排解 → 開啟記錄資料夾）。

**資料會上傳嗎？** 講稿只存在你的電腦。只有當你把語音辨識改成雲端引擎時，音訊才會送往你填寫的端點——設定頁的「你的資料去了哪裡」會依你當下的設定列出實際情況。

**回報問題時該附什麼？** 設定頁 → 疑難排解 →「複製診斷報告」，會把版本、設定摘要（已遮蔽金鑰與講稿內容）、錯誤碼統計與近期事件一起產出。那份報告預設會離開這台電腦，所以遮蔽規則寫成了單元測試（`src/main/__tests__/observability.test.ts`）。

**想換電腦、或想把資料清乾淨？** 換電腦請用設定頁 →「資料備份」→「匯出備份」把講稿整份帶走。要清掉的話，用設定頁 →「疑難排解」→「刪除所有本機資料」——它會刪掉講稿、介面偏好、設定、API 金鑰、日誌與下載好的語音模型，然後重新啟動 App（會先問兩次，刪掉就沒有回頭路）。

**解除安裝之後，資料還在嗎？** 還在。解除安裝程式不會刪掉 `%APPDATA%` 底下的講稿與設定（那原本是為了讓你重裝時不丟資料）。要一次清乾淨，請在解除安裝**之前**先開 App 按「刪除所有本機資料」。

## 開發

```bash
npm install
npm run dev          # 開發（兩視窗熱重載）
npm test             # 1262 單元測試（111 個檔案）
npm run lint         # ESLint（0 error；warning 上限由 eslint-baseline.json 釘住）
npm run lint:baseline # 確認 warning 沒有超過 baseline（發布閘門會跑）
npm run test:e2e     # Playwright e2e 封鎖套件（先 npm run build；與 CI 同一份清單）
npm run test:e2e:advisory # 會跑但不擋 merge 的那一支（理由寫在 e2e/manifest.mjs）
npm run release      # 發布閘門：build → lint → typecheck → unit → 6 支稽核 → e2e
npm run dist         # 目前平台的安裝包（Windows: NSIS + Portable；macOS: dmg）
```

**e2e 測試清單的唯一出處是 [e2e/manifest.mjs](e2e/manifest.mjs)**：分成「擋 merge 的封鎖套件」與「會跑但不擋的 advisory」，每一支都必須寫明理由。
新增一支 spec 沒登記會讓 `e2eManifest.test.ts` 紅燈——那是為了防止「本地閘門擋的東西比 CI 多一支」這種漂移再發生。

技術棧：Electron 44 / React 19 / TypeScript / Tailwind 4 / transformers.js（Whisper WebGPU）/ Dexie / vitest / Playwright。

## 授權

[MIT](LICENSE)
