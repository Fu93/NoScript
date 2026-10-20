# 播放穩定性與中英文提詞:研究與實作紀錄(2026-10-19)

> 範圍:四種顯示模式(連續捲動 / 逐句短語 / 逐詞高亮 / 重點要點)在中文、英文、中英混排稿上的
> 切句切詞、語速單位、剩餘時間、長稿效能、長時間播放的漂移與幀時穩定。
> 原則:每一條結論標明是**來源**、**本專案實測**或**估計**。沒有來源的數字不寫成事實。

## 1. 來源與重點

| # | 來源 | 用在哪 |
|---|------|--------|
| S1 | Brysbaert, M. (2019). *How many words do we read per minute? A review and meta-analysis of reading rate.* Journal of Memory and Language 109, 104047. https://doi.org/10.1016/j.jml.2019.104047 (開放版本: https://biblio.ugent.be/publication/8647789 ) | 英文成人**朗讀**平均 183 wpm(77 篇研究、5,965 人);默讀非小說 238 wpm。→ 提詞機英文預設 150 wpm 落在「比朗讀均值略慢」的保守側。 |
| S2 | Pellegrino, F., Coupé, C., & Marsico, E. (2011). *A cross-language perspective on speech information rate.* Language 87(3), 539–558. https://doi.org/10.1353/lan.2011.0057 (全文: http://www.ddl.cnrs.fr/fulltext/pellegrino/Pellegrino_2011_Language.pdf ) | 朗讀音節速率:普通話 5.18 音節/秒、英文 6.19 音節/秒(Table 1)。中文一字一音節 → 普通話約 310 字/分(不含停頓);兩語言的**資訊速率**相近(0.94 vs 1.08,相對越南語)。 |
| S3 | MDN — `Intl.Segmenter`. https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter | `granularity: 'word'` 依 locale 斷詞(中文用字典),`isWordLike` 區分詞與標點;`'sentence'` 依 UAX #29。本專案切詞用 `zh-Hans` 單例(建立成本高,不可在迴圈內建)。 |
| S4 | Unicode UAX #29 *Text Segmentation*. https://www.unicode.org/reports/tr29/ | 句界規則:半形句點後接小寫/數字通常不是句尾 —— 但縮寫(Dr. / Jan.)仍需要額外處理;這是 UAX #29 明說的限制(需要 tailoring)。 |
| S5 | W3C *Requirements for Chinese Text Layout (clreq)*. https://www.w3.org/TR/clreq/ ;差距分析 https://www.w3.org/TR/clreq-gap/ | 點號(逗號、句號…)不可在行首;句末點號是**句內停頓 vs 句末**的分類依據 → 逐句模式的換氣停頓放在句末點號。台灣/香港報刊常見「不處理禁則」(clreq issue #624)。 |
| S6 | MDN — CSS `line-break` / `word-break` / `overflow-wrap`. https://developer.mozilla.org/en-US/docs/Web/CSS/line-break , https://developer.mozilla.org/en-US/docs/Web/CSS/word-break | CJK 預設可在任兩字間換行,拉丁文只在詞界;長網址需要 `overflow-wrap: anywhere` 才不撐破欄寬。 |
| S7 | MDN — `window.requestAnimationFrame`. https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame | 回呼拿到的 `DOMHighResTimeStamp` 是該幀的時間;**動畫必須依經過時間推進**,不能假設固定 60 Hz(高刷新率螢幕會變快、掉幀會變慢)。背景分頁會暫停 RAF。 |
| S8 | MDN — CSS `font-family` 的 fallback 與 `unicode-range`. https://developer.mozilla.org/en-US/docs/Web/CSS/font-family | 中英混排時拉丁字母若落到 CJK 字型的半形字,字寬與基線都會變;fallback 順序應「拉丁字型在前、CJK 在後」。 |
| S9 | web.dev — *Avoid large, complex layouts and layout thrashing*. https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing | 每幀「先讀後寫」;播放迴圈中不要讀 `offsetHeight`/`getBoundingClientRect` 再寫樣式。 |

