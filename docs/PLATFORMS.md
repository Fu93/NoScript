# 平台支援與跨平台盤點

> 驗證狀態圖例:**已驗證** = 在本專案開發機(Windows)實際跑過;**未實機驗證** = 只有程式碼與設定,沒有在該平台的真機上跑過,**不得當作已驗證**。

## 支援矩陣

| 項目 | Windows 10 22H2 / 11 | macOS(arm64 + x64) |
|---|---|---|
| 安裝包 | NSIS 安裝程式 + Portable(**已驗證**:本機建置並做乾淨安裝啟動冒煙測試) | dmg(**未實機驗證**;由 CI `macos-latest` 建置) |
| 提詞浮層、語音跟讀、錄影、匯入、自檢卡 | **已驗證**(單元 + e2e) | **未實機驗證** |
| 螢幕擷取隱形 | 系統層排除(見下) | 盡力而為,**不保證**(見下) |
| 全域熱鍵 | Ctrl/Alt 組合 | Control/Option 組合(預設值已調整,**未實機驗證**) |
| 系統匣 | .ico | 選單列圖示 PNG(**未實機驗證**) |
| 麥克風/相機授權 | Chromium 權限 | 需系統 TCC 授權(程式會主動請求,**未實機驗證**) |
| 簽章/公證 | 選用(未簽章時 SmartScreen 警告) | 選用(未簽章時需右鍵「打開」;公證需 Apple Developer 帳號) |

## 擷取隱形:`setContentProtection` 的真實行為

app 對浮層呼叫 Electron 的 `BrowserWindow.setContentProtection(true)`:

- **Windows**:對應 `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`(Win10 2004+)。系統層把該視窗排除在多數螢幕擷取/分享之外,是本專案實測過的路徑。仍有少數方式(實體相機拍螢幕、部分硬體擷取卡鏡像輸出)看得到。
- **macOS**:對應 `NSWindowSharingNone`。舊式擷取 API 會被擋;但 **macOS 15 之後的 ScreenCaptureKit 擷取可能仍然錄得到該視窗**,Apple 並不保證這個旗標對所有擷取方式有效。**我們沒有在 Mac 實機驗證**,所以 UI 的文案(設定頁「螢幕擷取隱形」下方、錄影前自檢卡)寫的是「盡力而為、不保證」,並建議正式分享前用「分享前測試」確認,或把提詞放在第二螢幕。
- **Linux**:不支援。

## Windows 專屬程式碼盤點

| 位置 | 內容 | 處置 |
|---|---|---|
| `src/main/windows.ts` | `setContentProtection`、`setAlwaysOnTop(..., 'screen-saver')`、`transparent/frame:false`、`thickFrame:false`、`skipTaskbar` | Electron 跨平台 API;`thickFrame` 在 Mac 被忽略。**Mac 行為未實機驗證** |
| `src/main/windows.ts` | `setBackgroundMaterial`(玻璃材質,Win11 專屬) | 程式內刻意**不呼叫**(會把底色重設成白);材質用 CSS/透明窗實作,Mac 不需要 |
| `src/main/tray.ts` | 匣圖示 `icon.ico` | 依平台選檔(`shared/platform.ts` `trayIconFileFor`):Windows `.ico`,其餘 `tray-icon.png`(+`@2x`)並隨 `extraResources` 打包 |
| `src/shared/types.ts` / 設定頁 | 預設熱鍵含單獨 `Alt+字母/方向` | Mac 首次啟動改用 `Control+Option` 組合(`MAC_HOTKEY_DEFAULTS`),避免吃掉 Option 打字與游標詞跳;已有設定檔者不動 |
| 設定頁 / 提示 | 熱鍵顯示字樣 | `displayAccelerator`:Mac 顯示 Control/Option/Cmd,Windows 顯示 Ctrl/Alt |
| `src/main/permissions.ts` | `getUserMedia` 權限 | Mac 先 `askForMediaAccess`(麥克風/相機);被拒時留日誌並拒絕 |
| `src/main/index.ts` | `window-all-closed`、`second-instance` | 已有 `darwin` 分支(Mac 關窗不退出) |
| `scripts/*.ps1`、`npm run audit:window*` | 視窗形狀稽核(PowerShell + Win32 API) | **開發用工具,不進安裝包**;只能在 Windows 跑 |
| `scripts/*.mjs` e2e/稽核 | Playwright + Electron | 路徑一律 `path.join`;CI 的 e2e 只在 Windows 跑 |
| 麥克風 e2e fixture | SAPI 語音合成(Windows) | 沒有 SAPI 時退回合成波形 |

