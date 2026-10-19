# 產品化缺口盤點(2026-10-08)

## 這份文件回答什麼

「距離產品化還有什麼缺失、哪裡不夠穩、還有 bug 嗎?」

答案是:**這個 repo 的內部品質已經超過它的產品外殼。**
過去十九輪把「App 自己會做錯的事」清得很乾淨(逐元素稽核、e2e、原子寫入、退出沖刷、
SSRF 黑名單、遮蔽規則的單元測試)。真正還缺的東西**幾乎都不在程式碼的邏輯裡**,
而在「一個不認識你的人第一次按下安裝」到「他解除安裝」之間,那些只在真實世界
才會發生的事。

三類:

- **P0** 不處理就不能給不認識的人用(信任與退場)
- **P1** 會讓使用者放棄、或讓支援變貴
- **P2** 規模化與市場

每一條都附證據(`檔案:行`)與「做完的長相」。標 **[實測]** 的是我跑出來或讀設定
檔案確認的;標 **[讀碼推論]** 的是我沒能在這一輪裡實測的(見文末「我沒有驗證的」)。

---

## 第二輪(2026-10-08):已經動手修掉的

| 條目 | 狀態 | 一句話 |
|---|---|---|
| P1-9 事件名一對一 | **已修** | `EventName` 補上四個名字,五個被誤用的呼叫端換過去;`backup_failed` 現在只剩真正的備份 |
| P1-6 `message` 沒有遮蔽 | **已修** | `redactMessageSecrets` 在 `events.ts` 的單一出入口遮蔽(記憶體與檔案共用同一個值) |
| P2-10 權限處理器沒關 | **已修,後續再收緊** | 白名單上線時是 `{media, display-capture}`;雙軌轉錄移除後 `display-capture` 已無呼叫端,名單收成 `{media}`。兩個 handler 都裝,拒絕會落主日誌 |
| P1-7 沒有 App 內回報管道 | **已修** | 設定頁多一顆「回報問題」:開啟預填 issue + 完整報告進剪貼簿 |
| P0-2 沒有退場機制 | **演練已寫下** | [RELEASE_ROLLBACK.md](RELEASE_ROLLBACK.md);程式面(分批/最低版本)仍然沒做 |

實作細節、測試與**負向驗證**(把修正拿掉要紅在對的那一行)記在文末
「第二輪:這一輪做了什麼」。下面 P0/P1/P2 的原始盤點**一字未改** ——
它記錄的是當時為什麼要修,而那仍然是決定優先順序的理由。

> **後續(2026-10-15):產品範圍縮小了。** 錄音轉錄、面試練習、雙軌轉錄(系統音訊)
> 與整區「AI 助理」(LLM 供應商、Ollama、Panic 救援、情境框架)已從這個 App 移除,
> 產品收斂成純提詞機:提詞浮層、語音跟讀、錄影提詞、個人化校準、資料在你手上。
> 側欄從六頁變成四頁,設定頁從九區變成七區,IndexedDB 也只剩 `scripts` 一個 store。
> 下面每一條的**理由與當時的證據保持原樣**(那是這份文件存在的意義);但凡是
> 「現在是什麼樣子」的句子(包括上面的白名單與測試條數),以這一條註記為準。
> 對應的稽核腳本(audit-deep / audit-states / audit-journey / audit-effects 與
> 它們的登記表)已同步對緊,不再對已移除的畫面宣告狀態。

---

## P0-1 安裝包沒有數位簽章 —— 而這是唯一一個「使用者還沒看到產品就先下判斷」的地方

**[實測]** `electron-builder.yml` 全文 31 行,沒有 `win.certificateFile` /
`signAndEditExecutable` / `afterSign`,也沒有任何 `publish` 之外的簽章設定;
CI 的 release job 只是 `npm run dist -- --publish always`。

README 第 23 行誠實寫了「安裝程式未做數位簽章…點『更多資訊』→『仍要執行』」。

為什麼它仍然是 P0:

1. 那個對話框是**紅色的**、講的是「Windows 已保護您的電腦」。開源專案的讀者願意按,
   一般人不會 —— 而他按不下去的那一刻,後面十九輪的工作全部看不到。
2. 未簽章執行檔在企業環境會被 AppLocker / SmartScreen / 防毒直接擋掉,
   而那正是「面試練習 / 會議轉錄」最有付費意願的場景。
3. 自動更新的信任鏈也一樣:更新檔沒有簽章,每一次更新都重演一次同樣的警告。

**做完的長相**:一個程式碼簽章憑證(Azure Trusted Signing / OV 都比沒有好,EV 才
能立刻取得 SmartScreen 信譽),`electron-builder.yml` 有簽章設定,CI 有 secrets,
README 那段「請點仍要執行」可以刪掉。

## P0-2 更新只有一條路,而且沒有退場機制

**[實測]** `src/main/updater.ts:45-46`:

```
autoUpdater.autoDownload = true
autoUpdater.autoInstallOnAppQuit = true
```

意思是:使用者端啟動 30 秒後自己下載,下次退出時自己換版本,**中間沒有任何一個
人可以插手的地方**。沒有:

- 暫停/撤回(發現壞版本時,只能祈禱還沒有人退出 App)
- 分批 rollout(所有使用者同一天拿到同一版)
- 最低支援版本 / 強制更新(反過來:舊版永遠不會被告知它該升)
- 更新前備份(現在靠 quitGuard 的沖刷鉤子擋資料損失 —— 那是對的,但它擋的是
  「正在錄音」,不是「新版把 IndexedDB 的 schema 改了」)

這與 P1-8 的 `version(1)` 是同一件事的兩端:更新可以送達使用者,
但送達之後**沒有任何回滾的路**。

**做完的長相**:至少要能在 1 分鐘內「停止發佈」(把 GitHub Release 設為
prerelease / 刪 latest.yml),以及一個 `releaseChannel` 設定讓自己人先拿 beta。
真正的分批需要自己的更新後端(或改用支援 channels 的 provider)——
在那之前,**「怎麼撤回一個壞版本」要有一份寫下來的演練**,而不是臨場想。

## P0-3 核心功能第一次使用需要連外網,而外網不是每個人都長得一樣

**[實測]** `src/renderer/src/lib/audio/whisper.worker.ts:4`:`env.allowLocalModels = false`
—— 模型一律從 HuggingFace Hub 抓(base ~145MB,`whisperClient.ts:13-15`),
repo 內沒有任何 `.onnx`(只有 mediapipe 的 `.task`)。

**[實測]** 沒有任何代理設定、續傳策略、完整性檢查、下載前的磁碟空間檢查;
`preflight.ts` 的卡片只承諾「會在第一次錄音時自動下載並快取」。

真實世界的三種人會在這裡死掉:

- 公司網路走 TLS 檢查 / 需要 proxy → `fetch` 失敗,他看到的是一句英文錯誤
- 磁碟快滿的舊筆電 → 下載到一半失敗
- 中國大陸 / 內網環境 → huggingface.co 連不上

**做完的長相**:三件事任一做一個都比現在好 ——(a) 安裝程式提供「含模型」的
選項(NSIS 可以帶額外檔案);(b) 設定頁給一個 proxy 欄位 + 下載失敗的
可重試路徑;(c) 至少在 preflight 卡片上寫「需要下載 145MB,網路不通時請見…」,
把失敗從「不可理解」變成「可處理」。

---

## P1-4 睡眠與裝置切換:錄音最怕的兩件事,一行監聽都沒有

**[實測]** `grep -rn "powerMonitor|suspend|ondevicechange|devicechange"` 在整個
`src/` **零命中**。

**[讀碼推論]** 這代表:90 分鐘的會議中間,如果使用者闔上筆電蓋子、
或把藍牙耳機換成有線耳麥,音訊軌很可能停住或靜音,而畫面**沒有任何東西會變**。

這一條我必須誠實標記:**我沒有實測**。它是一個形狀非常明確的假設
(沒有監聽 → 沒有處理),但「Windows 在 resume 之後 Chromium 的 MediaStream
到底會變成什麼」(ended? 靜音? 繼續?)我沒有量到。這個專案對語音有
segmenter、有 VAD、有 8 秒過期清掃,**如果 stream 只是變成持續的靜音,
整個 UI 會顯示「正在聆聽」而一個字都不會進來** —— 那正是這個 repo 記過最多次
的失敗形狀(看起來在工作)。

**做完的長相**:`powerMonitor.on('resume')` + `navigator.mediaDevices.ondevicechange`
各一條,在錄音中做一件事就夠了:**說出來**。例如「系統剛從睡眠回來,
麥克風可能需要重新開始 —— 按這裡重連」。先能說,再談自動恢復。

## P1-5 沒有「把資料刪掉」的出口,而解除安裝會把資料留下

**[實測]** 全 repo 的批量刪除只有 `lib/backup.ts:194-196`(匯入時的取代)
與 `pages/Record.tsx:1089` 的單筆刪除。(設定頁已不再提供一次性提示的重設入口)設定頁的「重設」只清一次性提示
(`lib/oneTimeHints.ts`)。沒有「刪除我的所有資料」。

