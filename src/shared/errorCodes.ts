/**
 * errorCodes.ts — 全專案唯一的錯誤碼表。
 *
 * 為什麼需要這張表(而不是各頁自己寫字串):
 *   兩件事同時需要「這個錯誤是什麼、該怎麼辦」——給使用者看的可行動提示,
 *   與寫進日誌讓人定位的機器可讀代碼。原始的狀態是:前者散落在 8 個檔案的
 *   `describeError` 規則表與 54 處 `toast.error(...)` 字串裡,後者完全不存在
 *   (main.log 只有自由文字)。兩邊各寫一次,遲早會有某一個錯誤「有提示但
 *   沒有代碼」或「有代碼但沒有提示」——而那正是回報問題時最難查的情況:
 *   使用者看得到一句話,日誌裡卻找不到對應的東西。
 *
 *   放在 shared/ 而不是 renderer:錯誤碼是**跨進程的識別碼**(renderer 產生、
 *   main 落盤),放進 renderer 就得靠字串在 IPC 上漂。
 *
 * 設計上刻意不做的事:
 *   - **不收錄所有可能的錯誤**。只收錄「我們真的知道該怎麼處理」的情況。
 *     認不出來的一律落到 `E_UNKNOWN` 並保留原始字串:寧可顯示英文原文(那是真的),
 *     也不要給一個自信但錯誤的診斷(見 describeError.ts 檔頭,以及那個把
 *     「辨識失敗」說成「沒有偵測到語音」的反例)。
 *   - **不把 retryable 當成診斷**。它是給 UI 決定「要不要給重試鈕」的單一旗標;
 *     網路類與權限類可重試,「找不到模型」重試再多次也不會變好 —— 它需要的是
 *     「下載」或「改設定」,不是「再試一次」。
 */

/** 跨進程穩定的錯誤識別碼。**改字串會讓既有日誌失去可比性,所以一旦發布就不再更動。 */
export type ErrorCode =
  | 'E_MIC_PERMISSION_DENIED'
  | 'E_MIC_NOT_FOUND'
  | 'E_MIC_BUSY'
  | 'E_CAMERA_PERMISSION_DENIED'
  | 'E_CAMERA_NOT_FOUND'
  | 'E_CAMERA_BUSY'
  | 'E_SYSTEM_AUDIO_UNAVAILABLE'
  | 'E_AUTH_INVALID_KEY'
  | 'E_NETWORK_OLLAMA'
  | 'E_NETWORK_AI_API'
  | 'E_NETWORK_CLOUD_STT'
  | 'E_NETWORK_GENERIC'
  | 'E_MODEL_MISSING'
  | 'E_MODEL_DOWNLOAD_FAILED'
  | 'E_MODEL_DISK_FULL'
  | 'E_UNKNOWN'

/**
 * 這個請求實際的接收端。
 *
 * 存在的原因是不可省的:不論是 Ollama 沒開還是雲端 API 被防火牆擋,底層
 * (Node undici / Chromium)給的訊息都是同一句 `fetch failed` —— 連 ECONNREFUSED
 * 都只藏在 cause 裡,過了 IPC 就沒了。所以「看錯誤訊息猜供應商」在原理上做不到:
 * 少了這個參數就只能二選一,而選錯就是把「你的網路不通」說成「去啟動 Ollama」。
 */
export type ErrorProvider = 'ollama' | 'openai-compatible' | 'cloud-api'

/**
 * 出問題的**裝置**。
 *
 * 存在的理由與 ErrorProvider 逐字同形,只是換了一根軸:同一個 `NotAllowedError`
 * 在麥克風與相機上要使用者去改**不同的開關**(Windows「隱私權與安全性」底下
 * 相機與麥克風是兩頁),而同一個 `NotFoundError` 一邊是「麥克風沒接」、
 * 一邊是「沒有相機」。少了這根軸,相機的失敗只能落到 `E_MIC_*` ——
 * 使用者被叫去開麥克風權限,而他要開的是相機。
 *
 * 預設(未給)一律當麥克風:那是絕大多數呼叫端的處境,也讓既有呼叫點
 * 一行不改就維持原行為。
 */
export type ErrorDevice = 'mic' | 'camera'

export interface ErrorContext {
  provider?: ErrorProvider
  device?: ErrorDevice
}

/** 可行動提示裡,使用者可以按的下一個步驟。宣告式(不帶 callback)。 */
export type ErrorActionKind = 'retry' | 'goto' | 'external' | 'docs'

