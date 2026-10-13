/**
 * observability.test.ts — 診斷報告與事件紀錄的**遮蔽**保證。
 *
 * 這組測試存在的理由不是「測試覆蓋率」,而是:
 *   診斷報告的唯一傳遞方式是使用者複製貼到公開 issue 上。也就是說它的內容
 *   預設會**離開這台電腦**。一份「不會洩漏」的宣稱如果沒有測試,等於沒有宣稱。
 *
 * 設計上刻意測「會洩漏的方向」而不是「有遮蔽」:每一條斷言都先造出一份
 * 含敏感內容的 settings,再確認輸出裡找不到那些值。用反向斷言(找得到某個值)
 * 才是真的證明;只斷言「有遮蔽字串」會在遮蔽機制壞掉時仍然全綠 —— 那正是
 * 這個專案記載過最多次的失敗模式(抓不到東西卻長得像防線的斷言)。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * `buildDiagnosticsReport` 會讀 `app.getVersion()`,而這個檔案原本不需要
 * electron(只測純函式)。加上最小 stub:只給它會讀的那一個,
 * 而不是匯入整個 electron —— 測試不該因為產品端多了一個 API 就壞掉。
 */
vi.mock('electron', () => ({
  app: { getVersion: () => '0.2.0-test', getPath: () => '/tmp' }
}))
import {
  buildIssueUrl,
  endpointHost,
  formatDiagnosticsReport,
  isSensitiveField,
  ISSUE_URL_BUDGET,
  redactEventFields,
  redactMessageSecrets,
  REDACTED
} from '@shared/observability'
import { settingsSummary, buildDiagnosticsReport } from '../diagnostics'
import { __resetEventState, recentEvents, recordEvent } from '../events'
import { DEFAULT_SETTINGS } from '@shared/types'
import type { AppSettings } from '@shared/types'

/** 一份刻意充滿敏感內容的設定:端點帶 token、帶「secret」字樣的路徑。 */
const dirty: AppSettings = {
  ...DEFAULT_SETTINGS,
  stt: {
    ...DEFAULT_SETTINGS.stt,
    engine: 'cloud',
    cloud: {
      baseUrl: 'https://api.example.com/v1/sk-secret-token-abc123',
      apiKey: 'sk-super-secret-key-value',
      model: 'whisper-large-v3'
    }
  },
  ai: {
    ...DEFAULT_SETTINGS.ai,
    provider: 'openai-compatible',
    openaiCompatible: {
      baseUrl: 'https://ai.example.com/v1/tenant-9999?key=leaked',
      apiKey: 'sk-another-secret',
      model: 'gpt-4o-mini'
    }
  },
  personal: {
    profile: {
      calibratedAt: 1,
      ipdMm: 63,
      viewingDistanceCm: 60,
      hfovDeg: 60,
      charsPerMin: 240,
      sampleSeconds: 30,
      sampleChars: 120,
      derivedFontSize: 30,
      derivedSpeed: 60
    }
  }
}

describe('isSensitiveField', () => {
  it('常見的敏感命名一律命中', () => {
    // 窮舉而不是抽樣:漏掉一個新的欄位名與漏掉一個新的欄位形狀相比,
    // 後者無從發現(所以敏感判斷選了可窮舉的那一邊)。
    for (const k of [
      'apiKey',
      'API_KEY',
      'stt_api_key',
      'token',
      'authToken',
      'secret',
      'password',
      'transcript',
      'content',
      'scriptContent',
      'rawText',
      'prompt',
      'authorization'
    ]) {
      expect(isSensitiveField(k), `${k} 應該被視為敏感`).toBe(true)
    }
  })

  it('診斷用的旗標不得被誤判成敏感(否則報告全被遮掉)', () => {
    for (const k of ['engine', 'provider', 'model', 'stt_language', 'overrides', 'turn_yield']) {
      expect(isSensitiveField(k), `${k} 不該被視為敏感`).toBe(false)
    }
  })
})