**[實測]** `electron-builder.yml` 沒有 `deleteAppDataOnUninstall`
(electron-builder 的預設是**保留** userData),所以解除安裝之後留下:
講稿與會議逐字稿(IndexedDB)、`keys.enc`(DPAPI 加密的 API Key)、
`settings.json`、`logs/`,以及 Whisper 模型快取(75–500MB)。

對一個「資料只在你的電腦」為賣點的產品來說,這是承諾的另一半:
**你保證它不會離開我的電腦,那你也要能讓我把它從我的電腦刪掉。**

**做完的長相**:設定 → 疑難排解多一顆「刪除所有本機資料」(二次確認、
講清楚會刪什麼、先提醒可以匯出備份),以及解除安裝時的明確選擇。

## P1-6 診斷報告的 `message` 通道沒有遮蔽 —— 與 README 對使用者的承諾不一致

**[實測]** 遮蔽只有兩層,而且**都不是** `message`:

- `fields` → `redactEventFields`(`src/main/events.ts:104`)
- `settings` → `settingsSummary`(`src/main/diagnostics.ts`)

`message` 是自由文字,直接進記憶體與日誌檔(`events.ts:116,134`),
再由 `buildDiagnosticsReport` 原封不動帶進報告(`diagnostics.ts:102`),
最後印成人看得的文字(`shared/observability.ts:193`)。

而 README 第 46 行對使用者的承諾是:「複製診斷報告…設定摘要(**已遮蔽金鑰與逐字稿**)」。

**[實測]** 會走進 `message` 的東西包括**供應商的原始回應**:
`src/main/ipc.ts:371`(`API 回應 ${status}: ${detail.slice(0, 200)}`)與
`ipc.ts:416`(雲端 STT 同一形狀),經 `reportError` 組成
`` `${prefix}: ${err.name} ${err.message}` ``(`reportError.ts:110`)。

**[讀碼推論]** 這一條的重點**不是**「某一家供應商一定會洩漏金鑰」——
我沒有真實的 401 樣本(見文末)。重點是:**這是唯一一條沒有遮蔽、而使用者被
邀請貼到公開 issue 上的通道**,而它的內容有一部分不是我們寫的。
OpenAI 風格的 401 會回「Incorrect API key provided: sk-…」(部分碼),
自架的 LiteLLM/vLLM 之類的閘道則各行其是。

**做完的長相**:`message` 進記憶體/日誌前過一次**形狀**遮蔽
(`sk-…`、`Bearer …`、`key=…`、超長的 base64 段),規則與 `stripSecrets`
同一個哲學(檔名形狀優先於值),並補一條「餵一個含金鑰形狀的 message,
報告裡找不到它」的反向斷言。README 那句話也就真的成立了。

## P1-7 使用者沒有任何從 App 內發起的回報管道

**[實測]** 設定頁有「複製診斷報告」與「開啟記錄資料夾」
(`src/main/ipc.ts:753` 與 `765`,renderer 端是 `SettingsPage.tsx:1442`),
但沒有任何一顆鈕把這兩者送到我們手上 —— 使用者得自己找到 GitHub、
自己開 issue、自己貼上。

對一個沒有遙測的產品(這是刻意的,見下)來說,這一條是**唯一**的現場訊號來源。
現在的形狀等於:我們把望遠鏡造好了,卻放在他家,請他自己走過來。

**做完的長相**:一顆「回報問題」按鈕 → 開瀏覽器到一個預填好的 issue
(版本、平台、錯誤碼統計、已遮蔽的近期事件),使用者只要補一句話。
零後端成本,但它把「只有 1% 的人會回報」變成「5% 的人會回報」。

## P1-8 資料庫與備份格式都停在 v1,而升級路徑還沒被設計

**[實測]** `src/renderer/src/lib/db.ts:11` 只有 `version(1)`;
`lib/backup.ts:34` 的 `BACKUP_VERSION = 1`。而 P0-2 的自動更新會讓**舊版寫的
資料被新版讀取**成為常態。

現在沒有錯(`version(1)` 就是第一版),但它的形狀是定時炸彈:
Dexie 的 `version(2).upgrade(tx => …)` 與備份的 `version` 分派都**沒有寫下來**,
下一次改 schema 的人會是第一個面對它的人 —— 而那個時候,使用者的資料已是
無法重來的會議紀錄。

**做完的長相**:一份寫下來的規則(「改 schema 一定要有 upgrade 函式與
舊備份的讀取路徑;不能只改 TypeScript 型別」)+ 一條測試:
拿一份 v1 的 fixture 匯入,斷言資料還在。

## P1-9 五個不同的失敗共用一個事件名 —— 診斷報告會說謊

**[實測]** `grep -rn "'backup_failed'" src/` 回傳 12 筆:1 筆是型別宣告
(`shared/observability.ts:49`)、3 筆在測試檔,剩下 **8 個真實呼叫端**——
而其中只有 3 個(`components/BackupSection.tsx:64,78,122`)真的是備份。
另外五個是**別的事**:

| 呼叫端 | 真正發生的事 | 被記成 |
|---|---|---|
| `pages/Practice.tsx:828` | 練習紀錄存不進 IndexedDB | `backup_failed` |
| `pages/Record.tsx:1003` | 講稿儲存失敗 | `backup_failed` |
| `pages/Record.tsx:1046` | 匯出失敗 | `backup_failed` |
| `pages/Record.tsx:1072` | 複製行動清單失敗(clipboard) | `backup_failed` |
| `pages/SettingsPage.tsx:628` | 複製診斷報告失敗(clipboard) | `backup_failed` |

為什麼這是缺陷而不是命名品味:`shared/observability.ts` 檔頭自己寫了事件名的
取捨原則 ——「刻意收斂成少數幾個可 grep 的名字」,而**可 grep 的前提是一對一**。
現在 `backup_failed` 的語意是「有東西沒成功」(8 個呼叫端裡 5 個不是備份),於是:

- 開發者拿到使用者的診斷報告,看到 `backup_failed`,要去追一個他根本沒用過的備份功能;
- 反過來說,**真正想問「有幾個人備份失敗」時,得到的數字是八件事的總和**。

這正是這個 repo 記過最多次的形狀:紀錄層說的與現場發生的不是同一件事。
它不會弄壞功能,但它讓 P1-7 唯一的現場訊號變髒。

**做完的長相**:`EventName` 補上 `storage_write_failed` / `clipboard_failed` /
`export_failed` / `diagnostics_report_failed` 這幾個名字(分類維度是「使用者的哪一步
失敗了」,不是「我們的哪個模組」),並把上面五個呼叫端改過去。
`observability.test.ts` 該有一條:同一份含兩種失敗的報告裡,兩個名字都出現。

---

## P2-10 權限處理器沒關,而 Electron 的預設是全部核准

**[實測]** 全 `src/` 沒有 `setPermissionRequestHandler` / `setPermissionCheckHandler`
(只有 `ipc.ts:916` 的 `setDisplayMediaRequestHandler`,那是螢幕擷取,不同機制)。

**[實測]** 外部來源(Electron 文件與 Doyensec 的分析)都記載:
沒有自訂 handler 時,Electron **預設核准所有權限請求**。

殘餘風險的實際大小:**低但非零**。這個 App 只載入自己的內容
(`windows.ts` 的 `hardenWebContents` 擋掉新視窗與外部導航、CSP 很緊),
所以觸發者必須先打進 renderer(供應鏈或 XSS)。關掉它成本是一小段白名單
(只准 `media` 且來源是本 app),換掉的是「萬一有人打進來,他還可以開麥克風
與攝影機」這個加成效果 —— 這種「加了不會痛的縱深」就是該加的那一種。

## P2-11 零遙測是刻意的決定,但它讓「現場失敗率」永遠是 0

**[實測]** `shared/observability.ts` 檔頭的邊界寫得很清楚:沒有任何事件離開這台
電腦,而且明說「如果之後真的需要匿名統計,那是另一個功能,要自己的同意流程
與開關,不該從這一條偷渡」。

這個立場我認同,而且它與 P1-7 是配套的。要補的**不是**遙測,是那個功能的設計:
一份「自願、可關、可預覽要送什麼」的錯誤統計(只有錯誤碼與版本,沒有內容),
加上設定頁的說明。P1-6 的遮蔽是它的前置條件。

## P2-12 介面只有繁體中文,而 a11y 是這一輪刻意排除的範圍

**[實測]** `index.html` 的 `lang="zh-Hant"`,所有文案硬編在元件裡(沒有 i18n 層);
`docs/UX_FINDINGS.md` 之十九記了六頁中 `Scripts.tsx` 是唯一沒有 h1/h2 的,
且明說 a11y 不在這一輪範圍。

這兩件事都不是 bug,是市場決定 —— 但它們決定了「產品化」的**天花板**:
非中文使用者無法使用;螢幕閱讀器 / 純鍵盤使用者(以及會問「你們有無障礙
聲明嗎」的企業採購)會直接排除。要做才做,但**現在不做也要寫下來**,
免得變成一種沉默的假設。

---

## 刻意不做,不是缺口(免得下一輪重複投資)

