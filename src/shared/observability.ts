/**
 * observability.ts — 產品化的事件與錯誤紀錄契約(跨進程)。
 *
 * ── 為什麼需要這一層 ──
 *   公開發佈後,使用者遇到的問題對開發者來說是看不見的。唯一的回饋來源是
 *   他主動附上的一個資料夾。原始的狀態是:回報者貼上 main.log,而 main.log
 *   只有自由文字 —— 「按了開始跟讀沒反應」與「浮層一直轉圈」在裡面長得
 *   一模一樣(都是好幾行 `something failed`),而「他用的是哪個引擎、
 *   連線到哪個位址、權限有沒有開」完全不在日誌裡。
 *
 *   也就是說:使用者描述的是**症狀**,日誌記的是**過程**,而兩者之間沒有
 *   一個穩定的識別碼可以對起來。於是每一個回報都要靠人猜。
 *
 * ── 邊界:這是純本機的 ──
 *   沒有任何事件離開這台電腦。README 與設定頁對使用者的承諾是
 *   「資料只在你的電腦」,加一套遙測等於在沒有告知的情況下把那個承諾拿掉。
 *   如果之後真的需要匿名統計,那是**另一個**功能,要自己的同意流程與開關,
 *   不該從這一條偷渡 —— 一個「只是寫在本機」的日誌默默變成上傳,
 *   是最難被發現的一種信任背書。
 *
 * ── 事件名的取捨 ──
 *   刻意收斂成少數幾個可 grep 的名字,而不是讓每個呼叫端自訂字串。
 *   自由字串的缺點很實際:同一件事會出現 `model-download-failed`、
 *   `download_error`、`ModelDownloadError` 三種寫法,而沒有人會在半年後
 *   記得是哪一種。
 */
import { REPO_URL, type ErrorCode } from './errorCodes'

/**
 * 事件名。
 *
 * 命名規則:`<階段>_<對象>_<結果>`。全部小寫加底線,不要用駝峰 ——
 * 底線讓 grep 的前綴比對不會誤中,駝峰的 `E2E` 與 `e2e` 只差大小寫。
 */
