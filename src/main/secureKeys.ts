/**
 * secureKeys.ts — 雲端金鑰的安全儲存(userData/keys.enc,safeStorage 加密)。
 *
 * ── 為什麼從 aiProvider.ts 搬出來 ──
 *
 * 這個檔案原本住在 `ai/aiProvider.ts`,與 LLM 供應商解析(provider registry、
 * key 前綴偵測、chat completion)綁在一起。那些功能隨「面試/會議」一起移除之後,
 * 金鑰儲存是**唯一**還活著的部分 —— 它服務的是雲端語音辨識(個人化校準的
 * 語速量測、浮層的語音跟讀都會用到)。
 *
 * 留在原地的代價不是美觀:一個叫 aiProvider 的模組裡只放著一顆 STT 金鑰,
 * 下一個人會以為還有一條 AI 路徑存在。所以整條 AI 管線刪掉,金鑰儲存獨立成
 * 這一個檔案 —— 它現在的名字說的正好是它做的事。
 *
 * 安全語意(與原版一致,不因搬遷而放寬):
 *   - 只有 safeStorage 可用時才落盤;不可用時回 false,**不**退回明文。
 *   - 明文欄位(settings.stt.cloud.apiKey)只作為遷移期 fallback,而且只有
 *     加密寫入成功之後才會被清空 —— 失敗時寧可留著明文,也不要丟掉使用者的金鑰。
 *   - 解密失敗 / 檔案不存在一律回 null,不往外擲(呼叫端只在乎「有沒有」)。
 */

import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'fs'
import { randomUUID } from 'crypto'
import { dirname, join } from 'path'
import type { AppSettings } from '@shared/types'

const KEYS_FILE = (): string => join(app.getPath('userData'), 'keys.enc')
const CACHE_TTL_MS = 5000

export interface SecureKeys {
  /** 雲端語音辨識(OpenAI 相容 /audio/transcriptions)的金鑰 */
  sttApiKey?: string
  /**
   * 舊檔案裡可能還有其他鍵(例如已移除的 LLM 供應商那把 `apiKey`)。
   * 保留索引簽章是為了讀得進舊的 keys.enc 而不炸掉,不是為了新增欄位。
   */
  [key: string]: unknown
}

let cachedKeys: SecureKeys | null = null
let cachedAt = 0

export function invalidateApiKeyCache(): void {
  cachedKeys = null
  cachedAt = 0
}

function readSecureKeys(): SecureKeys | null {
  const now = Date.now()
  if (cachedKeys && now - cachedAt < CACHE_TTL_MS) return cachedKeys
  try {
    if (!safeStorage.isEncryptionAvailable() || !existsSync(KEYS_FILE())) return null
    const decrypted = safeStorage.decryptString(readFileSync(KEYS_FILE()))
    cachedKeys = JSON.parse(decrypted) as SecureKeys
    cachedAt = now
    return cachedKeys
  } catch {
    return null
  }
}

export function getUserKeys(): SecureKeys | null {
  return readSecureKeys()
}

type KeyWriteIo = Pick<typeof import('fs'), 'writeFileSync' | 'renameSync' | 'unlinkSync'>

/** 寫入失敗時保留舊金鑰檔；暫存檔與目的檔放在同一個目錄。 */
export function writeSecureKeysAtomic(filePath: string, encrypted: Buffer, io: KeyWriteIo = { writeFileSync, renameSync, unlinkSync }): void {
  const tempPath = `${filePath}.tmp-${randomUUID()}`
  try {
    io.writeFileSync(tempPath, encrypted, { flag: 'wx' })
    io.renameSync(tempPath, filePath)
  } catch (err) {
    try { io.unlinkSync(tempPath) } catch { /* 暫存檔不存在或刪不掉時仍須回報原錯誤 */ }
    throw err
  }
}

export function setUserKeys(keys: SecureKeys): boolean {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false
    const enc = safeStorage.encryptString(JSON.stringify(keys))
    const p = KEYS_FILE()
    mkdirSync(dirname(p), { recursive: true })
    writeSecureKeysAtomic(p, enc)
    invalidateApiKeyCache()
    return true
  } catch {
    return false
  }
}

/**
 * 將舊版 settings.json 的明文金鑰遷移至 safeStorage;只有加密寫入成功才清除明文。
 *
 * 回傳「有沒有真的做了一件事」—— 呼叫端(main/index.ts 的啟動流程)用它決定
 * 要不要把設定寫回磁碟。沒有金鑰可遷移時回 false,於是啟動路徑不必落盤。
 */
export function migrateLegacyKeys(settings: AppSettings): boolean {
  const legacySttKey = settings.stt.cloud.apiKey
  if (!legacySttKey) return false

  const keys = readSecureKeys() ?? {}
  const encryptedSttKey = keys.sttApiKey || legacySttKey
  if (!encryptedSttKey) return false

  // safeStorage 不可用或落盤失敗時保留舊設定以維持功能,不要丟失金鑰。
  if (!setUserKeys({ ...keys, sttApiKey: encryptedSttKey })) return false
  settings.stt.cloud.apiKey = ''
  return true
}
