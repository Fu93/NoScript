<div align="center">

**🌐 [English](#scriptzen-noscript) · [繁體中文](#真詞-scriptzen)**

</div>

---

# ScriptZen (NoScript)

> Formerly **AI Teleprompter**. Renamed without moving local data: settings and scripts remain in `%APPDATA%\ai-teleprompter` so upgrades from earlier versions carry over cleanly.

A local-first desktop teleprompter built for **screen-recording creators** (tutorials, livestreams, vlogs, unboxings) and **students presenting or recording coursework**. Your script floats above other windows and follows your voice, while remaining hidden from screen captures and screen shares on supported platforms.

- **Teleprompter overlay:** Always-on-top translucent overlay with continuous scroll, phrase-by-phrase, word-level highlight, bullet points, and near-camera mirror mode. Adjust font size, line height, letter spacing, column width, reading guide, timed scroll (auto-paced from target duration), click-through mode, pill bar, or compact lens window.
- **Voice-following:** Uses local Whisper offline and free by default to track where you are speaking and scroll automatically, with an option to connect your own OpenAI-compatible endpoint.
- **Teleprompter recording:** Record video while reading your script. Video chunks flush to disk continuously so a crash or power cut will not wipe the whole take, with one-click offline SRT transcript export via local Whisper.
- **Personal calibration:** Measure viewing distance and speaking pace to auto-tune font size, scroll speed, and safe margins.
- **Local backup & undo:** Export or restore scripts and settings from a single file in Settings, with a 10-second undo window after deleting a script.
- **Multi-format import:** Paste or import `txt`, `md`, `docx`, `srt`, `vtt`, `pptx`, `pdf`, `rtf`, or `html` with section navigation and Markdown export.
- **Pre-flight check:** One-click check before recording covering script, microphone, camera, font size, overlay placement, capture-exclusion status, and disk space.
- **Pre-share simulation test:** Captures thumbnails across all connected displays (putting the overlay's display first) so you can visually verify the overlay does not appear in captured frames before going live.

![Teleprompter overlay (continuous scroll)](docs/screenshots/06-overlay-scroll.png)
![Compact pill mode](docs/screenshots/10-overlay-pill.png)
![Dashboard overview](docs/screenshots/01-dashboard.png)

## Platform Support & Limits (Please Read First)

| Platform | Status |
| :--- | :--- |
| **Windows 10 22H2 / Windows 11** | Primary supported platform (unit tests, Playwright E2E suite, and CI installer smoke test). Uses OS-level window capture exclusion (`WDA_EXCLUDEFROMCAPTURE`, Win10 2004+). Designed to work reliably with most conferencing, recording, and screen-sharing apps, though not every third-party app has been tested individually. Always run a 10-second test recording beforehand. Exceptions include filming the screen with a physical camera and certain hardware capture-card mirror outputs. |
| **macOS (Apple Silicon / Intel)** | **Best-effort, not verified on physical Mac hardware.** DMG builds are produced in CI only. OS support for capture exclusion is limited: **macOS 15+ ScreenCaptureKit captures may still record the overlay**. A disabled-by-default **Beta** toggle in Mac settings ("Advanced capture exclusion (private API)") calls private macOS APIs, is unverified on real hardware, may break across OS updates, and is omitted from Mac App Store builds. |
| **Linux** | Capture exclusion is not supported. |

**Honest recommendation:** On any platform, do a 10-second test recording in your actual capture or meeting app before going live, or place the teleprompter on a second display. Details are documented in [docs/CAPTURE_COMPATIBILITY.md](docs/CAPTURE_COMPATIBILITY.md), [docs/PLATFORMS.md](docs/PLATFORMS.md), and [docs/MAC_VERIFICATION_CHECKLIST.md](docs/MAC_VERIFICATION_CHECKLIST.md).

## System Requirements & Installation

- **Windows 10 22H2 or Windows 11** (capture exclusion requires Win10 2004+; unsupported builds fall back with a clear notice)
- **macOS (arm64 / x64)**: see platform caveats above
- Local voice-following downloads the Whisper base model once (~145 MB) on first use, then runs offline

Build installers locally from source:

```bash
npm install
npm run dist
```

This generates platform installers (`ScriptZen-Setup-x.x.x-x64.exe` / `ScriptZen-Portable-x.x.x-x64.exe` on Windows, or `.dmg` on macOS). Installers are currently unsigned to avoid certificate costs, so Windows SmartScreen or macOS Gatekeeper may show an unrecognized-publisher prompt; you can inspect the source and build locally with `npm run dist`.

## Privacy by Design

**Your data stays on your machine by default.** There are no user accounts, no cloud sync, and zero analytics or telemetry in the codebase. Full policy: [PRIVACY.md](PRIVACY.md).

- **Scripts:** Stored locally in IndexedDB.
- **Settings:** `%APPDATA%\ai-teleprompter\settings.json` (`~/Library/Application Support/ai-teleprompter` on macOS).
- **Optional cloud STT API keys:** Encrypted via OS `safeStorage` (Windows DPAPI / macOS Keychain) in `keys.enc`.
- **Network calls only happen for:** (1) first-time local Whisper model download from Hugging Face (and transformers.js runtime assets), (2) optional user-configured OpenAI-compatible cloud STT over HTTPS (off by default), and (3) opening a bug-report URL in your browser when clicked (diagnostic summaries stay local on your clipboard or exported zip until you choose to share them).

## Development & Verification

```bash
npm install
npm run dev               # Development mode (hot reload)
npm test                  # 1800 unit tests across 183 files
npm run lint              # ESLint (0 errors; warning cap locked in eslint-baseline.json)
npm run lint:baseline     # Fails if warnings exceed baseline
npm run test:e2e          # Blocking Playwright E2E suite (requires npm run build)
npm run test:e2e:advisory # Non-blocking advisory E2E suite (reasons in e2e/manifest.mjs)
npm run release           # Release gate: build, lint, typecheck, unit, 6 audits, E2E
npm run dist              # Build platform installer
```

Tech stack: Electron 44, React 19, TypeScript, Tailwind CSS 4, `transformers.js` (Whisper WebGPU), Dexie, Vitest, and Playwright.

## License & Attribution

Licensed under the [MIT License](LICENSE) (`Copyright (c) 2026 Fu93`). Third-party notices are tracked in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and verified against an allowlist via `npm run notices:check`.

See the Traditional Chinese section below for detailed provenance notes on internal files ported from `flowprompt-v3` and model license verification items.

---

# 真詞 ScriptZen

> 原名「AI 提詞機」。改名不搬資料:設定與講稿仍在 `%APPDATA%\ai-teleprompter`,從舊版升級直接沿用。

給**螢幕錄製創作者**(教學影片、直播、Vlog、開箱)與**要上台或錄影做報告的學生**用的桌面提詞機:講稿浮在螢幕上、跟著你的聲音走,而你錄下來或分享出去的畫面裡(在支援的平台上)看不到它。

- **提詞浮層**:永遠置頂的透明浮層,可用連續捲動、逐句短語、逐詞高亮、重點要點、貼鏡模式(靠近鏡頭)等顯示方式;字級、行距、字間距、欄寬、閱讀線都可調,支援定時捲動(輸入目標時長,速度自動配好);可穿透滑鼠、可縮成精簡列或貼鏡小窗。
- **語音跟讀**:用本機 Whisper 聽你講到哪、自動跟著捲(離線、免費);也可以改接自己的 OpenAI 相容雲端服務。
- **錄影提詞**:一邊看提詞一邊錄影,錄影分片即時落盤,當機或斷電不會整段消失；錄完可一鍵轉出逐字稿(SRT,本機 Whisper、離線)。
- **個人化校準**:量一下觀看距離與語速,自動配好字級、捲動速度與安全邊界。
- **資料備份**:設定 → 「資料備份」可把講稿與設定匯出成一個檔案、之後還原(還原是取代,確認框會先列出兩邊各有幾份講稿);刪除講稿可在 10 秒內按「復原」。
- **講稿匯入**:貼上或匯入 txt / md / docx / srt / vtt / pptx / pdf / rtf / html,支援章節與章節跳轉;講稿可匯出為 Markdown 檔。
- **開始前檢查**:錄之前一鍵檢查講稿、麥克風、攝影機、字級、浮層位置、擷取隱形設定與磁碟空間。
- **分享前模擬測試**:拍下**全部螢幕**的擷取縮圖(浮層所在的螢幕排第一),讓你親眼確認浮層沒有出現在擷取畫面裡。

![提詞浮層(連續捲動)](docs/screenshots/06-overlay-scroll.png)
![精簡列模式](docs/screenshots/10-overlay-pill.png)
![總覽](docs/screenshots/01-dashboard.png)

## 平台支援與限制(請先讀)

| 平台 | 狀態 |
|---|---|
| **Windows 10 22H2 / Windows 11** | 主要支援平台,單元測試 + 端對端測試 + CI 安裝檔冒煙。**螢幕擷取隱形**:使用系統層的視窗擷取排除(`WDA_EXCLUDEFROMCAPTURE`,Win10 2004 以上),設計上對多數視訊會議、錄影與分享軟體生效,但我們未逐一實測各家軟體 — 正式使用前請預錄 10 秒確認。仍有例外:用實體相機拍螢幕、部分硬體擷取卡的鏡像輸出,以及少數軟體的個別行為。 |
| **macOS(Apple Silicon / Intel)** | **盡力而為,未實機驗證**。開發者沒有 Mac,dmg 只由 CI 建置。系統對「視窗排除擷取」只提供有限支援:**macOS 15 之後的 ScreenCaptureKit 錄影可能仍會錄到浮層**。設定頁(僅 Mac 顯示)另有預設關閉的 **Beta 實驗功能「進階擷取排除(私有 API)」**:它呼叫 macOS 私有 API,未在真機驗證、可能在系統更新後失效、不保證所有錄製軟體都擋得住,且不會出現在 Mac App Store 版。 |
| Linux | 不支援擷取隱形。 |

**誠實的建議**:不論哪個平台,正式錄影或分享前請用你自己的軟體預錄 10 秒,確認浮層沒有出現;或把提詞放在第二螢幕。App 無法替其他軟體保證結果。各軟體的細項見 [docs/CAPTURE_COMPATIBILITY.md](docs/CAPTURE_COMPATIBILITY.md),平台差異見 [docs/PLATFORMS.md](docs/PLATFORMS.md),Mac 真機驗證步驟見 [docs/MAC_VERIFICATION_CHECKLIST.md](docs/MAC_VERIFICATION_CHECKLIST.md)。

## 系統需求

- **Windows 10 22H2 或 Windows 11**(隱形效果需 Win10 2004 以上;不支援時自動降級並提示)
- **macOS(arm64 / x64)**:見上方限制
- 語音跟讀的本機辨識需要下載一次模型(見下方隱私說明)

## 安裝

本專案以 MIT 授權公開原始碼；未另外發佈預編譯安裝檔時，可由 CI 的 workflow artifacts(`.github/workflows/release.yml`)取得或自行 `npm run dist` 建置。檔名如下:

- Windows:`ScriptZen-Setup-x.x.x-x64.exe`(安裝版)或 `ScriptZen-Portable-x.x.x-x64.exe`(免安裝)
- macOS(未實機驗證):`ScriptZen-x.x.x-arm64.dmg` / `-x64.dmg`

> 安裝程式目前**沒有程式碼簽章**,Windows SmartScreen 可能顯示「Windows 已保護您的電腦」——點「其他資訊 → 仍要執行」即可。macOS 未簽章/未公證的 dmg 需在 Finder 對 App 按右鍵 → 「打開」。這是為了省下憑證費用;你也可以自己 clone 這個 repo,用 `npm run dist` 重新建置。簽章與公證的 CI 設定見 [docs/PLATFORMS.md](docs/PLATFORMS.md)。

## 使用前準備

| 功能 | 需要 | 預設 |
|---|---|---|
| 提詞浮層與擷取隱形 | 開箱即用 | 開 |
| 語音跟讀 | 語音辨識引擎 | 本機 Whisper base(約 145MB,首次使用自動下載一次,之後離線) |
| 改用雲端辨識(選用) | 自備 API 位址與金鑰 | 未設定(例如 Groq 的 OpenAI 相容端點) |

第一次使用建議先做「個人化校準」(觀看距離與語速),字級與捲動速度會自動配好。

## 隱私說明

**你的資料預設都留在這台電腦。** 沒有帳號、沒有雲端同步、程式碼中也沒有使用分析或遙測(telemetry)。完整隱私政策見 [PRIVACY.md](PRIVACY.md)。

存在哪裡:

| 資料 | 位置 |
|---|---|
| 講稿 | 瀏覽器儲存(IndexedDB,在本機使用者資料夾) |
| 設定 | `%APPDATA%\ai-teleprompter\settings.json`(macOS 為 `~/Library/Application Support/ai-teleprompter`;改名後刻意沿用舊資料夾) |
| 雲端辨識的 API Key | 以系統的 `safeStorage`(Windows DPAPI / macOS Keychain)加密存在 `keys.enc`;若系統無法加密,**不會**退回明文寫入新金鑰,但舊版遺留的明文會維持原狀以免功能中斷 |
| 錄影 | 先寫入暫存分片,存檔後放到你選的位置 |
| 診斷報告 | 只在本機產生,由你決定要不要複製貼到問題回報 |

**哪些功能會連網**(其餘一律不連網):

1. **本機語音辨識的模型下載**:首次使用時從 Hugging Face 下載 Whisper 模型並快取在本機;辨識所需的執行元件依 transformers.js 的預設行為,可能從 jsDelivr CDN 取得(此點未逐一驗證,見 [docs/PRODUCTIZATION_GAPS.md](docs/PRODUCTIZATION_GAPS.md) 的相關說明)。下載完成後辨識在本機進行,錄音不會離開電腦。
2. **雲端語音辨識(選用,預設關)**:只有你填了 API 位址並選擇雲端引擎,才會把**錄音內容與你的 API Key**送到**你自己指定的**端點。公網位址必須用 `https://`;只有本機與區網位址可以用 `http://`。App 不會跟隨該服務的轉址。
3. **自動更新**:目前**未設定更新來源**(`electron-builder.yml` 的 `publish` 為 `null`),安裝版不會自動更新;更新安裝檔需手動取得。
4. **回報問題**:設定頁的「回報問題」會把網址交給你的瀏覽器開啟(診斷內容走剪貼簿,不會自動送出)。

想徹底清除:設定 → 「疑難排解」→「刪除所有本機資料」。解除安裝程式不會刪除 `%APPDATA%` 下的資料(設計如此);錄影檔存放在你選的儲存位置(預設「影片/ScriptZen」),同樣不隨解除安裝刪除,請自行管理。

## 常見問題

**浮層被錄進去了怎麼辦?** 先確認「螢幕擷取隱形」是開的,再用設定頁的「分享前模擬測試」看每個螢幕的擷取結果;macOS 請見上方限制。

**我的資料會被上傳嗎?** 不會,除非你主動使用雲端辨識(見上)。

**麥克風沒反應?** 到系統隱私設定允許本 App 使用麥克風,然後在總覽的「開始前檢查」按「重新檢查」。

**回報問題時要附什麼?** 設定 → 「複製診斷報告」(版本、設定摘要、錯誤統計與最近事件,不含講稿內容與 API Key);要附日誌時按「匯出診斷包」存成 zip(另含系統與顯示器資訊、程式日誌;路徑與金鑰樣式已遮蔽,不含講稿)。實機測試步驟見 [docs/實機測試清單.md](docs/實機測試清單.md)。

## 開發

```bash
npm install
npm run dev          # 開發模式(熱更新)
npm test             # 1800 單元測試(183 個檔案)
npm run lint         # ESLint(0 error;warning 上限由 eslint-baseline.json 釘死)
npm run lint:baseline # 確認 warning 沒有超過 baseline(這條會擋合併)
npm run test:e2e     # Playwright e2e 阻塞套件(需先 npm run build;與 CI 同一份清單)
npm run test:e2e:advisory # 不阻塞 merge 的那一組(理由寫在 e2e/manifest.mjs)
npm run release      # 發佈閘門:build → lint → typecheck → unit → 6 項檢查 → e2e
npm run dist         # 目前平台的安裝包(Windows: NSIS + Portable;macOS: dmg)
```

**e2e 測試清單的唯一出處是 [e2e/manifest.mjs](e2e/manifest.mjs)**:「擋 merge 的阻塞套件」與「只跑但不擋的 advisory」,每一支都必須寫出理由。新增一支 spec 卻沒登記,會被 `e2eManifest.test.ts` 抓出來——為的是不讓「只在本地跑過、CI 沒跑」這種漏洞發生。

技術棧:Electron 44 / React 19 / TypeScript / Tailwind 4 / transformers.js(Whisper WebGPU)/ Dexie / vitest / Playwright。

## 授權與來源

本專案以 [MIT](LICENSE) 授權(Copyright (c) 2026 Fu93)。完整的第三方授權清單見 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)(`npm run notices` 離線產生,`npm run notices:check` 以授權白名單檢查)。

**內部移植的程式碼(來源與授權待確認)**:提詞引擎相關的少數檔案(`src/renderer/src/lib/teleprompter/` 下的 `bulletGenerator`、`constants`、`engine`、`modeTransforms`、`semanticChunker`、`sentenceSplitter`)在檔頭註明「自 flowprompt-v3 移植」或「以其為藍本重寫」。目前**無法核實**:flowprompt-v3 的原始碼不在這個專案可存取的範圍(見 [docs/FLOWPROMPT_ROADMAP_REVIEW.md](docs/FLOWPROMPT_ROADMAP_REVIEW.md)),作者 GitHub 帳號下也查不到公開的同名專案與授權檔。在作者確認該專案的著作權人與授權(若為作者本人的作品,請在此註明;若為第三方,請補上對應的授權聲明)之前,這部分的來源與授權**標為待確認**。

**主要第三方元件**(授權取自各套件的 `package.json`;版本以 `package-lock.json` 為準):

| 元件 | 授權 |
|---|---|
| Electron、React、electron-updater、zustand、fflate、koffi(僅 macOS Beta 使用) | MIT |
| @huggingface/transformers、@mediapipe/tasks-vision、Dexie、pdfjs-dist | Apache-2.0 |
| lucide-react | ISC |
| Noto Sans TC 字型(@fontsource-variable) | OFL-1.1 |
| Whisper 模型(`onnx-community/whisper-*`,首次使用時下載) | **待確認**(OpenAI Whisper 原專案為 MIT,但這些 ONNX 轉換版的授權未逐一核對) |
| MediaPipe 臉部特徵點模型(`face_landmarker.task`,隨 App 附帶,用於個人化校準) | **待確認**(未逐一核對模型的授權條款) |

開發用工具(vite、vitest、eslint、Playwright、electron-builder 等)不會出現在發佈的 App 內。

## 貢獻與安全

- 貢獻流程、分支與 commit 規範:見 [CONTRIBUTING.md](CONTRIBUTING.md)(短命分支 + PR + squash,Conventional Commits)。
- 安全問題回報與機敏資訊守則:見 [SECURITY.md](SECURITY.md)。提交前可跑 `npm run scan:secrets`。
- 開 Issue / PR 請使用 `.github/` 內的模板;請勿貼出 API 金鑰或完整轉錄內容。