describe('redactEventFields', () => {
  it('敏感欄位換成遮蔽字串,非敏感欄位原樣保留', () => {
    const out = redactEventFields({ engine: 'cloud', apiKey: 'sk-x', model: 'whisper' })
    expect(out?.engine).toBe('cloud')
    expect(out?.model).toBe('whisper')
    expect(out?.apiKey).toBe(REDACTED)
  })

  it('遮蔽是**真的**:輸出裡不得殘留原始值的任何一部分', () => {
    // 反向斷言。只檢查「有遮蔽字串」會在遮蔽機制整組壞掉時仍然全綠。
    const secret = 'sk-super-secret-key-value'
    const out = redactEventFields({ apiKey: secret, transcript: secret, content: `prefix${secret}` })
    const text = JSON.stringify(out)
    expect(text).not.toContain('super-secret')
    expect(text).not.toContain(secret.slice(0, 6))
  })

  /**
   * 契約的邊界:**只**看欄位名,不看值。
   *
   * 這不是缺陷而是刻意的取捨(理由見 SENSITIVE_KEY_PATTERNS 的註解):
   * 名稱有限、可窮舉、可測試;值的形狀不可。所以「有人把逐字稿放進一個叫
   * `note` 的欄位」是這個設計擋不住的情況。
   *
   * 把這條寫成測試(而不是刪掉)的原因:它讓未來有人要把遮蔽改成「看值」時,
   * 必須先看到這條並且想清楚代價 —— 否則很容易以為「已經有遮蔽了」而放心地
   * 放更多東西進去。
   */
  it('契約邊界:欄位名不敏感時,值原樣保留(不假裝有值層遮蔽)', () => {
    const out = redactEventFields({ note: 'sk-looks-like-a-key' })
    expect(out?.note).toBe('sk-looks-like-a-key')
  })

  it('undefined 進、undefined 出(不製造空物件)', () => {
    expect(redactEventFields(undefined)).toBeUndefined()
  })
})

/**
 * `message` 是與 `fields` **不同的兩條**通道。
 *
 * 為什麼要這組測試:`message` 的內容有一部分**不是我們寫的** —— 供應商的 401
 * 原文會經 `reportError` 的 `${prefix}: ${err.name} ${err.message}` 進到這裡,
 * 而報告的預設去向是公開的 issue。fields 靠欄位名擋(可窮舉),message 沒有
 * 欄位名可用,只能看值的形狀。
 *
 * 全部用**反向斷言**(輸出裡找不到金鑰)而不是「有遮蔽字串」:後者在遮蔽整組
 * 壞掉時仍然全綠 —— 那正是這個檔案開頭記載的失敗模式。
 */
