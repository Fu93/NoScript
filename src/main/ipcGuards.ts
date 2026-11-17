/**
 * ipcGuards.ts — IPC 邊界的純函式驗證(可單元測試;handler 本身是閉包測不到)。
 *
 * renderer 理論上是自家程式碼,但它載入使用者匯入的內容並渲染,一旦有 XSS,
 * IPC 就是攻擊面。所以 main 端不信任 renderer 傳來的任何形狀、大小與字串。
 */

const MAX_URL_LEN = 8000
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

/** shell.openExternal 白名單:只放行 http/https、無內嵌帳密、無控制字元、長度受限。回傳正規化網址或 null。 */
export function isSafeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || s.length > MAX_URL_LEN || CONTROL_CHARS.test(s)) return null
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  return u.toString()
}

const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/** 對話框預設檔名:只留 basename、去掉 Windows 不允許的字元與保留名、限制長度。 */
export function sanitizeFileName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const base = raw.split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  let name = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim()
  if (!name || /^\.+$/.test(name)) return fallback
  if (RESERVED_WIN.test(name)) name = '_' + name
  if (name.length > 120) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : ''
    // 只截主檔名、以碼點為單位(不切壞 emoji/罕用字),上限仍以 UTF-16 長度 120 計
    const stem = Array.from(ext ? name.slice(0, dot) : name)
    let out = ''
    for (const ch of stem) {
      if (out.length + ch.length + ext.length > 120) break
      out += ch
    }
    name = out + ext
  }
  return name
}

export function clampMaxBytes(v: unknown, def: number, hardMax: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return def
  return Math.min(Math.floor(v), hardMax)
}

/** 雲端 STT 單次上傳上限(WAV):OpenAI 相容服務通常 25MB,留一些餘裕但不無限 */
export const MAX_STT_AUDIO_BYTES = 50 * 1024 * 1024

export interface CloudTranscribeArgs {
  baseUrl: string
  apiKey: string
  model: string
  audio: Uint8Array
  language?: string
}

export function validateCloudTranscribeArgs(
  v: unknown
): { ok: true; value: CloudTranscribeArgs } | { ok: false; error: string } {
  const bad = (error: string): { ok: false; error: string } => ({ ok: false, error })
  if (!v || typeof v !== 'object') return bad('參數格式不正確')
  const a = v as Record<string, unknown>
  if (typeof a.baseUrl !== 'string') return bad('API 位址格式不正確')
  if (typeof a.model !== 'string' || !a.model.trim() || a.model.length > 200 || CONTROL_CHARS.test(a.model)) return bad('模型名稱不正確')
  if (a.apiKey !== undefined && typeof a.apiKey !== 'string') return bad('API Key 格式不正確')
  if (typeof a.apiKey === 'string' && (a.apiKey.length > 4096 || CONTROL_CHARS.test(a.apiKey))) return bad('API Key 格式不正確')
  if (a.language !== undefined && (typeof a.language !== 'string' || a.language.length > 20 || CONTROL_CHARS.test(a.language))) return bad('語言代碼不正確')
  let audio: Uint8Array
  if (a.audio instanceof Uint8Array) audio = a.audio
  else if (a.audio instanceof ArrayBuffer) audio = new Uint8Array(a.audio)
  else return bad('音訊資料格式不正確')
  if (audio.byteLength > MAX_STT_AUDIO_BYTES) return bad('音訊太大，請分段轉錄')
  return {
    ok: true,
    value: {
      baseUrl: a.baseUrl,
      apiKey: typeof a.apiKey === 'string' ? a.apiKey : '',
      model: a.model.trim(),
      audio,
      ...(typeof a.language === 'string' ? { language: a.language } : {})
    }
  }
}

/** KeysSet 只收已知欄位;未知欄位丟掉,避免把任意資料塞進加密檔。 */
export function sanitizeSecureKeys(v: unknown): { sttApiKey?: string } | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const k = v as Record<string, unknown>
  const out: { sttApiKey?: string } = {}
  if (typeof k.sttApiKey === 'string') {
    if (k.sttApiKey.length > 4096) return null
    if (k.sttApiKey === MASKED_KEY) return null // 遮罩值不是金鑰：防止「把遮罩寫回去」覆蓋真的金鑰
    out.sttApiKey = k.sttApiKey
  }
  return out
}

/** keysGet 給非主視窗（浮層）的版本：只告訴「有沒有」，不給明文（第十二輪 P3-6）。 */
export const MASKED_KEY = '••••••••'
export function maskSecureKeys(keys: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!keys) return keys
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(keys)) out[k] = typeof v === 'string' && v ? MASKED_KEY : v
  return out
}
