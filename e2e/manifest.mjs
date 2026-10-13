/**
 * manifest.mjs — 「e2e 要跑哪些」的唯一出處。
 *
 * ── 為什麼需要這份檔案 ──
 *   探索這個 repo 時發現,同一個問題有三份互相獨立的答案:
 *     1. package.json 的 test:e2e —— 19 支
 *     2. package.json 的 test:all —— 走 e2e,全 20 支
 *     3. scripts/release-gate.mjs 的 STEPS —— 走 npx playwright test,全 20 支
 *   也就是說:本地閘門擋的東西比 CI 多一支,而「差哪一支、為什麼」沒有任何
 *   地方寫著。這不是未來的風險,是此刻已經存在的漂移。
 *
 *   集中到一份清單解決的是「有一份來源」。真正防止它再次分裂的是
 *   `src/renderer/src/lib/__tests__/e2eManifest.test.ts` —— 它斷言
 *   **每一支 spec 恰好出現在一份清單裡**,新增一支沒登記就紅燈。
 *
 * ── 為什麼是 .mjs 而不是 .ts ──
 *   package.json 的 script 與 release-gate.mjs 都是 .mjs,而 vitest 的
 *   include 是 src 底下以 .test.ts 結尾的檔案。用 .mjs 讓三邊都能直接
 *   import 它,不需要任何建置步驟 —— 若這份清單需要先編譯才能讀,那就多了一個
 *   「忘了重建」的失敗模式。
 *
 * ── 為什麼存檔名而不是路徑 ──
 *   'e2e/smoke.spec.ts' 與 'smoke.spec.ts' 混用時,產生命令列的方式會有
 *   兩套,而其中一套必然漏掉某些檔。清單測試也釘住這一點。
 */

/**
 * 擋 merge 的封鎖套件。
 *
 * 標準:這條測試在**任何**環境都必須穩定通過,包括 CI runner。
 * 已知的環境相依(Chromium 對視窗尺寸的量化、1 像素的字型度量差異)
 * 應該由測試本身容錯,而不是靠「放到 advisory 就不會擋人」。
 */
