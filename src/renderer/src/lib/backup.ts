/**
 * backup.ts — 把使用者累積的東西整份倒出來,以及從備份還原。
 *
 * 為什麼需要(這是「明天要給人用」的三個缺口裡,資料損失最大的一個):
 *   講稿、全部住在 renderer 的 IndexedDB
 *   (`lib/db.ts` 的 scripts store)。重灌系統、清理 App 資料、換電腦、userData
 *   被防毒軟體隔離 —— 任何一個都會讓這些東西**整份消失,而且沒有任何地方找得回**。
 *   對一個提詞機來說,累積的講稿就是使用者的實際產出;一個只會產生
 *   資料、卻不給人帶走的工具,等於一台會定期吃掉自己產品的機器。
 *
 * 三個刻意的決定:
 *
 * 1. **API Key 不進備份。**
 *    `AppSettings` 裡有 `apiKey` 欄位,而且它不一定永遠是空字串(main 會把
 *    settings 裡的舊值當作 secure store 的備援,見 ipc.ts 的 secureAiKey)。
 *    使用者願意把備份丟進 Dropbox / 隨身碟 / 傳給自己 —— 但那不等於他同意
 *    自己的金鑰跟著走。用「欄位名稱」遞迴剝除而不是「目前是不是空字串」,
 *    理由是後者會在設定改了之後某一天靜默失效,而前者擋的是形狀不是狀態。
 *    這件事必須在畫面上講出來,不能默默做(見 BackupSection.tsx)。
 *
 * 2. **匯入是「取代」而不是「合併」,而且事前要講清楚會換掉幾筆。**
 *    合併聽起來比較安全,但匯入一份備檔的語意就是「回到那個時間點」;
 *    合併會產生同一份講稿兩份、id 衝突、逐字稿片段錯位。使用者按下去之前
 *    必須知道自己在做的是取代(見 SettingsPage 的確認對話框)。
 *
 * 3. **格式帶版本,而且不符要給人話錯誤。**
 *    匯入端不吞掉錯誤 —— 上一輪最貴的一個教訓就是「靜默失敗」:使用者以為
 *    資料回來了,實際上什麼都沒發生,還要等下一次用到才發現。
 */
import { db } from './db'
import { dismissUndoToasts } from './toast'
import type { AppSettings, Script } from '@shared/types'
import { validateSettingsPatch } from '@shared/settingsPatch'
import { migrateLegacyHotkeys } from '@shared/hotkeyMigration'
import { stripBom } from '@shared/stripBom'

export const BACKUP_FORMAT = 'ai-teleprompter-backup'
export const BACKUP_VERSION = 1

/** 檔名用的時間戳:20260930-1432。本地時間,不帶時區尾巴(備份通常在同一部電腦上看)。 */
function fileStamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

export function backupFileName(d = new Date()): string {
  return `ScriptZen-backup-${fileStamp(d)}.json`
}

export interface BackupCounts {
  scripts: number
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT
  version: number
  /** 匯出時的 App 版本:還原到舊版時至少知道資料是誰寫的 */
  appVersion: string
  exportedAt: string
  counts: BackupCounts
  data: {
    scripts: Script[]
  }
  /** 個人化校準與浮層設定。API Key 已被剝除(見檔頭)。 */
  settings: unknown
}

/** 欄位名命中就整個丟掉,不管值是不是空字串。 */
const SECRET_FIELD = /^(apiKey|sttApiKey|token|secret|password|authorization)$/i

/**
 * 遞迴剝除金鑰。
 *
 * 為什麼不只處理已知的兩個欄位:設定的形狀會長,今天多一個 provider 明天可能
 * 多一個欄位,而漏掉的那一個會安靜地跟著備份離開這台電腦。擋形狀比擋值可靠。
 * 只丟「值」不丟「鍵」:留一個空字串回去,匯入後設定頁不會出現 undefined。
 */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_FIELD.test(k)) out[k] = ''
      else out[k] = stripSecrets(v)
    }
    return out as unknown as T
  }
  return value
}

/** 備份裡的空金鑰只是「沒有匯出」，還原時不能拿它清掉這台電腦現有的金鑰。 */
function omitSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (!SECRET_FIELD.test(key)) out[key] = omitSecrets(entry)
    }
    return out
  }
  return value
}

/** 統計各 store 筆數 —— 匯入前的確認對話框要靠它說清楚「會換掉幾筆」。 */
export async function currentCounts(): Promise<BackupCounts> {
  return { scripts: await db.scripts.count() }
}

export interface BuildOptions {
  appVersion: string
  settings: unknown
  now?: Date
}

export async function buildBackup({ appVersion, settings, now }: BuildOptions): Promise<BackupFile> {
  const scripts = await db.scripts.toArray()
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion,
    exportedAt: (now ?? new Date()).toISOString(),
    counts: { scripts: scripts.length },
    data: { scripts },
    settings: stripSecrets(settings)
  }
}

export function serializeBackup(b: BackupFile): string {
  // 縮排 2:這是給人看的檔案(萬一要手動檢查或救部分資料),不是給機器壓縮的。
  return JSON.stringify(b, null, 2)
}