| 項目 | 為什麼不是缺口 |
|---|---|
| Windows-only、x64-only | `README.md` 的「系統需求」第 14-17 行寫明了。`electron-builder.yml` 只有 `win` target;`index.ts` 的 `darwin` 分支只是 Electron 的標準寫法 |
| 純本機、零遙測 | 這是產品的賣點,寫在 `shared/observability.ts` 檔頭。要補的是 P1-7 的**使用者主動**回報 |
| 不硬推 major 依賴(eslint 10 / vite 8) | `docs/UPGRADE_BLOCKED.md` 已查證是上游 peer 封鎖 |
| a11y / i18n 未做 | 見 P2-12,是範圍決定不是遺漏 |

## 這一輪我確認**沒有**問題的(列出來,省下一次重查)

- main 的 `uncaughtException` / `unhandledRejection` 都有落盤(`logging.ts:80,96`)
- renderer 進程死亡有處理(`render-process-gone` → 重載,`windows.ts:57`)
- 六處 `setInterval` 都住在有 `clearInterval` 的檔案裡(抽樣驗證:liveCoaching 的
  `syncCoachingTimer()` 在關掉週期時 clear)。**注意這是檔案層級的檢查,
  不是「每一條 unmount 路徑都清掉」的證明**(見文末)。
- 沒有無上限成長的集合(`events.ts` 200 筆上限、`orchestrator.history` 50 筆上限)
- 設定寫入是原子的(`settings.ts` 的 tmp+rename),退出有沖刷
- 出站端點有集中的 SSRF 黑名單(`ai/outboundEndpoint.ts`),`openExternal` 只准 http/https
- 診斷報告的 `settings` 與 `fields` 兩條通道的遮蔽真的有效(有反向斷言的單元測試;
  `message` 那條見 P1-6)
- 這是功能層沒有新缺陷的原因 —— 不是沒有找,是形狀已經被前十九輪收乾淨了。
  這一輪唯一找到的新缺陷在**紀錄層**(P1-9):它不弄壞任何功能,
  但它讓唯一一條回報通道變得不可信

## 我沒有驗證的(如實記下)

1. **沒有跑任何測試或稽核**。工作樹是乾淨的、停在 `dc12f90`(上一輪全綠的那個
   commit),這一輪**只讀碼讀設定**,沒有改任何一行產品程式。所以下面的每一條
   「[讀碼推論]」都是靜態證據,不是行為證據。
2. **P1-4 沒有實測**(需要真的讓機器睡 / 真的拔耳機)。
3. **P0-1 的 SmartScreen 行為沒有實測**(需要一次乾淨的 Windows VM 與一個未簽章的
   exe;我讀的是 `electron-builder.yml` 的內容,不是安裝結果)。
4. **P0-3 的網路環境沒有實測**(需要 proxy / 斷網的環境)。
5. **P1-6 沒有真實供應商的 401 回應樣本**。我證明的是「通道沒有遮蔽」與
   「通道裡有供應商原文」,不是「某一家一定會洩漏」。
6. **沒有長時間 soak test**(90 分鐘會議的記憶體/CPU 曲線、模型推論的發熱)。
7. **P1-5 的解除安裝行為是 electron-builder 的文件預設**,沒有實際安裝→解除安裝
   驗證過留下的檔案清單。
8. **`src/` 裡有 73 處 `catch {`**,我讀過的都是刻意容錯的形狀(localStorage 解析、
   顯示層、觀測層),但**沒有逐一走完 73 處**。這一輪我原本以為「零命中」——
   那是 grep 寫錯(單行 pattern 抓不到跨行的 `catch {\n  /* … */`)。
   這是這一輪真正的盲區:**我沒有量到「有幾處 catch 吞掉的其實是使用者的失敗」**。
9. 六處 `setInterval` 只驗證到「檔案裡有 clearInterval」,沒有逐一走完
   unmount / 卸載路徑。

## 第二輪:這一輪做了什麼(2026-10-08)

### P1-9 事件名一對一

`EventName` 新增 `storage_write_failed` / `clipboard_failed` / `export_failed` /
`diagnostics_report_failed`(分類維度不變:使用者的哪一步失敗了),五個被誤用的
呼叫端全部換過去:

| 檔案 | 行 | 之前 | 現在 |
|---|---|---|---|
| `pages/Practice.tsx` | 828 | `backup_failed` | `storage_write_failed` |
| `pages/Record.tsx` | 1003 | `backup_failed` | `storage_write_failed` |
| `pages/Record.tsx` | 1046 | `backup_failed` | `export_failed` |
| `pages/Record.tsx` | 1072 | `backup_failed` | `clipboard_failed` |
| `pages/SettingsPage.tsx` | 628 | `backup_failed` | `diagnostics_report_failed` |

測試:
- `src/main/__tests__/observability.test.ts` 新增「事件名一對一(P1-9)」兩條
  (同一份報告裡兩個名字都出現;記了 `export_failed` 就不會出現 `backup_failed`)。
- `src/renderer/src/lib/__tests__/eventNames.test.ts`(新):掃整棵 renderer 樹,
  斷言**只有 `BackupSection.tsx` 可以用 `backup_failed`**。這一條是必要的,
  因為只測 `recordEvent` 的話,把呼叫端改回去不會有任何測試變紅。

負向驗證:把 `Practice.tsx:828` 改回 `backup_failed` → 兩條紅,紅在
「`backup_failed` 只准出現在真正的備份程式碼裡」與「練習紀錄儲存失敗」
(expected `['BackupSection.tsx']`)。

### P1-6 `message` 的形狀遮蔽

`shared/observability.ts` 新增 `redactMessageSecrets`:影響 `sk-…` / `Bearer …` /
`key=`、`token=`、`password=`、`authorization:` 等賦值形式 / JWT / 超長
base64 段。**寧可過度遮蔽**(`authorization: denied` 也會被遮)的理由寫在函式註解
與測試裡。

呼叫點只有**一個**:`src/main/events.ts` 存記憶體與寫檔案之**前**,
`redactMessageSecrets(payload.message)` 算一次,兩條路徑共用同一個值 ——
分兩次算就會出現「報告乾淨但日誌檔沒有」那一種最難發現的漏。

測試:`redactMessageSecrets` 八條(全部是反向斷言:輸出裡找不到金鑰),
加上 `recordEvent` 的 message 管道兩條(含「記憶體那一份也必須乾淨」)。

負向驗證:把 `redactMessageSecrets(payload.message)` 拿掉 → 兩條紅,
紅在「供應商原文裡的金鑰不進記憶體、也不進報告文字」與「key=… 形式的
tenant/專案識別不進報告」。

### P2-10 權限白名單

新增 `src/main/permissions.ts`:
- `ALLOWED_PERMISSIONS`。寫這一輪時是 `{media, display-capture}`(麥克風/相機的
  media,與系統音訊的 display-capture);display-capture 服務的雙軌轉錄整條移除後,
  `getDisplayMedia` 沒有任何呼叫端,名單**收成只剩 `media`** —— 這一支存在的
  全部理由就是「只開真的會用到的那幾項」。
- `decidePermission`(純函式:權限白名單 + 來源檢查)與
  `installPermissionHandlers`(`setPermissionRequestHandler` **與**
  `setPermissionCheckHandler` 都裝:只裝前者時 `navigator.permissions.query`
  仍然是預設的「有」)。
- 拒絕會落主日誌,但**同一個權限只記一次**:校準與跟讀會反覆要麥克風,
  不去重時「白名單漏了 media」會寫出幾百行相同的拒絕把線索沖掉。

新增 `src/main/appUrl.ts`:把原本寫死在 `windows.ts` 的
「這是不是本 app 的頁面」抽成純函式。導航白名單(`will-navigate`)與權限白名單
現在共用同一條規則;**這條規則原本沒有任何單元測試**(那個檔案一 import 就拉進
Electron 的視窗模組)。順手收緊一個邊界:`http://localhost:51730/`
不再被判成 `http://localhost:5173`(埠號的前綴不是邊界)。

`index.ts` 在 **建立任何視窗之前** 呼叫 `installPermissionHandlers`。
測試:`appUrl.test.ts` 十條 + `permissions.test.ts` 十二條(窮舉不該給的十四種權限:
`notifications` / `geolocation` / `fullscreen` / `openExternal` / `pointerLock` /
`midi` / `midiSysex` / `idle-detection` / `unknown` / `clipboard-read` /
`window-management` / `hid` / `serial` / `usb`)。
[實測] 當時用 `npx playwright test e2e/quit-flush.spec.ts`(真的開麥克風錄音)驗過:
`media` 仍然走得到白名單裡的核准,不是「裝了就把錄音關掉」。那一支 spec 隨錄音
功能一起刪除,同一個結論現在由真的開攝影機與麥克風的 `e2e/video-recording.spec.ts`
與校準那兩支 spec 繼續守著。

### P1-7 App 內回報管道

- `shared/observability.ts` 新增 `buildIssueUrl(report)`:開一個預填好的 GitHub
  issue。**整份報告不進 URL** —— 那條路走 `shell.openExternal`(Windows 的
  ShellExecute 上限約 2048 字元),而報告是數 KB 的中文(編碼後每字約 9 字元)。
  所以 URL 只帶**便宜的 ASCII**:版本、平台、錯誤碼與次數,逐行加到
  `ISSUE_URL_BUDGET`(1800)之前停;完整報告由剪貼簿補上。
- 設定頁「疑難排解」多一顆「回報問題」:先複製完整報告(失敗只留 `clipboard_failed`
  的 quiet 事件,**不擋**回報),再開預填頁面。
