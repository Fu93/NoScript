# 安全政策

本專案目前是私有倉庫、僅供個人使用與測試，沒有公開發行版。

## 回報安全問題

請**不要**在 Issue 或 PR 公開貼出漏洞細節、API 金鑰、轉錄內容或個人檔案。

- 請透過 GitHub 的私人通道回報：倉庫的 **Security → Report a vulnerability**（若已啟用），或直接聯絡倉庫擁有者 Fu93。
- 請附上：版本（`package.json` 的 version）、作業系統、重現步驟、影響範圍。
- 預期回應時間：個人專案，盡力在 7 天內回覆，不保證時程。

## 支援的版本

只支援 `master` 最新版本。

## 機敏資訊守則

- 絕不把 API 金鑰、token、憑證、`.env` 放進版控（`.gitignore` 已排除常見檔案）。
- 提交前可執行 `node scripts/scan-secrets.mjs` 做本機掃描；CI 也會執行。
- 診斷資料與 log 在輸出前會經 `src/shared/observability.ts` 遮罩，但仍請在分享前自行檢查。

## 已知限制

- macOS 的「進階擷取排除（私有 API）」為 Beta，**尚未在實體 Mac 上驗證**。
- 第三方授權待確認項目請見 README 的授權段落。