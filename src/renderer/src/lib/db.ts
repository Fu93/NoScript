import Dexie, { type Table } from 'dexie'
import type { Script } from '@shared/types'

/**
 * db.ts — 本機資料庫(IndexedDB)。全 App 只有一個 store:提詞講稿。
 *
 * ── 為什麼 v1 的宣告還留著 ──
 *
 * Dexie 靠「版本之間 schema 的差異」決定要建哪些 store、要刪哪些 store。
 * 如果只宣告 v2,等於告訴 Dexie「這個資料庫一直是這個形狀」—— 舊使用者
 * 手上的資料庫(有 sessions 與 practiceRuns)就沒有升級依據,而那兩個
 * 已無 UI 的 store 會永遠留在他的機器上。
 *
 * v2 刪掉 sessions / practiceRuns:它們是「錄音轉錄」與「面試練習」的資料,
 * 而這兩個功能已經從這個 App 移除。留著它們的代價不只是多餘的程式碼 ——
 * 「刪除所有本機資料」的清單、備份檔的形狀、面板上的「你的資料去了哪裡」
 * 都得跟著說謊才對得上。
 */
export class TeleprompterDB extends Dexie {
  scripts!: Table<Script, number>

  constructor() {
    super('ai-teleprompter')
    this.version(1).stores({
      scripts: '++id, title, updatedAt, lastUsedAt',
      sessions: '++id, startedAt, endedAt',
      practiceRuns: '++id, createdAt'
    })
    //  `sessions: null` / `practiceRuns: null` 才是 Dexie 的「刪掉這個 store」。
    //  只寫 scripts 等於告訴 Dexie「這個資料庫一直是這個形狀」—— 舊使用者
    //  手上那兩個 store 會永遠留在他的硬碟上,而這一段的註解卻說它們被刪了
    //  (註解與行為不一致,而且它是「刪除所有本機資料」清單的唯一依據)。
    this.version(2).stores({
      scripts: '++id, title, updatedAt, lastUsedAt',
      sessions: null,
      practiceRuns: null
    })
  }
}

export const db = new TeleprompterDB()
