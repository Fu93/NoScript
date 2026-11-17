/**
 * effect-inventory.mjs — 「所有 UI/UX 都有效果」的清單與覆蓋率規則。
 *
 * ── 這一支存在的理由 ──
 *   audit-effects 原本問對了一個問題(「按下去,系統裡真的變了東西嗎」),
 *   但它只問了 11 個控制項。其餘約 150 顆控制項,四支 DOM 稽核全都量過 ——
 *   量的是**存在**(夠大、有名稱、沒被截斷),不是**效果**。
 *   於是「提詞機的錄音會不會動」「AI 摘要按下去有沒有東西」這種問題,
 *   在 84 個全綠的數字裡完全看不出來。
 *
 *   更大的問題是:**沒有任何機制會在新增一顆沒被驗過的按鈕時變紅。**
 *   所以覆蓋率只會靜默縮水 —— 而這個專案已經被假綠燈教訓過四次。
 *
 * ── 三方一致性(這是本檔的全部意義) ──
 *   1. 列舉(ENUMERATE,在頁面裡跑):DOM 上真的有這顆控制項嗎?
 *   2. 登記(CONTROLS,在這裡):它應該有效果探針,或有一個**附理由**的豁免。
 *   3. 執行(audit-effects 的探針):這一輪真的跑過它、真的觀察到狀態變化嗎?
 *
 *   三邊對不上的任一種都是問題:
 *     列舉有、登記沒有        → no-effect-probe(新增控制項沒人驗)
 *     登記有、列舉沒有        → probe-not-found(探針在對不存在的東西斷言)
 *     登記有、執行沒有        → probe-not-run(探針被條件跳過卻沒說)
 *   第三條最重要:它讓「這一輪沒跑到」不會長得像「這一輪沒問題」。
 *
 * ── 身分(controlKey)怎麼決定 ──
 *   預設 `${page}|${role}|${name}`,name 取使用者看得到的名字
 *   (textContent → aria-label → title → placeholder);
 *   `data-effect-id` 優先,用於**名字由資料決定或會變動**的控制項 ——
 *   例如講稿列表每一列的標題是使用者自己取的、錄影鈕的文字含計時器。
 *   沒有這個覆寫,那些控制項的 key 每一輪都不一樣,覆蓋率檢查會永遠是紅的
 *   —— 而一個永遠紅的檢查等於沒有檢查,這是本專案已經寫過一次的教訓。
 *
 *   重複的控制項(列表的每一列)以**基礎鍵**登記:去掉 `#n` 序號之後同名同角色
 *   就是同一種控制項的多個實例,一顆探針涵蓋整族。
 */

/** 效果的分類。unverifiable 必須附 category,才分得出「量不到」與「沒去量」。 */
export const EXEMPT_CATEGORY = {
  NATIVE_DIALOG: '系統原生對話框(headless 點不到)',
  COVERED_BY_E2E: '由專屬 e2e 規格以真實操作與真實證據覆蓋(稽核不重複量測)',
  MODEL_DOWNLOAD: '需要下載模型(數百 MB、依賴網路)',
  FACE_FIXTURE: '需要有人臉的影像 fixture(合成彩條圖沒有人臉)',
  DESTRUCTIVE_WINDOW: '會終止稽核視窗本身(重載 / 關閉 / 真的寫檔到使用者資料夾)',
  REAL_DESKTOP: '需要可擷取的實體桌面與視窗',
  BROWSER_ENGINE: '由作業系統提供的功能(語音合成 / 剪貼簿),不是本 App 的邏輯',
  /**
   * 同一個控制項的另一個渲染狀態(例如「儲存」/「已儲存」是同顆鈕的
   * enabled/disabled 兩種外觀)。
   *
   * 這個類別是**必須的**,因為列舉是以「當下的 DOM」為準:一顆開關的兩面
   * 會產生兩個 key,而它們共用同一條行為。不把它們標成「同一顆」,
   * 覆蓋率就會逼你為同一個按鈕的每一個外觀各寫一條探針 —— 那種要求最後
   * 只會得到一堆互相重複、且沒人在看的假探針。
   */
  SAME_CONTROL: '同一個控制項的另一個狀態(與已驗的那一條共用行為)'
}

/**
 * 證據來源。**這是這個檔案最重要的一欄。**
 *   data-layer    : 從 window.api / IndexedDB 讀回(系統真的接受了)
 *   other-window  : 從浮層或另一個視窗讀(內容真的送到使用者眼前)
 *   geometry      : 可讀的幾何量(scrollTop 前進、捲動距離)
 *   dom-container : 被點元素**以外**的 DOM 元素真的變了(modal 收掉、toast 移除、
 *                   明細展開)。與 self 的差別是「觀察的對象不是我自己」。
 *   self          : 只有被點的那顆元素自己在說它生效了(aria-checked / class)
 *                   → **不算有效果**,會被記成 self-evidence 問題。
 *                     `self` 只在「同時有另一個來源」時當補充,不能當唯一證據。
 */
export const EVIDENCE = {
  DATA: 'data-layer',
  OTHER_WINDOW: 'other-window',
  GEOMETRY: 'geometry',
  DOM: 'dom-container'
}