## 2. 換算:WPM ↔ 字/分(**估計值,非常數**)

- 本專案以「唸稿單位」統一四個模式:**1 個 CJK 字 = 1 單位;1 個英文詞 = 1.6 單位**(`src/shared/speechUnits.ts`)。
- 1.6 的由來(估計):預設 240 字/分 ↔ 150 wpm。150 wpm 比 S1 的朗讀均值 183 wpm 慢約 18%,
  適合「照稿講、要看鏡頭」的提詞情境;240 字/分在本專案校準資料(docs/CALIBRATION_ACCURACY_RESEARCH.md
  記錄的 255 字/分、SD 29)的範圍內。S2 的音節速率比(6.19/5.18 ≈ 1.2)與英文每詞約 1.3–1.5 音節
  相乘約 1.6–1.8,同一量級 —— **這只是合理性檢查,不是推導**。
- 顯示:英文稿(英文佔唸稿單位 ≥ 80%)工具列顯示 `150wpm`;中文稿與混排顯示 `240字/分`,
  title 附「英文部分約 150 wpm(估計)」。使用者仍以 ± 鍵調到自己的語速 —— 換算只決定「起點」。

## 3. 實測發現的問題(修正前,本專案程式實測)

| 問題 | 現象 | 修正 |
|------|------|------|
| 英文縮寫被當句尾 | `on Jan. 5, 2026` 在 `Jan.` 後切成兩句 | `protectTokens`:縮寫、月份換成佔位詞後再切;`sentenceSplitter` 縮寫表補月份 |
| 網址被拆開 | 逐句:`https` `: / /` `example.com`;逐詞:稿內有 `/` 就整份改用斜線分塊 → `https:` / `ai.tw` | 網址、email 受保護(單一 token) |
| 金額/數字被拆開 | `NT$1,299` → `$1,` + `299` | 金額、千分位、小數、百分比、版本號、時刻受保護 |
| 標點前多空白 | `Good morning , everyone .` | `joinPhraseWords`:收尾標點貼齊前詞、開頭符號貼齊後詞、標點與漢字間無空白 |
| 中文整段被當一句 | `…元。價格…` 全形句號後沒空白就不斷句 → 逐句模式的句末換氣、章節句索引失準 | 全形句末一律斷句(收尾引號跟前句);半形 `!?.` 直接接漢字也斷句 |
| 短語以逗號開頭 | `,約 15.5% 折扣。` | 短語開頭的收尾標點掛回前一個短語 |
| 單位不一致 | 逐句:詞數 ÷ 120 wpm(英文 120 wpm);逐詞:每 token 固定 280 ms(英文 214 wpm、中文 214 字/分);捲動:每行字數假設 1 字 1em(英文約 76 wpm) | 三者都改成唸稿單位(250 ms/單位 @1×) |
| **長時間漂移** | 每換一步把 `stepElapsed` 歸零,丟掉超出步長的那一截;30 分鐘模擬(抖動幀 8–40 ms):**逐詞落後 84 秒、逐句落後 8.3 秒** | 餘數帶入下一步(一幀最多前進一步);修正後誤差 < 50 ms |
| 捲速與內容量脫鉤 | 捲速由「每行可放字數」估;段落尾行不滿、標點與字距佔寬 → 中文設定 240 實際 211 字/分(−12%,真實 Electron 量測) | 容器量測後改為 **px/s = 內容高 ÷ (全稿單位 ÷ 語速 × 60)**;未量測(藥丸/貼鏡)退回舊估計 |
| 切模式丟失段內位置 | 逐詞模式只對到 chunk(整行/整段),長段落中間切回來會回到段首 | `applyPositionFraction` 也設定詞索引 |