export interface ErrorAction {
  kind: ErrorActionKind
  /** 按鈕上顯示的字。已經用使用者的語言寫好,不是從代碼推出來的。 */
  label: string
  /** kind==='goto' 時的目的頁 */
  page?: 'settings' | 'record' | 'practice' | 'scripts'
  /**
   * kind==='goto' 且 page==='settings' 時,要**順便跳到哪一區**。
   *
   * 值必須是設定頁真的有的區塊 id(見 renderer 的 lib/settingsSections.ts) ——
   * 這個檔案是 shared、讀不到那個模組,所以對帳由單元測試
   * `renderer/src/lib/__tests__/errorActionSections.test.ts` 負責。
   * 字串打錯的後果是「按了停在頁首」,不會有任何錯誤訊息。
   */
  section?: string
  /** kind==='external' 時的目的網址 */
  url?: string
}

export interface ErrorCodeInfo {
  code: ErrorCode
  /** 一行標題。toast 的第一行、或日誌的人類可讀摘要。 */
  title: string
  /** 完整說明:發生了什麼 + 接下來該去哪裡改。兩件事都要回答。 */
  message: string
  /**
   * 允許的動作集合。
   *
   * 刻意**不含** `retry`:能不能重試是使用者動作之後的判斷(同一個連線錯誤,
   * 已經失敗三次之後按「重試」是合理的,第一次失敗時就給重試鈕是)。
   * 這一欄只宣告「什麼是對的下一步」。
   */
  actions: ErrorAction[]
  /** 直接按下去會不會成功。不為 true 時 UI 不應該主動提供重試鈕。 */
  retryable: boolean
}

/** 可以直接跳到「教學」的兩個地方。
 *
 *  只有兩處,不是因為懶得寫第三處:連結必須是**真的存在且不會壞**的頁面。
 *  放一堆沒人維護的錨點,結果是使用者點進去看見 404 —— 那比沒有教學更糟,
 *  因為它會讓他對這份指引失去信心。
 *
 *  這兩個常數是**全專案唯一的**出處:`preflight.ts` 原本自己定義了一份
 *  OLLAMA_DOWNLOAD_URL,兩份網址可以各自漂移,而漂移之後使用者按「下載」
 *  會被帶到一個跟這裡描述的不一樣的地方 —— 那屬於「承諾與行為不一致」,
 *  是這個專案反覆記載的失敗模式。 */
export const REPO_URL = 'https://github.com/Fu93/ai-teleprompter'
export const DOCS_URL = `${REPO_URL}#常見問題`
export const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download/windows'

/**
 * 「前往設定」的三種目的地。
 *
 * 為什麼不是全部共用一個常數:訊息自己已經寫了**哪一區**
 * (「檢查『設定 → AI 助理』的 Base URL」、「檢查『設定 → 語音辨識』」),
 * 而設定頁是九個區塊、1300+ 行的長捲動頁。只把人送到最頂端的結果是使用者
 * 自己往下找(或懷疑自己看錯頁)—— 建議與按鈕必須指向同一個地方。
 *
 * 沒有把握是哪一區時就用 SETTINGS_PAGE(只到設定頁):猜一個比不猜更糟,
 * 因為猜錯的成本是「他照著做了一次,而問題沒解决」。
 */
const SETTINGS_PAGE = { kind: 'goto', label: '前往設定', page: 'settings' } as const
const SETTINGS_AI = { kind: 'goto', label: '前往 AI 助理設定', page: 'settings', section: 'ai' } as const
const SETTINGS_STT = {
  kind: 'goto',
  label: '前往語音辨識設定',
  page: 'settings',
  section: 'stt'
} as const

/**
 * 錯誤碼表。順序即比對順序不重要的證明(對應的判斷在 describeError.ts),
 * 這裡的順序是照「使用者最常撞的」排,方便日誌檢視時眼睛先落在上面。
 */