export const BLOCKING_SPECS = [
  'smoke.spec.ts',
  'user-journey.spec.ts',
  'error-boundary.spec.ts',
  'confirm-close.spec.ts',
  'settings-persistence.spec.ts',
  // 提詞密度建議(P3b)是唯讀的一行字,它的失敗模式是「從來沒有出現過」——
  // 純函式測試蓋得到門檻,但「有沒有接在設定頁上、該消失時有沒有消失」只有
  // 走真畫面才看得到(docs/UX_FINDINGS.md 的 audit:effects 段落同一課)。
  'settings-density-advice.spec.ts',
  'backup.spec.ts',
  'scripts-import.spec.ts',
  // 講稿不能因為使用者忘了按「儲存」而消失。特別是 Ctrl+S:它沒有接的時候
  // 症狀是「什麼事都沒發生」,使用者會合理地以為自己存過了(見檔頭)
  'script-autosave.spec.ts',
  // 自動存檔的 pending 寫入(停手後 1.5 秒內)在**每個判斷點**都必須被沖刷,
  // 而不是被取消:退出(靜默丟)/關窗(只給「放棄」的二選一)/新講稿/切頁
  // (差 1 秒兩種命運)。全部讀 IndexedDB,並先斷言「那一刻還沒落盤」——
  // 否則測到的只是 autosave 恰好跑完。最後一條是邊界:匯入覆蓋同一列時
  // 對話框必須留著(沖刷救不了被取代的內容)。
  'autosave-flush.spec.ts',
  'transcript-to-script.spec.ts',
  // 全新使用者的第一個畫面:按完「新講稿」之後是**空稿**,而兩顆主按鈕是
  // disabled —— 它們的 title 看不到(Chromium 不對 disabled 的表單控制項派送
  // 滑鼠事件),畫面上原本一句話都沒有。同一條也守著標題列那個「約 N 分鐘」:
  // 它原本是固定的 240 字/分,而預設的連續捲動是 120 字/分(上台前的估時
  // 只有真實時間的一半)。單元測試蓋得到純函式,接線只有真畫面量得到。
  'scripts-empty-draft.spec.ts',
  // 會後報告(發言佔比/語速/穩定度/coaching 計數)原本只存在於記憶體裡的
  // lastReport,而它**早就有被持久化**(MeetingSession.report)—— 缺的是畫面:
  // 關掉 App 之後任何舊會議的那些數字都再也看不到。這一條真的重啟一次
  // (AI_TP_E2E_USERDATA 釘住隔離根),因為單一實例內怎麼驗都驗不到它。
  'record-report-history.spec.ts',
  // 「不要再提醒我」不能是單向門:錄影倒數的取消勾選框長在那個不再出現的浮層裡,
  // 檢查卡的忽略清單沒有任何入口 —— 兩者都要靠設定頁的「重設一次性提示」回來。
  // 純函式測不到三個接線(鍵是否同一個字串、按下去同頁的卡片會不會當場更新、
  // 狀態那行會不會跟著變),而「按了沒反應」只有真畫面看得到。
  'one-time-hints-reset.spec.ts',
  // 「去設定改」必須真的把人帶到**那一區**:設定頁是九個區塊、1300+ 行的長捲動頁,
  // 先前每一句「前往設定」都只到頁首。單元測試蓋得到 id 存不存在與參數有沒有被
  // 傳到,蓋不到接線 —— 而這條測試當場抽到兩個真實缺陷:(1) App 的 Dashboard
  // 那一段沒把區塊往下傳(中間一層吃掉,畫面只表現為「停在頁首」);
  // (2) 平滑捲動的終點被捲動期間的版面變動掄掉(實測停在 373px,而不是 24px)。
  'settings-section-nav.spec.ts',
  // 錯誤 toast 的「前往設定」必須到**訊息指名的那一區**。這一條走真旅程
  // (AI 指向一個沒人聽的 loopback 埠 → 練習頁按下去 → 真的 fetch 失敗),
  // 而它當場抽到一個真實缺陷:reportError 的 firstActionToToast 只複製了
  // page/url、**把 section 丟掉**,所以每顆錯誤 toast 的按鈕都只到頁首。
  // 稽核橋繞過 reportError,所以這條缺陷在稽核裡永遠量不到。
  'toast-section-nav.spec.ts',
  // 錄音中退出不能靜默清空整場會議(before-quit 會繞過視窗守衛,
  // autoInstallOnAppQuit 又讓「更新完退出」是常見路徑 —— 見 quit-flush.spec.ts 檔頭)
  'quit-flush.spec.ts',
  // 上一條只蓋「正常退出」。崩潰 / 斷電 / 工作管理員(= 沒有任何退出流程)是它
  // 蓋不到的另一半,而那裡原本的結果是整場會議消失。逐字稿的中途快照(30 秒)
  // 與它的畫面提示只有「真的殺掉進程、真的重開」量得到 —— 單元測試對接線是盲的
  // (負向驗證量過:把 30 秒排程整條拿掉,19 條單元測試仍然全綠)。
  'unfinished-session.spec.ts',
  // 錄影提詞原本一道守衛都沒有(關窗/離頁/退出前 flush/阻擋睡眠全部缺席),
  // 而它的資料是整段攢在記憶體裡的 —— 見 e2e/video-recording.spec.ts 檔頭
  'video-recording.spec.ts',
  'practice-generation.spec.ts',
  'preflight.spec.ts',
  'mic-denied.spec.ts',
  'blindspot.spec.ts',
  'calibration-escape.spec.ts',
  // 校準旅程的失敗必須進得了診斷報告:五個失敗點原本全是 bare toast/inline,
  // 報告的錯誤統計對整條旅程是 `(無)` —— 與「他從沒試過」長得一樣。
  // 「toast 有出現」與「回報者貼得出來的報告裡查得到」是兩件事,這裡驗後者。
  'calibration-observability.spec.ts',
  // 手動觀看距離那一欄的值會以「已校正」的身分進 profile(設定頁的視距與貼鏡的
  // 視線偏角都讀它),而先前它沒有任何夾限,也會被 stale 的手動值蓋掉相機確認。
  // 「輸入框 → 草稿 → 夾限 → 存檔」這條接線只有真畫面量得到 ——
  // clampViewingDistanceCm 的單元測試只蓋得到函式本身。
  'calibration-manual-distance.spec.ts',
  // 打包版的 app:// 資源路徑(main 的 scheme handler + CSP 的三個 app:)。
  // 這一條路徑先前完全沒有覆蓋,而它壞掉的方式正是這個專案最貴的一種:
  // 只有安裝版會壞。calibration-escape 的相機段在模型載不起來時是「跳過」,
  // 所以「模型一直載不起來」與「這台機器沒 GPU」在報告裡長得一樣。
  'app-origin.spec.ts',
  'debug-panel.spec.ts',
  'overlay-hide-follow.spec.ts',
  'overlay-script-sync.spec.ts',
  // 主視窗關掉之後沒有 tray、沒有工作列圖示,使用者可能再也回不去 —— 而浮層的
  // 空狀態還在指示他「到主視窗按開始提詞」。這條守的是那顆「主視窗」鈕真的把
  // 主視窗帶回來(隱藏時叫回、關掉時重建)。audit:effects 只量得到「隱藏」那半:
  // 關掉主視窗會把稽核自己接下來十幾個步驟的視窗弄掉,所以重建那半是空的。
  'show-main-window.spec.ts',
  // 浮層狀態必須誠實:短稿按「開始提詞」一秒內自己播完並宣布「已播畢」
  // (maxScroll 在內容一頁放得下時全是尾部緩衝),空稿也報「已播畢」。
  // audit 抓不到這兩個 —— 稽核看的是「控制項有沒有反應」,而這裡是
  // 「反應之後報給使用者的那句話是假的」。engine 的單元測試也只到引擎層,
  // 「畫面上必須說清楚為什麼不動」只有這條看得到。
  'short-script-overlay.spec.ts',
  'pill-notice.spec.ts',
  'pill-progress.spec.ts',
  'pill-scale.spec.ts',
  // 瞬時節奏讀數(P4)是這專案第二個「持續型」訊號(第一個是跟讀):它的單元
  // 測試蓋得到估計器與判定,但「main 在段落到達時送、浮層畫出來、窗內語音
  // 不足時收起」是接線 —— 讀數錯誤的成本是使用者照著假數字調整自己的語速。
  'overlay-pace.spec.ts',
  // 全域語速熱鍵在三種顯示模式下各自對齊畫面上的 ± 鈕(捲動模式的讀數是 px/s、
  // 逐句是倍率、重點是翻頁)。修正是行為,而「按下去畫面要動」只有真畫面量得到。
  'overlay-speed-hotkey.spec.ts',
  'playtest3.spec.ts',
  'visual.spec.ts'
]