- `REPO_URL` 抽進 `shared/errorCodes.ts`(`DOCS_URL` 由它推導),不讓 repo 網址有第二份。
- `scripts/lib/effect-inventory.mjs` 登記 `settings|id:report-issue`,豁免類別
  `BROWSER_ENGINE`(與 preflight 的「下載 Ollama」同一類:會叫出系統瀏覽器)。

測試:`buildIssueUrl` 六條(長度上限、不含自由文字、摘要真的在裡面)、
`issueReport.test.ts` 五條(來源合約:接線、順序、失敗留痕)。
**URL 裡不放 `message`** 是反向斷言:報告裡放一個 `sk-LEAK-NEVER-URL`,
編碼前後都找不到它。

### P0-2 撤回演練

[docs/RELEASE_ROLLBACK.md](RELEASE_ROLLBACK.md):五分鐘內的四件事、
「已下載的人救不回來」的時間軸、以及這套流程做不到的事(分批、最低版本、beta 頻道)。
程式面**沒有動** —— 這一條的價值在於壞版本發生的那一刻不必臨場設計流程。

### 這一輪的驗證(以及**沒有**過的)

過了的:
- `npm run typecheck`(3 個 tsconfig)、`npx eslint .`(0 錯)、`npm run lint:baseline`
- `npx vitest run`:**1156 測試 / 100 檔全綠**(上一輪是 1109/96;
  `README.md` 的數字由 `readmeCounts.test.ts` 精確把關,已同步)
- `npm run build`
- [實測] `npm run audit:ui`:**六個狀態、0 筆問題**。這一支會逐顆檢查控制項的
  尺寸、可及名稱、截斷與對比 —— 新增的「回報問題」在 `settings(設定)` 那一輪裡
  一起被量到,沒有把它變成一個尺寸不對/沒有名字的按鈕。
- [實測] `npx playwright test e2e/smoke.spec.ts e2e/quit-flush.spec.ts
  e2e/settings-persistence.spec.ts`:**12/12 通過**。挑這三支是因為它們正好蓋住
  這一輪改到的三個介面:啟動(smoke)、真的開麥克風錄音(quit-flush,
  驗權限白名單沒有把產品自己關掉)、設定頁(settings-persistence)。

**沒過的(誠實記下):**
- **完整 e2e 套件沒跑完**。`npm run test:e2e` 跑到第 10 分鐘時被我中止,
  當時的報告是 22 passed / 30 failed / 31 did not run。逐條看,失敗的錯誤
  **全部**是 `worker process exited unexpectedly (code=3221225794)`
  (0xC0000142 = Windows 程序啟動失敗)與 `Process failed to launch!` ——
  那是那台機器開不了更多 Electron 的資源問題,不是產品斷言失敗。
  換成上面那三支聚焦的 spec 之後 12/12 綠。
- **另外五支稽核沒跑**(`audit:effects` / `audit:states` / `audit:deep` /
  `audit:edge` / `audit:journey`;`audit:ui` 跑了且 0 筆問題)。新增的按鈕在
  `effect-inventory.mjs` 裡登記為豁免,而「列舉端算出來的 key 是不是正好
  `settings|id:report-issue`」那一條對帳在 `audit:effects` 裡 —— 靜態上它是對的
  (列舉把 `data-effect-id` 接成 `${page}|id:${id}`,登記用的是同一個 `idKey`),
  但我沒有跑那一支來證明。
- **「回報問題」按鈕沒有真的被點過**(按下去會在使用者的機器上開一個瀏覽器分頁)。
  按鈕的存在、位置與接線由 `issueReport.test.ts` 的來源合約把關,
  URL 的內容由 `buildIssueUrl` 的單元測試把關 —— 但「按下去真的開得起來」
  沒有實測。 ShellExecute 的長度上限是**我讀文件與實務共識寫的**,不是量出來的。

---

## 第三輪(2026-10-08):P1-4 與 P1-5

這一輪的兩條有一條共同的分界:**它們都不是「多一個功能」,而是把一個已經說出口的
承諾補完。** P1-4 補的是「畫面說錄音中,而麥克風其實掉了」;P1-5 補的是
「資料只在你的電腦上」的另一半 —— 那句話的完整形式是「所以你也要能把它刪掉」。

### P1-4 擷取被中斷時,畫面會說話了

**[實測]** 修之前,整棵 `src/renderer` **零個** `mute` / `ended` 監聽(所有停止都是
主動的 `track.stop()`)。所以拔耳機、Windows 把麥克風靜音、按「停止分享」、闔蓋睡醒
這四件事,**都不會有人說任何一句話** —— 正是這個 repo 記過最多次的形狀
(看起來在工作)。

新增:

| 檔案 | 內容 |
|---|---|
| `renderer/src/lib/captureNotice.ts` | 純函式 `captureNotice(event, capture, cause)`:中斷/恢復要顯示的那句話,以及事件名對照 |
| `renderer/src/lib/captureHealth.ts` | 攔 `getUserMedia` / `getDisplayMedia` 與 `MediaStreamTrack.prototype.stop`(區分「App 自己關的」與真正中斷),`installCaptureHealth()` 掛 `mute` / `ended` 監聽 |
| `renderer/src/lib/windowRole.ts` | `isOverlayWindow()` —— 浮層不裝這套(它不收音) |
| `shared/types.ts` + `api.ts` + `preload` | `system:resumed` 通道 |
| `main/index.ts` + `main/windows.ts` | `powerMonitor.on('resume')` → `notifySystemResumed()`(只通知,不自動修復) |
| `shared/observability.ts` | 事件名 `capture_interrupted` / `capture_recovered` |

訊息不含裝置名,並直接告訴使用者下一步(「請按『停止』再按『開始』重新連線」)。
刻意**先能說、再談自動恢復**:自動重開擷取要動到錄音頁的狀態機(逐字稿、segmenter、
session id),那是另一條路。

**沒有的:OS 行為的實測。** Windows 在裝置被拔除時是否真的發出 `mute`、resume 之後
MediaStream 的實際狀態,**我沒有量到** —— 需要真的讓機器睡、真的拔耳機。所以
`captureHealth.ts` 的檔尾列了三條已知限制,而「攔 `mute` 之後畫面會變」這件事目前是
**規格推論**,不是行為證據(與這一條原本的限制相同)。

### P1-5 刪除所有本機資料(設定 → 疑難排解)

**[實測]** 修之前,全 repo 的批量刪除只有備份匯入的「取代」與單筆刪除;使用者能做的
只有自己找到 `%APPDATA%` 手動砍。

新增:

| 檔案 | 內容 |
|---|---|
| `shared/localData.ts` | **清單本身**(8 項:id / 人話名字 / 住在哪一側 / 失去什麼)。說明文字、失敗訊息與兩支清除程式共用同一份 —— 三處各寫一份文字的清單,漂移是必然的,而漂移的方向永遠是「說的比做的少」 |
| `main/localData.ts` | 檔案刪除:settings.json、keys.enc、`logs/*.log`(**掃目錄,不寫死檔名** —— 輪替會生出 `main.1.log`)。注入 io,單元測試用真的暫存目錄 |
| `renderer/src/lib/wipeLocalData.ts` | IndexedDB(Dexie `db.delete()`)、localStorage、Cache Storage(Whisper 模型)。**每一步刪完都讀回驗證** |
| `shared/types.ts` / `api.ts` / `preload` / `main/ipc.ts` | `data:delete-all-local` 通道 |
| `pages/SettingsPage.tsx` | 疑難排解區最後一段:清單式說明 + **兩段確認** + 執行 |

四個刻意的決定,每一個都是「不這樣做會留下一個特定的錯」:

1. **兩段確認。** 第一段把「會失去什麼」寫成具體的清單與**筆數**(讀不到筆數時不編數字),
   第二段才是確定。只做一段時,使用者習慣性地按「確定」就結束了。
2. **先清 renderer、成功才動 main。** renderer 失敗時不去碰 main 的檔案 ——
   「一半的資料沒了,而他不知道是哪一半」比「什麼都沒刪」更難收拾。
3. **成功時 `app.relaunch()` + `app.exit(0)`,不是 `app.quit()`。** 一般退出會走
   `before-quit` → quitGuard 的退出前沖刷(把 renderer 手上的逐字稿**存回 IndexedDB**)
   → `will-quit` → `flushSettingsSave`(把記憶體裡的設定寫回 settings.json)。
   **兩者都會把剛刪掉的東西寫回磁碟** —— 那正是這個功能唯一不能出的錯。
4. **失敗時不重啟。** 有一項刪不掉時回報 `ok:false` 並留在畫面上:重啟之後那顆按鈕還在,
   但他看不到「哪一項還在」。

#### 解除安裝那一半:讀了模板,然後決定**不動**設定

**[實測]** roadmap 原本寫「加上 `deleteAppDataOnUninstall`」。實際讀了
`node_modules/app-builder-lib`(26.17.0)之後,這條路的形狀比一行設定複雜:

- `NsisTarget.js:479` 這一行**沒有** `oneClick` 的條件(官方文件寫
  「one-click installer only」,與這一版的程式碼不符),所以我們這種 assisted
  安裝包(`oneClick: false`)**會**生效;