describe('redactMessageSecrets', () => {
  it('OpenAI 風格金鑰:值被遮掉,但看得出這裡原本是一把金鑰', () => {
    const out = redactMessageSecrets(
      'API 回應 401: Incorrect API key provided: sk-proj-abc123DEF456ghi'
    )
    expect(out).toContain('sk-')
    expect(out).not.toContain('abc123DEF456ghi')
  })

  it('Bearer token(Authorization 標頭的原樣回應)', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'
    const out = redactMessageSecrets(`401: Authorization: Bearer ${jwt}.payload.signature`)
    expect(out).not.toContain(jwt)
  })

  it('key=… / token=… 的賦值形式(query string 與文字都算)', () => {
    const out = redactMessageSecrets(
      'GET https://x.example/v1?key=leaked-tenant-9999 token=abc123secret'
    )
    expect(out).not.toContain('leaked-tenant-9999')
    expect(out).not.toContain('abc123secret')
    // 鍵名本身要留下:診斷的人需要知道「是 key 這個欄位漏的」
    expect(out).toContain('key=')
  })

  it('JWT(xxx.yyy.zzz)', () => {
    const out = redactMessageSecrets(
      'invalid id_token: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1g'
    )
    expect(out).not.toContain('eyJzdWIiOiIxIn0')
  })

  it('超長 base64/hex 段(憑證、pending token、長金鑰)', () => {
    const blob = 'A1b2C3d4E5'.repeat(5) // 50 字元的 base64 形狀
    const out = redactMessageSecrets(`token blob: ${blob} (end)`)
    expect(out).not.toContain(blob)
  })


  /**
   * 下面四條是 2026-10-08 一次**不靠既有測試**的對抗式稽核補上的:把真實世界
   * 常見的憑證格式餵進 `redactMessageSecrets`,原本有四個形狀會**原樣漏出去**。
   * 全部是反向斷言(輸出裡找不到金鑰),不是「看程式碼覺得應該會」。
   */
  it('加引號的賦值:JSON 主體與 shell 引號(裸值規則碰不到引號)', () => {
    // 代理/閘道把請求主體原文回在錯誤裡時就是這個形狀
    expect(redactMessageSecrets('{"apiKey":"topsecretvalue","model":"gpt"}')).not.toContain('topsecretvalue')
    const out = redactMessageSecrets('auth failed password="hunter2 secret"')
    expect(out).not.toContain('hunter2')
    expect(out).not.toContain('secret')
    // 鍵名要留著:診斷的人需要知道漏的是哪一欄
    expect(out).toContain('password=')
  })

  it('URL 內嵌帳密(https://user:password@host)', () => {
    const out = redactMessageSecrets('connect failed https://user:sup3rs3cret@api.host/v1')
    expect(out).not.toContain('sup3rs3cret')
  })

  it('32 字元純 hex 金鑰(Azure / Deepgram 這類長度)', () => {
    const key = '0123456789abcdef0123456789abcdef'
    expect(redactMessageSecrets(`invalid credentials ${key}`)).not.toContain(key)
  })

  it('雲端/CI 憑證前綴、PEM 私鑰,與 cookie / client_secret 這類欄位名', () => {
    const cases: Array<[string, string]> = [
      ['AKIAIOSFODNN7EXAMPLE', 'SignatureDoesNotMatch for AKIAIOSFODNN7EXAMPLE'],
      ['ghp_1234567890abcdefghijklmnopqrstuvwx', 'Bad credentials: ghp_1234567890abcdefghijklmnopqrstuvwx'],
      [
        'xoxb-123456789012-123456789012-abcdefghijklmnop',
        'invalid_auth xoxb-123456789012-123456789012-abcdefghijklmnop'
      ],
      ['AIzaSyD-1234567890abcdefghijklmnop', 'API error 403: key=AIzaSyD-1234567890abcdefghijklmnop'],
      // 這兩個是第二輪掃描才發現的:`\bsecret\b` 在 client_secret 裡沒有邊界,
      // 而 cookie 不在欄位名清單裡 —— 兩者的值都會原樣漏出去。
      ['GOCSPX-abcdefghijklmnop', 'invalid_client client_secret=GOCSPX-abcdefghijklmnop'],
      ['abcd1234efgh5678ijkl9012mnop', 'Set-Cookie: session=abcd1234efgh5678ijkl9012mnop']
    ]
    for (const [secret, msg] of cases) {
      expect(redactMessageSecrets(msg), secret).not.toContain(secret)
    }
    expect(
      redactMessageSecrets('load failed: -----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXk')
    ).not.toContain('b3BlbnNzaC1rZXk')
  })

  it('一般的中文錯誤訊息不被動到(不亂遮)', () => {
    const msg = '眼距校準失敗: 攝影機開啟了,但完全沒有畫面'
    expect(redactMessageSecrets(msg)).toBe(msg)
  })

  /**
   * 刻意的取捨,寫成測試而不是註解:形狀遮蔽一定會有誤判。
   * 「authorization: denied」聽起來完全無害,但「authorization」後面接的
   * 十之八九是憑證 —— 遮蔽掉它只讓報告少一句上下文,而漏掉一把真的金鑰
   * 是無法補救的。這條釘住「寧可過度遮蔽」的決定,免得未來被「優化」掉。
   */
  it('寧可過度遮蔽:authorization: <無害字> 也一併遮掉(效率換安全)', () => {
    const out = redactMessageSecrets('authorization: denied')
    expect(out).not.toContain('denied')
  })

  it('空字串原樣進出(不製造假的遮蔽值)', () => {
    expect(redactMessageSecrets('')).toBe('')
  })
})

describe('endpointHost', () => {
  it('只留主機名:路徑與 query 裡的識別碼不進報告', () => {
    // 這是真實發生過的形狀:OpenAI 相容端點的 query 或 path 裡可能帶著
    // 專案 ID 或 token。診斷只需要知道「連到哪個服務」。
    expect(endpointHost('https://api.example.com/v1/sk-secret-token-abc123')).toBe('api.example.com')
    expect(endpointHost('https://ai.example.com/v1/tenant-9999?key=leaked')).toBe('ai.example.com')
  })

  it('本機位址保留埠號:Ollama 還是雲端是最常被問的第一個問題', () => {
    expect(endpointHost('http://localhost:11434')).toBe('localhost:11434')
  })

  it('不是合法 URL 時不丟整段,也不丟空字串', () => {
    expect(endpointHost('htt')).toBe('htt')
    expect(endpointHost('x'.repeat(100))).toHaveLength(41) // 40 + 省略號
    expect(endpointHost(undefined)).toBeNull()
    expect(endpointHost(null)).toBeNull()
  })
})