## 4. 量測(本專案,Linux 盒內 xvfb + Electron;非使用者的 Windows 機器)

| 項目 | 修正前 | 修正後 | 門檻(測試) |
|------|--------|--------|--------------|
| 30 分鐘模擬漂移(逐詞,英文 2 萬詞) | −83,967 ms | < 50 ms | \|drift\| < 50 ms |
| 30 分鐘模擬漂移(逐詞,中文 10 萬字) | −84,063 ms | < 50 ms | < 50 ms |
| 30 分鐘模擬漂移(逐句,中文 10 萬字) | −8,332 ms | < 50 ms | < 50 ms |
| 連續捲動位置 vs 速度×時間 | — | < 0.01 px | < 0.01 px |
| 建模 10 萬字中文 | 93 ms | 121 ms | < 1.5 s |
| 建引擎(預算唸稿單位) | 0 ms | 28 ms | < 0.5 s |
| getRemainingMs(10 萬字,phrase) | 0.08 ms | 0.27 ms | < 5 ms |
| 建模 2 萬詞英文 | 34 ms | 43 ms | < 1.5 s |
| 真實 Electron RAF 幀間隔 p50/p95/max(4 s) | — | 16.7 / 16.8 / 16.8 ms | p95 < 60 ms |
| 捲動偏離直線最大值 | — | 0.6–0.9 px | < 6 px |
| 實際唸稿速度(設定 240 字/分 = 150 wpm) | 中 211 字/分、英約 76 wpm(換算) | 中 234 字/分、英 154 wpm | ±10% |

xvfb 沒有真實 vsync,幀時數字只能證明「迴圈本身不卡」,不代表使用者螢幕上的表現;
Windows 實機量測待 electron.exe 解除封鎖後補。

## 5. 第二輪(2026-10-19 23:31)

### 5.1 慢速捲動 1px 抖動 → 混合式次像素捲動
- 研究:Chromium 在 DPR 1 把捲動位移對齊裝置像素;`transform` 走合成器、可落在次像素(web.dev
  *Stick to compositor-only properties and manage layer count*:https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count )。
- 作法(`src/renderer/src/overlay/subpixelScroll.ts`):`scrollTop` 寫整數部分(手動捲動、跟讀 `scrollTo`、跳章、
  暫停反向同步、量測都照舊以它為真相),小數與被夾住的尾端緩衝用正文容器 `translate3d` 補;暫停/跳章時清掉。
  比整個改成 transform 捲動風險小:不必重寫跟讀與手動捲動。
- 量測(真實 Electron,xvfb):每幀位移誤差(以 `Math.round(scrollTop)` 模擬像素對齊 + transform)
  **0.001 px**;只寫 scrollTop 的模型在 9–20 px/s 下每幀誤差最高接近 1 px(停幾幀再跳 1px,依模型推算,
  不是人眼量測)。門檻:< 0.25 px、位置單調、偏離直線 < 1.5 px。
- 附帶抓到的既有 bug:浮層先以「沒有稿」開啟時,暫停反向同步的 scroll 監聽器從未掛上 → 暫停中手動捲到後面、
  按播放被拉回原位(舊版 d2e3f1f 同樣重現)。已修(effect 依賴加 model/displayMode),e2e 釘住。

### 5.2 超長講稿:量測後**不做虛擬化**
| 稿 | 送稿到可捲動 | DOM 節點 | renderer 工作集(主視窗+浮層) | 改字級強制重排 | 播放 p95 / max |
|----|------|------|------|------|------|
| 中文 10 萬字 | 562–608 ms | 240 | 392 MB | 87–93 ms | 16.8 / 16.8 ms |
| 英文 2 萬詞 | 190–340 ms | 152 | 330 MB | 17–21 ms | 16.7 / 16.8 ms |