export type EventName =
  /** 啟動階段:視窗建立、除錯能力判定、safeStorage 遷移 */
  | 'startup_main_ready'
  | 'startup_hotkey_conflict'
  /** 轉錄:STT 呼叫本身(引擎、耗時、成功/失敗) */
  | 'transcribe_started'
  | 'transcribe_succeeded'
  | 'transcribe_failed'
  /** 備份:匯出與還原(成功與失敗) */
  | 'backup_exported'
  | 'backup_imported'
  | 'backup_failed'
  /**
   * 使用者的**哪一步**失敗了(不是「我們的哪個模組」出錯)。
   *
   * 為什麼要一對一:診斷報告的讀者靠事件名回頭假設。五種互不相干的失敗
   * 共用 `backup_failed` 的話,看到它的人會去追一個他根本沒用過的備份功能;
   * 而真的想問「有幾個人備份失敗」時,拿到的是五件事的總和。
   * 可 grep 的前提是一對一 —— 這是 EventName 收斂成列舉的唯一理由。
   */
  | 'storage_write_failed'
  | 'clipboard_failed'
  | 'export_failed'
  /** 讀取本機資料失敗(與 storage_write_failed 分開:讀 ≠ 寫) */
  | 'storage_read_failed'
  /** 開啟提詞浮層失敗 */
  | 'overlay_show_failed'
  /**
   * 滑鼠穿透被**我們自己關掉**(逃生熱鍵全被別的程式佔走,見 main/ipc.ts)。
   *
   * 為什麼值得一個名字:使用者的說法是「我的穿透自己跑掉了」—— 一句「設定沒動過」
   * 的日誌回答不了它,而這個名字讓那句話查得到。刻意不記 accelerator
   * (同 startup_hotkey_conflict:日誌會離開這台電腦)。
   */
  | 'overlay_click_through_released'
  | 'diagnostics_report_failed'
  | 'diagnostics_bundle_failed'
  /** 使用者按「回報問題」(開啟預填 issue)失敗 */
  | 'issue_report_failed'
  /**
   * 「刪除所有本機資料」沒有刪乾淨(設定頁 → 疑難排解)。
   *
   * 為什麼值得一個名字:這一步的成敗**決定資料還在不在**,而它失敗時
   * App 刻意**不**重啟(見 IPC.DataDeleteAll)—— 也就是說使用者會留在
   * 畫面上,而日誌裡的這一筆是他下一次回報時唯一的線索。沒有它,
   * 「按了刪除、資料還在」與「他根本沒按過」在診斷報告裡一模一樣。
   */
  | 'local_data_wipe_failed'
  /**
   * 擷取(麥克風/畫面)被中斷 / 自己恢復(見 renderer 的 lib/captureHealth.ts)。
   *
   * 為什麼值得這個名字:這一族失敗的症狀是「看起來在工作」—— 畫面寫著跟讀中,
   * 浮層卻不再前進。使用者回報「它不跟了」時,報告裡的這一行直接說明他的
   * 麥克風在第幾分鐘掉了。分成兩個名字是因為要回答的問題不同
   * (「掉了幾次」與「有沒有自己回來」)。
   */
  | 'capture_interrupted'
  | 'capture_recovered'
  /** 使用者主動索取診斷報告 */
  | 'diagnostics_report_requested'
  /** 校準旅程:開啟量測 / 套用成功 / 失敗在哪一步(fields.step) */
  | 'calibration_started'
  | 'calibration_succeeded'
  | 'calibration_failed'
  /**
   * 臉部模型退回 CPU delegate(GPU 建不起來)。
   *
   * 為什麼值得一個名字:它**不是失敗**(量測照常進行),但它是「為什麼這台機器
   * 的校準比較慢、比較耗電」的唯一答案 —— 而這個問題在使用者回報時只能從日誌
   * 回答。沒有它,GPU 與 CPU 兩條路徑在診斷報告裡一模一樣。
   */
  | 'camera_delegate_fallback'
  /**
   * 臉部模型沒有回傳姿態矩陣 → 校準期間的頭部姿態把關「根本沒發生」。
   *
   * 為什麼值得一個名字:這不是量測失敗,而是**守門機制靜默失效**。少了它,
   * 「這台機器的校準全程沒有姿態把關(所以斜著臉的誤差全都收下了)」與
   * 「使用者從來沒把頭轉開」在報告裡一模一樣,而兩者要採取的行動相反。
   */
  | 'camera_pose_unavailable'

/**
 * 事件欄位。
 *
 * `code` 與 `message` 刻意分開:code 給 grep(穩定、可比對),message 給人看
 * (可能會改、可能含路徑)。把兩者混成一個欄位的話,`grep E_MIC` 會同時命中
 * 真正的原因與一個剛好提到「麥克風」的無關事件。
 */
export interface EventPayload {
  name: EventName
  code?: ErrorCode
  message?: string
  /** 數值型指標:耗時(ms)、筆數、大小。都用數字,不要塞字串化過的值。 */
  metrics?: Record<string, number>
  /**
   * 結構化細節。
   *
   * **寫入前必須經過 redactEventFields**。這是唯一保證不把敏感內容寫進
   * 日誌的地方(見該函式的檔內說明):日誌會隨著「回報問題時附上」而離開
   * 這台電腦,所以寫進去的東西必須假設它會被貼到公開的 issue 上。
   */
  fields?: Record<string, string | number | boolean | null>
}