describe('settingsSummary', () => {
  beforeEach(() => {
    __resetEventState()
  })

  it('報告裡不出現任何金鑰值', () => {
    const s = settingsSummary(dirty)
    const text = JSON.stringify(s)
    expect(text).not.toContain('sk-super-secret-key-value')
    expect(text).not.toContain('sk-another-secret')
  })

  it('報告裡的端點只有主機名,不帶路徑與 query', () => {
    const s = settingsSummary(dirty)
    expect(s.stt_endpoint).toBe('api.example.com')
    expect(s.ai_endpoint).toBe('ai.example.com')
    expect(JSON.stringify(s)).not.toContain('tenant-9999')
    expect(JSON.stringify(s)).not.toContain('sk-secret-token')
  })

  it('金鑰只以「有沒有填」的形式出現,不是值', () => {
    const s = settingsSummary(dirty)
    // 布林,不是 'true' 字串:這兩個欄位名含 key,契約要求它們只放布林或數字
    expect(s.stt_key_set).toBe(true)
    expect(s.ai_key_set).toBe(true)
  })

  it('個人校準只記「有沒有校準過」,不記眼距等生理事實', () => {
    const s = settingsSummary(dirty)
    expect(s.calibrated).toBe('true')
    // IPD(瞳距)是生理事實,不是診斷依據;報告會離開這台電腦。
    expect(JSON.stringify(s)).not.toContain('ipd')
    expect(JSON.stringify(s)).not.toContain('63')
  })

  it('名稱落在敏感命名裡的欄位,值只能是布林或數字', () => {
    // 這是這個測試存在的理由:寫出來時有三個欄位名含 key(`stt_key_set`、
    // `ai_key_set`、`hotkey_conflict_count`),而它們正是**刻意**要暴露的:
    // 「他填了金鑰沒有」是診斷問題一的第一個問題。
    //
    // 所以規則不是「欄位名敏感就整個遮掉」(那會把這三個欄位變成無用的空字串,
    // 而報告裡看起來與「沒填金鑰」一樣 —— 那是比洩漏更難察覺的說謊),
    // 而是:這些欄位**只准放布林或數字**。
    // 這條斷言就是那道閘門:未來有人把 `stt_key_set` 改成放前 6 碼的 key,
    // 或新增一個 `apiKeyPreview` 之類的欄位,這裡會立刻變紅。
    const s = settingsSummary(dirty)
    for (const [k, v] of Object.entries(s)) {
      if (!isSensitiveField(k)) continue
      // 只准布林與數字(計數)。字串是最危險的形狀 —— 金鑰、路徑、
      // 逐字稿全都是字串;而一個數字或 true/false 不可能是秘密。
      expect(['boolean', 'number'], `${k} 只准放布林或數字`).toContain(typeof v)
    }
  })

  it('「有沒有填金鑰」本身必須看得出來(遮蔽不能把診斷訊息一併消掉)', () => {
    // 上一條的反面。遮蔽做到連布林都藏起來的話,報告會在「他沒填金鑰」
    // 與「我們不知道他填了沒有」之間無法分辨 —— 那正是最貴的一種空白。
    const filled = settingsSummary(dirty)
    expect(filled.stt_key_set).toBe(true)
    expect(settingsSummary(DEFAULT_SETTINGS).ai_key_set).toBe(false)
  })

  it('未使用雲端時端點欄位寫「未使用」,不留空字串', () => {
    const s = settingsSummary(DEFAULT_SETTINGS)
    expect(s.stt_endpoint).toBe('(未使用)')
    expect(s.stt_key_set).toBe(false)
  })
})