- 但 `uninstaller.nsh:216-235` 顯示它**沒有詢問**,而且刪的是
  `RMDir /r "$APPDATA\..."` 整個資料夾:設 true 等於「解除安裝一律清光」,
  而 roadmap 要的是「解除安裝時的**明確選擇**」—— 那正是 `true` 拿掉的東西
  (使用者為了修問題而重裝時,資料會靜默消失)。
- 模板本身支援手動指定:`Uninstall 真詞 ScriptZen.exe --delete-app-data`。

所以這一輪**不碰 `electron-builder.yml`**:一個未經實測的自訂 NSIS 腳本比
「資料留著」風險高得多(而這台機器上沒有任何辦法驗證安裝/解除安裝)。
改為把「解除安裝不會刪資料、要清請先按 App 內那顆」寫進 README。

#### 這一輪的驗證(以及**沒有**過的)

過了:
- `npx tsc --noEmit -p tsconfig.{node,web,e2e}.json`:**三份都 exit 0**
- `npx eslint .`:**0 error**;`scripts/lint-baseline.mjs`:**0 筆 warning(上限 0)**
- **獨立稽核程式 `.freebuff/audit-localdata.mjs`:35 項全過,exit 0。**
  它不經 repo 的測試執行器 —— 用 esbuild(`--alias:@shared`)把**真實原始碼**
  打包成可執行的副本,然後:
  - main 側真的在暫存目錄種檔(settings.json、keys.enc、`main.log` / `main.1.log` /
    `main.2.log`,外加兩個誘餌檔)再刪,斷言「該死的不見了、不該死的還在」;
  - renderer 側用真的 `fake-indexeddb` + localStorage / Cache Storage 的記憶體替身,
    斷言 **IndexedDB 真的不在 `indexedDB.databases()` 裡了**、偏好真的空了、
    快取真的空了。
- **負向驗證(拿掉修正要紅在對的那一條):**
  - 把日誌從刪除目標裡拿掉 → **5 條紅**(目標清單、「三個日誌檔真的不見了」×3、
    `removed` 少了 `logs`)——也就是說「輪替檔活下來」這種最陰的錯抓得到;
  - 把 `ok` 寫死成 `true`(刪不掉也回報成功)→ **1 條紅**(「刪不掉時 ok=false」);
  - 復原後 35 項全過,而且 `diff` 確認原始碼與負向驗證前**逐字相同**。
- 順手修掉一個既有的 UX 紙割傷:`ConfirmDialog` 的 `body` **從來沒有**
  `whitespace-pre-line`,而所有呼叫端都用 `\n` 排版(BackupSection 的還原對話框就是)。
  那些換行一直在 HTML 裡被折成一個長段 —— 作者以為自己排了版,使用者讀到的
  是一團兩百字的字。加上 `whitespace-pre-line`(以及內文的 `max-h` + `overflow-y-auto`,
  免得長 body 把確認鈕推出螢幕),同一個 body 在單元測試裡逐字比對是對的,
  只有畫面在說謊。

**沒過的(誠實記下):**
- **沒有跑 `npm test` / Playwright**(這一輪的前提)。所以上面那 17 條測試
  只經過型別檢查與獨立驗證,**從未被測試執行器執行過**。
- **沒有真的按過那顆按鈕**:它會刪掉你這台機器上的真實資料並重啟 App。
  按鈕的存在、位置與接線由 `data-effect-id` + `shared/localData` 的對帳守住,
  但「按下去真的會重啟」沒有實測。
- `README.md` 的測試數字(1182/103)與上一輪一樣是**估算**:檔案數是精確的
  (磁碟上就是 103 個),測試數是「1156 + 這一輪新增的 17 條」再加上先前輪次的
  估算,而 `readmeCounts.test.ts` 只做比例檢查。
- **`session.clearStorageData()` 刻意沒有用。** 它會掃掉 Chromium 自己的長尾
  (cookies / OPFS / shader cache),但這個 App 不寫 cookie、也不用那些儲存;
  加一行「反正不會痛的清除」會讓「到底刪了什麼」失去單一出處 —— 而這一條的
  價值就在於說得出刪了什麼。未來若新增儲存,`shared/localData.ts` 的清單與
  兩側的對帳斷言會強迫它被登記。

---

## 第四輪(2026-10-08):上一輪的 P1-5 **自己帶來了一個缺陷**,而它躺在測試紅燈裡

這一輪沒有先挑題目:先把工作樹上那 103 個測試檔跑一次,發現 **7 條紅**
(`wipeLocalData.test.ts`,全是 `DatabaseClosedError`)。它們紅在**上一輪剛交出去的功能**上,
而且其中一條在量一個更貴的事:**使用者按下那顆不可逆的按鈕之後,這個 App 再也存不了檔。**

### 缺陷 1(真缺陷,使用者碰得到):`db.delete()` 之後,Dexie 實例從此不再自動開啟

**[實測]** 讀 `node_modules/dexie/dist/dexie.mjs`(4.4.x):

- `Dexie.prototype.delete(closeOptions = { disableAutoOpen: true })` → `close({disableAutoOpen:true})`
  → `state.autoOpen = false; state.dbOpenError = new DatabaseClosed()`;
- 之後任何一次存取走 `_whenReady()` / `tempTransaction()`,兩者都在 `openComplete` 為真時
  **直接 reject `DatabaseClosed`** —— 連自動重開都不會。

為什麼它是使用者看得到的:設定頁的流程在 renderer 這一側回報失敗時**不重啟**
(`deleteAllData` 直接 `return`,不呼叫 main),而 renderer 這一側是**逐項**的 ——
模型快取刪不掉就算失敗(`Cache Storage` 的 `delete()` 回 false 是很普通的事)。於是:

```
按下不可逆的按鈕 → 講稿/會議/練習紀錄真的被刪掉了 → 模型快取沒刪掉
→ 畫面說「刪除未完成」而 App 繼續開著 → 他伸手去存一份新講稿 → DatabaseClosedError
```

修法兩半,兩半都要(後者不是收尾,是「這個進程還能不能用」):

1. `reopenDatabase()`:刪完之後把連線接回來,**而且驗證讀回的那一步排在 reopen 之前**
   (順序顛倒的話,「資料庫還在嗎」問的會是我們自己剛重建的那一個 —— 那個檢查就變成
   永遠說好的裝飾品)。
2. `WipeOutcome.dbReopenError`:接不回來時如實回報。它**不參與 `ok`** —— `ok` 回答
   「資料刪掉了沒」,這一個回答「這個進程還能不能繼續用」,兩者的處置不同
   (前者決定要不要動 main 的檔案,後者決定要不要請使用者重開 App)。

配套的**說明層**修正:`localWipeContextMessage(outcome)`(純函式,在 `wipeLocalData.ts`)
在失敗訊息裡補上「已經刪掉的是哪幾項」與「資料庫接不回來時要立刻重開 App」。
原本那句只說「這些刪不掉」,而這條路徑是逐項的 —— 剛失去整份會議紀錄的人
會以為什麼都沒發生,於是就這樣繼續用下去。

#### 爲什麼兩條既有斷言也一起改了(而不是「讓測試變綠」)

`wipeLocalData.test.ts` 與獨立稽核 `.freebuff/audit-localdata.mjs` 都斷言
「刪完之後資料庫名字不在 `indexedDB.databases()` 裡」。
**那個狀態只在實例死掉時成立** —— 也就是說那兩條斷言在量的正是這個缺陷本身
(它們綠的時候,使用者存不了檔)。改成的斷言更強:三張表都是空的 + 刪完之後寫得進去。

### 缺陷 2(P1-4 剩下的另一半):裝置清單變了 —— 唯一沒有事件可聽的中斷

**[實測]** 補上之前 `grep -rn "ondevicechange|devicechange" src/` **零命中**。前三種中斷
(靜音/結束分享/睡醒)都各有一個事件可聽;而「軌活著、沒被靜音,但它對應的裝置已經不在
這台電腦上」(藍牙耳麥斷線、USB 音效裝置被停用)**沒有任何事件** —— 唯一的線索是
`navigator.mediaDevices` 的 `devicechange`,而它從來沒有被掛上。

新增 `isTrackDeviceGone(track, availableInputIds)`(`captureNotice.ts`,純函式)與
`onDeviceChange`(`captureHealth.ts`)。四條保守規則是這一條最貴的部分(誤報一次,
使用者下次就不相信這些提示了):

1. 軌沒有 `deviceId`(螢幕擷取就是這樣)→ 不判斷;2. 可用清單是空的(權限不足/失敗)
→ 不判斷(「看不到」不等於「不見了」);3. 軌已 `ended`/`muted` → 不判斷(那兩條路各會說);
4. 只有音訊參與判斷 —— 拔 USB 攝影機在 Chromium 上會把軌 `ended`,那條路本來就守著。

訊息是第四種成因 `device-removed`(「你正在用的麥克風已經從這台電腦上消失……請按『停止』
再按『開始』重新連線」,不含裝置名)。

### 缺陷 3(第一次使用最常撞到的那一面牆):模型下載失敗顯示的是英文原文

**[實測]** `Record.tsx` 的模型面板把 `err.message` 原樣貼上去 —— 而首次下載的失敗訊息
是 `TypeError: Failed to fetch`。整頁唯一的診斷就是那一行英文,而且它與一般的網路失敗
共用同一個分類(`E_NETWORK_GENERIC`:只說「確認網路可用」)。