/** 診斷報告(使用者複製後貼給我們的東西)的形狀。 */
export interface DiagnosticsReport {
  appVersion: string
  /** 建置編號（git 短雜湊）；舊版報告沒有這一欄 */
  buildId?: string
  platform: string
  /** 產生報告的時間(ISO 8601) */
  generatedAt: string
  /**
   * 設定摘要,**已遮蔽**。
   *
   * 只放「會影響診斷」的旗標與端點主機名,不放金鑰、不放講稿內容。
   * 見 buildDiagnosticsReport 的遮蔽規則。
   */
  settings: Record<string, string | number | boolean | null>
  /** 近期錯誤碼統計(code → 次數),只含 E_* 的項目 */
  errorCounts: Array<{ code: ErrorCode; count: number; lastAt: string }>
  /**
   * 近期事件(已遮蔽),最新的在前。
   *
   * `metrics` 是**只有數字**的數值指標(耗時、筆數、大小)。它不會經過
   * redactEventFields(那條路徑只處理 fields),所以 events.ts 在存入前
   * 就把非有限數字丟棄了 —— 數字不可能是秘密,這條保證寫在該處的註解與測試裡。
   */
  recentEvents: Array<{
    at: string
    name: EventName
    code?: ErrorCode
    message?: string
    metrics?: Record<string, number>
  }>
}

/**
 * 敏感欄位名(小寫比對)。
 *
 * 為什麼用**名稱**擋而不是用值的形狀:名稱是有限、可窮舉、可測試的;
 * 值的形狀不是(一份合法的講稿裡也可能出現 "apiKey" 這四個字)。
 * 漏掉一個新的欄位名,和漏掉一個新的欄位形狀相比,後者無從發現 —— 所以
 * 選擇可窮舉的那一邊。
 */
const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /key/i,
  /token/i,
  /secret/i,
  /password/i,
  /auth/i,
  /transcript/i,
  /content/i,
  /script/i,
  /text/i,
  /prompt/i
]

/** 是否為敏感欄位。測試會餵真實的欄位名進來,不要靠「讀起來像」來保證。 */
export function isSensitiveField(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((re) => re.test(key))
}

/** 遮蔽後的固定字串。刻意讓它看起來像真的值 ——
 *  否則「'[redacted]'」在報告裡一眼就被看出是遮蔽,反而成了「這裡有東西」
 *  的提示;而對同一份報告做兩次遮蔽應該產生同樣的檔案大小量級。 */
export const REDACTED = '（已隱藏）'

/**
 * 把欄位表遮蔽掉敏感鍵。
 *
 * 這是**唯一**保證不寫出敏感內容的地方,也是診斷報告與事件紀錄共用同一個
 * 函式的原因:兩條路徑共用同一份遮蔽規則,才不會出現「事件乾淨但報告乾淨
 * 得不夠」的情況。
 */
export function redactEventFields(
  fields: Record<string, string | number | boolean | null> | undefined
): Record<string, string | number | boolean | null> | undefined {
  if (!fields) return undefined
  const out: Record<string, string | number | boolean | null> = {}
  for (const [k, v] of Object.entries(fields)) {
    out[k] = isSensitiveField(k) ? REDACTED : v
  }
  return out
}

/**
 * 把自由文字(message)裡的金鑰**形狀**遮蔽掉。
 *
 * 與 redactEventFields 的分工:那一條擋的是**欄位名** —— 欄位名有限、可窮舉、
 * 可測試(見 SENSITIVE_KEY_PATTERNS 的說明);但 `message` 是自由文字,沒有
 * 欄位名可用,而它的內容有一部分**不是我們寫的**:供應商的原始回應會經過
 * `reportError` 的 `${prefix}: ${err.name} ${err.message}` 進到這裡
 * (例如 OpenAI 風格的 401 會回「Incorrect API key provided: sk-…」)。
 *
 * 所以這一條只能看值的形狀。形狀遮蔽一定會漏(下一個供應商的格式我們沒見過),
 * 它的定位因此**不是**「保證乾淨」,而是「把已知最常見的幾種洩漏樣式關掉」——
 * 與 lib/backup.ts 的 SECRET_FIELD 同一個哲學:擋形狀比擋值可靠。
 *
 * 刻意**寧可過度遮蔽**:遮蔽掉一句無害的文字只讓報告少一句上下文,
 * 而漏掉一個金鑰是無法補救的(報告的預設去向是公開的 issue)。
 *
 * ── 覆蓋範圍是怎麼定的(2026-10-08)──
 *   原本只認 `sk-…` / `Bearer …` / 裸值賦值 / JWT / ≥40 字元的 base64。
 *   用一份真實世界格式的清單去餵它(不靠既有測試)之後,找到四個**會漏**
 *   的形狀,全部補上:
 *     1. **加引號的賦值**(`"apiKey":"…"`、`password='…'`)—— 裸值規則的
 *        值字元集排除了引號,所以碰到引號是「完全不匹配」而不是遮一半。
 *        代理/閘道把請求主體原文回在錯誤裡時正是這個形狀。
 *     2. **URL 內嵌帳密**(`https://user:password@host`)—— fetch 失敗時
 *        原始網址常被整串放進訊息。
 *     3. **32 字元的純 hex 金鑰**(Azure / Deepgram 這類),原本的門檻 40 太高。
 *     4. **有前綴的雲端/CI 憑證**(`AKIA…`/`ghp_…`/`xoxb-…`/`AIza…`/`sk_live_…`)
 *        與 PEM 私鑰區塊。前綴本身就是形狀,誤判機率極低。
 *   代價是「Basic authentication」這種句子可能被遮到一半,所以 Basic 不在
 *   獨立規則裡 —— 它由 `authorization: Basic …` 的賦值規則整段吃掉。
 */