/** 驗證並解析。每一種失敗都給人話 —— 呼叫端直接把訊息顯示出來,不吞。 */
export class BackupError extends Error {}

/** 備份檔的欄位大小上限（第十二輪 P3-5）：標題 / 內文 / 標籤。超過就拒收整份（不截斷，免得悄悄丟資料）。 */
export const BACKUP_MAX_TITLE_CHARS = 1_000
export const BACKUP_MAX_CONTENT_CHARS = 5_000_000
export const BACKUP_MAX_TAGS = 200
export const BACKUP_MAX_TAG_CHARS = 200

function assertValidScripts(rows: unknown[]): asserts rows is Script[] {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new BackupError(`備份檔第 ${i + 1} 份講稿格式不正確，未取代現有資料。`)
    }
    const s = row as Partial<Script>
    if (
      typeof s.title !== 'string' ||
      typeof s.content !== 'string' ||
      !Number.isFinite(s.createdAt) ||
      !Number.isFinite(s.updatedAt) ||
      (s.tags !== undefined && (!Array.isArray(s.tags) || !s.tags.every((tag) => typeof tag === 'string'))) ||
      (s.lastUsedAt !== undefined && !Number.isFinite(s.lastUsedAt))
    ) {
      throw new BackupError(`備份檔第 ${i + 1} 份講稿缺少必要欄位或欄位格式不正確，未取代現有資料。`)
    }
    if (s.title!.length > BACKUP_MAX_TITLE_CHARS) {
      throw new BackupError(`備份檔第 ${i + 1} 份講稿的標題長達 ${s.title!.length} 字（上限 ${BACKUP_MAX_TITLE_CHARS}），檔案可能損毀，未取代現有資料。`)
    }
    if (s.content!.length > BACKUP_MAX_CONTENT_CHARS) {
      throw new BackupError(`備份檔第 ${i + 1} 份講稿的內容長達 ${s.content!.length} 字（上限 ${BACKUP_MAX_CONTENT_CHARS}），檔案可能損毀，未取代現有資料。`)
    }
    if (s.tags && (s.tags.length > BACKUP_MAX_TAGS || s.tags.some((tag) => tag.length > BACKUP_MAX_TAG_CHARS))) {
      throw new BackupError(`備份檔第 ${i + 1} 份講稿的標籤數量或長度超出合理範圍，檔案可能損毀，未取代現有資料。`)
    }
  }
}

export function parseBackup(text: string): BackupFile {
  let raw: unknown
  try {
    raw = JSON.parse(stripBom(text))
  } catch {
    throw new BackupError('這不是一個 JSON 檔。請確認選到的是真詞 ScriptZen 匯出的備份檔（ScriptZen-backup-*.json；改名前的 ai-teleprompter-backup-*.json 也可以）。')
  }
  if (!raw || typeof raw !== 'object') throw new BackupError('備份檔的內容不是一個物件，可能選錯檔案了。')
  const b = raw as Partial<BackupFile>
  if (b.format !== BACKUP_FORMAT) {
    throw new BackupError('這不是真詞 ScriptZen 的備份檔（缺少 format 標記）。')
  }
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) {
    throw new BackupError(
      `備份檔的版本是 ${String(b.version)}，比這個 App 能讀的 ${BACKUP_VERSION} 新。請先更新 App 再還原。`
    )
  }
  if (b.version !== BACKUP_VERSION) throw new BackupError('備份檔的版本格式不正確。')
  const d = b.data
  if (!d || !Array.isArray(d.scripts)) {
    throw new BackupError('備份檔缺少資料內容（data.scripts）。檔案可能損毀。')
  }
  assertValidScripts(d.scripts)
  if (!b.counts || b.counts.scripts !== d.scripts.length) {
    throw new BackupError('備份檔的講稿筆數與資料不符，未取代現有資料。')
  }
  // 舊版可能沒有 settings；此時只還原講稿。壞掉的設定容器則在取代前拒絕。
  if (b.settings === undefined) b.settings = {}
  const settingsError = validateSettingsPatch(b.settings)
  if (settingsError) throw new BackupError(`備份檔的${settingsError}，未取代現有資料。`)
  /*
   * 舊版備份裡還有 sessions / practiceRuns 兩個陣列(面試練習與會議紀錄)。
   * 那些資料現在沒有地方可以還原 —— 但那不是拒收整份檔案的理由:檔案裡的
   * 講稿仍然是使用者的東西,而「因為多了一個我不認識的欄位就什麼都不還原」
   * 是這個專案記過最多次的失敗形狀(資料明明在,使用者卻拿不回來)。
   */
  return b as BackupFile
}

export interface ImportResult {
  counts: BackupCounts
}

/**
 * 還原。**取代**,不是合併(理由見檔頭)。
 *
 * 逐 store 先清空再寫入,而且不保留原 id —— id 是 IndexedDB 的自增鍵,
 * 帶著舊 id 寫回去會讓「下次新增」拿到一個已存在的鍵。改成讓 Dexie 重新發號。
 */