/**
 * 嘗試執行但**不擋 merge** 的測試。
 *
 * 每一支都必須寫明「為什麼不擋」—— 沒有理由的 advisory 會在半年後被當成
 * 「忘了放進 blocking」而升級,於是它開始製造假紅燈,而那正是它被分類
 * 出來要避免的東西。
 */
export const ADVISORY_SPECS = [
  {
    file: 'meeting-flow.spec.ts',
    reason:
      '時序敏感的演示 spec:它逐段推送訊號並截圖,依賴浮層在特定時間點的狀態。' +
      '在 CI runner 上偶發超時,而它的產物是截圖(不是斷言),所以「紅了」也' +
      '不代表有功能缺陷 —— 但反過來說,它綠的時候也不能證明什麼。' +
      '它仍然會跑,而且報告一定會被上傳(見 ci.yml 的上傳條件)。'
  }
]

/** 兩份清單合起來的檔名清單(供完整性測試比對磁碟)。 */
export const ALL_SPECS = [...BLOCKING_SPECS, ...ADVISORY_SPECS.map((s) => s.file)].sort()

/**
 * 給人看的分類說明。
 *
 * 存在的理由:當有人在 CI 上看到「17 passed、1 failed」而那 1 支不在
 * blocking 裡,他們需要知道那是**刻意的**,不是漏掉的。
 */
export function describeE2E() {
  return {
    blocking: [...BLOCKING_SPECS].sort(),
    advisory: ADVISORY_SPECS.map((s) => ({ ...s })).sort((a, b) => a.file.localeCompare(b.file))
  }
}

/** 產生 blocking 套件的 Playwright 檔案參數。 */
export function blockingArgs() {
  return BLOCKING_SPECS.map((f) => `e2e/${f}`)
}

/** 產生 advisory 套件的 Playwright 檔案參數。 */
export function advisoryArgs() {
  return ADVISORY_SPECS.map((s) => `e2e/${s.file}`)
}
