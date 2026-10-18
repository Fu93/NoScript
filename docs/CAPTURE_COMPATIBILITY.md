# 擷取隱形相容性矩陣

> 只寫有來源的結論。**單一第三方文章**或**使用者回報**的標明,並視為「未獨立驗證」;沒有來源的格子一律寫「未驗證」。我們自己沒有在任何第三方軟體上做過實測矩陣——要驗證請用 App 的「分享前模擬測試」加上你實際要用的軟體開小窗確認。

圖例:✅ 有來源說看不到浮層 · ❌ 有來源說看得到 · ⚠️ 有條件/不穩定 · ❔ 未驗證

## Windows(`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`)

| 擷取方式 / 軟體 | 結果 | 來源 / 備註 |
|---|---|---|
| Win10 2004(build 19041)以上,DWM 合成中 | ✅ 視窗在擷取中完全消失 | [Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)、[Windows 部落格](https://blogs.windows.com/windowsdeveloper/2019/09/16/new-ways-to-do-screen-capture/) |
| Win10 2004 以前 | ⚠️ 設定會成功,但等同 `WDA_MONITOR`:擷取中是**黑色方塊**,不是消失 | [Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)、[robmikh 說明](https://github.com/microsoft/Windows.UI.Composition-Win32-Samples/issues/64) |
| Windows Graphics Capture(Windows 的現代擷取 API) | ✅(套用 WDA 的視窗在擷取中被排除或呈黑) | [Win32CaptureSample #61](https://github.com/robmikh/Win32CaptureSample/issues/61)(微軟工程師回覆) |
| OBS Studio「顯示器擷取」 | ✅ OBS 27.2+ 用同一個旗標隱藏**自己**的視窗,於顯示器擷取中消失 | [OBS PR #5698](https://github.com/obsproject/obs-studio/pull/5698)(推論:顯示器擷取尊重該旗標) |
| DXGI 桌面複製 / 部分遠端桌面(FreeRDP 伺服端) | ⚠️ 被標記的視窗在對端呈**黑色** | [FreeRDP #10220](https://github.com/FreeRDP/FreeRDP/issues/10220)(使用者回報,未獨立驗證) |
| 選單、tooltip 等彈出視窗 | ⚠️ 此旗標對這類視窗效果不佳(黑框) | [OBS PR #5698](https://github.com/obsproject/obs-studio/pull/5698)。本 App 浮層的選單畫在同一視窗內,不受影響(推論) |
| 實體相機拍螢幕、硬體擷取卡鏡像輸出 | ❌ 不在保證內 | [Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)(「不是 DRM」) |
| Zoom、Teams、剪映、其他錄影軟體(Windows) | ❔ 未驗證 | 沒有找到可靠的一手來源 |

## macOS(`setContentProtection` → `NSWindowSharingNone`)

| 擷取方式 / 軟體 | 結果 | 來源 / 備註 |
|---|---|---|
| 舊式 CoreGraphics 擷取(`CGWindowList…`) | ✅ 浮層被排除 | [electron/electron #48258](https://github.com/electron/electron/issues/48258)(Electron 維護者) |
| ScreenCaptureKit,macOS 15 以上 | ❌ **仍會擷取到視窗**;Apple DTS:「目前沒有公開 API 能阻止畫面擷取」 | [Apple Developer Forums 792152](https://developer.apple.com/forums/thread/792152)、[electron/electron #48258](https://github.com/electron/electron/issues/48258) |
| ScreenCaptureKit,macOS 14 以前 | ❔ 單一第三方文章稱當時有效 | [Habr](https://habr.com/ru/articles/1025310/)(單一第三方來源,未獨立驗證) |
| Zoom、Teams(新版)、QuickTime、系統截圖(macOS 15) | ❌ 該文章列為「看得到」 | [Habr](https://habr.com/ru/articles/1025310/)(單一第三方來源,未獨立驗證) |
| Chrome `getDisplayMedia`(含 Google Meet)、舊版 OBS(macOS 15) | ✅ 該文章列為「看不到」 | 同上(未獨立驗證) |
| OBS 新版(ScreenCaptureKit) | ❌ 該文章列為「看得到」 | 同上(未獨立驗證) |
| 騰訊會議 | ⚠️ 使用者回報預設設定看得到,分享畫質降到 720p/15fps 後看不到——行為不穩定 | [electron/electron #48258](https://github.com/electron/electron/issues/48258)(使用者回報,未獨立驗證) |
| 剪映、其他錄影軟體(macOS) | ❔ 未驗證 | 沒有找到可靠的一手來源 |

**結論(與 App 文案一致)**:Windows 10 2004+ 是本專案的主要支援路徑;macOS 只能「盡力而為」,macOS 15 之後不可依賴。重要場合請務必用實際的軟體小窗實測,或把提詞放在第二螢幕。

## App 內的對應文案

- 設定頁「螢幕擷取隱形」下的說明與「分享前模擬測試」的說明/通過訊息,由 `src/shared/platform.ts` 的 `captureProtectionNote` / `shareTestNote` 產生,並有單元測試鎖住措辭(不得宣稱「保證隱形」或「隱形即生效」)。
- 「分享前模擬測試」用的是 Electron `desktopCapturer` 的擷取路徑,只代表**這一條**路徑;macOS 上它走哪一種擷取 API 我們未驗證。