修法是把「失敗發生在哪一步」告訴分類器:只有 `whisper.worker.ts` 知道那是**載入模型**,
所以載入那條 catch 的訊息加上穩定標記(`模型下載失敗:`);新增的規則
(`describeError.ts` 最前面一條)與錯誤碼 `E_MODEL_DOWNLOAD_FAILED` 把它變成:
「無法下載語音辨識模型(第一次使用要從 huggingface.co 下載一次,約 145MB;下載完之後
就能離線使用)。請確認這台電腦連得上外網 —— 公司網路或代理常會擋住它 —— 然後再按一次
「開始」。想先避開下載的話,可以到「設定 → 語音辨識」換成 tiny(約 75MB),或改用雲端辨識。」

兩個刻意的界線:規則**不收** `/whisper/i`(那個字出現在 `Whisper 已釋放`、`Whisper worker
錯誤` 這類與下載無關的訊息裡,收進來就是把「頁面離開」診斷成「模型下載失敗」);
**不給 `retry` 按鈕** —— 規則表的 `retry` 沒有任何副作用(見 `components/ToastHost.tsx`),
而給一顆按下去不會有事的鈕,就是這個 repo 一直在修的那種「做不到的建議」。

### 缺陷 4(P0-3 最便宜的那一半):磁碟滿的人被叫去查他的網路

**[實測]** 缺陷 3 修好之後,所有下載失敗都說「請確認這台電腦連得上外網 —— 公司網路
或代理常會擋住它」。而 P0-3 自己列的失敗模式之一是「**磁碟快滿的舊筆電**」——
對那個人來說,那句話是一個自信但**錯誤**的診斷,而照著它去查代理不會有任何結果。

新增:

| 檔案 | 內容 |
|---|---|
| `main/diskSpace.ts` | `readFreeBytes(path, stat = 真的 statfs)`:`bsize × bavail`(不是 `bfree` —— 那會高估使用者能寫入的量),失敗/荒謬值一律回 `null` |
| `shared/types.ts` + `api.ts` + `preload` + `main/ipc.ts` | `system:disk-space` 通道,問的是 **userData 所在的磁碟** |
| `lib/audio/modelDownloadSpace.ts` | `judgeDownloadSpace`(純函式:ok / tight / insufficient / **unknown**)、`checkModelDownloadSpace`、`downloadFailureMessage` |
| `lib/utils.ts` | `formatBytes`(MB/GB,**拿不到可信數字時回空字串**而不是「0.0 MB」) |
| `shared/errorCodes.ts` + `describeError.ts` | `E_MODEL_DISK_FULL`(ENOSPC / QuotaExceeded),排在所有下載/網路規則**之前** |
| `pages/Record.tsx` | 下載前把提醒寫進**既有**的下載面板(`model.msg`),失敗時把我們自己量到的原因放在訊息前面 |

五個刻意的界線:

1. **「問不到」不是「沒有空間」。** statfs 失敗、舊版 preload、IPC 斷了 → `unknown`
   → 一個字都不多說,回到修這條之前的行為。把「不知道」講成「滿了」會擋下正常的機器。
2. **不阻止下載。** 模型可能早就快取在 Cache Storage 裡了,那時一行都不會下載 ——
   擋下一個其實不會失敗的操作就是憑空發明的失敗。提醒只是讓兩者分得開。
3. **訊息不寫出精確的需求數字。** 係數是不確定的估算(WebGPU 抓 fp32 encoder + q4
decoder、wasm 抓 q8),寫出「需要 217MB」只會讓使用者拿它去減他看到的剩餘空間,
   得到一個假的等式(「我有 600,你說要 500,為什麼說不夠」)。
4. **等這條 IPC 有上限(1.2 秒)。** `ipcRenderer.invoke` 在 main 同步忙的時候
   **不會**回答,而無限等下去就是「按了開始、面板停在載入中、一個位元組都沒下載」——
   這個 repo 記過最多次的形狀。超時一律當成「問不到」(與第 1 條同一個結局)。
5. **同時補上錯誤碼的分類**:ENOSPC / QuotaExceeded 這種明確字樣不必等 renderer 量到
   空間 —— 而訊息與按鈕目的地指向同一個地方(「設定 → 語音辨識」)。
   這一半**涵蓋所有四個載入呼叫端**(Record / Practice / Calibration / 浮層跟讀),
   因為它們都把錯誤交给同一個分類器;下載**前**的提醒只在 Record(文件指定的
   「第一次錄音」那條路)。

### 這一輪的驗證

過了(全部是這一輪**最後**的程式狀態上跑的):

- `npm test`:**1227 通過 / 105 檔,0 失敗**(修之前是 1187 之中 7 紅)。
- `npm run typecheck`(node / web / e2e 三份)**:exit 0**;`npm run lint` **0 error**;
  `scripts/lint-baseline.mjs` **0 筆 warning(上限 0)**。
- **三支獨立稽核(不經 repo 的測試執行器)全過,exit 0:**
  - `.freebuff/audit-localdata.mjs`:原本 35 項(其中 1 項量的是缺陷)改寫後**全過**,
    新增「每一張表都是空的」「刪完之後這個進程還能存檔」「逐項失敗之後仍然存得進去」
    「失敗訊息說出已經刪掉的是哪幾項」;
  - `.freebuff/audit-capture.mjs`:成因從三種擴到四種,新增 `isTrackDeviceGone` 的七條真值表;
  - `.freebuff/audit-models.mjs`(新,29 項):標記 → 代碼 → 文案 → 按鈕目的地的一致性、
    「沒標記的 `fetch failed` 不得被吃進來」、空間判斷的四個級別與邊界、
    「問不到空間時一個字都不多說」、以及「模型的 `bytes` 與標籤上的 `~NMB` 一致」。
- **負向驗證(拿掉修正要紅在對的那一條):**
  - 把 `reopenDatabase()` 那一行拿掉 → **14 條紅**(`DatabaseClosedError`,連 `beforeEach`
    都存不進去);
  - 把 `E_MODEL_DOWNLOAD_FAILED` 的規則改成永遠不命中 → `audit-models.mjs` **6 項紅**
    (這個數字是**在稽核擴到 29 項之後重新量的**:稽核還只有 12 項時是 5 項,
    多出來的 1 項是空間那組裡「空間不足時把我們量到的原因放前面」—— 它靠的就是那句文案);
  - 把 `E_MODEL_DISK_FULL` 的規則改成永遠不命中 → `audit-models.mjs` **3 項紅**;
  - 把「問不到空間」改成「當成沒有空間」→ `audit-models.mjs` **1 項紅** + 單元測試 **4 條紅**;
  - 把磁碟那條 IPC 的超時護欄拿掉 → `modelDownloadSpace` 的「main 一直不回答」那條紅在超時;
    復原後 `md5sum` 確認原始檔與負向驗證前**逐字相同**。

**沒過的(誠實記下):**

- **作業系統層仍然沒有實測**:「Windows 拔掉裝置時到底會不會讓軌 `ended`/`muted`」
  與 `devicechange` 的實際觸發時機,需要真的拔一條耳機;這一輪驗的是**判斷規則**
  (純函式)與接線的程式碼,不是 Windows 的行為。
- **沒有真的按過「刪除所有本機資料」**(它會刪掉這台機器上的真實資料並重啟)。
  驗到的是「刪除之後這個進程仍然可用」與「訊息說得出刪了什麼」。
- **沒有跑 Playwright 或那一組 Electron 稽核**(`audit:ui` / `audit:deep` / `audit:states`
  / `audit:edge` / `audit:effects` / `audit:journey` 需要 build + 真視窗)。這一輪改到 UI 的
  只有一行(Record 的模型錯誤文字),但**那一行沒有在任何真實畫面上被看過**。
- README 的測試數字改為 **1227/105**:檔案數是精確的(磁碟上就是 105 部),
  測試數是這次真的跑出來的數。**這兩個數字是這一輪的閘門自己抓到的**:
  `readmeCounts.test.ts` 在新增兩支測試檔之後直接紅在「檔案數與磁碟不符」,
  而 `eslint` 抓到 `Record.tsx` 一個不再使用的 `describeError` import ——
  兩者都是「文件/程式碼說的與實際發生的不一致」的同一種形狀。

---

## 建議的順序

1. ~~**P1-9 + P1-6**~~、~~**P2-10**~~、~~**P1-7**~~、~~**P0-2 的演練**~~、
   ~~**P1-4(訊息與事件)**~~、~~**P1-5**~~ **已完成**(見上三節)。剩下的依序:
2. **P1-4 的 OS 行為實測**(真的讓機器睡 / 真的拔耳機)。上面那一條**已經能說**,
   缺的是「Windows 到底發不發 `mute` / 會不會讓軌 `ended`」的量測 —— 那會決定要不要
   往前走到自動恢復。
3. **P1-8 資料庫與備份格式的升級規則**(P0-2 已經讓「新版讀舊資料」變成常態,
   而現在版本還停在 v1,是動手寫下規則的最好時機)。
4. **P0-1 / P0-3**(要花錢或要改打包流程,值得單獨一輪)。

---

