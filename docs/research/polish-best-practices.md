# 打磨階段研究筆記(2026-10-18)

> 原則:每條結論附來源;只有第三方單一來源或只有使用者回報的,明講「未獨立驗證」;沒有來源的標「未驗證」。

## 1. 跨平台圖示

| 結論 | 來源 |
|---|---|
| electron-builder 給一份 1024×1024 PNG 或 SVG 就會轉出各平台格式;macOS 來源最少 512×512、建議 1024;Windows 最少 256、建議 512;Linux 最少 256 | [electron-builder: Icons & Images](https://www.electron.build/docs/features/icons-and-images) |
| 轉 .icns 時會產生 16/32/64/128/256/512/1024;若自備 .icns 則原樣使用、不重新編碼 | 同上 |
| macOS 圖示要有留白(HIG 的範本含 padding);直接用 512 滿版 PNG 會比其他 App 顯得過大 | [electron-builder #7845](https://github.com/electron-userland/electron-builder/issues/7845)(維護者回覆引用 [Apple HIG: App icons](https://developer.apple.com/design/human-interface-guidelines/app-icons)) |
| 不會被系統遮罩的 .icns,常見做法是 1024 畫布、824×824 置中圓角方塊(每邊 100px 透明) | [範例腳本 chartr/mac-app-icon.py](https://github.com/rengwu/chartr/blob/ea74d06b/scripts/mac-app-icon.py)(單一社群來源,採用為做法而非規範) |
| Windows .ico 建議含 16/20/24/32/40/48/64/256(對應 100%–200% DPI 的小圖示與大圖示) | [Electron NativeImage](https://github.com/electron/electron/blob/main/docs/api/native-image.md) |
| macOS 匣圖示用 Template Image:黑色+alpha、檔名以 `Template` 結尾、`@2x` 同名;16×16(72dpi)+32×32@2x(144dpi);檔名被打包工具改掉就失效 | [Electron Tray](https://github.com/electron/electron/blob/master/docs/api/tray.md)、[NativeImage](https://github.com/electron/electron/blob/main/docs/api/native-image.md) |
| 對 resize 後的圖要重新 `setTemplateImage(true)`(resize 回傳新副本) | [StackOverflow 41664208](https://stackoverflow.com/questions/41664208/electron-tray-icon-change-depending-on-dark-theme)(社群回答;與 Electron 文件一致) |

**發現的問題**:repo 原本的 `icon.ico` 只是黃色圓點的佔位圖,而且只有單一 256 frame;前一輪我拿它放大成 1024 的 `icon.png` 是錯的(低解析放大品)。
**處置**:以 app 側欄同一個品牌元素(深色圓角方塊 + lucide `scroll-text`,ISC)寫成 SVG 母稿(`resources/icon.svg`、`icon-mac.svg`、`trayTemplate.svg`),由 `scripts/make-icons.mjs` 用 Chromium 在**每個尺寸各自向量渲染**(不放大),組出 9 尺寸 `.ico`、16–1024 的 `.icns`、1024 PNG、macOS Template 匣圖示。`src/shared/__tests__/icons.test.ts` 檢查尺寸齊全且每個尺寸是真實的該尺寸 PNG。
**限制**:這是程式重繪的品牌圖,不是設計師稿;macOS 15+/Tahoe 新的 Icon Composer(`.icon`)格式([electron-builder 文件](https://www.electron.build/docs/features/icons-and-images) 說需要 Xcode 26+、macOS 15+ 才能編譯)本專案沒有採用。

## 2. 提詞機章節標題與進度徽章

- 提詞機產品把「標題」當路標而非台詞:標題是視覺路標,跳轉用獨立的章節清單;講者視圖用小徽章顯示目前章節。來源:[RemoteCue 稿件格式](https://remotecue.app/docs/script-formatting/)、[TiefPrompt Chapters](https://tiefprompt.com/docs/web/03Features/03Chapters.html)、[Tevyr](https://tevyr.com/docs/teleprompter)。
- 分隔元素宜低調:優先用留白與字級階層,不加重線。來源:[Tubik: Visual dividers in UI](https://tubikstudio.com/blog/visual-dividers-user-interface/)。
- **處置**:捲動模式的標題以 0.6em、62% 不透明、上方 1.6em 留白渲染,不顯示 `# ` 標記;標記字元仍留在 DOM(寬 0 的 inline-block),因為跳章靠 DOM 文字長度對回原文(`lib/teleprompter/chapterText.ts` 有逐字還原的測試)。章節徽章移到捲動區下方固定 26px 的留白條,正文不會滑到它底下;e2e 以 bounding box 與逐字矩形驗證不重疊。
- 來源的限制:以上都是產品文件/設計文章,不是實驗資料;沒有做使用者研究。

## 3. CI:macOS 能驗證什麼

- GitHub 託管的 `macos-latest` 是 **arm64(M1,3 核/7GB)**;Intel 要用 `macos-15-intel`;macOS 與 Linux 的 runner 有免密碼 `sudo`。來源:[GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)。
- arm64 macOS runner 不支援巢狀虛擬化;沒有固定 UDID。同上。
- Electron 需要顯示環境,不能用 `headless: true`;macOS 託管 runner 提供 GUI 工作階段,Playwright 能啟動 Electron(社群回報,且 Electron 在 arm64 上要用 arm64 版,見 [playwright #9906](https://github.com/microsoft/playwright/issues/9906)、[Simon Willison TIL](https://til.simonwillison.net/electron/testing-electron-playwright)、[runner-images #8951](https://github.com/actions/runner-images/issues/8951))。**這幾條是社群來源,我們沒有實跑過**。
- 麥克風/相機/螢幕錄製的 TCC 授權對話框在 CI 上無法由人回答 → **這幾項不可能在 CI 驗證**(推論,未找到官方文件明說;因此列入真機清單)。
- **處置**:見 `.github/workflows/build.yml`。能成為閘門的(純 Node 的單元測試與型別檢查在 arm64 與 Intel 兩台 mac 上、dmg 打包、`scripts/verify-mac-bundle.sh` 對 .app 的靜態檢查:Info.plist 用途說明、icns、Template 匣圖示、架構)改為**必須通過**;需要 GUI 的啟動冒煙維持 advisory(`continue-on-error`),因為我們沒有任何一次在 macOS runner 上跑過它。

## 4. 擷取隱形(完整矩陣見 [CAPTURE_COMPATIBILITY.md](../CAPTURE_COMPATIBILITY.md))

- Windows:`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` 自 Windows 10 2004 起把視窗從擷取中完全移除;更舊版本等同 `WDA_MONITOR`(該視窗在擷取中是黑色)。Microsoft 明說這**不是安全功能/DRM**,例如拍螢幕不受保護,且要 DWM 合成才有效。來源:[Microsoft Learn: SetWindowDisplayAffinity](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)、[Windows 開發者部落格](https://blogs.windows.com/windowsdeveloper/2019/09/16/new-ways-to-do-screen-capture/)。
- macOS:Electron 的 `setContentProtection` 設 `NSWindowSharingNone`;macOS 15 起 ScreenCaptureKit 不再遵守,Apple DTS 回覆「目前沒有公開 API 能阻止畫面擷取」;Electron 維護者稱這是 Apple 刻意的改動、無法在 Electron 端修。來源:[Apple Developer Forums 792152](https://developer.apple.com/forums/thread/792152)、[electron/electron #48258](https://github.com/electron/electron/issues/48258)。