連續捲動以段落為單位渲染(節點數與段落數同級,不是逐字),穩態播放沒有掉幀;唯一可感的成本是
「播放中改字級」的一次性 ~90 ms 重排。虛擬化會讓跟讀對位、章節定位、scrollHeight 量測全部變成估計值,
以目前數字不划算。門檻(e2e `overlay-long-script.spec.ts`):載入 < 8 s、renderer < 1.5 GB、重排 < 500 ms、
p95 < 40 ms、穩態最長幀 < 100 ms。`performance.memory` 未開精確模式時是量化值,記憶體以 `app.getAppMetrics()` 為準。
Windows 實機未量。

### 5.3 主視窗估時
`estimatePromptLabel` 改用唸稿單位,章節標題不計;英文顯示「N 詞」、混排「X 字 + Y 詞」。

### 5.4 溢出與字型
- 正文容器 `.tp-text`:`overflow-wrap: anywhere`(會計入 min-content,flex 項目才縮得下)、`word-break: normal`、
  `line-break: auto`(S6)。e2e 在 520px 寬、四模式放超長網址與 45 字母英文詞,無元素溢出。
  **誠實註記**:舊版在同一測試下也沒有量到溢出(瀏覽器既有的換行已能處理這組 fixture),這條規則是防線。
- 字型順序改為拉丁在前:Segoe UI Variable Text / Segoe UI / -apple-system → Noto Sans TC Variable(內建)/
  PingFang TC / Microsoft JhengHei UI … (S8)。舊版 Noto Sans TC 在最前,英文也用 CJK 字型的拉丁字形。

### 5.5 校準語速
朗讀文可選中文 / English / 中英混排(預設跟辨識語言);英文朗讀文以 `en` 辨識。量到的值一律存
「唸稿單位/分」(英文詞 × 1.6),畫面依朗讀文語言顯示 wpm 或字/分。舊版英文詞算 1 字,
150 wpm 的人會被存成 150「字/分」,套到浮層後英文只剩約 94 wpm。

## 6. 仍未解
- 次像素效果沒有人眼/高速攝影驗證;xvfb 沒有真實 vsync 與 DPR,像素對齊是以模型模擬。
- Windows 實機(DPR 1.25/1.5、Segoe UI 字寬)的捲速與 emPerUnit 估計未量;待 electron.exe 解除封鎖。
- 1.6 單位/詞仍是估計;校準頁的英文量測可讓使用者用自己的數字取代。
- 播放中改字級的 ~90 ms 重排(10 萬字)未優化。

## 第 6 輪(2026-10-19 深夜):pill-scale 偶發失敗與長講稿改字級

### pill-scale 偶發失敗 — 根因是產品 bug,不是測試時序
- 現象:完整套件負載下,連按 10 次 ←,期望 0.8 卻得到 0.85(少了一步)。
- 根因:`store.update` 沒有樂觀更新。range input 是受控元件,值來自 store;IPC 往返期間 store 還是舊值,React 把滑桿拉回舊值,下一次按鍵就從舊值起算 → 負載越高(IPC 越慢)越容易掉步。另外慢的 `onSettingsChanged` 廣播也可能把較新的值蓋回舊值。
- 修法(`src/renderer/src/lib/store.ts`):`update` 先把 patch 深合併進 store(`mergeSettingsPatch`,陣列整個取代),再送 IPC;有未完成的 update 時忽略廣播,只在最後一個 update 回來時採用主行程回傳值;失敗就重新讀取設定並拋出。
- 單元測試 `storeOptimistic.test.ts`:對舊 store 會紅,新 store 綠。