## 第四輪(2026-10-08):程式碼層的深挖(只讀碼,沒改產品)

前三輪修的是「一條一條的缺陷」。這一輪換一個問法:**這個 repo 自己的標準,有沒有哪裡
沒有被套用到?** 答案是有,而且最貴的一條在錄音頁。

### 新增缺陷

#### P0-13 錄音中沒有中途快照 —— 崩潰/斷電/強制關機 = 整場會議消失

**[實測,讀碼]** 一場會議寫進 IndexedDB 的時機**只有兩個**,而且都是「結束」:

| 路徑 | 證據 |
|---|---|
| 使用者按「停止」 | `pages/Record.tsx:927` → `persistNow()` |
| App 正常退出前的沖刷 | `pages/Record.tsx:316-320` 的 `__aiTpFlushRecording`,由 `main/index.ts:181` 的 quitGuard 觸發 |
| (寫入器本身) | `lib/sessionPersist.ts:80` 的 `persist()` —— 而且刻意「只寫一次」 |

錄音中唯一的 `setInterval`(`Record.tsx:386`)只更新計時顯示,不落盤。也就是說:
**90 分鐘的逐字稿、標題、報告輸入,整場都只活在 renderer 的 React state 裡。**
程式崩潰、`taskkill`、斷電、Windows Update 自己重開機 —— 使用者拿到的是「一場好像
沒發生過的會議」,沒有任何檔案、沒有任何殘留、也沒有任何提示。

為什麼這是缺陷而不是「本來就這樣」:**這個 repo 對同一件事已經有兩套答案,只差在
媒體種類。**

- 錄影:分片落盤(`main/videoRecording.ts:132`)、退出沖刷、**開機時的殘檔救援**
  (`listOrphanRecordings` + `IPC.VideoRecordingResolveOrphans` 的保留/丟棄介面)。
- 逐字稿:只有「正常結束」那一刻。**沒有等價於殘檔救援的東西。**

而它正好撞上這個 repo 最貴的失敗模式(「靜默地什麼都沒留下」),以及一個已經寫在
`sessionPersist.ts` 檔頭的事實:兩條寫入路徑必須寫出同一份東西。

**做完的長相**:錄音中每 30 秒(或每 N 段)對**同一筆**做一次快照,停止時才定案;
下次啟動偵測到「未完成的場次」時,沿用錄影那套 keep/discard 介面。

三個必須一起想的邊界:

1. **不能用現在的 `db.sessions.add`。** 現在的「只寫一次」是靠 `persisted` 旗標,
   要變成可重複覆寫就得有一個穩定鍵(例如 renderer 生成的 `clientId`)+ `put`,
   否則每 30 秒會多一場幾乎一樣的會議 —— 那比少一筆更難解釋。
2. **快照不能與辨識搶資源。** 逐字稿在增長、Whisper 在推論,IndexedDB 寫入要避開
   辨識最忙的時刻(或至少讓它可被中斷)。
3. **「未完成」必須看得出來。** 沒有這個欄位,救援介面分不出「上次崩潰留下的」
   與「使用者故意留著的」。

#### P0-14 模型下載沒有重試、續傳、完整性檢查、代理設定(P0-3 的另一半)

**[實測]** `lib/audio/whisper.worker.ts:4` 的 `env.allowLocalModels = false`;
`whisperClient.load()` 失敗就是整輪失敗,沒有任何重試。使用者唯一的復原路徑是
「停止再開始」—— 而那是**從零重下**(base 145MB / small 500MB)。
磁碟空間那一半已在第三輪補上,網路那一半仍然是空的。

**[讀碼推論,未實測]** 我不確定 transformers.js 對「下載到一半斷線」是否留下可用的
部分檔;若沒有,那麼在慢速或不穩的連線上,500MB 的模型實務上**永遠裝不起來**
(每次重來都從零開始)。這一點要用一次真的斷線量測才能定案。

**為什麼值得單獨一輪**:重試要動 `load()` 的世代與 dispose 邏輯 —— 那是前三輪
修改次數最多、也最容易把「永遠卡住」裝回去的地方(見 `whisperClient.ts:150-200`)。

#### P1-15 備份與資料庫的版本守衛只有單向,而且沒有遷移接縫

**[實測]** `lib/backup.ts:145` 只擋「版本比我能讀的新」(`b.version > BACKUP_VERSION`),
**低版本一律照收**,沒有任何 `migrate(from → to)` 的分派點;`lib/db.ts:11` 仍然
只有 `version(1)`。

- 舊備份被新 App 讀取是**正常路徑**(P0-2 的自動更新讓「舊資料 + 新版程式」變成常態),
  而現在的程式碼對「欄位語意變了」是完全沉默的:資料進得去、看起來也對,只有某個
  欄位的意義已經不是當初那個。
- 反方向(新備份被舊 App 讀)有擋,所以這不是「兩邊都缺」,而是**一邊缺** ——
  而缺的那一邊正好是使用者手上那份檔案。

**做完的長相**:把「改 schema 一定要有 upgrade + 舊備份讀取路徑」寫成規則,並補一條
測試:匯入一份 v1 fixture,斷言資料還在(而不是斷言「匯入沒有丟錯」)。

#### P2-16 `state.settings` 的型別謊言

**[實測]** `main/state.ts:15`:

```
settings: null as unknown as AppSettings,
```

這是 main 端唯一的這種斷言。任何在 `initState()` 之前(或未來某次重排 `whenReady`
順序之後)讀 `state.settings` 的路徑,都不會在邊界上失敗,而是以
`Cannot read properties of null` 出現在某個渲染器畫面裡 —— 症狀與成因隔了兩層。
`initState()` 的呼叫順序現在是對的,但那個順序是**沒有型別在守的**。

#### P2-17 兩個不一致的通道(小,但都是「同一件事兩種寫法」)

1. **`ipc.ts:79` 的 `console.error`** 是 main 端唯一不經 `logMain` 的日誌。
   `updater.ts:26` 已經因為完全相同的理由修過(同檔註解寫得很清楚:同一個檔案、
   同一種格式、兩種寫法就是漂移)。打包版的 Windows 沒有 console ——
   熱鍵註冊失敗的細節會永遠查不到。
2. **`registerIpc()` 的 ~60 個 handler 只有約 10 個包了 try/catch**
   (`ipc.ts:78, 309, 320, 379, 422, 437, 453, 460, 471, 480, 503, 823`)。
   沒包的那些一旦拋出,renderer 收到的是 Electron 的英文
   「Error invoking remote method …」—— 而這個 repo 自己寫過那句話對使用者沒有用
   (`ipc.ts:310-312` 的註解)。**我沒有逐一證明哪幾個真的會拋**,所以這是一類風險,
   不是一條已確認的缺陷;要收斂它需要一份「哪些 handler 會接觸檔案/網路/原生視窗」
   的清單,而不是無條件全包(全包會把真正的 bug 也吞掉)。

### 優化機會(附證據;沒量到的會說沒量到)

#### O-1 逐字稿列表沒有虛擬化 —— 而且它會隨會議變長而變貴

**[實測]** `Record.tsx:1308` 對 `segments.map(...)` 全量渲染;`Record.tsx:1547`
（歷史場次的詳情）也一樣。全 repo 沒有 windowing 套件,也沒有用
`content-visibility`。90 分鐘會議 = 上千列,而每一段新逐字稿進來都會讓整串重繪
(成本與會議長度成正比)。

最小兩步:外層用 `content-visibility: auto`(零新依賴),或只渲染最近 N 列 +
「載入更早」。

**要量的**:1500 段的渲染時間與 frame 時間。**我沒有量**,所以這一條是
「值得量」而不是「已經慢」。

#### O-2 `ScriptProcessorNode` 已 deprecated,而且跑在主執行緒

**[實測]** `lib/audio/segmenter.ts:80` 用 `createScriptProcessor`(該檔註解自己說明
了為什麼選它:免 worklet 檔案)。代價有兩個:**audio callback 與 React 的重繪共用
同一個 thread**(O-1 讓這件事更貴),而且 API 已被標記 deprecated,未來某次
Electron/Chromium 升級可能直接移除 —— 那會讓擷取整個壞掉。

遷到 `AudioWorklet`(保留 ScriptProcessor 作為 fallback)是正解。
**我沒有量到掉 callback / 掉 frame。**

順手:`segmenter.stop()` 的 `void this.ctx?.close()`(`segmenter.ts:179`)沒有 await。

> **實測註記(避免下一輪重做這個實驗)**:我原本懷疑「反覆 start/stop 會撞到
> Chromium 的 AudioContext 數量上限(傳說中的 6 個)」。在真實 Chromium 上
> (與 Electron 同一引擎家族)連建 **12 個** AudioContext,**全部成功且
> `state === 'running'`**,沒有上限。所以那不是風險,不必為它改設計。

#### O-3 三支巨型檔案的拆分

`overlay/OverlayApp.tsx` 1862 行、`pages/SettingsPage.tsx` 1673 行、
`pages/Record.tsx` 1572 行。方向這個 repo 已經示範過:把邏輯抽成可測的純模組
(`sessionPersist.ts` / `diskSpace.ts` / `captureNotice.ts` 都是範例),
元件只留接線。

#### O-4 便宜但缺的測試(純函式,一支幾分鐘)