export async function importBackup(b: BackupFile): Promise<ImportResult> {
  // 也守住直接呼叫此函式的路徑；驗證必須先於 transaction.clear()。
  assertValidScripts(b.data.scripts)
  const counts: BackupCounts = { scripts: b.data.scripts.length }

  // 一個 store 寫到一半失敗會留下「清空但沒寫回」的狀態。Dexie 的 transaction
  // 讓 clear 與 bulkAdd 要嘛全成要嘛全不成 —— 這是唯一能防止「還原之後資料
  // 變少」的做法,而那正是使用者最不能接受的結果。
  //
  // 兩個實作細節是被測試逼出來的,不是風格選擇(它們與 store 剩幾個無關,
  // 所以 sessions/practiceRuns 移除之後仍然適用):
  //   1. **不能用 Promise.all**。Dexie 靠追蹤 promise 來維持交易脈絡,
  //      而 Promise.all 會把後續操作丟出那個追蹤範圍。實測結果:clear 一起
  //      發出去時,交易會在它生效前就結束 —— 資料沒被清掉,而函式回報成功。
  //      這正是最壞的一種失敗:靜默地什麼都沒做。
  //   2. **空陣列不呼叫 bulkAdd**。bulkAdd([]) 會讓交易裡沒有任何待寫入的操作,
  //      Dexie 會把它當成唯讀交易而回滾,連帶把 clear 取消。
  //   3. 逐個 await,順序固定。
  const strip = <T extends { id?: number }>(rows: T[]): T[] => rows.map(({ id: _id, ...rest }) => rest as T)

  await db.transaction('rw', [db.scripts], async () => {
    await db.scripts.clear()
    if (b.data.scripts.length) await db.scripts.bulkAdd(strip(b.data.scripts) as Script[])
  })

  return { counts }
}

/** 還原跨 main 設定檔與 IndexedDB；講稿寫入失敗時把設定回復到原值。 */
export async function restoreBackup(
  b: BackupFile,
  readSettings: () => Promise<AppSettings>,
  applySettings: (patch: Record<string, unknown>) => Promise<void>
): Promise<ImportResult> {
  const settingsError = validateSettingsPatch(b.settings)
  if (settingsError) throw new BackupError(`備份檔的${settingsError}，未取代現有資料。`)
  assertValidScripts(b.data.scripts)
  const previous = await readSettings()
  try {
    // 舊備份裡仍是舊預設的 Alt+←/→ 不能把「攔走瀏覽器上一頁」帶回來(與載入設定檔同一條遷移)
    const incoming = omitSecrets(b.settings) as Record<string, unknown>
    migrateLegacyHotkeys(incoming)
    await applySettings(incoming)
    const result = await importBackup(b)
    // 庫已被取代:舊的「復原刪除」提示不能再用(會讓同一份稿重複)
    dismissUndoToasts()
    return result
  } catch (err) {
    try {
      await applySettings(previous as unknown as Record<string, unknown>)
    } catch (rollbackErr) {
      throw new BackupError(
        `備份還原失敗，且原設定無法回復：${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`
      )
    }
    throw err
  }
}


/** 路徑只留檔名(Windows 與 POSIX 分隔符都認)。 */
export function fileBaseName(p: string): string {
  return p.split(/[\\/]/).pop() || p
}

export interface RestoreConfirmInput {
  backupScripts: number
  localScripts: number
  exportedAt: string
  appVersion?: string
  fileName?: string
}

/**
 * 還原確認框的標題與內文(第十一輪抽成純函式,單元測試釘住)。
 *
 * 走過一遍才看出來的兩件事:
 *   1. **空備份會清空這台電腦的講稿**,原本的確認框只寫「備份裡有 0 份講稿」——
 *      要使用者自己算出「0 取代 2 = 全沒了」。這是最需要直說的那一種。
 *   2. 「套用備份中的設定」沒說是哪些。校準、浮層外觀、快速鍵都會被換掉,
 *      使用者剛調好的東西被蓋掉時,至少事前看得到。
 */
export function restoreConfirmCopy(i: RestoreConfirmInput): { title: string; body: string } {
  const wipesAll = i.backupScripts === 0 && i.localScripts > 0
  const title = wipesAll ? '這份備份沒有講稿，還原會清空這台電腦的講稿' : '這會取代現有的講稿與設定'
  const lines = [
    ...(i.fileName ? [`檔案：${i.fileName}`] : []),
    `備份時間：${new Date(i.exportedAt).toLocaleString('zh-TW')}${i.appVersion ? `（真詞 ${i.appVersion}）` : ''}`,
    '',
    `備份裡有 ${i.backupScripts} 份講稿；這台電腦目前有 ${i.localScripts} 份。`,
    wipesAll
      ? `還原後這台電腦的 ${i.localScripts} 份講稿會全部被刪除，而且無法復原。`
      : `還原後這台電腦的講稿會換成備份裡的 ${i.backupScripts} 份（取代，不是合併）。`,
    '個人化校準、浮層外觀與快速鍵也會換成備份裡的；本機 API Key 會保留。',
    '',
    '不確定的話，先取消，按「匯出備份」存一份現在的。'
  ]
  return { title, body: lines.join('\n') }
}