/**
 * `hotkey_conflict_count` 本輪修掉的一個**說謊**。
 *
 * 症狀:診斷報告裡的「熱鍵衝突數」永遠是 0 —— 因為呼叫端從來不傳
 * `hotkeyConflicts`,而預設值是 0。也就是說「六個熱鍵全部被別的程式佔走」
 * 的使用者複製出來的報告,會寫著「衝突數 0」。
 *
 * 這比沒有這個欄位更糟:它讓我們**主動排除**回報率最高的問題假設。
 * 一個永遠是 0 的診斷欄位,和沒有欄位一樣是空白,但多了一層「看起來量過了」的假象。
 */
describe('hotkey_conflict_count 不得永遠是 0', () => {
  beforeEach(() => {
    __resetEventState()
  })

  it('把實際衝突數帶進報告', () => {
    const r = buildDiagnosticsReport(DEFAULT_SETTINGS, { hotkeyConflicts: 6 })
    expect(r.settings.hotkey_conflict_count).toBe(6)
  })

  it('沒衝突時才是 0', () => {
    const r = buildDiagnosticsReport(DEFAULT_SETTINGS, { hotkeyConflicts: 0 })
    expect(r.settings.hotkey_conflict_count).toBe(0)
  })

  it('衝突數會出現在報告文字裡(不然等於沒量)', () => {
    const text = formatDiagnosticsReport(buildDiagnosticsReport(DEFAULT_SETTINGS, { hotkeyConflicts: 3 }))
    expect(text).toContain('hotkey_conflict_count = 3')
  })
})

/**
 * metrics 這條路徑**不會**經過 redactEventFields。
 *
 * 為什麼要有這組測試:`metrics` 在型別上是 `Record<string, number>`,而型別在
 * 執行期不存在。若沒有人在存入前過濾,未來有人寫 `metrics: { note: 使用者輸入 }`
 * 時,它會繞過遮蔽直接進到診斷報告 —— 而報告預設會離開這台電腦。
 *
 * 與 fields 的差別是契約性的:fields 的敏感欄位會被換成遮蔽字串(所以仍然看得到),
 * 而 metrics 的契約是「**只准是數字**」,不是數字的就丟掉。
 */
describe('recordEvent 的 metrics 管道', () => {
  beforeEach(() => {
    __resetEventState()
  })

  const last = () => recentEvents()[0]

  it('數字會進記憶體(診斷報告是從記憶體組的)', () => {
    // 這一條釘住本輪修掉的真缺陷:metrics 原本只寫進日誌檔案。症狀是
    // 「啟動花了 4.2 秒」有寫進去,而使用者複製診斷報告時看不到 ——
    // 而那份報告才是他會貼給我們的東西。
    recordEvent({ name: 'startup_main_ready', metrics: { ms: 4212, conflicts: 0 } })
    expect(last().metrics).toEqual({ ms: 4212, conflicts: 0 })
  })

  it('非數字的值被丟棄,不是原樣留下', () => {
    // 反向斷斷言。metrics 不經過 redactEventFields,所以這裡的守門人
    // 就是「只留有限數字」這一條。
    recordEvent({
      name: 'ai_request_failed',
      metrics: { ms: 120, secret: 'sk-do-not-log-me' as unknown as number, nan: Number.NaN }
    })
    const text = JSON.stringify(last().metrics)
    expect(text).not.toContain('do-not-log-me')
    expect(last().metrics?.ms).toBe(120)
    expect(Object.keys(last().metrics ?? {})).toEqual(['ms'])
  })

  it('NaN 與 Infinity 都不算指標(它們會讓 JSON 變成 null,報告裡出現 "ms": null)', () => {
    recordEvent({ name: 'coaching_fired', metrics: { a: Number.NaN, b: Number.POSITIVE_INFINITY } })
    expect(last().metrics).toBeUndefined()
  })

  it('metrics 會出現在報告文字裡(否則記了等於沒記)', () => {
    const text = formatDiagnosticsReport({
      appVersion: '0.2.0',
      platform: 'test',
      generatedAt: '2026-10-02T00:00:00.000Z',
      settings: {},
      errorCounts: [],
      recentEvents: [
        { at: '2026-10-02T00:00:00.000Z', name: 'startup_main_ready', metrics: { ms: 4212 } }
      ]
    })
    expect(text).toContain('startup_main_ready')
    expect(text).toContain('ms=4212')
  })

  it('沒有 metrics 的事件不會多印一堆空白或 undefined', () => {
    const text = formatDiagnosticsReport({
      appVersion: '0.2.0',
      platform: 'test',
      generatedAt: '2026-10-02T00:00:00.000Z',
      settings: {},
      errorCounts: [],
      recentEvents: [{ at: '2026-10-02T00:00:00.000Z', name: 'diagnostics_report_requested' }]
    })
    expect(text).toContain('diagnostics_report_requested')
    expect(text).not.toContain('undefined')
    expect(text).not.toContain('null')
  })
})

