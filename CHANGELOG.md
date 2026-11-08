# 更新日誌

本專案所有重要變更皆記錄於此。

格式參考 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，
版本遵循 [語意化版本](https://semver.org/lang/zh-TW/)。

## [Unreleased]

### 第八輪:完成度複查修復(2026-11-08)

- SRT 取消/關閉後不再跳紅色「轉出失敗」(dispose 的 reject 靜默為 info)
- 「回到開頭」補跟讀守衛(第六個入口)
- 快速上手第三步即時收勾
- README 補逐字稿(SRT)與 Markdown 匯出功能說明
- 匯入預覽對話框補 data-modal-backdrop(1 行清掉 ~80 筆 text-covered 稽核問題)
- 5 處 small-tap-target 加大命中區(匯入 ✕ / toast 關閉 / 校準語言鈕 / 取消下載 / 底欄設定連結)

## [0.3.0-beta.2] - 2026-11-08

> 七輪深度審查與打磨:代碼審查修復、產品功能(逐字稿匯出/定時捲動/字間距)、
> 使用者體驗八項、e2e 穩健化。詳細清單見下方七段。

### 第七輪:定時捲動單一真相 + 播放守衛 + 匯出流程打磨(2026-11-08)

**定時捲動的一致性(完成度複查發現的縫)**
- 浮層「更多」選單與設定頁收斂為**單一真相**:選單直接讀寫 `overlay.timedScrollMin`(舊版換算成 paceCpm 存 useState — 與設定頁互相覆蓋、重開浮層即忘)。
- 定時捲動開啟時,工具列的 ± 改調**目標時長**(讀數顯示「N 分鐘」)、全域熱鍵 Alt+↑/↓ 同步;不再出現「讀數一直變、速度紋風不動」的無效控制項。
- 主視窗的「約 N 分鐘」估時與底欄「每分鐘 X 字滾動」在定時模式下如實顯示(估時 = 目標本身;promptPace 新增 timedScrollMin 輸入)。
- 新設定欄位補夾限:settings.json 手改 letterSpacing 負數(正文疊字)/timedScrollMin 帶外值,套用端夾到 0–0.2 / 0–30。

**匯出流程打磨**
- 存檔對話框「取消」不再跳紅色錯誤(main 端契約永遠帶 `error:'canceled'`,原「不打擾」分支是死碼)— Markdown 與 SRT 兩處都靜默。
- SRT 轉錄**可取消**:進度旁補「取消」鈕;關閉 modal/切頁/關窗會中止轉錄並釋放 worker 與模型(數百 MB 不再被沒人看的轉錄扣住);`dispose()` 補 reject `pendingStamps`(否則取消 = 卡死)。
- 「辨識中…畫面可以切走」的錯誤承諾改為與實際行為一致(切頁 = 中止)。

**播放守衛**
- 跟讀進行中按「播放」(工具列/藥丸/貼鏡/空白鍵/Alt+K 五個入口):先停跟讀 + 告知,不再讓定時引擎與 STT 對位拉扯(與貼鏡路徑同一標準;自動播放本來就有守衛,手動播放漏了)。

**其他**
- 校準的下載告知大小改為隨所選模型動態(tiny 75MB 不再被告知 145MB)。

### 第六輪:逐字稿(SRT)匯出 + 每稿 Markdown 匯出(2026-11-08)

**逐字稿匯出(旗艦功能:直打訂閱制轉錄服務)**
- 錄影預覽新增「轉出逐字稿(SRT)」:影片(app://rec)→ AudioContext 抽音訊(16kHz 單聲道)→ 本機 Whisper **帶分段時間戳**轉錄 → SRT 匯出。影片與文字都不離開這台電腦,離線可用。
- worker 的 transcribe 訊息支援 `timestamps: true`(transformers.js `return_timestamps`);client 新增 `transcribeStamped()` — 與跟讀走同一條序列化 chain(worker 端佇列擋重入)、同一套看門狗(逾時依音訊時長給,CPU 回退才有餘裕)、`pendingStamps` 與文字 pending 分流。
- SRT 產生器(`lib/export/srt.ts`):時間碼、cue 編號、null-end 兜底、與下一條重疊收口、空段過濾 — 與匯入解析(subtitles.ts)互為表裡。
- 上限如實:影片 > 2 小時明確拒絕;轉錄中顯示進度與狀態(模型下載百分比、辨識中);失敗走 describeError。
- 測試:client 路由(旗標/分流/逾時放行)×2、SRT 產生器 ×4;effect-inventory 登記(headless 不下載模型,豁免附理由)。

**每稿 Markdown 匯出**
- 講稿編輯器新增「匯出」:內文含章節標記(#),存成 .md 即可攜講稿檔 — 「兩台電腦?丟進你自己的 OneDrive 就同步,我們永遠不建帳號」的樸素第一步(產品報告 F-7)。

**文檔**
- CAPTURE_COMPATIBILITY 已涵蓋 OBS(顯示器/視窗擷取同路徑、遊戲擷取不適用)— 確認後未重複追加。

### 第五輪:使用者體驗八項摩擦修復 + 排版(字間距)+ 定時捲動(2026-11-08)

**排版/閱讀體驗**
- 新增「字間距」滑桿(0–0.2em,設定 → 提詞浮層 → 版面):中文提詞的疏排需求,行距管「行與行」、這個管「字與字」。以 CSS 變數(`--tp-letter-spacing`)作用在正文 `.tp-text`,工具列與徽章不受影響;letter-spacing 改變 scrollHeight 後引擎的 ResizeObserver 會自動重量測。
- 新增「定時捲動(目標時長)」:輸入目標分鐘,連續捲動速度以「可捲動距離 ÷ 時長」反推(蓋過字/分與語速倍率;距離不含尾端 spacer,十分鐘報告就是十分鐘)。中途改稿自動重算;未量測(藥丸/貼鏡)或 0 時退回一般速度。剩餘時間與進度條沿用同一速度來源,自動一致。

**使用者體驗(旅程摩擦審計的八項)**
- 校準完成不再被丟到設定頁頁首:改回總覽,並以帶數值的 toast 收尾。
- 145MB 模型下載:按下「開始朗讀」**前**說清楚大小/一次性/離線與退出條;下載中補誠實的「取消下載」(停在原步、下次從頭 — 如實標注)。
- 「分享前模擬測試」入口:自檢卡的擷取隱形指引改為指向內建測試;錄影按鈕 title 補入口。
- 「重設一次性提示」回來了(設定 → 疑難排解):錄影倒數/浮層入口提示的「不再顯示」可一次還原。
- 自檢卡補披露:檢查會短暫開啟麥克風與攝影機(只探測不錄音)。
- 校準自我介紹對齊實際步驟數;講稿頁底欄「於『設定』頁調整」變成可點;快速上手第二步補「語速可跳過」。
- 兩個新滑桿已登記 effect-inventory(audit:effects 可探針)。

### 第四輪:新鏡位深查(shared/音訊/視覺層)與稽核歸因(2026-11-08)

**診斷與觀測(子代理深查發現)**
- **日誌輪替從未「保留 3 檔」**:原實作只位移 main.1/.2,最後把**當前 main.log 直接刪掉**而不是讓位成 main.1 —— main.1 槽永遠空、每次輪替剛好毀掉最新 1MB(崩潰當下的現場),還會造出 KEEP 之外的第 4 檔。重寫為純 rename 級聯(Windows 上不可先 unlink 同名再 rename —— 同 tick 刪+建會留下開不進去的檔),並補 PRODUCTIZATION_GAPS O-4 點名的輪替單元測試(三輪契約)。
- `LogEvent` 的 **fields 通道補形狀驗證**:巢狀物件會整棵跳過 redact(它只看頂層鍵名)原樣落進公開日誌;現在非純量值丟棄、鍵數 ≤16、鍵長 ≤64、字串值截斷(與 metrics 同形)。
- `redactMessageSecrets` 的鍵名**後綴變體**漏遮(apiKey2/key_v2/token2):`\b` 在 key 後接數字不成立;名稱群組允許保守後綴並補裸 `auth`。
- `endpointHost` 對非法 URL 原樣回傳前 40 字:誤貼進 Base URL 欄的金鑰前綴會進公開診斷報告;fallback 先過形狀遮蔽(寧可過度遮蔽)。
- `LogFromRenderer` 是 main.log 唯一不過遮蔽的自由文字通道 — 補上同一待遇。
- 「鎖定凝視錨點」的 IPC 失敗無人接:main 端改 `saveSettingsThrottled`(磁碟滿不再變成 renderer unhandledRejection + 無聲失敗),renderer 補提示「鎖定失敗:無法寫入設定」。

**視覺/浮層**
- **鏡像模式的反字**:章節徽章與藥丸的標題/關鍵詞/穿透標籤不在鏡像 transform 裡,反射罩下全是反字(UX_FINDINGS 之六的同族復發)— 接上同一個翻轉(徽章 root、藥丸文字 span;數字計時器刻意不翻)。
- **底部帶互斥**:章節徽章與穿透條/說明列/跟讀條共用同一條帶會疊印兩行都讀不了(穿透條還是單向門唯一出口)— bar 在場時收徽章。
- 「更多」選單只防寬不防高:極短視窗(≤44px)的 `max-height` 為負 → 宣告失效 → 整片被 overflow-hidden 裁成 0-4px 縫;補 `max(160px, …)` 下限。
- Toast 堆疊縮放從未被畫出來:`toast-in` 的 `fill: both` 結束影格蓋過 inline transform — 改傳關鍵影格已在讀的 `--toast-scale` 變數。
- 藥丸/貼鏡 6 處 `truncate` 補 title(自家 truncated-no-label 規則);清掉已刪除的 useGlassRefraction 殘留註解與 `{null}` 殘骸。

**錄影前自檢(precheck)**
- 「講稿已載入」改以**最近使用的講稿(db)**為準:原實作量「浮層最後收到的 payload」— 首次使用(還沒開過浮層)必誤報 fail、之後用舊值誤報 pass。
- 「跟讀模型」如實化:跟讀管線**一律**載本機 Whisper(沒有 engine 分支),原雲端分支說「不需要本機模型」是假話;並補雲端端點完整性檢查(未填齊 → warn,與 Calibration 的 fail-fast 同判準)。
- 模型快取判定「有一個 .onnx 就算已下載」→ 至少兩個( encoder+decoder):下載中斷後的殘缺快取不再誤報 pass。
- MediaRecorder 補 `onerror`:mid-stream 錯誤接進既有「錄影可能不完整」分支與孤兒救援,不再靜默存檔。

**稽核歸因(不屬本分支的紅燈)**
- `audit:states/effects/deep` 的紅燈根因是 10-20 全形文案轉換後 **effect-inventory 未同步**(登記半形「瞳距(IPD)」、實際 UI 全形「瞳距(IPD)」,問題文本可直接對照)+ 校準流程的登記過期 — CI 不跑 work 分支所以一直沒被發現。修復需要一次 inventory 與全形文案的對齊,屬擁有者的獨立任務。
- `audit:journey` 的兩筆 state-unreached:一筆是本分支新加的相鄰截圖比對在**觀察步驟**(01→02 之間沒有操作)的誤報 — 已加 `compare:false` opt-out;另一筆(05 匯入後)如實反映 work 分支既有的「編輯器沒開」間歇 flake(與乾淨分支 e2e 的三條失敗同族)。

### 第三輪:獨立複查、e2e 睡眠分級與訊號化、幽靈依賴(2026-11-08)

**獨立複查(前兩輪修復)**
- 7 個高風險點(引擎 maxScroll 消費者、whisper 佇列/世代契約、藥丸 bullet 寬度預算、exitLens 的 pickExpanded null 語意、closeGuard 主視窗限定、events 驗證與內部呼叫一致性、e2e locator 語意翻轉)全部複查無回歸;發現並修掉 4 個 P3:
  - 行距滑桿合併時 min 從 1.1 無聲收窄到 1.2 — 還原 1.1(既有使用者存過 1.1,thumb 會與實際值各說各話)。
  - 信任面板「存放在 Windows 加密儲存區」硬編平台 — 依平台換詞(mac 是 Keychain)。
  - 兩處過期註解(useTeleprompterEngine 的 40px、overlayShapes 的「只渲染兩顆」)。
- fuses 已用 `@electron/fuses` 唯讀 API 對**打包產物**驗證:RunAsNode/NodeOptions/NodeCliInspect 全 DISABLE、OnlyLoadAppFromAsar ENABLE,與設定一致。`smoke:installer` 因開發機已安裝正式版(會被覆蓋/解除安裝)刻意未跑。

**e2e 穩健性(127 處 waitForTimeout 全面盤點後的行動)**
- 分級結果:15 負載型(保留:錄音取樣、刻意停在 debounce 窗口內的競態、事件去重窗)、88 可轉換、20 結構型(需要產品先提供可觀測訊號,清單已交付)。
- 本輪轉換 24 處(B 級前五組):視窗尺寸輪詢族 10 處(死等 1.2-1.8s → `expect.poll`)、`count()`-after-wait 靜默分支 4 處(與已清掃的 no-op click 同族的假綠殘餘 → `toHaveCount(1, timeout)`)、錄影分片落地 3 處(磁碟慢時訊息失真最難診斷的一類 → poll 分片位元組)、settings IPC 讀值族 5 處、error-boundary 2 處。
- 20 處「負向時間窗/無訊號收斂」刻意保留 —— 標準 matcher 無法表達「整個窗口都不出現」,要靠產品先提供訊號(morph 收斂寫 `data-morph-settled`、落盤事件、量測版本號),已寫成給擁有者的清單。

**其他**
- `sharp`/`playwright`/`playwright-core` 從傳遞依賴晉升為**明確 devDependencies**(封鎖稽核與 corner-scan 直接 import 它們;依賴樹一變動就會在全新 clone 上 import 失敗,而本機永遠不會發現)。版本釘在 lockfile 現值,零實際升級。
- ImportPreviewDialog 補 Esc=取消、`aria-modal`、開啟時焦點進對話框(與 ConfirmDialog 同一待遇;鍵盤使用者不再只有 Tab 一條路,背景編輯器也不再能亂入)。**Esc 的優先序有條件**:確認對話框疊在本對話框之上,而 useEscape 的優先序是註冊時間序 —— 預覽先掛載會搶走 Esc(首次全套 e2e 抓到:匯入覆蓋測試的 Esc 取消失效),所以訂閱 `useConfirm`,確認對話框開啟期間讓位。
- 講稿頁的搜尋過濾與「約 N 分鐘」估時 memo 化:每按鍵/錄影中每秒的重渲染不再對**每份**講稿全文做 toLowerCase+掃描、不再對 1M 字稿逐字掃描(1,000,000 字上限的三份 O(n) 收斂成依賴驅動)。
- subpixelScroll 最熱路徑(60fps):`willChange` 與 `dataset.subpixelOffset` 加「值沒變就不寫」守衛(同值 setProperty 也要過樣式解析、setAttribute 會排 mutation record)。
- PrecheckCard「一鍵修復」的 IPC 失敗補 toast(原為無人看的 unhandledRejection);DebugPanel 兩顆開關補 catch。
- **刻意不做**:rebuildIndex 僅在跟讀中執行 — startFollow 不會補建索引,閒置時跳過會讓對位用舊稿,正確性陷阱;正解是把 buildScriptModel + normalizeForMatch 移 Web Worker(純函數、無 DOM),留給下一輪。

### 第二輪:斷句/分塊品質、藥丸控制項、建置縱深、e2e flake 根因(2026-11-07)

**提詞文字處理**
- 逐詞高亮:講稿裡任何一個**日期斜線**(2026/11/07、24/7)曾讓全稿從「換行分塊」改成「斜線分塊」——日期/比分納入 protectTokens(網址/金額同待遇),分塊語意不再被一個日期改制。
- 逐句短語:頓號「、」補進斷短語標點表(繁中列舉「蘋果、香蕉、芭樂」不再被 maxWords 硬切在詞中間)。
- 斷句:半形 `!` `?` 後接 **emoji 或全形開引號**也斷句(舊條件只認漢字,「太好了!🎉我們開始」整段併成一句);黏著小寫英數/`=` 的形狀(3!5、a!=b)不誤切。
- HTML 匯入:未閉合的 `<script>`/`<style>` 按瀏覽器語意截到檔尾,JS/CSS 原文不再以「內容」進講稿。字幕匯入:ASS/SSA 覆寫區塊(`{\pos(...)}`、`{\i1}`)整塊剝除,不只 `{\an8}`。

**浮層互動**
- 藥丸 + 重點要點模式:播放鈕改為前後翻頁(修前按播放只會跑完 3-2-1 倒數然後靜默無事,engine 對 bullet 不播放)。
- 從「更多」選單進貼鏡時補一句「已為你停止跟讀」(工具列路徑本來就說,選單路徑靜默關麥克風)。
- 退出貼鏡回藥丸不再把展開尺寸定案成 720×260:「啟動即貼鏡 → 退藥丸 → 展開」會展開成**使用者設定**的尺寸。
- 視窗標題/匣圖示的 label 驗字串(壞形狀不再讓指示靜默失效);EDID 查詢快取加 30 秒 TTL(換螢幕後重跑校準不再拿到舊螢幕的實體尺寸)。
- 設定頁:章節指示器的 IntersectionObserver 只在 settings 從無到有時建立;「螢幕擷取隱形」「滑鼠穿透」開關失敗會 toast(不再靜默);金鑰讀取守衛修正(`settings !== undefined` 是永真的死碼,store 初始是 `null`)。
- 講稿頁:錄影預覽 Blob URL 的卸載回收改讀 ref(修前 cleanup 讀到首 render 的 null,永遠 no-op);「不再顯示倒數」的註解不再許諾已不存在的回頭路。
- 四個頁面 + OverlayDiscoveryHint 改欄位選擇器訂閱(浮層每開/關不再重渲染整頁,Scripts 與 SettingsPage 最有感)。

**建置縱深**
- electron-builder 補 `electronFuses`:關掉 `runAsNode` / `NODE_OPTIONS` / `--inspect`(任何能在使用者機器上設這些變數再起這顆 exe 的程式,原本等於拿到純 Node runtime 繞過整個 app 層)+ `onlyLoadAppFromAsar`;mac 未簽章需 `resetAdHocDarwinSignature` 才不會拒啟動。`enableEmbeddedAsarIntegrityValidation` 刻意未開(mac 的保護掛在 code signature 上,簽章設了再開)。fuses 只寫入打包產物,dev/e2e 不受影響。
- renderer CSP `connect-src` 移除 `data:`:自初始模板帶入、全 repo 無消費者(transformers.js 的 wasm glue 走 https→blob:,模型走 https);`rendererCsp.test.ts` 白名單同步。
- `revealPath` 經查**維持不限域**:呼叫端支援「使用者另存到任意位置」的錄影檔(預覽對這種檔案明確降級),限縮到錄影根會破壞「開啟所在資料夾」。

**e2e / 工具鏈**
- 18 支 blocking spec、20 處 `querySelector…find → ?.click()` 靜默 no-op 點擊改為 `locator().click()`(自動等待、失敗指著正確的地方)—— 這是 repo 自己記載的「全量跑紅單跑綠」flake 根因;settings-persistence 的 `gotoSettings` 為首。
- `release-gate` / `run-e2e` / `audit-ui` 的收尾輸出改 `process.exitCode`(stdout 接管線時 `process.exit` 會截斷紅燈清單);`reap-e2e-tmp` 拒絕 `--older-than-min < 1`(低於 1 分鐘的門檻等於把正在跑的實例也算候選)。
- 音訊 fixture 與相關註解如實標注:practice-generation.spec.ts 已刪、voice-2seg.wav 目前無消費者(保留給未來 VAD 測試,確認不要時連 CI 步驟一起刪)。
- `api.ts` 的「key 不留在 renderer」註解改為如實描述(keysGet 明文往返、浮層同 bridge),並寫下收緊路徑。

### 全代碼審查修復:錯誤路徑的預設方向、跨視窗狀態、引擎捲動幾何(2026-11-07)

**main(使用者可感的資料損失路徑)**
- `OverlaySetClickThrough` / `OverlaySetCaptureProtection` / `OverlaySetSize` / `OverlaySetSizeLive`:補上 IPC 邊界形狀驗證。修前 renderer 送出 NaN 尺寸會以 `null` 落進 settings.json,下次啟動驗證拒整份檔 → **全部設定回退預設**(熱鍵、校準、位置)。
- `VideoRecordingResolveOrphans`:驗證失敗的預設方向由 `discard` 翻成 `keep` —— 修前任何非精確 `'keep'` 的輸入都會 unlink 掉所有當機/斷電救回的錄影。
- `moveOverlayToDisplay` / `releaseClickThrough`:事件路徑的同步落盤改走 `saveSettingsThrottled`(磁碟滿時同步 throw = uncaughtException = 提詞中整個 App 退出;與 `'moved'` handler 同一個教訓)。退出不變量由 will-quit 的 `flushSettingsSave` 維持。
- `events.ts`(LogEvent):renderer 送來的 `name`/`code` 驗形狀(不符整筆丟棄),`errorCounts`/`lastSeen` 加鍵數上限、metrics 加鍵長/筆數上限 —— 修前被 XSS 的 renderer 可用獨特 code 灌爆 main 記憶體。
- `broadcastSettings` / `notifyOverlayVisibility` / updater 廣播補 `isDestroyed()`;錄影分片背壓等待補聽 `close`(abort 與在途 chunk 交錯時不再永久卡死)。
- `AI_TP_E2E_NO_GLOBAL_HOTKEYS` / 假裝置開關只在未打包版生效(安裝版殼上殘留變數不再讓熱鍵靜默失效/錄出假內容;`AI_TP_E2E_DISPLAY` 刻意不受閘,理由見 `e2eTestDisplay`)。

**renderer**
- 提詞引擎 `maxScroll()` 拿掉 +40px 尾部緩衝:修前每份稿的最後約 4 秒在捲 DOM 表達不了的位置,暫停/播畢清 transform 的瞬間內容整塊回跳 40px。留白由 ScrollSurface 既有 40vh spacer 承擔。
- 藥丸 + 連續捲動的「下一個關鍵詞」由進度換算(修前永遠凍結在稿首)。
- `installCloseGuard` 的 blocker 清除只限主視窗:修前浮層 renderer 重載/重建會清掉**主視窗**錄影中的關窗守衛。
- 啟動時申請 `navigator.storage.persist()`(講稿只存 IndexedDB,未 persist 的 origin 在磁碟壓力下可被靜默撤除)。
- PDF 匯入的 1,000,000 字上限改為逐頁即時檢查(修前單頁可先無界累加)。
- 設定頁重複的兩顆「行距」滑桿合一(保留 display-layout 版,吸附 + 即時預覽);章節指示器的 IntersectionObserver 只在 settings 從無到有時建立(修前每次滑桿 onChange 都拆掉重建 + 全頁幾何掃描);錄影啟動後 `lastUsedAt` 寫入失敗不再拆掉整場錄影並誤報「無法啟動」。
- PPTX 匯入改按 `presentation.xml` 的 `sldIdLst` 決定投影片順序、備忘稿由每張 slide 自己的 rels 配對:修前**中間插過頁的簡報整份靜默錯序**(檔名序 ≠ 展示序);缺檔/畸形時退回舊的檔名序。
- Whisper worker 加訊息序列化閘:修前辨識逾時 reject 後下一段會與未結束的前一段**並行呼叫同一 pipeline**(自壞「不可重入」不變量);同時收口「連續切模型並行下載多份 pipeline」。

**工具鏈 / CI**
- release-gate 的 flake 重跑:Windows 下以 cmd 引號包參數 —— 修前含空格/`|` 的中文測試標題穿透 `shell:true`,**flake/回歸分流在 Windows 從未生效**(已實測:quote 前必壞、quote 後 argv 完整)。
- 本地閘門 STEPS 補上 CI 會擋的 `scan:secrets` 與 `notices:check`;`audit:window` 的排除理由寫進檔內。
- `audit:journey` 補防靜默:導航失敗/截圖失敗記 unreached(不再是「在同一頁量完全部且全綠」),相鄰狀態截圖相同時記 unreached(與 audit-ui/audit-deep 同一課)。
- `release.yml` 的 draft-release 下載 artifact 加 `pattern: installers-*`(修前會把品質證據目錄一起試著上傳到 Release);`build.yml` 補最低權限;`ci.yml`/`build.yml` 的 push 觸發補 `work` 分支。

### 改名:AI 提詞機 → 真詞 ScriptZen(2026-10-19)
- 顯示名稱「真詞 ScriptZen」(視窗標題、系統匣、捷徑);productName/執行檔/安裝檔為 `ScriptZen`(`ScriptZen-Setup-*.exe`、`ScriptZen-Portable-*.exe`)。
- **資料不搬家**:userData 仍是 `%APPDATA%\ai-teleprompter`(main 顯式釘住),講稿、設定、金鑰、日誌原地沿用;IndexedDB 名稱、備份格式 `ai-teleprompter-backup` 不變,舊備份可還原。
- **appId 不變**(`tw.fu93.ai-teleprompter`):安裝新版視為同一個 App 的升級,不會新舊並存。
- 新錄影存到「影片/ScriptZen」;改名前的「影片/AI 提詞機」仍在預覽白名單,舊錄影可播放(不搬檔)。
- 下方舊條目保留原名(歷史紀錄)。

### 顯示模式
- 閱讀線(連續捲動,位置/粗細可調)、欄寬(每行字數)與每行字數提示、行距滑桿、浮層播放倒數(與錄影前 3-2-1 去重)、定時捲動(估計值)。
- 修:逐句短語/逐詞高亮把章節標記「#」原樣顯示;播放倒數數字加實心暗底圓。

## [0.3.0-beta.1] - 2026-10-18

> Beta。macOS 版(含「進階擷取排除(私有 API)」Beta 功能)**尚未在實體 Mac 驗證**;倉庫為私有,不公開發佈,安裝檔來自私有 draft Release / CI artifacts。

### 280×40 的工具列把讀數整條推出可見區(2026-10-17)

**上一則的尾巴**:那一輪量到「在最小展開尺寸 280×40,讀數盒在 x≈502–558,祖先
`overflow-x: hidden` —— 280 寬時讀數整個看不到」,並寫下它沒有被任何檢查抓到。
這一輪把它修掉,而第一步是先確定那個尺寸**使用者是不是真的到得了**。

**可達性(先問對問題再決定要不要排版):**

- `BrowserWindow.isResizable()` 在浮層上回 `true`,而最小尺寸就是 280×40。
- 滑鼠停在邊框上時 Windows 回 `WM_NCHITTEST` = `10..17`(HTLEFT / HTRIGHT / HTTOP /
  HTBOTTOM / 四個角)—— 四邊四角都是可拖曳的調整大小邊框。
- ⚠️ 本檔上一版寫的「`thickFrame:false` 拿掉了 WS_THICKFRAME,所以拖不動」是**錯的**:
  frameless 視窗的縮放是 Chromium 自己的 hit-test,不看那個位元。Electron 39 曾把
  transparent 視窗的縮放弄壞(electron#48554),40 起由 #49428 修回;本專案跑 44。
- 所以 280×40 不是稽核橋才走得到的角落 —— 使用者把右下角往左上拖就停在那裡。

**修法:工具列依寬度分三級(不是水平捲動)。**

| 級別 | 寬度 | 內容 |
| --- | --- | --- |
| `full` | ≥720 | 現狀(含模式切換 / 字級 / 鏡像 / 貼鏡 / 擷取 / 穿透 / 置中 / 主視窗) |
| `compact` | 400–719 | 已播/剩餘時間 + 跟讀 + 播放/暫停 + 語速讀數與 ± |
| `bar` | <400 | 狀態點 + 跟讀 + 播放/暫停 + 語速讀數與 ± + **收成藥丸 + 關閉** |

收合與關閉在每一級都留著 —— 一個會把控制項藏起來的版面必須自己留出口。

**實測(真實 Electron DOM,200% DPI,同一支探針前後各一次):**

- 280×40 修前:捲動壳 `clientWidth = 0`(整條工具列 876px,全在 `overflow` 之外),
  讀數盒 x=502..558(視窗只有 280 寬),可見按鈕 0 顆。
- 280×40 修後:壳 `clientWidth = 236` 且 `scrollWidth == clientWidth`(不需要捲動),
  讀數盒 x=124..180 —— **在可見區內**,6/6 按鈕都在可見區內。
- 420×90 / 560×130(compact):讀數 x=264..320 / x=404..460,都在可見區內、不需要捲動。
- 720×260(full):與修前逐項相同(19 顆按鈕、13 顆在可見區內,其餘照舊可水平捲動)。
- 告警行為與單位在最小的那一級也還在:280×40 + 380 字/分 → 讀數文字 `380字/分`、
  顏色 `rgb(224, 164, 78)`(warn-300)、且在可見區內(截圖像素裡有 140 個琥珀點)。

**為什麼沒有檢查抓到它,以及現在有了(兩層):** `audit:deep` 過去只量字級
(tiny-text),「在不在視窗內」不屬於任何規則;而阻塞 e2e 沒有任何一條把浮層設成
280×40(`grep -rl '280' e2e/` 是 0 個檔案)—— 而閘門跑的是阻塞套件,不是稽核。

- 稽核新增規則 `overlay-toolbar-readout-clipped`(狀態 `overlay/expanded@minwidth`):
  在 280×40 量三件事 —— 讀數盒左右緣在視窗內、工具列不需要水平捲動、沒有任何
  按鈕被推到視窗之外。稽核結果:34 個狀態 / 0 筆問題。
- 阻塞套件新增 `overlay-min-size.spec.ts`(59 → **62** 條):用**主程序**
  `setSize(280, 40)`(使用者拖右下角的等價物,連 resize → 分級這一段一起驗),
  然後要求 —— 讀數的**數字與單位一起**在、它是那個點的命中目標
  (`elementFromPoint`)、工具列不需要水平捲動、bar 級留下的每一顆控制項
  (跟讀 / 速度 ± / 播放暫停 / 收合 / 關閉)都通過命中測試,**而且真的按下去有效果**
  (速度 ± 改讀數、播放翻 title、收合改視窗尺寸、關閉讓浮層隱藏);最後還量
  「超過可讀帶時的顏色 = 主題的 --color-warn-300」。
- **負向驗證**(這條測試真的看得見那個缺陷,不是一條永遠綠的斷言):把
  `toolbarTierOf` 暫時改成一律回 `full`(修正前的行為),重建後同一條 spec 紅在
  `讀數盒 {"l":495,"r":551} 不在 280×40 的可見區內(視窗 280×40)`;
  還原檔案(sha256 對回同一顆)後再跑:綠。連跑 3 次:3 passed(無 flake)。

- 單元測試:`toolbarTierOf` 的分級門檻與 bar 級預算(280 塞得下 266px)由
  `overlayShapes.test.ts` 釘住;vitest 1080 passed。
- 阻塞 e2e:60 passed(含新增的 `overlay-min-size.spec.ts`)。
- `audit-deep` 的形態切換步驟改成先把視窗擺回 720×260 再按形態鈕:切換鈕在 bar 級
  刻意不在畫面上,那是設計而不是缺陷,舊腳本會在貼鏡那一格報假的 `state-unreached`。
- `audit-effects` 的凝視接線那一段(④⑤)也踩到同一個形狀,但原因不同:那一區的
  探針常常在**被自己隱藏掉的浮層**上操作,而隱藏期間的尺寸改變不會補 resize
  事件,renderer 的分級停在舊值 —— 實測到的狀態是「視窗 720×260、工具列卻是
  bar 級的 6 顆、`isVisible()=false`」。使用者看不到那個狀態(顯示的那一刻就
  追上:實測 19 顆回來),但它會讓稽核的按鈕查詢落空。修法:量之前先
  `ensureOverlayShown()` 把浮層叫回來。audit:effects 105 個控制項 / 0 無法驗證。

**三級各有自己的承諾,寫在同一支 spec 的三條參數化測試裡**(不再只在 280 驗):

| 測試(視窗) | 量到的承諾 |
| --- | --- |
| `bar`(280×40) | 讀數 + 跟讀 + 播放/暫停 + 速度 ± + 收合 + 關閉都在可見區內且點得到;**沒有**已播/剩餘時間、模式切換、字級、鏡像、貼鏡、主視窗… |
| `compact`(560×130) | bar 的全部 + 已播/剩餘時間在可見區內;其餘 full-only 的仍然沒有 |
| `full`(720×260) | 18 顆控制項**全部存在**(第 19 顆是播放/暫停,由「按下去要翻面」那一步單獨驗);模式鈕/跟讀/速度 ±/回到開頭在可見區內且點得到;把壳捲到最尾端之後,尾端那幾顆真的進得了命中區 |

每一級都驗「按下去有效果」:速度 ± 改讀數與設定、播放/暫停翻 title、收合改視窗尺寸、
關閉讓浮層隱藏、模式鈕改設定;讀數在**每一級**都要求「數字+單位」、在可見區內、
是命中目標,且超過可讀帶時顏色等於主題的 `--color-warn-300`。

**三個負向驗証(每次暫改一條、重建、跑、用 sha256 確認還原):**

1. `TOOLBAR_COMPACT_MIN_W` 400 → 720(級別邊界搬動)→ compact 紅:
   `compact 級應該有已播/剩餘時間 —— 它是這一級宣告留下的資訊`(bar/full 綠)。
2. `TOOLBAR_COMPACT_MIN_W` 400 → 280(把 280 推進 compact)→ bar 紅:
   `bar 級不該有已播/剩餘時間(它是最長的一段文字,先讓位)—— 它出現了代表分級沒有生效`。
3. compact 級被塞進它裝不下的內容(模式切換 160px + 字級/鏡像 96px)→ compact 紅:
   `工具列還需要水平捲動(434 > 358)—— 這一級的內容必須自己縮小`。

三次都只紅在「被動的那一級」,其他兩級照樣綠 —— 參數化沒有讓三條互相干擾。
連跑 3 次(9 條):全綠。阻塞套件 **62 passed**。

**還沒修掉的既有事實(新 spec 量到的):** full 級的捲動壳自己有水平滾軸,
滾軸高度(這台機器 10px)讓壳的盒子比 36px 的工具列高 2px —— 垂直居中之後按鈕的頂端
**高出視窗 1px**(被面板的 `overflow-hidden` 切掉)。它修正前就存在(這一輪沒動壳的
class),而且量隨平台/DPI 變,所以 full 級不斷言「完全在視窗內」,而是斷言
「看得見的高度 ≥20px + 水平邊界在視窗內 + 是命中目標」—— 任何**變厚**的裁切都會紅。

**閘門本身(最終狀態,全樹):** `npm run release` = **13/13 全綠,總計 12m30s** ——
build 10s · lint 10s · lint:baseline 10s · typecheck 5s · release-checks 1s · unit 5s
(vitest 1080 passed / 91 檔)· audit:ui 9s(4 狀態)· audit:deep 1m13s(34 狀態)·
audit:states 1m53s(47 狀態)· audit:edge 16s(9 狀態)· audit:journey 20s(9 狀態)·
audit:effects 4m14s(105 狀態 / 105 顆有效果 / 21 顆豁免 / 0 項量不到)·
e2e 3m44s(**62 passed**,三條參數化測試都在裡面)。六道稽核的「問題」筆數全部是 0。

這一輪的「全樹」包含參數化的 spec 與三條級別測試;上面那次 `npm run release` 就是
在**這個狀態**上跑的(不是先跑 60 條、事後再補測試的重建)。跑完之後只動了本段文字
(CHANGELOG 的敘述),production renderer bundle 與測試檔逐字未變。

### 浮層語速讀數的單位只有 8px(2026-10-17)

**`audit:deep` 的唯一一條規則紅燈,也是 `npm run release` 從來走不到第 9 步的原因。**

工具列那格讀數(`240字/分`)的數字是 10px,單位「字/分」卻是 `text-[8px]` —— 低於
`domAudit` 的 `MIN_FONT_PX = 10`。這是全 App 唯一一顆低於可讀下限的字,四個浮層狀態
(`overlay/expanded@280x40`、`@720x260`、`@1440x520`、`@statusbar`)各把它量到一次,
所以同一行程式碼產生四筆 finding。

- 單位改成與數字同級(`text-[10px]`),**不搬進 title**:台上看的就是這一格,
  「240」沒有單位只是一個數字(字/分、px、倍率分不出來)。
- 在真實 Electron DOM 量測(四個狀態各一次):`textContent` 仍是 `240字/分`、單位
  10px、讀數盒(56px)`scrollWidth == clientWidth`(沒被裁掉)、右緣還剩 7px。
  語速上限 480 也只有三位數,所以不會溢出。
- 告警行為不變:480 字/分 → `text-warn-300`(rgb(224,164,78))並帶「超過文獻中最差的
  一格」的 title;240 → 回到 studio-400。
- 順帶量到的**既有**布局事實(不是這次造成的):在最小展開尺寸 280×40,整條工具列
  比視窗寬(讀數盒在 x≈502–558),而祖先 `overflow-x: hidden` —— 也就是 280 寬時
  讀數整個看不到,不只單位。`audit:deep` 只量字級、不量「在不在視窗內」,所以這一條
  沒有被任何檢查抓到。

結果:`audit:deep` 34 個狀態 / 0 筆問題(規則評估次數不變,579 次);發布閘門當時
停在 `audit:deep`,原因換成了基線過期(要求 ≥43 個狀態,而稽核只量到 34)—— 那條
基線已經在同一輪改成 34,閘門現在跑得完(見本檔最上面那一則的末尾)。

### 權限白名單把「複製」全滅了(2026-10-17)

**這一批修的是 App 自己把手上的功能關掉 —— 三顆複製鈕全部無聲失效。**

`permissions.ts` 的白名單只有 `media`,而兩個權限 handler 共用同一份判斷。
Chromium 把 `navigator.clipboard.writeText` 掛在權限 **`clipboard-sanitized-write`**
底下,所以那兩個 handler 一起把它拒掉。在真實 App 上量到的原文:

```
navigator.permissions.query({name:'clipboard-write'}) → "denied"
navigator.clipboard.writeText(...)                     → NotAllowedError: Write permission denied.
main.log → [WARN] 權限請求被拒絕(clipboard-sanitized-write):不在白名單:clipboard-sanitized-write
```

受害者是**三顆使用者看得到的控制項**:設定頁 → 疑難排解的「複製診斷報告」、崩潰畫面的
「複製錯誤詳細資料」、以及「回報問題」的剪貼簿那一半(它同時會開瀏覽器)。三者都誠實地
接住了錯誤 —— 但那正好是它活下來的原因:崩潰畫面停在「複製錯誤詳細資料」(使用者會以為
是剪貼簿壞了)、設定頁只換一句 toast。

**它為什麼全綠了兩週:** `grep -rl clipboard e2e/` 是 **0 個檔案** —— 阻塞套件裡沒有
任何一條讀過剪貼簿。`audit:effects` 有一條崩潰複製的探針,但它用 `el.click()`(合成
事件,沒有使用者啟用)而且在白名單修好之前也不可能過;量測層與產品層同時壞掉時,
報告只會說「這顆鈕沒有效果」。

**修法:白名單加一項 —— 只開寫入。**

- `ALLOWED_PERMISSIONS = { media, clipboard-sanitized-write }`。
- **`clipboard-read` 永遠不在名單上**,而這不是遺漏:讀取討論的是「這個 App 能不能
  偷看使用者的剪貼簿」(密碼、驗証碼、別人的訊息),產品沒有任何地方需要讀;寫入只
  發生在使用者按下寫著「複製」的那顆鈕。兩者不是同一件事的兩面,所以是兩個獨立的決定,
  而 `permissions.test.ts` 現在有一條測試專門把這個不對稱釘住(以後有人順手把 read
  也加進去時會紅)。
- `permissions.test.ts`:白名單斷言改成兩項;請求 handler 對 `clipboard-sanitized-write`
  必須回 true;`clipboard-read` 必須仍是 false。
- `effect-inventory` 裡 `settings|id:report-issue` 的豁免理由原本寫「剪貼簿由作業系統
  提供,不是本 App 的邏輯」—— 那句話已知是假的,改寫成它真正量不到的部分(開系統
  瀏覽器)並指向新的 e2e。

**新增 `e2e/clipboard-copy.spec.ts`(blocking,2 條)**:真實滑鼠點擊 → **讀回剪貼簿內容**。
它斷言的是「文字真的在裡面」(診斷報告的固定標頭、崩潰內容的 `--- JS stack ---`),
不是「沒有丟錯」—— 因為 App 兩處都誠實接住了錯誤,「沒有紅色錯誤」在修好前後長得一樣。
它也會先把主視窗叫到前景(Chromium 要求文件有焦點才寫得進剪貼簿),否則量到的會是
「Document is not focused」,那是量測端的錯,不是產品的。

**驗証(A/B)**:新 e2e 先在**未修**的 build 上跑 —— **2 failed**,收到的字串是空字串;
修好後 **2 passed(3.5s)**。單元層另外做了一次反向:把白名單還原成 `{media}` 再跑全套,
**恰好 4 條紅**(全部在 `permissions.test.ts`,1 failed file / 90 passed files),
其他 1072 條不受影響 —— 修法只動了這一件事。修好後在真實 App 上重驗:
`permissions.query` → **granted**、`writeText` → **ok**、main.log 不再有拒絕行。

### 壞掉的設定子區塊不能污染記憶體狀態(2026-10-17)

**這一批修的是「呼叫端打錯一個字 = 使用者的設定半毀」。** 它與可讀帶、吸附那兩批
無關,但是在同一條路上被對抗性複核找出來的:`SettingsSet` 只擋了**頂層**不是物件的
patch,接著把整包交給 `deepMerge` —— 而 `deepMerge` 對「base 是物件、patch 是
null/陣列/字串」的處理是**原樣取代**。

```
{ overlay: null }  →  state.settings.overlay = null
                      state.settings.overlay.paceCpm = snapPace(...)   ← TypeError
                   →  IPC reject,而 state.settings 已經是半毀的那一份
```

更早的版本沒有那行吸附,壞值會被 `saveSettingsThrottled` **直接落盤**:下一次啟動
只剩預設值,而日誌裡只有一行 JSON 解析錯誤。renderer 是可信的,但「可信的呼叫端
寫錯一次」與「設定永久損壞」之間不該只隔一層型別斷言。

**修法:把「驗形狀 → 合併 → 吸附」收成同一個函式,驗證在任何賦值之前。**

- `validateSettingsPatch()`(`main/settings.ts`):檢查四個子區塊(overlay / stt /
hotkeys / personal)必須是物件,以及型別上允許 null 的巢狀欄位(`gazeAnchor`、
`profile`)以外不得是 null/陣列/字串。**只檢查容器、不檢查純量** —— 純量錯型別
在讀取端都有夾限/回退(`clampPace`、`snapPace`),不會讓狀態變成無法解參考的值。
- `mergeSettingsPatch()`:設定的唯一寫入入口,回傳 discriminated union(
`{ ok: true, settings }` / `{ ok: false, reason }`)。失敗時**不碰 base**:驗證在
`deepMerge` 之前,所以拒絕路徑一個參照都不換。IPC handler 因此只剩「先問、再動」,`snapPace`
也不再由 handler 自己接。
- **載入走同一份判斷**:手改的 `settings.json` 若把子區塊寫成 null/陣列,直接回退
成預設值並留下可讀理由(`設定「overlay」必須是一個物件`),而不是讓一個
`overlay: null` 的啟動狀態活到別的模組才炸 —— TypeError 的訊息完全指不到設定檔。
- **合法 null 不能被誤傷**:`personal.profile = null`(重設校準)與
`overlay.gazeAnchor = null`(清除凝視錨點)本來就是正常語意,測試各有一條正向案例。

`src/main/__tests__/settingsPatchShape.test.ts`(13 條)走的是**被註冊的 IPC handler**:
壞 patch 不拋、`state.settings` 的參照與 JSON 都與呼叫前完全相同、不廣播,而且
**拒絕之後下一個好 patch 照常生效**(拒絕路徑沒有留下副作用)。

**A/B**:新測試先跑在未接線的程式碼上 —— **8 failed | 3 passed**,失敗訊息的原文是
`TypeError: Cannot read properties of null (reading 'paceCpm')`(`src/main/ipc.ts`)
與載入路徑的同一句;接上 `mergeSettingsPatch` 之後 **13 passed**。也就是說它擋的是
真實缺陷,不是「把現況寫成斷言」。

驗證:typecheck 三份 0 · `eslint .` 0 · `lint:baseline` 0 · vitest **91 檔 1075 條** ·
blocking e2e **57 passed(3.9m)** · `audit:effects` **99 狀態 / 2 dead / 6 unreachable**、
對帳 **111 / 0 / 0 / 0**(與本批之前完全相同,未新增)。

### 滑桿的拇指與讀數必須是同一個數字:語速與字級(2026-10-17)

**這一批修的是「設定裡存在一個滑桿到不了的值」—— 讀數與拇指因此各說各話。**
它與上一批的散布／可讀帶無關:校準從第一天就是 `clampPace(cpm)`,只夾限、不吸附。

在真實 App 上實測(Electron/Chromium):校準量到 **470 字/分**直接寫進
`overlay.paceCpm`,而設定頁那支滑桿是 `min=60 / step=20` —— 可達集合只有
60、80、…、480,470 不在上面。Chromium 對「用 script 設定的非格點值」的處理
是把 **DOM value 吸附到最近格點**,讀數讀的卻是 store 裡的原值,於是同一支
滑桿同時說兩個數字,而且鍵盤行為是反的:

| 操作 | 修正前(實測) | 修正後 |
|---|---|---|
| 開頁 | 讀數 **470**、拇指停在 **480** | 兩者都是 480 |
| 按「←」(變慢) | change 從 480 出發 → 460,**讀數卻 470 → 480**(看起來變快) | 480 → 460 |
| 按「→」(變快) | 毫無反應(480 已是最右端) | 維持在 480 |
| 熱鍵 + 再 − | 470 +20 → 480,再 −20 → 460(淨 −10) | 在格線上,± 對稱 |

最後一列讓問題超出「顯示不一致」:`audit-effects` 與 `overlay-speed-hotkey`
的「按一次必須剛好 ±20」全都以「值在格線上」為前提,而任何從校準進來的
非格點值都會讓那條斷言間歇性變成 dead。

**修法:把格線變成設定的不變式,而不是顯示層的裝飾。**

- `snapPace()`(`shared/scrollPace.ts`):吸附到 `60 + 20k`(step base 是 min,
  與瀏覽器自己的規則一致,上限 480 本身也是格點)。
- 寫入端全部經過它:設定頁滑桿 onChange、校準套用、`stepPace`(工具列 ± 與
  全域熱鍵)、**IPC `SettingsSet`**(備份還原與未來的新呼叫端都走這同一個門)。
- 載入端修一次:`mergeLoadedSettings` 把舊版落盤的非格點值吸附掉,既有使用者
  下次啟動就看不到那支說兩個數字的滑桿。
- **量測值不被改寫**:`personal.profile.charsPerMin` 仍是 470(那是他講出來的),
  只有旋鈕落在格線上;校準預覽的 px/s 改用「會被套用的值」推導,而兩者不同時
  多寫一句「套用時對齊滑桿格線:每格 20 字/分 → 480」。設定頁那一側見下面的「打磨」
  —— 同一個落差,兩邊都要有出口。

**同一類 bug 的第二個入口:字級。** 校準在 60cm 推導出 **35px**
(0.58 px/cm × 60),而字體大小滑桿原本是 `min=16 / step=2` —— 35 不在格點上。
實測結果一模一樣:**拇指 36、讀數 35px**。這裡的修法刻意不一樣:滑桿改成
`step=1`(讓每個整數 px 都到得了),而不是把量到的 35 四捨五入成 36 ——
後者是拿控制項去改量測值。浮層的 A± 每次 ±2,仍然落在這條格線上。

**打磨:讓「被吸附掉的量測值」在畫面上留下來。** 吸附解決了拇指與讀數不一致,
但代價是使用者看到一個他沒量過的 480。所以三件小事補上:

- 語速軌道上多一個**唯讀標記**(量到的 470),列在帶的說明旁邊:
  「實證可讀帶 ≤ 350 · 你量到 470」。拖動旋鈕不會移動它 —— 它代表那次量測,
  不是現在的值。只在 `sampleSeconds > 0`(真的量過)且與旋鈕不同時出現。
  **這條軌道必須與滑桿同寬**,這件事在對抗性複核時才被量到:先前說明文字與軌道
  並排(flex row),真實視窗裡軌道是 **504px**、滑桿是 **654px** —— 470 的刻度
  畫在軌道的 97.6%,換到滑桿座標卻是 75%,與拇指差 **154px**(看起來像量到 376)。
  把說明文字改排在軌道下方之後兩者同寬,殘差只剩原生拇指的半徑(18px 拇指 →
  實測差 8px,刻度就落在拇指底下)。`e2e/blindspot.spec.ts` 現在兩件事都量:
  容器內的比例,以及**軌道寬是否等於滑桿寬、刻度是否落在拇指中心 ±10px 內**。
- 每支滑桿都加上 `aria-valuetext`:先前螢幕閱讀器只聽到「滑桿 480」,
  是字/分、px 還是倍率分不出來(單位只存在於視覺讀數裡)。現在會唸
  「480 字/分」、「35px」、「1.00×」。
- 語速的 hint 補上「每格 20 字/分」—— 吸附是一個可預期的規則,不是魔法。

測試:`scrollPace.test.ts` +6(吸附、壞值、預設值、整條帶上的 ± 對稱、終點);
`settings.test.ts` 驗載入遷移 470 → 480;`calibration.test.ts` 釘住「推導出的
字級可以是奇數」;`blindspot.spec.ts` 在真實 App 上量兩支滑桿的
「拇指位置 = 讀數」、以及「按 ← 讀數會變小」,外加標記的**幾何位置**
(470 在 60–480 的比例 ≈ 0.976,只看「有沒有那個 div」會讓一個永遠貼最邊邊的
標記也過)與 `aria-valuetext` 帶單位。**A/B 兩次都做了**:拿掉 IPC
那行吸附 → 語速斷言紅(收到 470);字級改回 `step=2` → 字級斷言紅(拇指 36 /
讀數 35)。兩條都不是「一定會綠」的形狀。

### 兩個「讀數沒有說出自己有多可信」的地方:語速的散布與移動文字的可讀帶(2026-10-17)

**這一批不改任何算出結論的公式,改的是結論旁邊該有的那句實話。**

**一、語速:平均不告訴你它有多準。** 多段取樣之後畫面寫「你的語速 274 字/分」
(時間加權 pooled 值),但兩段 260/280 與兩段 120/430 的 pooled **都是 274**,
而第二種不是任何一次真實朗讀的描述。單段時更糟:一段取樣沒有散布可言,而先前
那個值看起來與量過十次一樣權威。現在 `rateDispersion`(calibration.ts)把
**段數、樣本標準差、變異係數**一併算出來,校準頁把它顯示在 pooled 值旁邊:

- 單段 → **「目前只有一段取樣 —— 平均值是對的,但它的散布還無從判斷」**
  (散布寫 null 而不是 0,因為 0 會被讀成「很穩定」;`stable` 在段數不足時一律
  false,讓呼叫端有辦法說「再測一段」)。
- 段數不足 → 說還差幾段(3 段是**工程下限,不是文獻值** —— 兩段的「穩定」
  只是運氣)。
- 段數夠但散布大 → **轉 warn 色**並直說這個平均比較像某一次朗讀。門檻
  `RATE_CV_UNSTABLE = 0.15` 是可複驗推導:IReST 中文 **255 字/分、SD 29**
  (跨人 CV ≈ 0.11),逐段 CV 超過它表示散布來自這一次朗讀(咳嗽、看稿、換氣),
  不是他的語速。

**二、移動文字:滑桿可以拉到 480,而 350 以上文獻已經說有代價。** 480 是
`isPlausibleRate` 的合理帶上界(「這個值還像不像人的語速」),不是「還跟不跟得上」
—— 移動文字的文獻上限約 205–225 字/分(Teramoto 2016),中文 RSVP 到 350 仍良好、
**430 最差**(Chen & Chien 2007)。先前這一大段區間無論設定頁或浮層都不發一語。
做法是 **畫帶、不夾限**(有人真的把字級調很小在看,硬擋會拿掉他需要的功能):

| 位置 | 顯示 |
|---|---|
| 設定頁軌道 | 綠色「實證可讀帶 ≤ 350」的區段(比例依 min/max 算) |
| 設定頁 > 350 | 轉 warn:**「已超出實證可讀範圍」** |
| 設定頁 > 430 | 升級成**「超過文獻中最差的一格(430 字/分)」** |
| 浮層讀數 > 350 | 數字轉 warn-300,提示裡放同一句話(在台上才發現跟不上時,浮層是唯一看得到的地方) |

驗收:e2e `blindspot`(既有 blocking 測試)在**真實 App** 上加了兩組斷言 ——
多測兩次語速後斷言樣本列攤開三段、合計帶出「各段散布 ±」、可靠度那一行講得出話,
且**單段時必須說「無從判斷」**;設定頁則依序 240 → 360 → 470 → 240 走過
「沒有警告 → 超出範圍 → 最差的一格 → 警告消失」(負向對照:少任一邊就紅)。
單元測試 +11(`calibration.test.ts` 的 7 條散布、`scrollPace.test.ts` 的 4 條帶的
分界與「不是夾限」)。

### 捲動速度的單位改成語速(字/分):舊公式在真實版面上差 13 倍(2026-10-16)

**這是稽核與使用者旅程都沒有抓到的錯,它躲在兩個各自正確的東西中間。**

引擎的捲動是真的在推內容像素,而畫面上的「約 N 分鐘」與校準推導的「滾動速度」
走的是另一條公式 `字/分 = px/s ÷ 字級 × 60`。在真實 App 上量(1221 字稿、
預設浮層 720×260、字級 30、設定 60 px/s):

| | 值 |
|---|---:|
| scrollTop 實際前進 | 60.06 px/s(設定誠實) |
| 正文 | 664px 寬 / **每行 22 字** / 行高 51px |
| 實際字速 | **1553 字/分** |
| 舊公式說 | **120 字/分** |
| 倍率 | **≈13×(= 22 ÷ 1.7)** |

錯的地方很具體:舊公式讓一個字佔 1em 的行高,也就是它**隱含每一行只有 1.7 個字**。
同一個錯誤讓三件事一起錯 —— 校準對 240 字/分的人寫入 140 px/s(實際需要 13.3)、
講稿頁的「約 N 分鐘」高估 13 倍(說 10.16 分鐘、實際 0.78 分鐘捲完)、而預設值
60 px/s 等於 1553 字/分(正常人朗讀約 240)。**兩個測試都綠**:engine.test.ts 守
「60px/s × 0.25s = 15px」(引擎沒錯)、promptPace.test.ts 守公式與自己的反函式一致
(兩邊一起錯就一起綠)—— 沒有任何一條把 speed 對到渲染出來的版面。

修法是把單位換成**使用者的語速**:

- 設定的旋鈕由 `overlay.speed`(px/s)改成 `overlay.paceCpm`(字/分)。px/s 的意義
  取決於版面(同一句 9 px/s 在 30px 字級是 233 字/分、在 16px 字級是 820 字/分,
  差 3.5 倍),所以只要使用者動了字級,以 px/s 存的「你的語速」就不再是他的語速。
  px/s 改由浮層依當下版面推導(`shared/scrollPace.ts`),工具列與設定頁顯示字/分。
- 預設與合理帶由研究釘住:IReST 中文朗讀 **255 字/分(SD 29)**;移動文字的上限更低
  —— 日文水平捲動在字元 0.6°–1.0° 時最高可讀約 **205–225 字/分**(Teramoto 2016);
  中文 RSVP 在 171–350 字/分良好、430 最差(Chen & Chien 2007)。預設 **240**
  (落在 IReST 的 1 SD 內),帶 **60–480**(沿用既有的 `isPlausibleRate` 上界),
  步進 **20 字/分**(約 8%,而舊的 ±10 px/s 在預設版面是 ±260 字/分)。
- 舊設定檔的 `speed` 值被忽略(欄位移除):它存的是「1564 字/分」等級的節奏,
  升級後回到 240 字/分 —— 這是修正而不是退化。

驗收(真實 App,與修正前同一支探針):設定 240 字/分 → 量到 9.26 px/s
(理論 9.27)、實際字速 **240 字/分(誤差 −0.2%)**、工具列讀數「240字/分」。
測試:新增 `scrollPace.test.ts`(15 條,含「舊公式會紅」的倍率斷言),既有
`promptPace`/`speedStep`/`calibration` 測試改為新單位,e2e 的
`overlay-speed-hotkey` 與 `scripts-empty-draft` 改為斷言字/分。

同一輪把**眼距(IPD)**的數字也補上出處(研究文件 §15):成人 62.5 ± 4.1mm
(n=756)、女性 61.4、男性 63.9、跨族群統合 62.3–62.8mm(243 篇、128,100 人)——
所以共用預設 63 站得住(與各群平均值差 0.2–0.7mm),而校準頁的提示改成
「女性約 61、男性約 64」;真正會偏的個體差(~1 SD ≈ 6.5%)仍由一次性
已知距離校正吸收。

### 匣圖示上的 on-air 紅點:錄音/錄影中(2026-10-16)

P2 附錄 #1 的另一半。上一條把匣圖示做出來(選單與出口),這一條讓它**在那裡說得出
「還在錄」** —— 而這是同一個症狀的另一面:把主視窗最小化或關掉之後,「還在收音/錄影」
完全不可見(指示燈在機殼上,工作列底下看起來與平時一樣)。

- `IPC.WindowCaptureIndicator` 現在驅動**三個表面**:視窗標題、工作列閃爍、匣圖示。
  匣那一項寫在**視窗守衛之外** —— 錄影中把主視窗關掉時,它是唯一還說得出「還在錄」的
  地方。順序有負向驗證:把那一行搬到守衛後面,`captureIndicatorTray.test.ts` 會立刻紅
  兩條。
- 資產是**畫出來的**,不是美術檔:`scripts/lib/tray-icon.mjs`(自寫 PNG 編碼、4×4 超取樣、
  色票取自設計系統唯一的彩色 —— on-air tally `#e4291f`/`#c01f16`)+ `npm run make-tray-icons`。
  理由:這個 App 沒有圖形資產管線,而這一顆不是插畫是**訊號** —— 用程式畫才可重現、
  才測得到。`tray-icon.test.mjs` 會拿磁碟上的 bytes 與產生器輸出逐位比較,所以
  「改了產生器忘了重跑」與「手改資產」都會紅。
- 16px 與 32px 兩份(`@2x` 是 Electron 的 nativeImage 慣例)。實測 `getScaleFactors()` 回的
  是 `[1,2]` —— 200% 縮放的機器會拿到真像素而不是放大的糊圖。
- 降級:錄音那張載不到時圖示不變,但 tooltip 仍然說出「在錄」並留一行 WARN。

驗收:

- 單元 18 條(`tray.test.ts`,含指示的開始/還原/重複不洗日誌/匣晚建立時套用最後狀態/
  圖示缺漏)、4 條(`captureIndicatorTray.test.ts`,IPC 契約與那一條順序)、
  6 條(`scripts/lib/__tests__/tray-icon.test.mjs`,PNG 結構 + 像素 + 資產不漂移)。
- 真實 App 探針:原生 `nativeImage` 解得開(16×16、scales `[1,2]`);
  **關掉主視窗後由浮層送出指示,匣圖示仍然更新**;全程無 WARN/ERROR。
- 已知未覆蓋:**常態**匣圖示仍是單一 256 frame 的 `.ico` 縮到 16px(高 DPI 下偏軟 ——
  錄音那張有 @2x,常態那張沒有);Mac 的圖示資產仍缺(目前只出 Windows 安裝包)。

### 系統匣圖示:穿透的出口不再只住在主視窗裡(2026-10-16)

承接下一條。上一輪把出口從「一顆你點不到的按鈕」變成「兩顆熱鍵 + 設定頁 + 主視窗的
「提詞」鈕」,但那四條路有一個共同前提:**主視窗得活得夠近**(最小化還行,關掉就沒了),
而且熱鍵要真的註冊成功(`globalShortcut.register` 被佔走時回 false 而不丟例外)。
系統匣是唯一不依賴那兩件事的出口,所以這一輪把它做出來(它就是 P2 附錄 #5 那一輪)。

- `main/tray.ts`(新):匣圖示與選單 —— 取回滑鼠(關閉滑鼠穿透)/ 顯示·隱藏浮層 /
  叫回主視窗 / 結束。**穿透中時「取回滑鼠」排第一**:被卡住的人打開選單只會掃第一項。
  沒開穿透時那一項退成一句 disabled 的狀態(「滑鼠穿透:未開啟」)而不是消失 ——
  卡住時在選單裡找不到「滑鼠穿透」這四個字,等於沒有出口。
- 選單**每次開啟時重建**(`popUpContextMenu` + 現讀 state)。掛一份固定的
  `setContextMenu` 的話,使用者看到的是上次建立時的狀態 —— 標籤必須說出**現在**的狀態。
- `main/windows.ts`:`showMainWindow()` 從 ipc.ts 抽出來,浮層那顆鈕與匣選單共用同一支。
  寫兩份的漂移症狀是「其中一個入口叫不回視窗」,而另一條路是好的(最難發現的那種)。
- `electron-builder.yml`:`resources/icon.ico` 進 `extraResources`。原本它只給安裝程式/exe 用,
  **不會**進安裝目錄的 `resources/` —— 少了這一筆,安裝版的匣圖示在 asar 內找不到,
  而症狀是「匣裡什麼都沒有」(createFromPath 回空圖,不丟錯)。

為什麼不用 Electron 的 `{ forward: true }` 做「穿透但保留可點區域」(研究後放棄):
那條路在 Windows 上有實證缺陷(游標閃爍 #35414、hover 不穩 #30808、崩潰重載後穿透卡住
#49982),修正的回補進在 Electron **44.7.1**,而本 repo 鎖的是 **44.7.0**(package-lock)。
更根本的是它會讓浮層在穿透期間繼續收到滑鼠移動,而「穿透中浮層對滑鼠完全不存在」正是這個
App 的契約 —— `windows.ts` 與 `overlayMaterial.test.ts` 本來就有一條測試釘著「不得帶第二個參數」。

驗收:

- 單元 13 條(`main/__tests__/tray.test.ts`):選單語意(穿透中第一項是出口、而且接到
  「只關穿透」而不是「隱藏浮層」)、沒開穿透時那一項是 disabled 的狀態、浮層可見性對應的動作;
  建立失敗的**降級**(圖示載不到 / 讀圖示丟例外 / 平台不支援 → 回 null + WARN,不得拖倒啟動);
  重複呼叫只建一個;銷毀是冪等的;以及一條端到端 —— 開選單 → 點「取回滑鼠」→
  設定變 false + 落盤 + 原生旗標 false + 廣播給浮層。
- `README.md` 的測試檔數(那是閘門:`readmeCounts.test.ts` 對檔案數做精確比對)。
- 已知未覆蓋:匣圖示**本身**換成錄音/錄影指示(P2 附錄 #1 的另一半);匣圖示在高 DPI
  下的清晰度(來源 .ico 只有一個 256×256 frame,這裡縮到 16×16)。

### 滑鼠穿透不再是單向門(2026-10-16)

回報原句是「滑鼠穿透有問題 卡死」。穿透的實作本身是對的:`setIgnoreMouseEvents(true)`
之後浮層**刻意**收不到任何滑鼠事件(理由見 `windows.ts` 對 forward 的說明)。壞掉的是
**出口的可發現性** —— 唯一的解除入口是主視窗設定頁那顆開關,而它在真實情境裡等於不存在
(浮層蓋在簡報軟體上、主視窗在另一台螢幕或最小化),使用者的處置是強制結束程式。

四處修正,每一處都是同一條規則的一部分:

- `main/windows.ts`:`releaseClickThrough()` —— **藏起來與叫出來兩個方向**都解除。
  原本只有「重新顯示」會解除,所以 `hideOverlay`(一步藏起來)之後設定裡仍是穿透中,
  下次顯示時工具列又不能點。掛在 `setOverlayVisible` 裡(那些動作的唯一入口)。
- `main/ipc.ts`:`registerHotkeys` 之後問一次「還有沒有真的註冊成功的逃生熱鍵」,
  沒有就把穿透關掉(啟動讀到的舊設定、以及使用者把熱鍵改成被佔用的組合,兩條進入路徑
  都蓋到)。事件 `overlay_click_through_released`,只記衝突**數量**。
  刻意**不**擋「開啟穿透」這一側:renderer 的 setSettings 是同一條路(擋不住,
  會留下一個換一條路就進得去的假不變式),而主視窗的「提詞」在那個狀態下永遠到得了。
- `lib/clickThroughCopy.ts`(新):「怎麼出來」這句話的**單一出處** —— 展開浮層底欄、
  狀態點 title、設定頁開關說明共用一份,連「熱鍵被清空 / 被別的程式佔走」的退化寫法
  也在那裡決定(`usableEscapeKeys`)。
- `overlay/OverlayApp.tsx`:穿透期間底欄**常駐**那一行(不是 6 秒的一次性告知),
  而且不受 `statusBarFits` 讓位 —— 一個說明不了自己的狀態比一行被壓住的字更糟;
  `shared/overlayShapes.ts` 的 `bottomBarOwnerOf` 因此給它最高優先。浮層自己問一次
  `appInfo().hotkeyConflicts`:被佔走的熱鍵不能寫在那句話裡。
- `pages/SettingsPage.tsx`:開關說明說出**真實按鍵**;兩顆逃生熱鍵都註冊失敗時多一段
  紅色警告(與同頁「快速鍵」區塊同一種危險的視覺語言),而且說出還到得了的兩條路。

驗收:

- 單元 6 條(`main/__tests__/clickThroughEscape.test.ts`):驗**真的傳進 Electron 的
  旗標**、有沒有落盤、有沒有廣播給浮層,以及沒開穿透時不寫設定檔。
- 單元 4 條(`clickThroughCopy.test.ts`)涵蓋衝突退化,`hotkeys.test.ts` 3 條涵蓋自動
  解除(含「還有一顆能用時不動使用者的偏好」)。
- e2e(`user-journey.spec.ts` 第 5 步)改成:開穿透後**畫面上必須有一句怎麼出來**
  (`[data-click-through-bar]`,兩個誠實版本之一)→ 隱藏即解除 → 再顯示仍為關。
  刻意不斷言特定按鍵:衝突與否是跑測試那台機器的狀態,不是產品的行為。
- 已知未覆蓋:藥丸形態那一格是「穿透」兩個字(`data-pill-notice`),不放按鍵 ——
  島的 1.00× 內容預算已經滿載(見 audit-deep 的 pill 預算規則),而它的 title 讀的是
  同一份文案。

> 更早的未發布變更紀錄(2026-10-16 以前)已移到 [docs/archive/CHANGELOG-history.md](docs/archive/CHANGELOG-history.md)。

## [0.2.0] - 2026-09-28

本輪主軸：把「即時提醒」補完整——偵測到對話中的發言時機、說話節奏問題並即時提示，再閉合到會後報告。

安裝包於發佈工程後重打：納入後續四輪深度除錯、兩輪 UX 巡檢、靈動島藥丸與兩輪真機 playtest 的全部改進與修復（以下全部內容皆包含在此版本的安裝包內）。

### 新增

- **該你了提示（turn-yield）**：從轉錄串偵測對方拋出的問題與邀答句式（繁中語尾助詞、英文助動詞、疑問詞——句尾含句號不誤觸），長時間對方獨白則提示 peer_silence；分類冷卻（turn 15 秒、peer_silence 60 秒、同句 25 秒）避免疲勞轟炸。浮層展開模式顯示底部藍色橫幅、藥丸與貼鏡模式顯示「該你了」膠囊，我方一開口（含跟讀極短音）即收起，另有 Hand 工具列開關可停用。
- **教練提示（coaching rules）**：五種即時訊號——語速過快（60 秒窗超過個人校準基準 ×1.3）、贅詞過多（30 秒內 ≥4 次，含嗯/呃/那個/就是說等繁中口頭禪）、打斷對方（對方說完 2 秒內搶話）、冷場過久（8 秒無語音）、單口相聲（連續獨白 75 秒）。各訊號冷卻 120–300 秒，浮層顯示 8 秒琥珀色橫幅與「教練」膠囊，Gauge 工具列開關。
- **全域媒體熱鍵**：Alt+K 播放/暫停（Alt+Space 保留設定但預設不用——與 Windows 系統視窗選單衝突）、Alt+↑/↓ 語速 ±0.1×（0.5–3× 夾限），浮層即使處於點擊穿透或未聚焦也能反應；設定頁新增第二列熱鍵選擇器。
- **會後報告納入教練統計**：錄音會話結束後，報告顯示各訊號觸發次數的琥珀色計數（如「語速過快 ×2」），並存入會話紀錄，閉合「即時提示 → 事後回顧」的迴圈。
- **設定頁教練/該你了開關**：浮層區新增兩組 Switch，與工具列開關同步持久化。
- **靈動島藥丸——狀態光暈呼吸**：藥丸邊緣依狀態呼吸發光——事件中藍色（該你了）/琥珀色（教練）/紅色（救援卡），播放中綠色、待機灰、滑鼠穿透琥珀警示，一眼可辨目前狀態。
- **靈動島藥丸——事件升為主角**：該你了/教練/救援事件發生時，以大字級＋彩色圖示佔滿藥丸主角（取代原本的小膠囊），事件結束後彈性縮回常规內容；多事件同時發生時依「該你了 > 教練 > 救援」優先序輪替。
- **靈動島藥丸——聲音反應**：跟讀進行中顯示三根音柱，亮度隨輸入音量即時起伏（rAF 直寫 CSS 變數，不經 React render）。

### 改進

- **浮層位置會記憶**：拖動浮層後重啟 app 回到原位（防抖 600ms 落盤），不再每次都回到預設位置。
- **換講稿不再有殘影**：載入新講稿時捲動位置歸零，不會先閃過上一份的段落。
- **「開始提詞」即自動播放**：從總覽/講稿頁啟動浮層時直接開始播（手動控制永遠可用）。
- **熱鍵衝突即時提示**：設定頁兩顆熱鍵選同一組合時顯示琥珀色警告（全域註冊衝突時只有一顆會生效）。
- **講稿未存防護擴大到側欄**：編輯中切換任何頁面都會確認，不再靜默丟稿（原本只有頁內切換講稿有防呆）。
- **練習模式接上語境引擎**：面試練習的我方語音同步餵入轉錄管線，教練提示與危機場景語境在練習中同樣生效。
- **會話邊界完整重置**：新增 `context:reset`，每次錄音開始/結束、練習開聽時清空語境環、對話追蹤、兩組引擎的冷卻與計數——跨會話不再殘留冷卻或誤報。
- **液態玻璃折射（P2）**：squircle 表面 + RGB 位移貼圖的 backdrop-filter 折射（含 `@supports` 降級）、藥丸滑鼠高光、toast 通知系統、活體視窗形變。
- **UI 拋光（P0+P1）**：動效與焦點 tokens、Noto Sans TC 字體、錄音流程打磨。

### 修復

- **面試練習回答可能整份丟失**：連續作答時（無靜音間隙）整段回答的轉錄都在停止收音後才送出，按下「完成回答」立即讀取逐字稿會誤判「沒有聽到回答內容」；現在會等待在飛轉錄落地（上限 4 秒）再送評分。
- **側欄熱鍵提示寫死**：側欄固定顯示 Ctrl+Alt+T，自訂熱鍵後文案過期；改為跟隨設定動態顯示，未設定時提示到設定頁調整。
- **「開始提詞」自動播放時效**：自動播放原本落在舊引擎實例上、隨即被換稿後重建的新引擎吃掉，實際上從未生效；改為在新引擎就緒後才播放。
- **停止錄音丟失最後一句**：最後一段話還在分段器的靜音判定窗內，停止後未等在飛轉錄完成就存檔，使用者的結尾可能不會進逐字稿與會後報告；現在會等待（上限 4 秒）再收帳。
- **e2e 測試汙染真實使用者資料**：所有測試原本直接寫進使用者的講稿/會議資料庫；現在 e2e 模式下 userData 重導到暫存目錄，全面隔離。
- **藥丸模式無法拖曳**：三種形態中唯獨藥丸沒有拖曳區，收合後無法移動位置；現在整顆藥丸即拖曳區（按鈕皆為 no-drag），代價是雙擊展開不再可用（展開按鈕仍在），提示文案同步修正。
- **藥丸「該你了」膠囊重複渲染**：進度條與展開按鈕後各出現一次，移除殘留的舊版。
- **滑鼠穿透單向門**：穿透開啟後浮層收不到任何點擊，原設計只能進設定頁解除；現在以熱鍵或「提詞」按鈕重新顯示浮層時自動解除穿透，相關提示文案同步修正。
- **講稿錄影離頁外洩**：錄影中切換頁面未停止錄音器與攝影機/麥克風 track（指示燈在背景亮著）；已補 unmount 清理。
- **Whisper 釋放時懸掛的轉錄**：離頁釋放模型時，等待中的辨識呼叫不會被 reject 而永遠懸掛；`isLoaded` 也修正為同時確認 worker 存在（載入中斷後可重新載入）。
- **錄音頁麥克風外洩**：錄音中切換頁面未清理音訊資源，麥克風/系統音訊擷取會在背景持續運作；現在 unmount 時收掉分段器與所有 track。
- **恐慌救援無防護**：AI 供應商層拋出例外時 `handlePanic` 沒有 catch，救援流程會靜默失效且無法再觸發；已加最後防線（錯誤提示 + 模板救援卡）。
- **教練統計窗邊界**：填充詞/語速窗口用 `<=` 過濾，「剛好 30/60 秒前」的舊樣本仍計入窗內；改為嚴格小於，與「最近 30/60 秒」語意一致。
- **關閉主視窗後 app 不退出**：浮層預設隱藏，關主視窗後程序殘留且 second-instance 無法救回；改為關窗後 10 秒寬限退出（期間可救回），浮層使用中則等到隱藏再退。

### 效能與強健性

- **morph 動畫每幀瘦身**：即時尺寸回呼不再每幀重套內容保護/滑鼠穿透/acrylic 與 os.release 解析，只更新視窗尺寸——60fps 動畫期間的系統呼叫從全套降為一次 setSize。
- **浮層位置還原驗證螢幕範圍**：拔掉外接螢幕後，儲存的座標若落在所有螢幕之外則改用預設位置，不再「浮層消失」。
- **自動播放與語音跟讀互斥**：跟讀進行中載入新講稿不再自動播放，避免定時引擎與 STT 對位兩套捲動來源互相拉扯。

### 測試與工程

- **God file 拆分**：`src/main/index.ts`（752 行）拆為 state / windows / liveCoaching / ipc 四個單一職責模組，`OverlayApp.tsx`（1436 行）抽出 Surfaces 展示層與 useFollowMode / useLiveEvents / useMorph / useGlassRefraction 四個 hook；依賴單向、行為零變更，全程由既有 242 單元 + 11 條 smoke/visual + 2 條 journey e2e 護航。
- 單元測試增至 **242**（turnYield 15 案、coachingRules 20 案、glassRefraction 4 案）；e2e 6 smoke + 2 visual + 1 會議節奏演練（併跑可能 flake、單跑穩定，CI 中 best-effort）。
- 新增 `test:e2e`（smoke+visual）與 `test:all`（typecheck+unit+e2e）npm scripts。
- 新增 GitHub Actions CI（windows-latest）：typecheck + 單元 + build + smoke/visual 擋 merge，meeting-flow 容許失敗，失敗時上傳測試結果與截圖 artifacts。
- 加固搶話 e2e：兩段轉錄合併為單次 evaluate 背靠背送出，消除併跑負載下間隔超過 2 秒判定窗的 flake。
- 新增回歸測試：會話重置後 dead_air 冷卻歸零語意、填充詞 30 秒窗邊界；新增「第一次使用者完整旅程」e2e（啟動→建稿→自動播放→靈動島藥丸互動→錄音→會後報告 chips，含 mock 轉錄 server）；新增「盲區巡檢」e2e：個人化校準（手動距離 + mock STT）、面試練習全流程（mock LLM 三路由：出題/反饋/總評）、貼鏡模式進出與尺寸還原。
- 修復：跟讀極短 STT 片段（嗯/呃或 ≥2 字）也會收起「該你了」提示；兩組提示橫幅改為堆疊顯示不再互相遮擋。

## [0.1.0] - 2026-09-27

首個對外版本：AI 提詞機核心閉環（Phase A–E）。

### 新增

- **提詞浮層**：永遠置頂的玻璃質感浮層，三種形態——Dynamic Island 藥丸、緊湊列、貼鏡（lens）模式，可切換 acrylic 材質與分段控制。
- **提詞播放**：逐句提詞、可調語速（0.5–3×）、播放控制，與浮層形態連動的即時視窗形變。
- **會議錄音**：系統音訊 + 麥克風雙軌轉錄（speaker 分流）、即時語境環供場景引擎使用。
- **會後報告**：量化會話報告——發言佔比、互動節奏、成長趨勢，存入本地 Dexie 資料庫。
- **面試練習**：情境場景包（場景包資源由安裝目錄載入）、逐題練習與即時引導。
- **AI 供應商層**：可設定的 LLM 供應商（轉錄潤飾、摘要、逐題建議），本地兜底；危機場景引擎（被問倒時的即時救援提示）。
- **個人校準**：說話基準速度等個人檔案設定，作為教練訊號的比較基準。
- **打包與安全**：NSIS 安裝包（unicode、可選安裝目錄）、asar 打包、contextIsolation/preload 沙箱、Playwright e2e（真 IPC 鏈路煙霧 + 視覺快照）。

[Unreleased]: https://github.com/Fu93/NoScript/compare/v0.3.0-beta.1...HEAD
[0.3.0-beta.1]: https://github.com/Fu93/NoScript/compare/v0.2.0...v0.3.0-beta.1
[0.2.0]: https://github.com/Fu93/ai-teleprompter/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Fu93/ai-teleprompter/releases/tag/v0.1.0