### 10 萬字講稿播放中改字級
- 量測(xvfb,Linux box):改字級後的同步強制重排 **~90–95ms → ~10ms**(zh 100k);en 20k 約 7–8ms。
- 做法:非跟讀模式、內容 ≥ 8000 字時,章節文字切成 `content-visibility:auto` 區塊(`lazyBlocks.ts`),`contain-intrinsic-size: auto <估計行數>lh`;改字級後背景暖機(每幀 ≤6ms 逐塊量測),暖機完 scrollHeight 與完整渲染一致(誤差 0%,74 區塊)。跳章前先 `flushWarmBlocks` 一次量齊,章節定位不受影響;跟讀模式不使用分段。
- 陷阱:還原時要寫回 `'auto'` 而不是 `''`(React 是 inline style),否則全部變 visible,省不到。
- 剩餘:播放中改字級仍有一個 ~100ms 長幀。暫停時同樣的改字級只有 17ms 幀;同步計時顯示 layout ~10ms、scrollTop 寫入 0ms、Range 量測 0ms → 長幀不在主執行緒 layout,而是播放中捲動位置改變需要重新光柵化(xvfb 為軟體光柵化 + 文字陰影)。改用 2D translate / 拿掉 will-change 沒有改善,已還原。Windows GPU 光柵化下的實際數字未量(需使用者電腦)。
- 另修 bug:連按「下一章」第二次起會卡住(落點 tops−12 與判斷 y+8 不一致)。統一用 `CHAPTER_JUMP_OFFSET_PX=12`。
- 既有問題(未解):跳章後章節標題實際落在容器頂端下方約 98px(預期約 12px);分段前後一樣,不是這輪造成。

## 第 7 輪(2026-10-20):跳章落點 ~98px 根因與改字級長幀

### 跳章後標題落在頂端下方 ~98px(預期 12px)— 已根治
- 不是 padding/閱讀線/scroll-margin/transform/sticky:探針顯示 `scrollTop` 寫入正確且之後不變,但 `tops[target]` 比標題實際位置高 ~77px(短稿)。
- 根因在 `domOffsets.topForCharOffset`:用 `remaining <= len` 找節點,章節的字元位置剛好是「上一段文字節點的尾端 = 標題節點的開頭」,被算給上一段尾端 → 量到上一段最後一行的位置(折疊 Range 寬 0 但高不為 0,換行字元的退路也沒觸發)。標題永遠是獨立節點開頭,所以每次都中。
- 修法:抽出純函式 `locateCharOffset`,交界歸給下一個節點(空節點略過、超出尾端沿用舊行為),單元測試 4 條。
- 驗證(`e2e/overlay-chapter-landing.spec.ts`,進 blocking):scroll × 中/英 × 短稿/超長稿(分段容器)連跳 +1+1+1−1,每次標題距頂端 12.8px;phrase/karaoke/bullet × 中/英徽章與畫面皆為目標章開頭。長稿 spec 門檻收緊到 0 ≤ offset < 24px(實測 13.3px)。

### 播放中改字級的長幀
- 改版面參數(字級/行高/欄寬)後,播放中停寫捲動位置 150ms(`LAYOUT_SETTLE_HOLD_MS`),引擎時間照走、恢復時自然追上。
- box(xvfb 軟體光柵化)最長幀:83–100ms → 33–50ms(連 3 次 50.1/33.3/33.3,blocking 內 33.3);p95 16.8ms 不變。門檻收緊到 < 80ms。
- Windows GPU 下的實際數字仍需使用者電腦量測。