## macOS 打包設定

`electron-builder.yml` 的 `mac` 區塊:

- `hardenedRuntime: true`、`entitlements` / `entitlementsInherit` 指向 `build/entitlements.mac*.plist`(JIT、unsigned executable memory、麥克風、相機、disable-library-validation)。
- `extendInfo` 寫入 `NSMicrophoneUsageDescription`、`NSCameraUsageDescription`。
- **螢幕錄製權限**:app 本體不錄螢幕。唯一碰到的是「分享前測試」用 `desktopCapturer` 抓主螢幕縮圖——macOS 會因此要求「螢幕錄製」授權,未授權時只會抓到桌布。這一項不需要 Info.plist 說明,授權在「系統設定 → 隱私權與安全性 → 螢幕錄製」。**未實機驗證**。
- 圖示:`build/icon.icns`(16–1024 全尺寸,每個尺寸自向量渲染、含 HIG 留白)、`resources/icon.ico`(9 尺寸)、1024 PNG、macOS Template 匣圖示(`trayTemplate.png` + `@2x`),全由 `scripts/make-icons.mjs` 自 SVG 母稿產生(規格與來源見 [research/polish-best-practices.md](research/polish-best-practices.md))。這是程式重繪的品牌圖,非設計師稿。

## CI 在 macOS 上驗證什麼

| 檢查 | 性質 | 說明 |
|---|---|---|
| 型別檢查、單元測試(arm64 `macos-latest` 與 Intel `macos-15-intel`) | **閘門** | 純 Node,不需要 GUI |
| dmg 打包(arm64 + x64) | **閘門** | 打包失敗即紅 |
| `scripts/verify-mac-bundle.sh` | **閘門** | 靜態檢查 .app:Info.plist 用途說明、icns、Template 匣圖示、架構;已簽章時另查 hardened runtime 與 entitlements |
| 啟動冒煙 `scripts/smoke-unpacked.mjs` | advisory(`continue-on-error`) | 需要 GUI 工作階段,我們從未在 macOS runner 上跑過;連續綠燈後再升為閘門 |
| 麥克風/相機/螢幕錄製授權、擷取隱形、熱鍵、Space/全螢幕行為 | **CI 無法驗證** | TCC 對話框無人可按;請照 [MAC_VERIFICATION_CHECKLIST.md](MAC_VERIFICATION_CHECKLIST.md) 在真機驗 |

以上全部**不等於**「Mac 功能已驗證」;只代表包裝內容正確、純邏輯測試在 macOS 上也過。

## 擷取隱形相容性

見 [CAPTURE_COMPATIBILITY.md](CAPTURE_COMPATIBILITY.md)(只寫有來源的結論,其餘標未驗證)。

## 簽章與公證(CI)

`.github/workflows/build.yml` 用下列 secrets;**沒設就跳過並在 Actions Summary 註明**,不會讓建置失敗:

| 平台 | secrets |
|---|---|
| Windows | `WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD` |
| macOS 簽章 | `CSC_LINK`、`CSC_KEY_PASSWORD` |
| macOS 公證 | `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` |

## 本機建置

```bash
npm run build
npx electron-builder --win --publish never      # Windows:dist/ 下有 Setup 與 Portable
npx electron-builder --mac --arm64 --x64        # 只能在 macOS 上跑
```