/** 基礎鍵:去掉重複序號。列舉端與登記端都經過這一手,才對得起來。 */
export function baseKey(k) {
  return String(k).replace(/#\d+$/, '')
}

/** 組 key 的小工具(名稱一律先正規化空白,與 ENUMERATE 的規則一致)。 */
export function key(page, role, name) {
  return `${page}|${role}|${String(name).replace(/\s+/g, ' ').trim()}`
}

export function idKey(page, id) {
  return `${page}|id:${id}`
}

/**
 * title 的收斂(Node 端)。
 *
 * **必須與 ENUMERATE 裡的 cutTitle 一模一樣。** 兩邊不一致的症狀是:
 * 對帳說某顆控制項有探針,而探針點到的是另一顆控制項 —— 實際發生過,
 * 而它被記成「按了關閉但浮層還在」,長得像產品缺陷。
 */
export function normalizeTitle(title) {
  const raw = String(title || '').replace(/\s+/g, ' ').trim()
  const cut = raw.split(/[（(:：]/)[0].trim()
  return cut.length >= 2 ? cut : raw
}

/**
 * 要列舉的狀態。state id 是 `${page}/${variant}`。
 *
 * **「沒有宣告狀態」等於「沒量到」**:沒有被列舉的狀態裡的控制項,
 * 連「有沒有被驗過」都不會被問。所以這份清單本身就是涵蓋率的一部分。
 */
export const STATES = [
  { id: 'dashboard/empty', page: 'dashboard', nav: 'dashboard', seed: 'none' },
  { id: 'dashboard/with-data', page: 'dashboard', nav: 'dashboard', seed: 'all' },
  { id: 'dashboard/with-scripts', page: 'dashboard', nav: 'dashboard', seed: 'script' },
  { id: 'scripts/empty', page: 'scripts', nav: 'scripts', seed: 'none' },
  { id: 'scripts/with-script', page: 'scripts', nav: 'scripts', seed: 'script' },
  // 選取一份講稿之後編輯器才會出現(工具列、標題欄、textarea 都在裡面)。
  { id: 'scripts/editing', page: 'scripts', nav: 'scripts', seed: 'editing' },
  /**
   * **編輯器裡有未存變更**。
   *
   * 為什麼需要這個狀態:儲存鈕的文案是 `dirty ? '儲存' : '已儲存'`。
   * 剛選取一份稿時它是乾淨的,所以列舉端只會看到「已儲存」——
   * 而登記表寫的是「儲存」。兩邊都說得通、卻永遠對不上,
   * 覆蓋率就會把一顆真實存在的控制項報成「有登記但從沒出現過」。
   * 那不是列舉錯了,是**狀態清單少了一格**。
   */
  { id: 'scripts/dirty', page: 'scripts', nav: 'scripts', seed: 'dirty' },
  { id: 'scripts/preview', page: 'scripts', nav: 'scripts', seed: 'preview' },
  /**
   * 這裡原本有 record/*(7 格)與 practice/*(8 格)。
   *
   * 那兩個頁面**已經不在產品裡**:錄音轉錄與面試練習整條移除,連 IndexedDB 的
   * sessions / practiceRuns 都在 db.ts 的 v2 被刪掉。宣告一個狀態的意義是
   * 「列舉端要去這個畫面看」,而列舉端的來源是 DOM —— 留下這十五格,每一個都會
   * 量到零個控制項,而報告讀起來像「這些畫面都很乾淨」。
   *
   * 它們也不是被搬到別頁:逐字稿、AI 摘要、教練提示與評分整套都不在了,
   * 所以沒有任何一格需要改寫成別的狀態。
   */
  { id: 'calibration/step0', page: 'calibration', nav: 'calibration', seed: 'none' },
  { id: 'calibration/step1', page: 'calibration', nav: 'calibration', seed: 'calStep1' },
  /**
   * step1 有語速結果的變體:step1 上「跳過語速量測」與「下一步」是互斥渲染
   * (前者 rateResult==null、後者反之)。只宣告 step1 的話,其中一顆必定
   * 「登記了但從沒出現」—— 探針-覆蓋率會紅。這個狀態把 rateResult 備妥,
   * 讓「下一步」出現在被宣告的狀態裡。
   */
  { id: 'calibration/step1-rated', page: 'calibration', nav: 'calibration', seed: 'calStep1Rated' },
  { id: 'calibration/step2', page: 'calibration', nav: 'calibration', seed: 'calStep2' },
  { id: 'calibration/step2-apply', page: 'calibration', nav: 'calibration', seed: 'calStep2Apply' },
  { id: 'settings/default', page: 'settings', nav: 'settings', seed: 'none' },
  /**
   * 雲端辨識的三個欄位只在 `settings.stt.engine === 'cloud'` 時才渲染。
   *
   * 前面的狀態為了驗「引擎切換」把它留在別的值上(而且那是**上一輪探針**
   * 留下的),所以這三顆欄位從未出現在任何宣告狀態裡。
   * 狀態清單是列舉端的依據 —— 它漏了,不是頁面漏了。
   */
  { id: 'settings/stt-cloud', page: 'settings', nav: 'settings', seed: 'sttCloud' },
  // 沒有個人參數時是「開始校準」,有參數才換成「重新校準」——兩顆都要被列舉到。
  { id: 'settings/uncalibrated', page: 'settings', nav: 'settings', seed: 'uncalibrated' },
  { id: 'settings/calibrated', page: 'settings', nav: 'settings', seed: 'calibrated' },
  /**
   * 這裡原本還有四格:settings/openai(AI 供應商切到 OpenAI 相容)、
   * settings/ollama-connected(Ollama 模型選單),以及兩格準備度卡片
   * (settings/preflight-issues / settings/preflight-no-model)。
   *
   * 它們服務的是「AI 助理」那一整區設定 —— LLM 供應商、Ollama 位址與模型、
   * 開始前檢查 —— 而那一區已隨功能整條移除:設定頁現在只有七個區塊
   * (個人化校準 / 提詞浮層 / 語音辨識 / 快速鍵 / 你的資料去了哪裡 /
   * 資料備份 / 疑難排解)。宣告一個不存在的畫面,列舉端只會量到零顆控制項,
   * 而報告讀起來像「這一頁很乾淨」。
   */
  { id: 'overlay/expanded', page: 'overlay', nav: 'overlay', seed: 'overlay' },
  { id: 'overlay/pill', page: 'overlay', nav: 'overlay', seed: 'overlayPill' },
  // 播放中才會出現「暫停」(靜止時是「播放」)。
  { id: 'overlay/playing', page: 'overlay', nav: 'overlay', seed: 'overlayPlaying' },
  // 貼鏡形態才有「隱藏」;重點模式才有「上一個/下一個重點」。
  { id: 'overlay/lens', page: 'overlay', nav: 'overlay', seed: 'overlayLens' },
  { id: 'overlay/bullet', page: 'overlay', nav: 'overlay', seed: 'overlayBullet' },
  /**
   * 這裡原本還有 overlay/coaching-hint 與 overlay/coaching-muted 兩格。
   *
   * 它們存在的理由是「即時教練提示條」—— 那條提示要靠真的說到話(語速過快 /
   * 填充詞 / 冷場)才會出現,所以稽核得用橋把教練訊號製造出來。現在教練
   * 與「該你說話了」整條都不在了(overlay.coaching / overlay.turnYield 沒有
   * 呼叫端),提示條本身不存在,也就不需要任何狀態去讓它出現。
   */
  /**
   * **待安裝更新的橫幅在畫面上**(2026-10-03 第二輪新增)。
   *
   * 為什麼需要這一格:兩顆更新按鈕原本**從來沒有被任何宣告狀態渲染過** ——
   * 更新提示要真的下載一個更新才會出現,而稽核環境永遠不會。它們在登記表裡
   * (否則稽核會在對帳時報「出現在畫面上卻沒登記」,只是那要等有人真的收到
   * 一則更新的那天),而「登記了卻沒有一個狀態渲染它」是 probe-not-found。
   *
   * 所以用稽核橋 `update.downloaded` 把它排出來,並且宣告成一個狀態 ——
   * 狀態清單是列舉端的依據,漏了一格,不是頁面漏了(與 scripts/dirty 同理)。
   */
  { id: 'update/banner', page: 'dashboard', nav: 'dashboard', seed: 'updateBanner' },
  { id: 'dialog/confirm', page: 'dialog', nav: 'scripts', seed: 'dialog' },
  { id: 'toast/stack', page: 'toast', nav: 'dashboard', seed: 'toast' },
  { id: 'crash/screen', page: 'crash', nav: 'dashboard', seed: 'crash' }
]

/**
 * 登記表。
 *
 * 每一筆都是:
 *   key      列舉端會產生的一模一樣的字串(基礎鍵)
 *   step     哪一個稽核步驟負責驗它(給人看的)
 *   exempt   不能驗的話,**必須**寫 category 與 reason。沒有 exempt 也沒被
 *            探針標記 = probe-not-run,紅燈。
 *   note     這個控制項的效果是什麼(報告裡會跟著走,讓讀者不必回頭讀程式)
 */
export const CONTROLS = [
  // ───────────── 總覽 ─────────────
  { key: key('dashboard', 'button', '開始提詞'), step: 'dashboard', note: '用最近一份講稿真的開起浮層' },
  /**
   * 「快速上手」卡片上的三顆步驟鈕(前往校準 / 到講稿頁 / 試跑提詞)。
   *
   * 它們的身分是**文字**。以前靠 `data-effect-id="onboarding-step"` 與
   * `data-effect-scope="onboarding"` 認人,而那個卡片已經改成由 Dashboard
   * 自己渲染的步驟清單,不再有那兩個屬性 —— 登記著 id 的結果是
   * probe-not-found(「有登記,但沒有任何一個被宣告的狀態裡出現過它」),
   * 而列舉端同時報三筆 no-effect-probe(「DOM 上有、清單沒有」)。
   * 兩邊同時紅的意義是:不是畫面漏了,是**登記表還在講上一版的實作**。
   *
   * 三顆鈕的重點是「各自導到不同的地方」—— 校準頁、講稿頁、浮層。
   */
  { key: key('dashboard', 'button', '前往校準'), step: 'dashboard', exempt: { category: EXEMPT_CATEGORY.NAVIGATION, reason: '快速上手第二步,只在沒有 profile 時出現;headless 環境的 profile 狀態取決於 seed' } },
  { key: key('dashboard', 'button', '到講稿頁'), step: 'dashboard', note: '快速上手第二步真的導到講稿頁' },
  { key: key('dashboard', 'button', '試跑提詞'), step: 'dashboard', note: '快速上手第三步真的把浮層開起來' },
  { key: idKey('dashboard', 'demo-script'), step: 'dashboard', note: '沒有講稿時,範例稿鈕真的建出講稿、開起浮層,並導到講稿頁' },
  // 第三輪:總覽的「最近的講稿」最多只列 3 則,原本沒有任何出口到全部的稿。
  { key: idKey('dashboard', 'scripts-see-all'), step: 'dashboard', note: '「查看全部」真的導到講稿頁(更早的講稿原本在 UI 裡沒有出口)' },
  { key: key('dashboard', 'button', '提詞'), step: 'dashboard', note: '列表其他講稿的提詞鈕' },
  // 這裡原本還有五筆準備度卡片(總覽的準備度橫幅 + 設定頁的展開/重查/複製/
  // 動作/忽略)。那一整套「先檢查 Ollama 與模型再開始」的前置檢查已經移除
  // (PreflightCard.tsx 與 lib/preflight.ts 都不在了),所以 dashboard|id:preflight-compact
  // 與 settings|id:preflight-* 都不會再被列舉到。留著它們的症狀是 probe-not-found
  // —— 而那一種紅燈最容易被誤讀成「有人把準備度卡片刪掉了」。

  // ───────────── 講稿 ─────────────
  { key: idKey('scripts', 'script-row'), step: 'scripts', note: '選取列表中的講稿,編輯器換成它的內容' },
  { key: key('scripts', 'button', '新講稿'), step: 'scripts', note: 'IndexedDB scripts 真的 +1' },
  { key: key('scripts', 'button', '匯入 .txt / .md'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.NATIVE_DIALOG, reason: '檔案選擇器是作業系統對話框,headless 點不到;匯入的解析由 e2e/scripts-import.spec.ts 以真實檔案覆蓋' } },
  { key: key('scripts', 'input:text', '搜尋講稿'), step: 'scripts', note: '列表真的被過濾' },
  // 排序列的 segmented control。**兩顆各登記一筆** —— 它們是兩個控制項,
  // 而效果是同一件事的兩面:清單順序。只登記一顆,另一顆就是覆蓋率的洞。
  // 為什麼不是豁免:排序是這個功能的全部效果,而且它在 headless 裡量得到
  // (造出 updatedAt 與 lastUsedAt 相反的兩份稿,看誰在第一列)。
  { key: idKey('scripts', 'scripts-order-edited'), step: 'scripts', note: '切回「最近編輯」:剛剛編輯的那份回到第一列(預設排序)' },
  { key: idKey('scripts', 'scripts-order-used'), step: 'scripts', note: '切到「最近使用」:用過的那份(即使很久沒編輯)排到第一列,那一列同時顯示「最後使用」時間' },
  { key: key('scripts', 'button', '建立第一份講稿'), step: 'scripts', note: '空狀態的建立鈕,scripts +1' },
  // 空狀態的第二條路(先看到成品再說)。它與總覽頁那顆 demo-script 做同一件事,
  // 但**是兩顆不同的控制項**(不同頁、不同文案):只登記其中一邊,
  // 另一邊就是覆蓋率的洞。
  { key: idKey('scripts', 'demo-script'), step: 'scripts', note: '空狀態的範例稿鈕真的建出講稿並開起浮層' },
  { key: key('scripts', 'input:text', '講稿標題'), step: 'scripts', note: '改名真的寫進 IndexedDB' },
  { key: key('scripts', 'button', '刪除這份講稿'), step: 'scripts', note: '確認後 scripts 真的 -1' },
  { key: key('scripts', 'button', '儲存'), step: 'scripts', note: '儲存後 dirty 消失、IndexedDB 內容是新的' },
  { key: key('scripts', 'button', '已儲存'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.SAME_CONTROL, reason: '與「儲存」同一顆鈕的 disabled 外觀;行為由「儲存」那條驗' } },
  { key: key('scripts', 'button', '開始提詞'), step: 'scripts', note: '浮層帶到編輯器裡的內容' },
  { key: key('scripts', 'button', '錄影提詞'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '需要真的開攝影機並寫入錄影檔;headless 的假攝影機不足以驗證輸出檔' } },
  { key: idKey('scripts', 'rec-stop'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '錄影迴圈的一部分,同上' } },
  { key: idKey('scripts', 'rec-pause'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '錄影迴圈的一部分,同上' } },
  { key: key('scripts', 'input:checkbox', '這次之後不再顯示倒數'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '只存在於錄影倒數的 3 秒內,且效果是寫 localStorage 偏好' } },
  { key: key('scripts', 'button', '關閉錄影預覽'), step: 'scripts', note: '預覽 modal 真的關掉' },
  { key: key('scripts', 'button', '開啟所在資料夾'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '會叫出作業系統的檔案總管視窗' } },
  // 逐字稿匯出(SRT,2026-11-08):效果 = 下載模型 + 真轉錄,headless 不做;
  // client 路由與 SRT 產生器由單元測試釘住(audio/__tests__/whisperClient.test.ts、export/__tests__/srt.test.ts)
  { key: key('scripts', 'button', '轉出逐字稿（SRT）'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '需要下載 Whisper 模型並真的轉錄影片;單元測試釘住 client 路由與 SRT 產生器,headless 不下載模型' } },
  { key: key('scripts', 'button', '「設定」頁'), step: 'scripts', note: '底欄連結,按了導航到設定頁(hash #/settings)' },
  { key: key('scripts', 'button', '匯出'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.NATIVE_DIALOG, reason: '系統儲存對話框,headless 點不到;內容與「儲存」是同一份 draft(章節標記含在內)' } },
  { key: key('scripts', 'button', '關閉'), step: 'scripts', note: '預覽 modal 的次要關閉鈕' },
  { key: idKey('scripts', 'script-body'), step: 'scripts', note: '編輯器內容真的寫進 IndexedDB(逐字稿→講稿的回流也靠它)' },

  /**
   * ───────────── 這裡原本是「錄音轉錄」與「面試練習」兩整段登記 ─────────────
   *
   * 共 23 筆,連同它們的 step(record / practice)一起移除,因為那兩個頁面
   * 已經不在產品裡 —— 錄音、雙軌逐字稿、AI 摘要、行動清單、出題與評分
   * 全部沒有呼叫端。
   *
   * 為什麼非刪不可:登記表的另一半意義是「這顆控制項應該被驗」。留著這 23 筆,
   * 對帳會在探針端報 probe-not-found(探針在對不存在的東西斷言)而紅燈;
   * 若連探針也一起留著,紅的會是「按鈕找不到」——兩種都在講一件已經不成立的事。
   *
   * 被移除的那幾條裡有兩條豁免寫得很好(系統音訊的 REAL_DESKTOP、「朗讀題目」的
   * BROWSER_ENGINE),它們的教訓留在這裡:豁免必須說明「為什麼量不到」,
   * 而那兩條的答案(需要實體桌面 / 發音來自作業系統)現在任何一條都不適用了。
   */

  // ───────────── 個人化校準 ─────────────
  { key: key('calibration', 'input:number', '瞳距（IPD），單位毫米'), step: 'calibration', note: '改 IPD 真的改變推導出的視距' },
  { key: key('calibration', 'button', '中文'), step: 'calibration', note: '切換朗讀文語言' },
  { key: key('calibration', 'button', 'English'), step: 'calibration', note: '同上' },
  { key: key('calibration', 'button', '中英混排'), step: 'calibration', note: '同上' },
  { key: key('calibration', 'button', '重新量測 / 手動修改'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '校準 step2 三段式(finalPhase)在 headless 不可達;需要真攝影機 + profile 已寫入' } },
  { key: key('calibration', 'button', '重新量測'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '校準 step2 三段式(finalPhase)在 headless 不可達;需要真攝影機 + profile 已寫入' } },
  { key: key('calibration', 'button', '修改'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '校準 step2 三段式(finalPhase)在 headless 不可達;需要真攝影機 + profile 已寫入' } },
  { key: key('calibration', 'button', '去校正'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '校準 step2 三段式(finalPhase)在 headless 不可達;需要真攝影機 + profile 已寫入' } },
  { key: key('calibration', 'button', '重新校正'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '校準 step2 三段式(finalPhase)在 headless 不可達;需要真攝影機 + profile 已寫入' } },
  { key: key('calibration', 'button', '開啟攝影機偵測'), step: 'calibration', note: '假攝影機下影格真的有在流(臉部量測另計)' },
  { key: key('calibration', 'input:number', '觀看距離（手動輸入會覆蓋相機量測），單位公分'), step: 'calibration', note: '手動距離真的進到下一步的推導' },
  { key: key('calibration', 'button', '用手動距離繼續'), step: 'calibration', note: '真的進到 step 1' },
  { key: key('calibration', 'button', '開始朗讀'), step: 'calibration', note: '按下後真的開始收音(假麥克風);語速數值本身需要 Whisper,不在這一條的斷言範圍' },
  { key: key('calibration', 'button', '再測一次'), step: 'calibration', note: '同一顆收音鈕的已量測態(rateResult 有值):按下重開收音。渲染在 calibration/step1-rated' },
  { key: key('calibration', 'button', '唸完了'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.MODEL_DOWNLOAD, reason: '同上一條:停止朗讀後要跑 Whisper 才會有語速結果' } },
  { key: key('calibration', 'button', '跳過語速量測'), step: 'calibration', note: '沒有量測也能進 step 2(cpm 走備援):沒有麥克風/權限被拒者的出口,與「下一步」互斥渲染' },
  { key: key('calibration', 'button', '下一步'), step: 'calibration', note: '真的進到 step 2' },
  { key: key('calibration', 'button', '−'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: 'calibration headless unreachable' } },
  { key: key('calibration', 'button', '+'), step: 'calibration', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: 'calibration headless unreachable' } },
  { key: key('calibration', 'button', '套用個人化設定'), step: 'calibration', note: 'settings.personal.profile 真的寫入並導向設定頁' },
  { key: key('calibration', 'button', '回上一步'), step: 'calibration', note: '真的退回上一個 step' },

  // ───────────── 設定 ─────────────
  // 頁首的區塊目錄(七顆 chip)。七顆共用一個 data-effect-id:它們的效果是
  // 同一種(捲到對應區塊),逐顆登記會產生七筆只差區塊名的登記項,而區塊
  // 一增減就要改七行 —— 那種登記表最後只會被抄成一份沒有意義的清單。
  { key: idKey('settings', 'settings-toc'), step: 'settings', note: '目錄的區塊鈕按下去真的捲到那一區(主區的捲動位置改變)' },
  { key: idKey('settings', 'stt-engine'), step: 'settings', note: '辨識引擎切換真的寫進 settings.stt.engine' },
  // 這裡原本還有三筆:AI 供應商(settings|id:provider)、情境按鈕(scene)與
  // Panic framing(panic-mode)。三者都是「AI 助理」那一區的控制項,而那一區
  // 已經隨 LLM 路徑整條移除 —— 供應商概念本身也不在了。
  // 「複製診斷報告」。同一顆鈕在有報告時是「複製診斷報告」、沒有時是 disabled,
  // 而那與「儲存/已儲存」的 disabled 面同一類,不需要單獨一筆。
  // 探針驗的是「剪貼簿真的拿到報告」並且「報告裡沒有敏感欄位」。
  { key: idKey('settings', 'copy-diagnostics'), step: 'settings', note: '剪貼簿真的拿到診斷報告,且報告不含金鑰與逐字稿' },
  // 「匯出診斷包」。效果 = 主程序真的組出 zip 並寫到使用者選的位置(對話框以 stub 取代)。
  { key: idKey('settings', 'export-diagnostics-bundle'), step: 'settings', note: '按下去後,選定的路徑真的出現一個 zip,內含 README／診斷報告／系統資訊三份必備檔' },
  // 「回報問題」。效果是**開啟系統瀏覽器** + 把報告放進剪貼簿 ——
  // 前者 headless 攔不到(與「開啟記錄資料夾」同一類),
  // 後者不是本 App 的邏輯。這一顆真正會出錯的部分是 **URL 的內容**
  // (長度上限、不含自由文字、預填摘要),而那由 shared/observability 的
  // buildIssueUrl 單元測試覆蓋 —— 探針在這裡只能重驗一次已經被單測殺住的事。
  // 理由在 2026-10-17 改寫:原本寫「剪貼簿由作業系統提供,不是本 App 的邏輯」——
  // 而那一句現在已知是假的。寫入是**我們自己的權限 handler** 在管的,而它一度
  // 把 clipboard-sanitized-write 一起拒掉(三顆複製鈕全滅,見 permissions.ts)。
  // 仍然不能在這支稽核裡量:這顆鈕同時會開系統瀏覽器(headless 攔不到)。
  { key: idKey('settings', 'report-issue'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.BROWSER_ENGINE, reason: '開啟系統瀏覽器(headless 攔不到);剪貼簿那一半由 e2e/clipboard-copy.spec.ts 真實點擊、讀回內容驗;URL 的內容由 shared/observability 的單元測試覆蓋' } },
  /**
   * 「刪除所有本機資料」(設定 → 疑難排解)。
   * *   它是**不可逆的全毀**:按下去會清掉講稿/設定/介面偏好/金鑰/日誌/模型快取,
   * 然後 `app.relaunch()`。掛在稽核裡跑的話:
   *   1. 稽核視窗會在斷言到之前消失(探針沒有東西可以量);
   *   2. 它會把後續每一步的**種子資料**一起刪掉 —— 於是後面十幾條探針
   *      全部失敗,看起來像十幾個產品缺陷,而實際上是一次刻意的最終動作。
   *
   * 行為本身有兩個單元測試檔守著,而且斷言的是「真的不見了」而不是「呼叫過刪除 API」:
   *   src/main/__tests__/localData.test.ts(真的 fs,真的暫存目錄)
   *   src/renderer/src/lib/__tests__/wipeLocalData.test.ts(fake-indexeddb + 儲存替身)
   * 兩者都逐項比對 shared/localData 的清單,所以「說明文字說會刪、其實沒刪」會紅。
   */
  { key: idKey('settings', 'delete-all-data'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '清光所有資料後 app.relaunch();會終止稽核視窗並刪掉後續探針的種子資料。行為由 localData / wipeLocalData 兩個單元測試覆蓋' } },
  // 鍵名要跟畫面上的字一樣:「分享前模擬測試」。
  // 上一版寫成「模擬分享畫面」—— 而列舉端永遠不會產生那個字串,
  // 於是這一筆登記從未對應到任何東西(它不報錯,只是安靜地什麼也沒覆蓋)。
  // 它量得到的原因不是假裝置:主程序自己呼叫 desktopCapturer.getSources(見
  // src/main/ipc.ts),不經過 renderer 的螢幕擷取權限,所以 headless 也拿得到畫面。
  { key: key('settings', 'button', '分享前模擬測試'), step: 'settings', note: '畫面真的多出一張擷取縮圖(由主程序的 desktopCapturer 直接截圖)' },
  { key: key('settings', 'button', '重新校準'), step: 'settings', note: '導航到校準頁' },
  { key: key('settings', 'button', '開始校準'), step: 'settings', note: '導航到校準頁' },
  { key: key('settings', 'button', '開啟記錄資料夾'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '會叫出作業系統的檔案總管' } },
  { key: key('settings', 'button', '匯出備份'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.NATIVE_DIALOG, reason: '存檔對話框;備份內容本身由 audit 的 backup.probe 與 e2e/backup.spec.ts 覆蓋' } },
  { key: key('settings', 'button', '還原備份'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.NATIVE_DIALOG, reason: '開檔對話框;還原語意由 backup.restore 探針覆蓋' } },
  { key: idKey('settings', 'switch'), step: 'settings', note: '每一個開關都必須真的翻轉它對應的設定' },

  // ── 設定頁:提詞浮層的外觀欄位 ──
  // 六個滑桿各驗一次(方向鍵一步 → 資料層跟著動)。
  { key: key('settings', 'input:range', '精簡列大小'), step: 'settings', note: '拖動真的寫進 overlay.pillScale' },
  { key: key('settings', 'input:range', '字體大小'), step: 'settings', note: '拖動真的寫進 overlay.fontSize' },
  { key: key('settings', 'input:range', '滾動速度'), step: 'settings', note: '拖動真的寫進 overlay.paceCpm(字/分)' },
  { key: key('settings', 'input:range', '語速倍率'), step: 'settings', note: '拖動真的寫進 overlay.rate' },
  { key: key('settings', 'input:range', '行距'), step: 'settings', note: '拖動真的寫進 overlay.lineHeight' },
  { key: key('settings', 'input:range', '不透明度'), step: 'settings', note: '拖動真的寫進 overlay.opacity' },
  { key: key('settings', 'input:range', '欄寬（每行最多幾個字）'), step: 'settings', note: '拖動真的寫進 overlay.columnChars(0 = 跟著浮層寬度)' },
  { key: key('settings', 'input:range', '播放倒數'), step: 'settings', note: '拖動真的寫進 overlay.playCountdown(0 = 關閉)' },
  { key: key('settings', 'input:range', '字間距'), step: 'settings', note: '拖動真的寫進 overlay.letterSpacing(0 = 預設)' },
  { key: key('settings', 'input:range', '定時捲動（目標時長）'), step: 'settings', note: '拖動真的寫進 overlay.timedScrollMin(0 = 關閉)' },
  { key: key('settings', 'button', '連續捲動'), step: 'settings', note: '選了真的把 overlay.displayMode 換成 scroll' },
  { key: key('settings', 'button', '逐句短語'), step: 'settings', note: '同上,phrase' },
  { key: key('settings', 'button', '重點要點'), step: 'settings', note: '同上,bullet(浮層的上下一個重點只在這個模式存在)' },
  { key: key('settings', 'button', '逐詞高亮'), step: 'settings', note: '同上,karaoke' },

  // ── 設定頁:雲端辨識的三個欄位 ──
  // 以 data-effect-id 當身分,而不是可及名稱:「API Key」與「模型」這兩個字
  // 在畫面上出現過不只一次,用名稱的話 `.first()` 永遠拿到前一組,
  // 而那種錯誤會把一顆好的控制項記成壞的(實際發生過)。
  { key: idKey('settings', 'stt-base-url'), step: 'settings', note: '寫進 stt.cloud.baseUrl' },
  { key: idKey('settings', 'stt-model'), step: 'settings', note: '寫進 stt.cloud.model' },
  { key: idKey('settings', 'stt-api-key'), step: 'settings', note: '金鑰寫進作業系統安全儲存(sttApiKey)' },
  // 這裡原本還有 AI 助理那一組(ai-base-url / ai-model / ai-api-key /
  // ollama-model 以及「Ollama 位址」欄位)。雲端辨識那一組留著,因為語音跟讀
  // 仍然可以走 OpenAI 相容端點;AI 助理那一組整個區塊不見了,
  // 同一組欄位名(「Ollama 位址」「API Key」)在畫面上已經沒有第二份,
  // 因此上一段「兩組欄位名稱相同所以要用 id」的理由也只剩下一半 —— id 仍然留著,
  // 因為它是穩定的身分,而名稱不是。

  // ── 設定頁:五個熱鍵下拉 + 兩個辨識下拉 ──
  // (原本是六個熱鍵:第六個是 Panic 救援的 Alt+P,隨 AI 救援整條移除。)
  { key: key('settings', 'select', '顯示 / 隱藏浮層'), step: 'settings', note: '寫進 hotkeys.toggleOverlay' },
  { key: key('settings', 'select', '隱藏浮層'), step: 'settings', note: '寫進 hotkeys.hideOverlay' },
  { key: key('settings', 'select', '播放 / 暫停'), step: 'settings', note: '寫進 hotkeys.playPause' },
  { key: key('settings', 'select', '加快語速'), step: 'settings', note: '寫進 hotkeys.speedUp' },
  { key: key('settings', 'select', '減慢語速'), step: 'settings', note: '寫進 hotkeys.speedDown' },
  { key: key('dashboard', 'button', '開始自檢'), step: 'dashboard', exempt: { category: EXEMPT_CATEGORY.COVERED_BY_E2E, reason: 'e2e/precheck-card.spec.ts:真的按下去、9 項逐項出現狀態、複製報告寫進剪貼簿' } },
  { key: key('scripts', 'button', '匯入講稿'), step: 'scripts', exempt: { category: EXEMPT_CATEGORY.NATIVE_DIALOG, reason: '開啟系統檔案選擇器(headless 點不到);各格式的解析、預覽與上限由 e2e/scripts-import-formats.spec.ts 以真實檔案覆蓋' } },
  { key: idKey('settings', 'replay-tour'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.COVERED_BY_E2E, reason: 'e2e/onboarding-tour.spec.ts:跳過後不再出現、按「重播新手引導」後真的再出現' } },
  { key: key('settings', 'button', '重設一次性提示'), step: 'settings', note: 'localStorage 的三個「不再顯示」鍵被清掉' },
  { key: key('settings', 'button', '手動覆寫'), step: 'settings', note: '按了出現手動 DPI 輸入欄' },
  { key: key('settings', 'input:number', '螢幕對角線，單位英寸'), step: 'settings', note: '填對角線並套用 → localStorage screen-dpi 寫入換算值' },
  { key: key('settings', 'button', '套用'), step: 'settings', note: '以對角線換算 dpi 並寫入 screen-dpi' },
  { key: key('settings', 'input:number', '手動覆寫螢幕 dpi'), step: 'settings', note: '填 dpi 並按手動覆寫 → screen-dpi = 該值(manual)' },
  { key: key('settings', 'button', '開啟貼鏡浮層'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '需要真的開浮層視窗並開攝影機' } },
  { key: key('settings', 'button', '鎖定目前浮層位置'), step: 'settings', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '同上;且需要浮層已開' } },
  { key: key('overlay', 'button', '«上一章'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.COVERED_BY_E2E, reason: 'e2e/overlay-chapters.spec.ts:跳章後捲動位置與章節徽章真的改變' } },
  { key: key('overlay', 'button', '»下一章'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.COVERED_BY_E2E, reason: 'e2e/overlay-chapters.spec.ts:跳章後捲動位置與章節徽章真的改變' } },
  { key: key('settings', 'select', '上一章'), step: 'settings', note: '寫進 hotkeys.prevChapter' },
  { key: key('settings', 'select', '下一章'), step: 'settings', note: '寫進 hotkeys.nextChapter' },
  { key: key('settings', 'select', '語言'), step: 'settings', note: '寫進 stt.language' },
  { key: key('settings', 'select', '本地模型'), step: 'settings', note: '寫進 stt.localModel' },

  // ───────────── 側欄:熱鍵衝突提示 ─────────────
  // 這一顆是**條件式**的:它只在 conflicts.length > 0 時才渲染,也就是
  // 「某顆全域熱鍵被別的程式搶走、註冊失敗」的時候。同一台機器上,
  // 前一個 Electron 實例還沒釋放熱鍵就會讓它出現 —— 實測同一份程式碼
  // 連跑兩次稽核,一次有、一次沒有。
  //
  // 它在這裡而不是「隨便找個探針量一下」的原因:
  //   - 覆蓋率規則分得很清楚 ——「登記了但這輪沒出現」不是問題(那正是
  //     條件式控制項的正常狀態),「出現在畫面上卻沒登記」才是洞。
  //   - 要可靠地量它,得先**人為製造**一個衝突(自己占用同一組熱鍵),
  //     那是在測量端做文章,量到的不是產品。
  // 所以誠實地登記它,並寫明它為什麼在這個環境裡不必有探針。
  { key: idKey('hotkeys', 'hotkey-conflict'), step: 'dashboard', exempt: { category: EXEMPT_CATEGORY.REAL_DESKTOP, reason: '只在真的有熱鍵被別的程式占用時才渲染(同一台機器連跑兩次稽核結果不同)。要量它必須先自己占用同一組全域熱鍵,那是量測端做文章;它的行為(導航到設定頁)由 audit-states 的 A7 那一格驗(那裡有熱鍵衝突的稽核橋)' } },

  // ───────────── 更新待安裝橫幅(App 層,四個頁面共用) ─────────────
  //
  // 這一組的登記事先要回答一個問題:「已下載更新」在稽核環境裡**永遠不會**
  // 自然出現(要真的下載一個更新),所以這兩顆鈿從來沒有被列舉過 ——
  // 一個只存在五秒鐘的橫幅,錯過那五秒鐘就等於從未被量過。
  //
  // 所以不是把它標成豁免(那會把「從未被量過」寫進登記表然後假裝它不存在),
  // 而是加了一個稽核橋 `update.downloaded` 把它排出來,並且真的量:
  //   update-banner   : 按下去會 app.relaunch()+quit —— 量它就等於量掉稽核自己,
  //                     所以誠實地豁免(分類是「會終止稽核視窗本身」那一類)
  //   update-dismiss  : 「稍後」真的把橫幅收掉,而且換頁之後仍是關閉的
  //                     (換頁那一步同時證明它不是設定頁專屬的)
  // 兩顆共用 scope="update" —— 沒有它的話四個頁面會各算成一顆,那是假的。
  { key: idKey('update', 'update-banner'), step: 'update', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '「重新啟動以更新」會 app.relaunch()+quit —— 它會終止稽核視窗本身,所以不能按;同一顆橫幅的「真的會出現、而且出現在非設定頁」由 update-dismiss 那條一起量(橫幅沒渲染時那顆鈕按不到,是同一個失效)' } },
  { key: idKey('update', 'update-dismiss'), step: 'update', note: '「稍後」真的把橫幅收掉,而且換頁之後仍是關閉的(證明它不是設定頁專屬)' },
  // 「稍後」之後的側欄復原入口:dismissed 時橫幅消失,但「已下載更新」這個事實
  // 仍然成立(autoInstallOnAppQuit 還在)。入口是 dismiss 後唯一看得到它的地方,
  // 所以它有自己的探針:按「稍後」之後側欄必須出現含版本號的入口。
  // 條件函式本身(updateEntryVisible)另有單元測試 —— 這裡量的是 App 真的接了線。
  { key: idKey('update', 'update-reentry'), step: 'update', note: '按「稍後」後,側欄出現「已下載更新 vX —— 重新啟動以安裝」入口(dismiss 後唯一看得到更新提示的地方)' },

  // ───────────── 浮層 ─────────────
  { key: key('overlay', 'button', '播放'), step: 'overlay', note: '捲動位置真的前進' },
  { key: key('overlay', 'button', '暫停'), step: 'overlay', note: '捲動位置真的停住' },
  { key: key('overlay', 'button', '收合成精簡列'), step: 'overlay', note: 'surface 真的變 pill 且設定寫入' },
  { key: key('overlay', 'button', '展開完整面板'), step: 'overlay', note: 'surface 真的回到 expanded' },
  { key: key('overlay', 'button', '速度 +'), step: 'overlay', note: 'overlay.paceCpm 真的 +20 字/分' },
  { key: key('overlay', 'button', '速度 -'), step: 'overlay', note: 'overlay.paceCpm 真的 -20 字/分' },
  { key: key('overlay', 'button', '模式'), step: 'overlay', note: 'overlay.displayMode 真的切換' },
  { key: key('overlay', 'button', 'A+'), step: 'overlay', note: 'overlay.fontSize 真的變大(鈕上文字是 A+;title 是「字體放大」)' },
  { key: key('overlay', 'button', 'A-'), step: 'overlay', note: 'overlay.fontSize 真的變小' },
  { key: key('overlay', 'button', '更多'), step: 'overlay', note: '「更多」選單真的開/關(role=menu 出現、aria-expanded 同步)' },

  // ───────────── 對話框 / toast / 崩潰 ─────────────
  { key: idKey('dialog', 'confirm-ok'), step: 'dialogs', note: '確認鈕真的執行破壞性操作' },
  { key: idKey('dialog', 'confirm-cancel'), step: 'dialogs', note: '取消鈕必須完全不改變資料(負向斷言)' },
  { key: key('toast', 'button', '關閉通知'), step: 'toast', note: 'toast 真的被移除' },
  // 可行動錯誤的按鈕(「前往設定」…)。它的**名稱會變**
  // —— 同一顆鈕依錯誤碼顯示不同的 label —— 所以必須用 data-effect-id。
  // 探針驗的是「按下去真的換頁」而不是「按下去沒有反應」。
  { key: idKey('toast', 'toast-action'), step: 'toast', note: '錯誤 toast 的行動按鈕真的導到那一頁' },
  { key: key('crash', 'button', '重新載入'), step: 'crash', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '重載會終止稽核視窗本身;由 e2e/error-boundary.spec.ts 覆蓋' } },
  { key: key('crash', 'button', '複製錯誤詳細資料'), step: 'crash', note: '剪貼簿真的拿到診斷內容' },
  { key: key('crash', 'button', '開啟記錄資料夾'), step: 'crash', exempt: { category: EXEMPT_CATEGORY.DESTRUCTIVE_WINDOW, reason: '會叫出作業系統的檔案總管' } },

  // ───────────── 側欄導航(四頁) ─────────────
  // 這一組必須與 App.tsx 的 NAV 陣列逐項相同:側欄是 nav|button|<label> 的
  // 身分來源,少一筆就是「有一個頁面沒有探針」,多一筆就是 probe-not-found。
  { key: key('nav', 'button', '總覽'), step: 'nav', note: 'hash 與 main 內容都真的換了' },
  { key: key('nav', 'button', '提詞講稿'), step: 'nav', note: '同上' },
  { key: key('nav', 'button', '個人化校準'), step: 'nav', note: '同上' },
  { key: key('nav', 'button', '設定'), step: 'nav', note: '同上' },

  // ───────────── 浮層工具列(第二輪補上的) ─────────────
  { key: key('overlay', 'button', '隱藏'), step: 'overlay', note: '浮層真的收起來' },
  { key: key('overlay', 'button', '關閉'), step: 'overlay', note: '同上(同一條 overlayHide)' },
  { key: key('overlay', 'button', '貼鏡模式'), step: 'overlay', note: 'surface 真的變 lens' },
  // 第三輪:主視窗關閉後,這顆鈕是回主視窗的唯一入口(沒有 tray、沒有工作列
  // 圖示,原本唯一的重建路徑是「再啟動一次 App」)。
  { key: idKey('overlay', 'overlay-show-main'), step: 'overlay', note: '主視窗被藏起來之後,按鈕把它帶回前景(工具列與空狀態兩處共用同一個 id)' },
  /**
   * 貼鏡形態專屬的四顆。
   *
   * 上一版它們全部被報成「沒有探針」,因為登記表裡只有「貼鏡模式」那條 ——
   * 而貼鏡形態的工具列是**另一套按鈕**:三顆角落吸附 + 退出。
   * 「退出貼鏡模式」與「貼鏡模式」是同一個動作的兩面(同一條行為),
   * 而角落吸附三顆是真的視窗移動(量的是 bounds,不是自己說什麼)。
   */
  { key: key('overlay', 'button', '退出貼鏡模式'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.SAME_CONTROL, reason: '與「貼鏡模式」同一個切換的「已在貼鏡中」外觀;行為由那一條驗(surface lens → expanded)' } },
  { key: key('overlay', 'button', '↖ 左上'), step: 'overlay', note: '視窗真的移到螢幕左上角(bounds 改變)' },
  { key: key('overlay', 'button', '↑ 上中'), step: 'overlay', note: '視窗真的移到螢幕上緣正中' },
  { key: key('overlay', 'button', '↗ 右上'), step: 'overlay', note: '視窗真的移到螢幕右上角' },
  /**
   * 凝視錨點兩顆(DESIGN_RESEARCH P0-1)。可見文字是身分(與角落三顆同一套規則):
   * 「已鎖定=綠」刻意**不**改文字 —— 改了就會在鎖定後產生第二個身分,登記表
   * 對不上,而那種紅燈出現在幾分鐘後的另一支稽核裡。
   */
  { key: key('overlay', 'button', '◎ 鎖定'), step: 'overlay', note: '鎖定後 gazeInfo.anchored false → true(錨點真的寫進設定,資料層證據)' },
  { key: key('overlay', 'button', '◉ 鏡頭'), step: 'overlay', note: '未鎖定退回上中 + 鎖定後吸附回錨點(bounds 兩段都變)' },
  // 無障礙名稱來自鈕上的文字(↺),不是 title(回到開頭)—— 以列舉端會產生的那個為準。
  // 寫 title 的話兩邊都說得通,只是永遠對不上(而那種錯不會自己浮出來)。
  { key: key('overlay', 'button', '↺'), step: 'overlay', note: '捲動位置真的回到 0' },
  { key: key('overlay', 'button', '下一個重點'), step: 'overlay', note: '捲動位置真的前進' },
  { key: key('overlay', 'button', '上一個重點'), step: 'overlay', note: '捲動位置真的後退' },
  { key: key('overlay', 'button', '鏡像'), step: 'overlay', note: 'overlay.mirror 真的翻轉' },
  { key: key('overlay', 'button', '螢幕擷取隱形'), step: 'overlay', note: 'overlay.captureProtected 真的翻轉' },
  { key: key('overlay', 'button', '滑鼠穿透'), step: 'overlay', note: 'overlay.clickThrough 真的翻轉' },
  { key: key('overlay', 'button', '浮層置頂置中'), step: 'overlay', note: '視窗 bounds 真的回到主螢幕上緣正中' },
  /**
   * 這裡原本還有六筆:「開啟/關閉『該你說話了』提示」(overlay.turnYield)、
   * 「開啟即時教練」與它的已開啟外觀(overlay.coaching)、以及教練提示條的
   * 靜音與恢復兩顆(coaching-mute / coaching-unmute)。
   *
   * 那兩組開關與整條即時教練(語速過快 / 填充詞 / 冷場 / 打斷)都不在產品裡了。
   * 它們原本是這裡寫得最用力的兩段登記——尤其是「兩顆互補、少登記一顆就
   * 有一半永遠沒有人驗」那段推理——但推理服務的是已經不存在的東西,
   * 留著只會讓對帳兩邊同時紅。
   */
  { key: key('overlay', 'button', '語音跟讀'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.MODEL_DOWNLOAD, reason: '跟讀需要本地 Whisper 模型 + 真麥克風才能判斷「唸到哪」' } },
  { key: key('overlay', 'button', '語速 +'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.MODEL_DOWNLOAD, reason: '語速基準來自個人校準(需要 Whisper 量出語速),未校準時按鈕停用' } },
  { key: key('overlay', 'button', '語速 -'), step: 'overlay', exempt: { category: EXEMPT_CATEGORY.MODEL_DOWNLOAD, reason: '同上' } },
  { key: key('overlay', 'button', '⏱定時捲動'), step: 'overlay', note: '按一次 timedScrollMin 循環到下一個時長' },
]