export const ERROR_CODES: Record<ErrorCode, ErrorCodeInfo> = {
  // ---- 麥克風:全新使用者最常撞到的三面牆 ----
  E_MIC_PERMISSION_DENIED: {
    code: 'E_MIC_PERMISSION_DENIED',
    title: '麥克風權限被拒',
    message:
      '麥克風或攝影機權限被拒絕。請到「設定 → 隱私權與安全性 → 麥克風」允許這個 App,再重新錄音。',
    actions: [
      SETTINGS_PAGE,
      { kind: 'docs', label: '查看教學', url: DOCS_URL }
    ],
    retryable: true
  },
  E_MIC_NOT_FOUND: {
    code: 'E_MIC_NOT_FOUND',
    title: '找不到麥克風',
    message: '找不到可用的麥克風。請確認麥克風已接上並在「錄音轉錄」頁勾選「我的麥克風」。',
    actions: [{ kind: 'goto', label: '前往錄音設定', page: 'record' }, SETTINGS_PAGE],
    retryable: true
  },
  E_MIC_BUSY: {
    code: 'E_MIC_BUSY',
    title: '麥克風被其他程式占用',
    message: '麥克風正被其他程式占用。請關閉其他使用麥克風的程式(例如視訊會議、錄音軟體)後再試。',
    actions: [{ kind: 'docs', label: '查看教學', url: DOCS_URL }],
    retryable: true
  },
  // ---- 相機:眼距校準唯一的裝置來源(沒有相機的人改用手動距離) ----
  /**
   * 相機權限被拒。
   *
   * 為什麼不能共用 `E_MIC_PERMISSION_DENIED`:那條的指引是「設定 → 隱私權與
   * 安全性 → **麥克風**」,而使用者要改的是**相機**那一頁 —— 照著做一次不會
   * 有任何改變,而他已經照著做了。
   */
  E_CAMERA_PERMISSION_DENIED: {
    code: 'E_CAMERA_PERMISSION_DENIED',
    title: '相機權限被拒',
    message:
      '相機權限被拒絕。請到「設定 → 隱私權與安全性 → 相機」允許這個 App,再回本頁按「開啟攝影機偵測」；不想動權限的話,下方的「手動填觀看距離」一樣可以完成校準。',
    actions: [SETTINGS_PAGE, { kind: 'docs', label: '查看教學', url: DOCS_URL }],
    retryable: true
  },
  E_CAMERA_NOT_FOUND: {
    code: 'E_CAMERA_NOT_FOUND',
    title: '找不到相機',
    message:
      '找不到可用的相機。請確認相機已接上且未被停用；沒有相機也能校準 —— 直接用下方的手動觀看距離繼續。',
    actions: [{ kind: 'docs', label: '查看教學', url: DOCS_URL }],
    retryable: true
  },
  E_CAMERA_BUSY: {
    code: 'E_CAMERA_BUSY',
    title: '相機被其他程式占用',
    message:
      '相機正被其他程式占用。請關閉其他開著鏡頭的程式(例如視訊會議、相機 App)後再試,或改用下方的手動觀看距離繼續。',
    actions: [{ kind: 'docs', label: '查看教學', url: DOCS_URL }],
    retryable: true
  },
  /**
   * 系統音訊擷取失敗**不是**麥克風問題。
   *
   * 為什麼要獨立一個碼:main 的 setDisplayMediaRequestHandler 核准不到來源時,
   * Chromium 丟出來的也是 `NotAllowedError`,與麥克風權限被拒**同一個錯誤名**。
   * 原本它會被第一條規則接走,於是使用者被導去「Windows 設定 → 麥克風」——
   * 而他真正要改的是螢幕擷取授權。診斷錯了,代價是他的時間。
   */
  E_SYSTEM_AUDIO_UNAVAILABLE: {
    code: 'E_SYSTEM_AUDIO_UNAVAILABLE',
    title: '無法擷取系統音訊',
    message:
      '無法擷取系統音訊。請確認有可擷取的螢幕與音訊輸出,或先只用「我的麥克風」開始。',
    actions: [{ kind: 'docs', label: '查看教學', url: DOCS_URL }],
    retryable: true
  },

  // ---- 認證 ----
  E_AUTH_INVALID_KEY: {
    code: 'E_AUTH_INVALID_KEY',
    title: 'API 金鑰無效或過期',
    message: 'API 金鑰無效或過期。請到「設定」頁重新填寫 API Key 後再試。',
    // 刻意的例外:AI 與語音辨識**各自**有一欄 API Key,而這個碼是共用的 ——
    // 不知道是哪一顆金錀就別猜(猜錯會讓使用者重填一顆本來就對的金錀)。
    actions: [SETTINGS_PAGE],
    // 重試有意義:金鑰換好之後,同一個請求本來就會成功。但按下去之前要先修金鑰,
    // 所以 UI 應該把「前往設定」排在「重試」之前(順序由 actions 決定)。
    retryable: true
  },

  // ---- 連線:同一句 fetch failed,三種不同診斷 ----
  E_NETWORK_OLLAMA: {
    code: 'E_NETWORK_OLLAMA',
    title: '無法連線到 Ollama',
    message:
      '無法連線到 Ollama。請確認已安裝並啟動(終端機執行 ollama serve,或直接開啟 Ollama 應用程式)。',
    actions: [
      { kind: 'external', label: '下載 Ollama', url: OLLAMA_DOWNLOAD_URL },
      // 位址欄(「Ollama 位址」)與「測試連線」都在 AI 助理那一區
      SETTINGS_AI
    ],
    retryable: true
  },
  E_NETWORK_AI_API: {
    code: 'E_NETWORK_AI_API',
    title: '無法連線到 AI API',
    message: '無法連線到設定的 AI API。請確認網路可用,並檢查「設定 → AI 助理」的 Base URL 是否正確。',
    // 訊息指名 AI 助理那一區,按鈕就該到那一區
    actions: [SETTINGS_AI],
    retryable: true
  },
  E_NETWORK_CLOUD_STT: {
    code: 'E_NETWORK_CLOUD_STT',
    title: '無法連線到雲端語音 API',
    message: '無法連線到雲端語音 API。請確認網路可用,並檢查「設定 → 語音辨識」的 Base URL 是否正確。',
    actions: [SETTINGS_STT],
    retryable: true
  },
  E_NETWORK_GENERIC: {
    code: 'E_NETWORK_GENERIC',
    title: '網路連線失敗',
    message: '網路連線失敗。請確認網路可用後再試。',
    // 沒有 provider 就不臆測目的地,所以連「前往設定」都不給:那會讓人
    // 懷疑是自己設錯了,而事實上他什麼都沒設錯。
    actions: [],
    retryable: true
  },

  // ---- 模型 ----
  /**
   * 我們**自己**的模型下載失敗 —— 第一次使用最常撞到的那一面牆。
   *
   * 為什麼不是 `E_NETWORK_GENERIC`:那一條刻意「不臆測目的地」,所以它只能說
   * 「確認網路可用」—— 而對一個剛按下「開始」的人來說,缺的是「在等下載什麼、
   * 大概多大、下載完就能離線」這三件事,以及「換小一點的模型可以先繞過去」。
   *
   * 它也是唯一一種「重試真的會成功」的失敗(公司網路的代理或 TLS 檢查擋了一下、
   * 當下斷線),所以訊息要他再按一次那顆鈕 —— 而不是給一顆不會有副作用的按鈕
   * (規則表的 `retry` 在做什麼:見 `components/ToastHost.tsx`)。
   */
  E_MODEL_DOWNLOAD_FAILED: {
    code: 'E_MODEL_DOWNLOAD_FAILED',
    title: '語音模型下載失敗',
    message:
      '無法下載語音辨識模型(第一次使用要從 huggingface.co 下載一次，約 145MB；下載完之後就能離線使用)。請確認這台電腦連得上外網 —— 公司網路或代理常會擋住它 —— 然後再按一次「開始」。想先避開下載的話，可以到「設定 → 語音辨識」換成 tiny（約 75MB），或改用雲端辨識。',
    // 訊息指名了語音辨識那一區，所以帶到那一區（訊息與目的地一致，
    // 這條一致性由 lib/__tests__/errorActionSections.test.ts 看著）。
    actions: [SETTINGS_STT],
    retryable: true
  },
  /**
   * 磁碟空間不夠(下載或載入模型時)。
   *
   * 為什麼要與 `E_MODEL_DOWNLOAD_FAILED` 分開:兩者的**下一步完全不同**。
   * 下載失敗時真正要做的是「確認外網/代理」;而空間不夠時要去做的是清出空間、
   * 換小模型或改用雲端 —— 叫一個磁碟滿的人去查他的網路,等於讓他白忙一场
   * (而那正是修這條之前的行為:所有下載失敗都說「確認網路」)。
   *
   * 這也是 renderer 唯一一個**查得到**的失敗原因:剩餘空間是我們自己在這台機器上
   * 量到的(見 renderer/src/lib/audio/modelDownloadSpace.ts),不是從錯誤字串猜的。
   */
  E_MODEL_DISK_FULL: {
    code: 'E_MODEL_DISK_FULL',
    title: '磁碟空間不足',
    message:
      '這台電腦的磁碟空間不足,語音模型下載失敗。請清出空間後再按一次「開始」,或到「設定 → 語音辨識」改用 tiny（約 75MB）或改用雲端辨識。',
    actions: [SETTINGS_STT],
    retryable: true
  },
  E_MODEL_MISSING: {
    code: 'E_MODEL_MISSING',
    title: '找不到本地模型',
    message: '找不到對應的本地模型。請先下載模型(或執行 ollama pull qwen2.5:7b)後再試。',
    // 模型下拉選單與「測試連線」都在 AI 助理那一區
    actions: [SETTINGS_AI],
    // 刻意 false:重試再多次也不會讓模型出現。要的是「下載」,而下載發生在
    // 設定頁/第一次錄音,不是按一次重試。
    retryable: false
  },

  /**
   * 認不出來的錯誤。
   *
   * `message` 刻意不寫死在這裡,由 describeError 帶入原始字串 —— 因為原文
   * 才是這個情況下唯一真實的資訊。寫死一句「發生未預期的錯誤」會讓使用者
   * 看不到任何線索,而那句話對他完全沒有下一步可言。
   */
  E_UNKNOWN: {
    code: 'E_UNKNOWN',
    title: '發生未預期的錯誤',
    message: '',
    actions: [],
    retryable: true
  }
}

/** 依代碼取資訊。給日誌與除錯面板用,避免到處寫 switch。 */
export function errorCodeInfo(code: ErrorCode): ErrorCodeInfo {
  return ERROR_CODES[code] ?? ERROR_CODES.E_UNKNOWN
}
