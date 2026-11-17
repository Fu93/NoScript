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
  'overlay-playback-stability.spec.ts',
  'overlay-long-script.spec.ts',
  'overlay-giant-line.spec.ts',
  'storage-persist.spec.ts',
  'sidebar-stable-hint.spec.ts',
  'diagnostics-bundle.spec.ts',
  'editor-shortcuts.spec.ts',
  'overlay-morph-monotonic.spec.ts',
  'keys-hardening.spec.ts',
  'overlay-display-hazards.spec.ts',
  'a11y-round13.spec.ts',
  'settings-copy-round13.spec.ts',
  'overlay-chapter-landing.spec.ts',
  'overlay-edit-during-playback.spec.ts',
  'overlay-font-change-position.spec.ts',
  'overlay-leak-cycles.spec.ts',
  'overlay-long-session-clock.spec.ts',
  'data-safety-notices.spec.ts',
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
  // 不支援的副檔名要有提示
  'scripts-import-unsupported.spec.ts',
  // 講稿不能因為使用者忘了按「儲存」而消失。特別是 Ctrl+S:它沒有接的時候
  // 症狀是「什麼事都沒發生」,使用者會合理地以為自己存過了(見檔頭)
  'script-autosave.spec.ts',
  // 自動存檔的 pending 寫入(停手後 1.5 秒內)在**每個判斷點**都必須被沖刷,
  // 而不是被取消:退出(靜默丟)/關窗(只給「放棄」的二選一)/新講稿/切頁
  // (差 1 秒兩種命運)。全部讀 IndexedDB,並先斷言「那一刻還沒落盤」——
  // 否則測到的只是 autosave 恰好跑完。最後一條是邊界:匯入覆蓋同一列時
  // 對話框必須留著(沖刷救不了被取代的內容)。
  'autosave-flush.spec.ts',
  // 全新使用者的第一個畫面:按完「新講稿」之後是**空稿**,而兩顆主按鈕是
  // disabled —— 它們的 title 看不到(Chromium 不對 disabled 的表單控制項派送
  // 滑鼠事件),畫面上原本一句話都沒有。同一條也守著標題列那個「約 N 分鐘」:
  // 它原本是固定的 240 字/分,而預設的連續捲動是 120 字/分(上台前的估時
  // 只有真實時間的一半)。單元測試蓋得到純函式,接線只有真畫面量得到。
  'scripts-empty-draft.spec.ts',
  // 第十一輪:刪除講稿改成「立刻刪 + 十秒內可復原」。單元測試蓋得到 toast 倒數,
  // 蓋不到按下「復原」真的把同一個 id(含未存修改)放回 IndexedDB 並重新打開。
  'scripts-delete-undo.spec.ts',
  // 第十三輪:正式版沒有 Electron 預設選單／Ctrl+R／Ctrl+Shift+I／Alt 選單列（兩個視窗）
  'app-menu-hardening.spec.ts',
  // 第十三輪:浮層尺寸上下限(IPC 荒謬值不掛 App、被汙染的 settings.json 啟動時自癒)
  'overlay-size-clamp.spec.ts',
  // 第十三輪:磁碟滿時自動存檔失敗要有聲(中文、內容留著、自動重試);資料庫打不開不能裝成空庫
  'storage-failure.spec.ts',
  // 第十一輪:說明文字不留孤字行(校準頁原有兩處「…跳\n過」「…兩回\n事」)。量真實排版,
  // 因為 text-wrap: pretty 對 CJK 沒有作用,只能靠量測守住。
  'layout-orphans.spec.ts',
  // 第十一輪:提詞浮層區塊的罕用項收進「進階設定」。守預設收合、鍵盤可展開、狀態記得住。
  'settings-advanced.spec.ts',
  // 錄影前倒數的「不再顯示」勾選框:兩個方向都真的寫進 localStorage(接線純函式測不到)。
  'countdown-preference.spec.ts',
  // 凝視錨點:設定頁一顆鈕鎖定(自動開浮層),證據是資料層 gazeInfo。
  'gaze-lock-card.spec.ts',
  // 「去設定改」必須真的把人帶到**那一區**:設定頁是九個區塊、1300+ 行的長捲動頁,
  // 先前每一句「前往設定」都只到頁首。單元測試蓋得到 id 存不存在與參數有沒有被
  // 傳到,蓋不到接線 —— 而這條測試當場抽到兩個真實缺陷:(1) App 的 Dashboard
  // 那一段沒把區塊往下傳(中間一層吃掉,畫面只表現為「停在頁首」);
  // (2) 平滑捲動的終點被捲動期間的版面變動掄掉(實測停在 373px,而不是 24px)。
  'settings-section-nav.spec.ts',
  // 錄影提詞原本一道守衛都沒有(關窗/離頁/退出前 flush/阻擋睡眠全部缺席),
  // 而它的資料是整段攢在記憶體裡的 —— 見 e2e/video-recording.spec.ts 檔頭
  'video-recording.spec.ts',
  // 第十一輪:裝置錯誤在倒數前就說、文案不借校準頁、取消倒數會關相機
  'recording-start.spec.ts',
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
  // 語速量測先探測麥克風、不先下載模型、文案不提攝影機
  'calibration-mic-first.spec.ts',
  // 有影無臉 8 秒:提示 + 凸顯手動輸入距離
  'calibration-no-face-hint.spec.ts',
  // 打包版的 app:// 資源路徑(main 的 scheme handler + CSP 的三個 app:)。
  // 這一條路徑先前完全沒有覆蓋,而它壞掉的方式正是這個專案最貴的一種:
  // 只有安裝版會壞。calibration-escape 的相機段在模型載不起來時是「跳過」,
  // 所以「模型一直載不起來」與「這台機器沒 GPU」在報告裡長得一樣。
  'app-origin.spec.ts',
  'debug-panel.spec.ts',
  'overlay-hide-follow.spec.ts',
  'follow-cloud.spec.ts',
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
  // 全域語速熱鍵在三種顯示模式下各自對齊畫面上的 ± 鈕(捲動模式的讀數是 px/s、
  // 逐句是倍率、重點是翻頁)。修正是行為,而「按下去畫面要動」只有真畫面量得到。
  'overlay-speed-hotkey.spec.ts',
  // 「複製」必須真的把字放進剪貼簿。在此之前 **e2e/ 底下 0 個檔案**讀過剪貼簿,
  // 而 main 的權限白名單把 clipboard-sanitized-write 一起拒掉 —— 三顆複製鈕
  // (設定頁的診斷報告、崩潰畫面、回報問題那一半)全部靜默失效,阻塞套件卻全綠。
  // 失敗模式是「按了沒有東西被複製」,而 App 兩處都誠實接住了那個錯誤
  // (catch + toast),所以「沒有紅色錯誤」分不出好壞;只有讀回內容分得出來。
  'clipboard-copy.spec.ts',
  'playtest3.spec.ts',
  // 最小展開尺寸(280×40)上的工具列。這個尺寸是**使用者拖得到的**(EXPANDED_MIN
  // 的四邊/四角都是可調整大小的邊框),而整條工具列的內容需要約 876px ——
  // 舊版在 280 寬時捲動壳的 clientWidth 是 0,讀數整條看不到。
  // 它漏了兩輪才被發現,因為:audit:deep 只量字級(不量「在不在視窗內」),而
  // **e2e/ 底下 0 個檔案出現過 '280'** —— 阻塞套件從來沒把浮層放到最小尺寸上。
  // 這條補上那個缺口,而且不滿足於 DOM 查詢:每一顆留下來的控制項都要通過
  // 命中測試**並且真的按下去有效果**(速度 ± 改讀數、播放翻 title、收合改視窗
  // 尺寸、關閉讓浮層隱藏)。讀數那一格同時守「數字與單位一起在」與
  // 「超過可讀帶時顏色等於主題的 warn-300」。
  'overlay-min-size.spec.ts',
  // 預設 720×260:收合/關閉釘在捲動壳之外、點得到;垂直滾輪帶動水平捲動
  'overlay-exit-reachable.spec.ts',
  // 各顯示模式 × 字級:工具列按鈕命中率 100%、正文不蓋住工具列
  'overlay-toolbar-hit.spec.ts',
  // 「置頂置中」名稱與行為一致
  'overlay-recenter.spec.ts',
  // 首次啟動的浮層入口提示:出現、可關、不再出現
  'overlay-discovery-hint.spec.ts',
  // 設定頁調字級/不透明度:隱藏的浮層短暫顯示當預覽
  'settings-live-preview.spec.ts',
  'onboarding-tour.spec.ts',
  'scripts-import-formats.spec.ts',
  'overlay-chapters.spec.ts',
  'overlay-chapter-headings.spec.ts',
  'overlay-line-breaks.spec.ts',
  'precheck-card.spec.ts',
  'visual.spec.ts'
]

/**
 * 嘗試執行但**不擋 merge** 的測試。
 *
 * 每一支都必須寫明「為什麼不擋」—— 沒有理由的 advisory 會在半年後被當成
 * 「忘了放進 blocking」而升級,於是它開始製造假紅燈,而那正是它被分類
 * 出來要避免的東西。
 */
export const ADVISORY_SPECS = []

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
