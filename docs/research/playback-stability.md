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

## 5. 未做/待辦(誠實列出)

- **整數像素捲動的抖動**:目前以 `scrollTop` 推進;在 DPR 1 的螢幕上 Chromium 可能把 scrollTop 量化到整數像素,
  9–20 px/s 時每幀 0.15–0.35 px 會變成「每 3–6 幀跳 1px」。xvfb 量到的偏離直線 < 1 px,但沒有人眼驗證。
  改用 `transform: translate3d` 做次像素位移需要同時改手動捲動、跟讀對位、章節跳轉,本輪未做。
- **長稿虛擬化**:10 萬字目前一次渲染成 DOM;引擎與建模已量過(上表),但瀏覽器 layout/記憶體在 Windows 實機未量。
- 1.6 單位/詞是估計;使用者若主要講英文,建議用校準頁量自己的語速(校準目前以中文字/分記錄)。
- 字型 fallback(S8)與長網址換行(S6 `overflow-wrap: anywhere`)本輪未改 CSS。
- 主視窗的講稿估時(promptPace.ts)仍以字數計;英文稿的估時一致化待下一輪。