## 第 8 輪(2026-10-20 午):使用者角度狀態機審計
- **播放中改稿存檔 → 跳回開頭並自動播放**(真 bug):同稿同步(OverlaySync)與「開始提詞」共用 OverlayLoadScript,浮層一律重建引擎、scrollTop=0、autoPlay。修:main 只在同步訊息上帶 `sync: true`(不存進 lastOverlayPayload);浮層接手(engine.carryFrom:索引/像素照搬並夾在新稿範圍、狀態保留、completed→paused),不歸零、不自動播放。e2e `overlay-edit-during-playback`(scroll/phrase/karaoke;修前 scroll 由 208px 跳回 40px)。
- **改字級跳位**(真 bug):引擎 scrollPos 是像素,改字級後內容高變了像素不變 → 頂端那行往回跳(探針:30→44px,字元位置 46→16)。修:engine.setOptions 依 totalH 比例換算並夾在範圍內;暫停中/停寫期間把換算後位置寫回 DOM。e2e `overlay-font-change-position`(中/英 × 暫停/播放,修後偏差 ≤ 19 字元)。
- **狀態機模糊測試** `engineFuzz.test.ts`:11 種邊界稿(空、單行、只有標題、超長網址/單字、emoji、全形標點、中/英/混合)× 四模式 × 6 種子 × 400 步隨機操作(含 rate 0/負/NaN/100、時間倒退、5 秒跳幀),不變量全部成立;播放中只靠 tick 必定走到 completed(無卡死)。
- 本輪沒做:page.clock 60 分鐘、浮層開關 50 次洩漏、設定 IPC 失敗/講稿檔損毀的錯誤恢復、跟讀中同稿同步(跟讀對位索引仍會重建歸零)。

## 第 9 輪(2026-10-20 午):長時間、洩漏、錯誤恢復、跟讀接手、狀態文字

| 項目 | 結果 |
|---|---|
| 60 分鐘模擬(unit,真實模型、16.7ms 抖動幀)phrase/karaoke × 中英 | 剩餘時間漂移 0.000ms;scroll 位置 = 速度 × 時間(< 0.02px);bullet 不推進 |
| 60 分鐘模擬(e2e,page.clock pauseAt + fastForward 250ms)四模式 × 中英 | 引擎時間 − 模擬時間 = 0ms(6 條自動模式);DOM 節點 0→10 分鐘 +0~5 後持平;heap 7.4→8.4MB(10 分鐘後持平);listener 數不變。整套 8.5 分鐘真實時間;blocking 清單跑 10 分鐘版本 |
| 浮層開關 + 換稿 52 次(四模式輪流) | listener 170→170、DOM 102→102、heap +0.4MB(+7%,GC 後);引擎時間/牆上時間 1.005(無雙重 RAF 迴圈) |

- page.clock 陷阱:`install()` 後時間仍隨牆上時間流動,第一版量到 +5~20 秒「漂移」全是測試本身的真實耗時;`pauseAt` 後為 0。
- **設定檔損毀**:原本回退預設值後第一次存設定就蓋掉壞檔(無法手動救回)、畫面無提示。修:回退時先備份成 `settings.corrupt-<時間>.json`,主視窗 toast「設定檔損毀,已改用預設設定。原檔已備份為 …」。unit(半截 JSON、非 UTF-8、首次啟動不備份)+ e2e。
- **userData 不可寫**:原本只寫日誌,使用者以為存好了、重開全沒。修:落盤失敗通知所有視窗,主視窗 toast「設定無法存檔(…)。這次的變更在關閉 App 後會遺失」;一連串失敗只報一次,成功後重置。e2e(chmod 0500)。
- 講稿匯入的空檔/損毀 zip/非 UTF-8(Big5/GBK/UTF-16)既有單元測試已涵蓋,本輪未改。
- **跟讀聆聽中存檔**:對位游標(pos)原本歸零 → 下一句從全稿開頭比對,重複句會跳回前面。修:`carryFollowPos` 用游標前 12→4 字上下文在新文字找離原位最近的出現處,找不到退回比例。unit 3 條(含「舊版會跳回第一句」的對照)。
- **狀態文字**:講到一半暫停時狀態點寫「待機」(paused 併進 idle)→ 改「已暫停」;貼鏡工具列播畢仍寫「播放」、倒數中沒有「取消倒數」→ 與展開工具列共用 `playButtonText`。

## 第 10 輪(2026-10-20 晚):Windows 真機(Win11、1440×900 主螢幕 + 1280×800 外接)

測試視窗一律開在外接螢幕(`AI_TP_E2E_DISPLAY=external`,見 `src/main/testDisplay.ts`)。