| 模組 | 為什麼值得 |
|---|---|
| `lib/audio/wav.ts` | PCM → WAV 標頭,是**餵給雲端 STT 的檔案格式**;標頭寫錯會以「供應商說格式不支援」回來,而我們會以為是網路問題 |
| `main/logging.ts` | 1MB × 3 的輪替邏輯(`logging.ts:34-54`),壞掉時症狀是「日誌不見了」,而那正是診斷的來源 |
| `main/packs.ts` | 壞檔跳過 / 三個根目錄的順序 |
| `lib/confirm.ts` / `lib/windowRole.ts` / `lib/tts.ts` | 都是小純函式,而 `confirm` 的單例佇列有「後來的請求要作廢前一個」的語意 |

**沒有任何測試檔 import 的模組**(這一輪掃出來的;`events` / `ipc` / `windows` /
`aiProvider` / `ipHost` 由 `observability.test.ts` / `hotkeys.test.ts` /
`settingsSetApply.test.ts` / `outboundFetchGuard.test.ts` / `outboundEndpoint.test.ts`
間接覆蓋 —— 用檔名比對會誤判這幾支,已修正):

- **main**:`index.ts`、`logging.ts`、`packs.ts`、`updater.ts`、`diagnostics.ts`、
  `state.ts`、`ollama.ts`
- **renderer**:`lib/audio/wav.ts`、`lib/audio/whisper.worker.ts`、
  `lib/captureHealth.ts`、`lib/confirm.ts`、`lib/demoScript.ts`、
  `lib/faceLandmarker.ts`、`lib/tts.ts`、`lib/auditBridge.ts`、`lib/windowRole.ts`、
  `lib/db.ts`

其中 `captureHealth.ts` 與 `whisper.worker.ts` 是**兩個最難用單元測試擋、又最需要
真實環境**的模組(hook 全域 API / 跑在 worker 裡),它們的證據來自第三輪的 e2e 與
稽核,而不是單元測試。

### 這一輪確認**沒有**問題的(省下一次重查)

- **有界集合**:`events.ts` 的 `errorCounts` 以 **error code** 為鍵(值域就是那份
  清單)、`lastSeen` 以 `name|code` 為鍵、`recent` 硬性 200 筆
  (`events.ts:33,67,70,137`)—— 讀過,不是推論。
- **CI 閘門是完整的**:`.github/workflows/ci.yml` 有 typecheck / lint /
  lint baseline / unit / build / **封鎖 e2e** / 顧問 e2e(永遠上傳 artifact)/
  六支稽核,而且 `e2eManifest.test.ts` 會擋住「新增 spec 卻沒登記」。release workflow
  刻意精簡(註解說明了理由),不是遺漏。
- **`before-quit` / `will-quit` 的收尾**:`flushSettingsSave()`、`globalShortcut.unregisterAll()`、
  錄音中先存檔再退出(`index.ts:151-210`)—— 與第三輪的說明一致。
- **`requestSingleInstanceLock`** 有(`index.ts:69`),`second-instance` 會把主視窗叫回來 ——
  所以「開兩次 = 兩份資料在搶同一批檔案」不成立。

### 我這一輪**沒有**驗證的

1. **沒有跑任何測試或稽核**(`npm test` / e2e / 六支稽核都沒跑)。這一輪只讀碼 +
   一支瀏覽器實測(AudioContext 上限)。所以上面每一條都是靜態證據。
2. **P0-13 的實際後果沒量**:我沒有真的在錄音中把 main 打掉再看 IndexedDB。
   靜態證據是「沒有任何一條路徑會在錄音中寫入」,而那條路徑的清單我是逐個讀完的。
3. **P0-14 的「部分檔能不能續用」沒量**(需要真的斷線)。
4. **O-1 的渲染成本沒量**(需要 1500 段的真實頁面)。
5. **P2-17 的第 2 點沒有逐一驗證哪幾個 handler 會拋**。
6. 仍然沒有 90 分鐘的 soak test(記憶體/CPU/發熱曲線),這一條從第一輪就掛著。

---

## 第四輪之二(2026-10-08):P0-13 修好了

上面那一節的 P0-13 原始盤點**一字未改** —— 它記錄的是當時為什麼要修。這一節記的是做完的
形狀、量到的證據,以及**沒有**量到的部分。

### 做完的形狀

| 檔案 | 內容 |
|---|---|
| `renderer/src/lib/sessionPersist.ts` | `snapshot()`(每 30 秒,`SNAPSHOT_INTERVAL_MS`)與 `persist()`(定案)共用同一個寫入器、**同一列**,而且**排隊執行**;`reset()` 推一個世代序號 |
| `shared/types.ts` | `MeetingSession.unfinished?` —— 定案時**移除**這個欄位,不是設成 `false` |
| `renderer/src/pages/Record.tsx` | 錄音中的 30 秒排程(沒有新逐字稿就不寫、停止中不寫)、歷史列的「未正常結束」標記、一行純文字說明 |
| `e2e/unfinished-session.spec.ts` | 真的殺掉整棵進程樹 → 同一個 userData 重開 → 逐字稿還在、標記還在、提示看得到、展開後收掉 |

三個刻意的界線:

1. **同一列,不是每次一筆。** 崩潰救援與正常停止共用同一個槽位;不這樣做的話,一場崩潰過的
   會議會留下兩筆 —— 而「我明明只開了一次會」比少一筆更難向使用者解釋。
2. **排隊 + 世代。** 三條路徑(按停止 / 退出沖刷 / 排程快照)會真的撞在一起;順序反轉的症狀
   (磁碟上的逐字稿比畫面上少)只在崩潰或關機之後才看得到,幾乎不可能被回報。
3. **用純文字揭露,不用按鈕。** 標記在**展開那一場**時收掉。多一顆「知道了」= 多一個要稽核、
   要測試、要說明的控制項,而它想解決的問題已經被「展開」這個既有動作取代 ——
   所以這一次的 UI 新增是**零個控制項**。

### 量到的

- `npm test`:**1235 通過 / 105 檔,0 失敗**(修之前 1227/105)。
- 新增 8 條單元測試:同一列、定案後不再寫、快照與定案的順序、世代、幽靈會議、報告仍在。
- `npx playwright test e2e/unfinished-session.spec.ts`:**通過**。它量的是**接線**:
  錄音中真的等到排程自己寫出第一筆(**不是呼叫任何測試掛鉤**)、真的把整棵進程樹殺掉
  (**不是 `app.close()`** —— 那會走正常退出流程,而這一條要驗的正是沒有那個流程時資料還在不在)、
  真的用同一個 userData 再開一次,然後逐項斷言「逐字稿還在」「標記還在」「畫面上有說明」
  「展開後標記被收掉」。
- **負向驗證**(每一項都先備份、改完跑、復原後 `md5sum` 比對逐字相同):
  - 拿掉世代檢查 → 紅 1 條。**這一條原本不是紅的**:第一版測試只斷言「最後有幾列、最後那列
    有幾段」,而過期的那一筆先寫了一列、新的一筆再把同一列覆寫回去 —— 看起來完全正常。
    改成斷言「過期的那一次寫入回傳 `null`(= 一個位元組都沒寫)」才守得住。
    **這一條是負向驗證抓到的,不是讀碼讀出來的。**
  - 拿掉「定案之後不再寫」守衛 → 紅 2 條。
  - 快照改成每次 `add` → 紅 4 條。
  - 拿掉 Record 端的 30 秒排程 → **單元測試仍然 19/19 全綠**(接線對單元測試是盲的),
    而 `e2e/unfinished-session.spec.ts` 紅在「快照必須自己出現」那一條。
- 順手量到的一件事:`ChildProcess.kill()` 只殺 Electron 的主進程,**renderer / GPU 子進程
  會活下來並繼續抓著 userData 裡的檔案**(實測:隔離根清不掉,EBUSY 在
  `declarative_performance_observer.db`,連 10 次重試都一樣)。改成 `taskkill /F /T` 之後
  才乾淨 —— 對「使用者按結束工作」這個情境也更正確。

### 沒有量到的(誠實記下)

1. **真實世界的 30 秒損失沒有量**:我沒有在真的 90 分鐘會議上拔電源/斷電。快照間隔是設計值,
   「崩潰時最多少 30 秒」是那個設計的推論(不是觀察值)。
2. **六支稽核沒有跑。** 這一輪的 UI 新增是零個控制項(一行 `role="status"` 的文字 + 一段
   列內文字),而那個提示只在「有未完成場次」時渲染 —— 稽核的種子不會製造未完成場次,
   所以它**也不會被稽核量到**(也量不到)。它的證據來自上面那條 e2e,不是稽核。
3. **IndexedDB 的寫入成本沒有量**:90 分鐘的會議會寫約 180 次快照 × 逐字稿全長
   (粗估數十 MB 的總寫入量),而它與 Whisper 推論同時發生。沒有量到掉格或推論變慢。
4. **快照與辨識搶資源**只在設計上避開(30 秒一次、沒有新段落就不寫),不是量出來的。
5. 這一節之後仍然開著的是 **P0-14(模型下載沒有重試/續傳)** 與 **O-1 / O-2**
   (逐字稿列表全量渲染、`ScriptProcessorNode` 跑在主執行緒)——見上一節。
