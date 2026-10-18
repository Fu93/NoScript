# 貢獻指南（個人專案精簡版）

## 開發環境

- Node.js 22、npm；Windows 為主要開發平台。
- 安裝：`npm ci`
- 啟動：`npm run dev`

## 提交前必跑

```
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e        # 阻塞 e2e 套件
```

證據截圖預設寫到系統暫存目錄；要指定位置請設環境變數 `NOSCRIPT_EVIDENCE_DIR`。

## 分支與合併

- 從 `master` 切**短命分支**（`feat/…`、`fix/…`、`docs/…`、`chore/…`），小步提交。
- 以 Pull Request 合併，預設 **Squash and merge**；合併後刪除分支。
- 不要 force-push `master`。

## Commit 訊息

採用 [Conventional Commits](https://www.conventionalcommits.org/zh-hant/v1.0.0/)：
`feat:` 新功能、`fix:` 修正、`docs:`、`chore:`、`ci:`、`test:`、`refactor:`；破壞性變更用 `!` 或 `BREAKING CHANGE:`。

## 程式風格

- 先寫測試再修；新增行為要有測試保護。
- 不要提交 `dist/`、`out/`、`node_modules/`、截圖大檔或任何金鑰。

## 授權

貢獻內容以本專案的 [MIT 授權](LICENSE) 釋出。