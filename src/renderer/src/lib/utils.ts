export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

/**
 * formatTransport — 浮層時間列的文案(已播 / 剩餘)。
 *
 * 為什麼要抽成純函式而不是寫在 JSX 裡:原寫法是
 *   `{formatDuration(elapsedSec)} / -{formatDuration(remainingMs / 1000)}`
 * 它在播完時顯示 `0:00 / -0:00` —— 一個負的零,而且沒有任何規則會把
 * 「合法的字串」判成缺陷(audit-ui 六支全綠,這一幕還是稽核自己截圖留下來的:
 * journey 報告的 notes 有 `"0:00 / -0:00"`)。抽出來之後,
 * 「剩餘 0 秒」與「剩餘是負值」這兩件事由測試釘住,不再靠肉眼。
 *
 * 三個決定:
 *   - 負號拿掉。`-1:48` 是「倒數」的常見寫法,但畫面上同時有兩個數字時,
 *     那個減號讀起來像「負的剩餘」而不是「剩下」。改成明講的「已播 / 剩」。
 *   - 剩餘歸零 → 「已播畢」;還有剩就無條件進位(不會出現「剩 0:00」,也不會
 *     在內容還在捲的時候提早宣告播畢)。藥丸的狀態點也用同一組詞。
 *   - remainingMs 為 null(bullet 模式是手動推進,沒有剩餘時間可估)時只顯示已播。
 */
export function formatTransport(
  elapsedSec: number,
  remainingMs: number | null,
  /** 有沒有講稿。沒有時不該出現任何時間/狀態(見 docs/UX_FINDINGS.md 第四輪 P0-2) */
  hasContent = true
): string {
  // 沒有稿就沒有「播過」這件事。舊行為不管有沒有稿都印時間列,於是空稿狀態下
  // 畫面同時寫著「尚未載入講稿」與「已播畢」—— 兩句互相矛盾,而且後者描述的是
  // 一件根本沒發生過的事(實測字串:`提詞浮層 已播 0:00 · 已播畢 … 尚未載入講稿`)。
  if (!hasContent) return ''
  const elapsed = formatDuration(Number.isFinite(elapsedSec) ? elapsedSec : 0)
  // null = 這個模式沒有剩餘時間可估(bullet,或 scroll 模式下內容一頁就放得下);
  // NaN/Infinity = 有值但不是一個可用的時長。兩者都只能顯示已播 —— 讓 `NaN:NaN`
  // 漏到螢幕上比不顯示更糟,而那正是「先做除法再想」的預設結果。
  if (remainingMs === null || !Number.isFinite(remainingMs)) return `已播 ${elapsed}`
  // 防禦性 clamp:引擎現在會自己 clamp,但這個函式是「時間軸不得出現負值」的
  // 唯一出口,它不該依賴呼叫端。
  const remaining = Math.max(0, remainingMs) / 1000
  // 第十一輪:原本「剩不到 1 秒」就宣告已播畢 —— 短稿實測畫面寫著「已播畢」時內容
  // 還在捲(最後一秒多都是)。只有真的歸零才是播畢;剩下的秒數無條件進位,
  // 0.4 秒顯示「剩 0:01」而不是「剩 0:00」。
  if (remaining <= 0) return `已播 ${elapsed} · 已播畢`
  return `已播 ${elapsed} · 剩 ${formatDuration(Math.ceil(remaining))}`
}

/**
 * 講稿標題的單一出處:存檔、浮層 payload、刪除確認共用。
 *
 * 為什麼需要它:save() 原本自己 trim + 回填「未命名講稿」,而 launch() /
 * beginRecording() 把**未正規化**的 draft.title 送給浮層 —— 空白標題存檔後,
 * 清單寫「未命名講稿」、浮層卻顯示 fallback「提詞浮層」。同一份稿子在兩個
 * 地方有兩個名字,使用者會以為開錯稿。三處共用一個函式,漂移就不可能發生。
 */
export function normalizeScriptTitle(title: string): string {
  return title.trim() || '未命名講稿'
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * formatClock — 只有時分(14:32)。
 *
 * 為什麼需要一個比 formatDateTime 短的版本:自動存檔完成後,按鈕上要能
 * 告訴使用者「剛剛存過、存到幾點」。但 formatDateTime 會印出
 * `2026/10/03 14:32` —— 整個日期對「剛才存過」這個訊息毫無資訊量,
 * 卻把按鈕撐得很寬、擠掉旁邊的「開始提詞」。
 *
 * 補零是刻意的:9:05 和 09:05 在同一列數字裡對齊,否則每次存檔按鈕寬度
 * 都會跳動一下。
 */
export function formatClock(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 人話的檔案/磁碟大小。使用者看到的是 MB/GB,不是 bytes。
 *
 * 為什麼放在這裡而不是各自的模組:畫面上有兩個地方要說大小(講稿匯入的上限
 * 與語音模型下載的剩餘空間),而它們說的必須是同一種寫法 —— 兩份各自 `toFixed(1)`
 * 的實作會在某一天漂成「1.5 GB」與「1.50 GB」,而那種漂移沒有任何測試會紅。
 *
 * 拿不到可信數字(負數/NaN/Infinity)時回**空字串**而不是「0.0 MB」:
 * 一個看起來很具體的假數字比什麼都不說更糟。呼叫端負責決定要顯示什麼。
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  const gb = 1024 ** 3
  const mb = 1024 ** 2
  return bytes >= gb ? `${(bytes / gb).toFixed(1)} GB` : `${(bytes / mb).toFixed(1)} MB`
}

let uidCounter = 0
export function uid(): string {
  uidCounter += 1
  return `${Date.now().toString(36)}-${uidCounter}`
}

/**
 * 精度降級取代截斷(Island 慣例):寬度不足時直接降到前 N 字,永不出現「…」。
 * 比起 CSS truncate,保留完整資訊語意(關鍵詞可見即可用),也避免 CJK 斷字位置怪異。
 */
/** 前導標點:從句中切字時會把逗號/句號切進來(「，今天想跟」),顯示前剝掉 */
const LEADING_PUNCT = /^[，。、；：！？「」『』（）．,.:;!?\s]+/

/** 切點後殘留的分隔符(「產品發表 ·」「開場，」):留著讀起來像話沒說完 */
const TRAILING_SEP = /[\s·・•，、；：,;:—–-]+$/

export function degrade(text: string, maxChars: number): string {
  const t = text.trim().replace(LEADING_PUNCT, '')
  // 以碼點計:用 UTF-16 長度切,emoji 標題(「🎬 開場」)會被切成半個代理對 → 畫面上一個亂碼方塊
  const chars = Array.from(t)
  if (chars.length <= maxChars) return t
  // 切完再剝一次:切點可能正好落在標點上
  const cut = chars.slice(0, Math.max(1, maxChars)).join('').replace(LEADING_PUNCT, '')
  return cut.replace(TRAILING_SEP, '') || cut
}