/**
 * `message` 這條通道的遮蔽(P1-6)。
 *
 * README 對使用者的承諾是「複製診斷報告…設定摘要(已遮蔽金鑰與逐字稿)」,
 * 而修掉之前,裡面的 `message` 是自由文字直通 —— 它會帶著供應商的原文
 * (經 reportError 的 `${prefix}: ${err.name} ${err.message}`)一起去公開 issue。
 * 這組測試讓那句承諾真的成立。
 */
describe('recordEvent 的 message 管道', () => {
  beforeEach(() => {
    __resetEventState()
  })

  it('供應商原文裡的金鑰不進記憶體、也不進報告文字', () => {
    const key = 'sk-proj-SUPERSECRETKEYVALUE123456'
    recordEvent({
      name: 'ai_request_failed',
      message: `AI 摘要失敗: Error API 回應 401: Incorrect API key provided: ${key}`
    })
    // 報告是從記憶體組的,所以記憶體那一份必須已經是乾淨的。
    expect(JSON.stringify(recentEvents())).not.toContain('SUPERSECRETKEYVALUE')
    const text = formatDiagnosticsReport(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(text).not.toContain(key)
    expect(text).not.toContain('SUPERSECRETKEYVALUE')
    // 但事件本身還在 —— 遮蔽不能把診斷訊息一併消掉(那會比洩漏更難察覺)
    expect(text).toContain('ai_request_failed')
    expect(text).toContain('401')
  })

  it('key=… 形式的 tenant/專案識別不進報告', () => {
    recordEvent({ name: 'transcribe_failed', message: 'POST /v1?key=tenant-9999-secret failed' })
    const text = formatDiagnosticsReport(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(text).not.toContain('tenant-9999-secret')
    expect(text).toContain('transcribe_failed')
  })
})

/**
 * P1-9:事件名必須一對一。
 *
 * 症狀(修掉之前):五種互不相干的失敗(寫入儲存、匯出、剪貼簿、診斷報告)
 * 全部記成 `backup_failed`。後果有兩層:拿到報告的開發者看到 `backup_failed`
 * 會去追一個他根本沒用過的備份功能;而真的要問「幾個人備份失敗」時,
 * 拿到的是五件事的總和。可 grep 的前提是一對一。
 *
 * 這一組把「同一份報告裡兩個名字都出現」釘住 —— 沒有這條,未來有人又把
 * 新路徑接回 `backup_failed` 時,不會有任何測試變紅。
 */
describe('事件名一對一(P1-9)', () => {
  beforeEach(() => {
    __resetEventState()
  })

  it('兩種不同的失敗在同一份報告裡是兩個名字', () => {
    recordEvent({ name: 'storage_write_failed', message: '講稿儲存失敗' })
    recordEvent({ name: 'clipboard_failed', message: '複製行動清單失敗' })
    const text = formatDiagnosticsReport(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(text).toContain('storage_write_failed')
    expect(text).toContain('clipboard_failed')
  })

  it('backup_failed 不再是「任何匯出/存檔失敗」的通用名', () => {
    recordEvent({ name: 'export_failed', message: '匯出失敗' })
    const text = formatDiagnosticsReport(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(text).toContain('export_failed')
    expect(text).not.toContain('backup_failed')
  })
})

/**
 * `buildIssueUrl` —— 「回報問題」那一顆鈕要開的網址(P1-7)。
 *
 * 這條 URL 的三個限制都是硬的:
 *   1. **長度**:它由 `shell.openExternal` 送出,Windows 走 ShellExecute,
 *      上限約 2048 字元 —— 超過就是整個開不起來。
 *   2. **自由文字不進去**:報告的 `message` 是唯一一條有供應商原文的通道,
 *      而 URL 會被系統瀏覽器與 GitHub 記錄。摘要只取結構化欄位。
 *   3. **不能是空殼**:版本/平台/錯誤碼要真的在裡面,否則使用者貼上來的
 *      issue 對我們而言跟沒有一樣。
 */
describe('buildIssueUrl', () => {
  beforeEach(() => {
    __resetEventState()
  })

  const issueUrlOf = (): string => buildIssueUrl(buildDiagnosticsReport(DEFAULT_SETTINGS))

  it('指向本 repo 的開新 issue 頁,而且帶了版本', () => {
    const url = issueUrlOf()
    expect(url.startsWith('https://github.com/Fu93/ai-teleprompter/issues/new?')).toBe(true)
    expect(decodeURIComponent(url)).toContain('0.2.0-test')
  })

  it('平台與錯誤碼統計在裡面(不然回報等於空的)', () => {
    recordEvent({ name: 'ai_request_failed', code: 'E_NETWORK_AI_API' })
    recordEvent({ name: 'transcribe_failed', code: 'E_MIC_PERMISSION_DENIED' })
    const body = new URL(issueUrlOf()).searchParams.get('body') ?? ''
    expect(body).toContain('平台')
    expect(body).toContain('E_NETWORK_AI_API')
    expect(body).toContain('E_MIC_PERMISSION_DENIED')
    // 使用者要填的那一欄必須存在且看得懂
    expect(body).toContain('我遇到的事')
  })

  it('完整報告是走剪貼簿 —— URL 裡要說清楚,不然他不會去貼', () => {
    expect(new URL(issueUrlOf()).searchParams.get('body') ?? '').toContain('剪貼簿')
  })

  it('長度在上限內,即使錯誤碼很多種', () => {
    const codes = [
      'E_MIC_PERMISSION_DENIED',
      'E_MIC_BUSY',
      'E_NETWORK_CLOUD_STT',
      'E_NETWORK_AI_API',
      'E_NETWORK_OLLAMA',
      'E_NETWORK_GENERIC',
      'E_AUTH_INVALID_KEY',
      'E_MODEL_MISSING',
      'E_CAMERA_NOT_FOUND',
      'E_CAMERA_PERMISSION_DENIED',
      'E_CAMERA_BUSY',
      'E_SYSTEM_AUDIO_UNAVAILABLE',
      'E_UNKNOWN'
    ] as const
    // 每個碼各記一次(不同 code 不會被 rate limit 吸收)
    for (const code of codes) recordEvent({ name: 'ai_request_failed', code })
    expect(buildDiagnosticsReport(DEFAULT_SETTINGS).errorCounts.length).toBeGreaterThan(8)
    const url = buildIssueUrl(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(url.length).toBeLessThanOrEqual(ISSUE_URL_BUDGET)
    // 上限的意義是「Windows 開得起來」,所以它必須遠低於 2048
    expect(ISSUE_URL_BUDGET).toBeLessThan(2048)
  })

  it('報告裡的自由文字(message)不出現在 URL 裡', () => {
    // 反向斷言。message 是唯一一條有供應商原文的通道 ——
    // 而 URL 會經過系統瀏覽器與 GitHub 的伺服器,比複製在剪貼簿更難收回。
    recordEvent({
      name: 'ai_request_failed',
      code: 'E_NETWORK_AI_API',
      message: 'AI 摘要失敗: Error 401 Incorrect API key provided: sk-LEAK-NEVER-URL'
    })
    const url = buildIssueUrl(buildDiagnosticsReport(DEFAULT_SETTINGS))
    expect(url).not.toContain('LEAK-NEVER-URL')
    expect(decodeURIComponent(url)).not.toContain('LEAK-NEVER-URL')
    expect(decodeURIComponent(url)).not.toContain('Incorrect API key')
  })


  it('沒有任何錯誤碼時,不留一個空的「錯誤碼統計:」區塊', () => {
    // 一份寫著標題卻沒有任何一行的報告,讀起來像「統計壞了」而不是「沒有錯誤」。
    const body = new URL(issueUrlOf()).searchParams.get('body') ?? ''
    expect(body).not.toContain('錯誤碼統計')
  })

  it('沒有裸空白或換行(查詢字串必須是編碼過的)', () => {
    const url = issueUrlOf()
    expect(url).not.toMatch(/[\s]/)
    expect(url).not.toContain('+') // 空白用 %20,不用 form-urlencoded 的 '+'
  })
})