| 項目 | Windows 結果 |
|---|---|
| 單元測試 | 1516/1516 |
| blocking e2e | 117/117,連續 2 次全綠(先前 3 支平台專屬:smoke appInfo、precheck 擷取保護、settings-persistence API Key 都過);唯讀資料夾改用 icacls 後在 Windows 也實跑 |
| 播放中改字級(10 萬字稿)最長幀 | blocking 內 24.9ms(p95 8.5);measure-windows:100% 16.8ms / 125% 24.9ms / 150% 16.9ms |
| 長稿 | zh100k 載入 386–418ms、改版面重排 14–15ms、播放 p95 8.5 / max 16.7ms;en20k 250ms / 8.2ms |
| 縮放(`--force-device-scale-factor` 模擬 125%/150%) | devicePixelRatio 1.25/1.5;浮層工具列/狀態列無溢出 |
| Segoe UI | 實際字體為 Segoe UI Variable Text;30px 英文參考句寬 759.8px(Segoe UI 764.6、Arial 768.8);中文落到微軟正黑體 UI,與 Microsoft JhengHei UI 同寬 540px |
| 60 分鐘模擬(SIM_MINUTES=60)| 6 條自動模式漂移 0ms;heap +1.0MB(0→10 分鐘後持平)、DOM 節點與 listener 0 變化 |
| 安裝版啟動 | 0.62–0.89 s 到主視窗;閒置 private bytes 合計 ~360MB(working set 合計 ~750MB,含共享頁) |
| Portable 啟動 | ~8.3 s 到第一個視窗(每次先解壓 167MB 到 %TEMP%,屬 portable 格式本身) |

## Windows 資源量測 / 壓力測試(2026-10-20 晚,`scripts/stress-resources.mjs`)

全部在 `winscripts/safe-run.ps1` 內執行:Job Object(BelowNormal、job 2560 MB / 單行程 1536 MB、CPU 硬上限 40%)、
看門狗(可用 RAM < 2 GB 或全機 CPU > 85% 持續 10 s 即中止)、暫存 user-data、假攝影機/麥克風、外接螢幕、不註冊全域熱鍵。
看門狗全程未觸發;真實 settings.json 雜湊前後一致。數字為 private MB(平均)/ 單核 CPU%。

| 狀態 | 修正前 | 修正後 |
|---|---|---|
| 閒置(只有主視窗)工具行程 | Video Capture 39 + Audio Service 10 MB 常駐 | 不存在(第一次擷取才起) |
| 閒置 CPU(main / renderer / GPU) | ≈0 / 0 / 0 | ≈0 / 0 / 0 |
| 暫停後 overlay renderer 主執行緒忙碌率 | 0% | 0%(暫停時沒有 rAF/計時迴圈) |
| 10 萬字連續捲動播放 overlay renderer | 114 MB / 2.7%,GPU 4.3% | 118 MB / 2.1%,GPU 3.6% |
| 校準頁臉部追蹤:主視窗 renderer 主執行緒忙碌率 | 92% | 56% |
| 校準頁 GPU 行程 CPU | 9.3% | 5.7% |
| 30 次開關 + 換 30 份大稿後 heap / listeners | 13.7→15.5 MB / 167→167 | 13.8→15.5 MB / 167→167 |

修正:`devicechange` 只在擷取中掛;App 自己 stop() 的軌移出觀察清單(順帶修掉「錄影/校準結束後睡眠喚醒誤報擷取中斷」);
臉部偵測 30 次/秒上限、畫布不再每格重配。試過離頁 `FaceLandmarker.close()`:private 沒有下降,撤回。
未解:GPU 行程 private 隨大稿換稿/攝影機上升到 330~400 MB 且不回落(Chromium 側的快取,未找到 App 端可控的開關);
限速 + 使用者同時有負載時,幀時間的單次長幀(50~90 ms)有雜訊,不足以下結論。