/** 登記表的索引(基礎鍵 → 條目)。重複登記同一個鍵在載入時就是錯誤。 */
export function buildRegistry(controls = CONTROLS) {
  const map = new Map()
  const dup = []
  for (const c of controls) {
    const k = baseKey(c.key)
    if (map.has(k)) dup.push(k)
    map.set(k, c)
  }
  if (dup.length) throw new Error(`effect-inventory 有重複登記的控制項:${dup.join(', ')}`)
  return map
}

/**
 * 頁面內的控制項列舉。
 *
 * **這支函式的原始碼會被序列化送進頁面執行**(與 domAudit 同一個契約):
 * 不得引用模組層級的識別字,也不得用 Node API。所以它完全自足。
 *
 * 回傳的 key 規則必須與上面的 key()/idKey() 一致 —— 這是整個覆蓋率檢查的
 * 唯一接縫,改這裡就要改那裡(反之亦然)。
 */
/**
 * 列舉。引數是一個物件而不是兩個參數:page.evaluate(fn, arg) 只傳一個引數,
 * 兩個參數的簽名會讓 scope 永遠是 undefined —— 而那會讓對話框狀態把整頁
 * 的控制項都算進來(一個安靜的錯誤,不會有人發現)。
 */
export function ENUMERATE({ pageId, scope }) {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim()
  /**
   * title 的收斂規則。**必須與 audit 端點擊時的比對規則一模一樣** ——
   * 兩邊不一致的症狀是:對帳說某顆控制項有登記,而點擊卻點到另一顆
   * (實際發生過:浮層的「關閉(浮層)」被 `startsWith('關閉')` 誤配到另一顆
   * 名字也以「關閉」開頭的鈕,於是量到的「按了關閉但浮層還在」是假的)。
   */
  const cutTitle = (title) => {
    const cut = title.split(/[（(:：]/)[0].trim()
    return cut.length >= 2 ? cut : title
  }
  // 範圍:對話框與 toast 只掃它們自己那一塊。
  // 不這樣做的話,對話框開著時底下整頁的控制項都會被算成「dialog 這一頁」的
  // 控制項 —— 於是覆蓋率會出現一堆不存在的東西(而它們其實已經在各自的頁上被算了)。
  const root_ = scope ? document.querySelector(scope) : document
  if (!root_) return []
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return false
    let n = el
    while (n && n !== document.documentElement) {
      const cs = getComputedStyle(n)
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false
      n = n.parentElement
    }
    return true
  }
  const roleOf = (el) => {
    const tag = el.tagName.toLowerCase()
    if (tag === 'select') return 'select'
    if (tag === 'textarea') return 'textarea'
    if (tag === 'input') return 'input:' + (el.getAttribute('type') || 'text').toLowerCase()
    const role = el.getAttribute('role')
    if (role === 'menuitem') return 'button' // 「更多」選單項目:對帳時等同浮層上的按鈕
    if (role) return role
    return 'button'
  }
  /**
   * 可及名稱。
   *
   * 工具列的 title 帶著捷徑與狀態(「暫停(空白鍵)」、
   * 「語速 -（1×＝你的個人語速 240 字/分）」)——那些字串一變,key 就跟著變,
   * 於是覆蓋率永遠對不上。所以**只對來自 title 的名稱**做一次收斂:
   * 在第一個括號或冒號處切斷。
   *
   * 只處理 title 的理由:那是唯一一個「作者會把補充說明寫進去」的欄位。
   * textContent 與 aria-label 是內容本身(「關閉通知」、「開始提詞」),
   * 在那裡切字會把不同的控制項壓成同一個 key。
   */
  /**
   * 浮層「更多」選單裡的項目(data-more-item):穩定的稽核名稱。
   * 這些控制項原本是工具列上的按鈕,登記表與探針用的是當時的名字(A+、↺、螢幕擷取隱形…);
   * 搬進選單後 DOM 的文字變成選單用的短標籤(字體放大、回到開頭、擷取隱形),
   * 為了不讓登記表與每一支探針各改一遍而漂移,列舉端在這裡明確對照回登記名。
   * (選單關著時 DOM 裡沒有它們 —— 稽核端會先打開「更多」再列舉,見 audit-effects 的 scan。)
   */
  const MORE_ITEM_AUDIT_NAME = {
    'font-up': 'A+',
    'font-down': 'A-',
    mirror: '鏡像',
    recenter: '浮層置頂置中',
    lens: '貼鏡模式',
    capture: '螢幕擷取隱形',
    'click-through': '滑鼠穿透',
    restart: '↺'
  }
  const nameOf = (el) => {
    const moreItem = el.getAttribute('data-more-item')
    if (moreItem && MORE_ITEM_AUDIT_NAME[moreItem]) return MORE_ITEM_AUDIT_NAME[moreItem]
    const label = el.closest('label')
    const tag = el.tagName.toLowerCase()
    const aria = norm(el.getAttribute('aria-label'))
    /**
     * <select> 的 textContent 是**所有選項的文字串在一起**。
     * 先前的規則(文字優先)會把五個熱鍵下拉變成
     * `settings|select|Ctrl+Alt+TCtrl+Alt+PCtrl+Shift+SpaceCtrl+Alt+0` —— 一個
     * 既讀不懂、又會隨選項清單變動的字串,而那正是本檔開頭說要避免的漂移。
     * 有 aria-label 的下拉一律用它;沒有的話退回 title,再退回目前選中的選項。
     */
    if (tag === 'select') {
      if (aria) return aria
      const title = norm(el.getAttribute('title'))
      if (title) return cutTitle(title)
      const selected = norm(el.selectedOptions?.[0]?.textContent)
      return selected || '(無名稱)'
    }
    /**
     * <textarea> 的 textContent 是**使用者打進去的內容**，不是身分。
     *
     * 這裡原本走「文字優先」，於是鍵變成
     * `scripts|textarea|內容:稽核講稿二。這是一段夠長的示範內容。` ——
     * **內容一改，key 就跟著改**，登記表永遠對不上。
     * 實測症狀：登記表寫的是 `scripts|textarea|(無名稱)`，而列舉出來的是
     * `scripts|textarea|內容:…`，於是這顆控制項每次都被報成
     * 「有登記，但沒有任何一個被宣告的狀態裡出現過它」。
     *
     * 這正是本檔開頭寫著要避免的那種漂移，只是它不是來自 title 的補充說明，
     * 而是來自**使用者的資料**。textarea 的可及名稱只能來自
     * aria-label / title / placeholder，沒有的話就是「沒有名字」。
     */
    if (tag === 'textarea') {
      if (aria) return aria
      const title = norm(el.getAttribute('title'))
      if (title) return cutTitle(title)
      return norm(el.getAttribute('placeholder')) || '(無名稱)'
    }
    const text = norm(el.textContent)
    if (text) return text
    if (aria) return aria
    const title = norm(el.getAttribute('title'))
    if (title) return cutTitle(title)
    return (
      norm(el.getAttribute('placeholder')) ||
      norm(el.value) ||
      (label ? norm(label.textContent) : '') ||
      '(無名稱)'
    )
  }

  const selector =
    'button, a[href], input:not([type=hidden]), select, textarea, [role=switch], [role=button], [role=checkbox], [role=tab]'

  /**
   * 控制項的歸屬範圍。
   *
   * 側欄與 toast 是**跨頁面的同一個元件**(側欄每一頁都有;toast 疊在任何
   * 頁面上)。以「你現在在哪一頁」當 key 的話,同一顆
   * 控制項會在四個頁面上被算成四顆 —— 覆蓋率會出現十幾筆假的「沒有探針」,
   * 而真正的缺口會埋在裡面看不出來。
   * 有 data-effect-scope 的祖先時,範圍以它為準(元件作者明確說「我跟頁面無關」)。
   */
  const scopeOf = (el) => {
    const owner = el.closest('[data-effect-scope]')
    return owner ? owner.getAttribute('data-effect-scope') : pageId
  }

  const out = []
  for (const el of Array.from(root_.querySelectorAll(selector))) {
    // label 內的輸入框:使用者實際點的是整個 label(與 domAudit 的 isSmallTarget 同一條理由),
    // 所以以 label 為控制項,裡面的 input 不另外算一顆 —— 否則同一個開關會被算兩次,
    // 而覆蓋率會出現一個永遠沒有探針的「影子控制項」。
    const label = el.closest('label')
    const target = label && label.querySelector('input') === el ? label : el
    if (!visible(target)) continue

    const scopePage = scopeOf(target)
    const effectId = target.getAttribute('data-effect-id')
    if (effectId) {
      out.push({ key: `${scopePage}|id:${effectId}`, role: 'dataeffect', name: effectId, disabled: false, byId: true })
      continue
    }

    const role = label && target === label ? 'label:' + (el.getAttribute('type') || 'checkbox').toLowerCase() : roleOf(target)
    out.push({
      key: `${scopePage}|${role}|${nameOf(target)}`,
      role,
      name: nameOf(target),
      disabled: target.disabled === true || target.getAttribute('aria-disabled') === 'true',
      byId: false
    })
  }

  // 重複的鍵加上序號(列表的每一列),基礎鍵不變。
  const seen = new Map()
  for (const c of out) seen.set(c.key, (seen.get(c.key) || 0) + 1)
  const idx = new Map()
  return out.map((c) => {
    if (seen.get(c.key) === 1) return c
    const n = (idx.get(c.key) || 0) + 1
    idx.set(c.key, n)
    return { ...c, key: `${c.key}#${n}` }
  })
}