export function redactMessageSecrets(message: string): string {
  if (!message) return message
  return (
    message
      // PEM 私鑰:一旦出現,後面整段都是金鑰本體。連標頭一起吃掉 ——
      // 這種訊息出現在日誌裡本身就是最壞情況,少一段上下文完全可接受。
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g, `-----BEGIN PRIVATE KEY-----${REDACTED}`)
      // OpenAI / Anthropic 風格金鑰:sk-… / sk-proj-… / sk-ant-…
      .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, `sk-${REDACTED}`)
      // Stripe 風格的 _live_ / _test_ 金鑰(sk_live_… / pk_test_…)
      .replace(/\b(sk|pk)_(live|test)_[A-Za-z0-9]{6,}/g, `$1_$2_${REDACTED}`)
      // GitHub token:ghp_ / gho_ / ghu_ / ghs_ / ghr_ / github_pat_
      .replace(/\b(gh[pousr]|github_pat)_[A-Za-z0-9_]{10,}/g, `$1_${REDACTED}`)
      // Slack token:xoxb- / xoxp- / xoxa- / xoxr- / xoxs-
      .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, `xox-${REDACTED}`)
      // AWS access key id(AKIA… / ASIA…)
      .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED)
      // Google API key(AIza…)
      .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, `AIza${REDACTED}`)
      // Bearer <token>(Authorization 標頭的原樣回應)
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, `Bearer ${REDACTED}`)
      // URL 內嵌帳密:只認 scheme 之後、第一個斜線之前的 @ —— 那正好是 userinfo
      // 的位置,所以不會誤傷路徑或 query 裡的 @。
      .replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/\s@]+@/g, `$1${REDACTED}@`)
      // 加引號的賦值形式(JSON 主體、shell 引號):"apiKey":"…" / password='…'。
      // **必須排在裸值規則之前**:裸值規則的值字元集排除引號,先跑的話連
      // 開引號都吃不到,整段金鑰會原樣留在報告裡(實測)。
      .replace(
        /\b(api[_-]?key|access[_-]?token|auth(?:[_-]?token)?|refresh[_-]?token|id[_-]?token|client[_-]?secret|set[_-]?cookie|cookie|token|secret|password|passwd|pwd|authorization|credentials?|key)(?:[_-]?\d{1,3})?\b(\s*|["']\s*)([=:])(\s*["'])([^"']*)(["'])/gi,
        (_m: string, name: string, pre: string, sep: string, _post: string, _value: string, close: string) =>
          `${name}${pre}${sep}${close}${REDACTED}${close}`
      )
      // 裸值賦值形式:key=… / token: … / authorization: Basic <b64>。
      // 中間允許一個 scheme 字(Basic/Bearer),否則 `authorization: Basic …`
      // 只會遮到 "Basic" 這個字,後面的憑證本體原樣留著。
      .replace(
        /\b(api[_-]?key|access[_-]?token|auth(?:[_-]?token)?|refresh[_-]?token|id[_-]?token|client[_-]?secret|set[_-]?cookie|cookie|token|secret|password|passwd|pwd|authorization|credentials?|key)(?:[_-]?\d{1,3})?\b\s*([=:])\s*(?:(?:basic|bearer)\s+)?([^\s"'`,;)\]}&(]+)/gi,
        (_m: string, name: string, sep: string) => `${name}${sep}${REDACTED}`
      )
      // JWT(xxx.yyy.zzz):Google / Supabase / 自架閘道都常見
      .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED)
      // 純 hex 憑證(>=32):Azure key、雜湊。門檻刻意是 32 而不是 40 ——
      // 32 字元純 hex 幾乎不可能是散文,而它是常見的金鑰長度。要求前後都是
      // 邊界,所以不會從一個混合字元的 base64 中間切一段出來遮。
      .replace(/\b[0-9a-f]{32,}\b/gi, REDACTED)
      // 超長 base64/hex 段(>=40):憑證、pending token、雜湊、部分供應商的長金鑰
      .replace(/\b[A-Za-z0-9+/]{40,}={0,3}\b/g, REDACTED)
  )
}

/**
 * 轉成可以貼給人看的文字。
 *
 * 刻意不用 JSON:使用者要把它貼在 issue 裡,JSON 的括號與引號會讓人難以閱讀,
 * 而這份報告的讀者首先是人、其次才是 grep。
 *
 * 放在 shared/ 而不是 main/diagnostics.ts:renderer 也要用它(設定頁的
 * 「複製診斷報告」)。而 main/diagnostics.ts 會 import electron 的 `app` ——
 * 讓 renderer 匯入它會把整個 electron 模組拖進前端 bundle。
 */
export function formatDiagnosticsReport(r: DiagnosticsReport): string {
  const lines: string[] = [
    '=== 真詞 ScriptZen 診斷報告 ===',
    `版本：${r.appVersion}${r.buildId ? `（建置 ${r.buildId}）` : ''}`,
    `平台：${r.platform}`,
    `產生時間：${r.generatedAt}`,
    '',
    '--- 設定摘要（已遮蔽）---'
  ]
  for (const [k, v] of Object.entries(r.settings)) {
    lines.push(`  ${k} = ${v === null ? '（無）' : v}`)
  }
  lines.push('', '--- 錯誤統計 ---')
  if (r.errorCounts.length === 0) lines.push('  （無）')
  for (const c of r.errorCounts) {
    lines.push(`  ${c.code} × ${c.count}  最後一次 ${c.lastAt}`)
  }
  lines.push('', '--- 近期事件 ---')
  if (r.recentEvents.length === 0) lines.push('  （無）')
  for (const e of r.recentEvents) {
    const m = e.metrics ? ' ' + Object.entries(e.metrics).map(([k, v]) => `${k}=${v}`).join(' ') : ''
    lines.push(`  ${e.at} ${e.name}${e.code ? ` ${e.code}` : ''}${e.message ? ` — ${e.message}` : ''}${m}`)
  }
  lines.push('', '（本報告只含設定旗標與錯誤碼，不含講稿內容與 API 金鑰。）')
  return lines.join('\n')
}

/**
 * 開啟預填 issue 的 URL 長度上限。
 *
 * 為什麼不是「GitHub 收得下就好」:這條 URL 是用 `shell.openExternal` 送出去的,
 * 而在 Windows 上那條路徑走的是 ShellExecute —— 它的 URL 上限是 2048 字元左右,
 * 超過就是**整個開不起來**(而不是被截斷)。報告本體動輒數 KB、又滿是中文
 * (百分號編碼後每字 9 個字元),所以這條 URL 只能放摘要。
 *
 * 1800 是留給 title 與編碼膨脹的邊界,由 buildIssueUrl 的測試釘住。
 */
export const ISSUE_URL_BUDGET = 1800

/**
 * 「回報問題」要開的 GitHub issue URL。
 *
 * ── 為什麼不是把整份診斷報告塞進 URL ──
 * 報告是數 KB 的中文純文字,百分號編碼後每字約 9 個字元 —— 塞不下 ShellExecute
 * 的 2048。所以 URL 只帶**便宜的、ASCII 的**那部分(版本、平台、錯誤碼/次數),
 * 完整報告由呼叫端先放進剪貼簿,使用者貼在指示的那一行下面。
 * 即使他忘了貼,我們手上的這一則回報也已經有「哪一版、哪個平台、最常見的錯誤碼」。
 *
 * ── 這裡的資料來自哪 ──
 * 全部來自 `DiagnosticsReport`,而那是 main 端已經過遮蔽的形狀 ——
 * 這個函式刻意**只碰結構化欄位**(版本/平台/錯誤碼),不碰 `recentEvents` 的
 * `message`。自由文字不進 URL:它是唯一一條有供應商原文的通道。
 */
export function buildIssueUrl(report: DiagnosticsReport): string {
  const title = `[回報] v${report.appVersion}`
  const render = (body: string): string => {
    const params = new URLSearchParams({ title, body })
    // URLSearchParams 用 application/x-www-form-urlencoded,空白會變成 '+';
    // GitHub 的表單解析對 '+' 的解讀不一致,所以換成 %20(cosmetic 但免費)。
    return `${REPO_URL}/issues/new?${params.toString().replace(/\+/g, '%20')}`
  }
  const head = [
    '## 我遇到的事',
    '',
    '<!-- 一句話說明你按了什麼、看到什麼 -->',
    '',
    '## 自動帶入的摘要',
    '',
    `版本：${report.appVersion}`,
    `平台：${report.platform}`
  ]
  const tail = ['', '<!-- 完整診斷報告已複製到剪貼簿，貼在這裡即可 -->']
  // 錯誤碼統計逐行加,加到超出預算就停 —— 這一圈保證輸出**不會**超過上限,
  // 而不是「應該不會」:拿掉最後那一行(它才是超出的那行)。
  const middle: string[] = []
  const codeLines = report.errorCounts
    .slice(0, 8)
    .map((c) => `- ${c.code} × ${c.count}`)
  // 沒有錯誤碼時**不要**留一個空的「錯誤碼統計:」區塊。一份寫著標題卻沒有任何
  // 一行的報告,讀起來像「統計壞了」而不是「這次沒有錯誤」—— 與 diagnostics.ts
  // 記載的「永遠是 0 的欄位比沒有欄位更糟」同一個理由。
  const sections = codeLines.length ? ['', '錯誤碼統計：', ...codeLines] : []
  for (const line of sections) {
    middle.push(line)
    if (render([...head, ...middle, ...tail].join('\n')).length > ISSUE_URL_BUDGET) {
      middle.pop()
      break
    }
  }
  return render([...head, ...middle, ...tail].join('\n'))
}

/**
 * 把端點 URL 收斂成主機名。
 *
 * 為什麼不能直接放完整 URL:OpenAI 相容端點常把路徑寫成
 * `https://api.groq.com/openai/v1/v1/...` 之類,有時也會有人在路徑裡塞
 * 專案 ID 或 token。診斷只需要知道「連到哪個服務」,主機名就夠了。
 * 反過來說,帶 port 的本機位址必須原樣保留 —— 「他用的是本機的東西還是
 * 某個雲端服務」正是最常被問的第一個問題。
 */
export function endpointHost(url: string | undefined | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.port ? `${u.hostname}:${u.port}` : u.hostname
  } catch {
    // 不是合法 URL(使用者打了半個字)。原樣回傳會把「誤貼進 Base URL 欄的
    // 金鑰前綴」(OpenAI 舊版金鑰 ~40-51 字元)帶進公開診斷報告 —— 先過一次
    // 形狀遮蔽再截斷,寧可過度遮蔽。
    const s2 = redactMessageSecrets(url)
    return s2.length <= 40 ? s2 : `${s2.slice(0, 40)}…`
  }
}
