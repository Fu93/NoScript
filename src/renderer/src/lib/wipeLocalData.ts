/**
 * wipeLocalData.ts — renderer 這一側的「刪除所有本機資料」(P1-5 的另一半)。
 *
 * ── 分工 ──
 *   main 刪的是檔案(settings.json / keys.enc / logs/):見 src/main/localData.ts
 *   renderer 刪的是這支 App 寫在瀏覽器儲存裡的東西:
 *     - IndexedDB(`lib/db.ts` 的三個 store:講稿、會議、練習)
 *     - localStorage(一次性提示、講稿排序等偏好)
 *     - Cache Storage(Whisper 模型快取,~145MB 起跳;它住在瀏覽器的
 *       Cache API,不是 userData 的檔案,所以 main 刪不到它)
 *
 * ── 為什麼每一步都要「刪完再讀回」──
 *
 * 這是這個功能唯一不能出的錯:**以為刪掉了,其實還在**。而且它的代價與一般
 * 的失敗不同 —— 使用者按下這顆不可逆的按鈕,就是為了讓資料消失;如果它只是
 * 「看起來消失了」,他會以為自己已經處理完,不會再來檢查第二次。
 *
 * 所以三個步驟都不是「呼叫刪除 API 沒拋例外就算成功」:
 *   - IndexedDB:刪完之後列一次資料庫,名字還在就是失敗。
 *   - localStorage:刪完之後數一次鍵,還有就是失敗。
 *   - Cache Storage:刪完之後列一次快取名,還有就是失敗(而且逐個檢查
 *     `caches.delete()` 的回傳值 —— 它回 false 是「沒刪掉」,不是「已完成」)。
 *
 * ── 刪完之後,這個進程還能不能存檔(2026-10-08 修掉的缺陷) ──
 *
 *   `db.delete()` 的語意不是「清空」而是「關閉連線 + 刪掉整個資料庫」,而且 Dexie
 *   在刪除時把這個實例標成 `disableAutoOpen: true`(原始碼:
 *   `Dexie.prototype.delete()` → `close({ disableAutoOpen: true })`)。被標記之後
 *   **每一次存取都直接丟 `DatabaseClosedError`**,連自動重開都不會 —— 這不是文件上
 *   會讓人注意到的那一句,而它讓「刪除資料」後面接了一句沒人預期的話。
 *
 *   為什麼這是一個使用者看得到的缺陷(不是內部整潔問題):設定頁的流程在
 *   renderer 這一側回報失敗時**不重啟**(`deleteAllData` 直接 return,不呼叫 main
 *   的刪除),而 renderer 這一側是**逐項**的 —— 模型快取刪不掉就算是失敗。於是:
 *
 *     按下不可逆的按鈕 → 講稿/會議/練習紀錄**真的**被刪掉了 →
 *     模型快取沒刪掉 → 畫面說「刪除未完成」而 App 繼續開著 →
 *     他伸手去存一份新講稿 → `DatabaseClosedError`。
 *
 *   這正是這個 repo 記過最多次的形狀(看起來在工作),而且發生在最不該出錯的
 *   那一刻之後 —— 使用者剛相信了「資料只在你的電腦、你可以刪掉它」。
 *
 *   修法有兩半,兩半都要:
 *     1. 刪完之後**把連線接回來**(`open()`),讓這個進程之後照常能存檔;而且
 *        驗證要讀回的那一步排在 reopen **之前** —— 順序顛倒的話,「資料庫還在嗎」
 *        問的會是我們自己剛剛重建的那一個,那個檢查就變成永遠說好的裝飾品。
 *     2. 接不回來時**如實回報**(`dbReopenError`)。那一刻資料確實已經刪掉了,
 *        但這個進程不能再存任何東西,而使用者必須知道他要重開 App。
 *
 * ── 刻意不做的事 ──
 *
 * 1. **不碰 `sessionStorage`**:它活不過視窗/進程,而這條路徑的終點是
 *    `app.relaunch()`,所以它一定會被清掉。多寫一行去清它只會多一個
 *    「要維護、要測試、但永遠量不出差別」的地方。
 * 2. **不嘗試清 Chromium 自己的東西**(cookies / shader cache / GPU 快取):
 *    這支 App 不寫 cookie,而那些不是「使用者的資料」。真正會替我們掃掉
 *    長尾的是 main 端 `session.clearStorageData()` 那一類機制 —— 但它會
 *    讓「到底刪了什麼」沒有單一出處,而這一條的價值就在於說得出刪了什麼。
 */
import { localDataIdsFor, localDataLabel, type LocalDataItemId } from '@shared/localData'
import { db } from './db'

export interface WipeOutcome {
  /** 真的被清掉的項目 */
  removed: LocalDataItemId[]
  /** 清不掉的:哪一項 + 為什麼。**不吞** —— 呼叫端要把它顯示給使用者。 */
  failed: { id: LocalDataItemId; detail: string }[]
  ok: boolean
  /**
   * 刪除之後 IndexedDB 連線接不回來的原因;null = 正常(見檔頭)。
   *
   * 它**不參與 ok 的計算**:`ok` 回答的是「資料刪掉了沒」,而這一個回答的是
   * 「這個進程還能不能繼續用」。兩件事的處置完全不同 —— 前者決定要不要動 main
   * 的檔案,後者決定要不要請使用者重開 App —— 所以不能混成同一個布林值。
   */
  dbReopenError: string | null
}

/**
 * 這一側認領的 id —— **必須**等於 shared 清單上 `side: 'renderer'` 的那一組。
 *
 * 與 main 的 `mainLocalDataIds` 一起構成一條真的對帳:兩邊的單元測試各自斷言
 * 「我這一側的 id 集合 = 清單上屬於我這一側的集合」。清單上多一項而沒有人
 * 認領時,那條斷言會紅 —— 而不是讓說明文字安靜地說謊。
 */
export const rendererLocalDataIds: readonly LocalDataItemId[] = localDataIdsFor('renderer')

interface WipeStep {
  ids: LocalDataItemId[]
  /** 回傳 null = 成功;回傳字串 = 失敗原因(直接進失敗訊息) */
  run: () => Promise<string | null>
}

/** 目前所有 localStorage 鍵。先收成一份再刪 —— 一邊走一邊刪會跳過鍵。 */
function localStorageKeys(): string[] {
  const out: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k !== null) out.push(k)
  }
  return out
}

/**
 * 列出現存的 IndexedDB 資料庫名字。
 *
 * `databases()` 不是每個環境都有(型別上是 optional、比較舊的 Chromium 也沒有),
 * 而拿不到清單時**不能**當成「刪乾淨了」:那會讓這一步永遠回報成功,把它變成
 * 一個只會說謊的檢查。所以拿不到時回傳一個哨兵值,由呼叫端決定怎麼處理 ——
 * 這裡選擇「回報失敗」而不是「假裝成功」。
 */
async function listDatabaseNames(): Promise<string[] | null> {
  const idb: { databases?: () => Promise<Array<{ name?: string }>> } | undefined =
    typeof indexedDB === 'undefined' ? undefined : indexedDB
  if (!idb || typeof idb.databases !== 'function') return null
  const dbs = (await idb.databases()) ?? []
  return dbs.map((d) => d.name ?? '')
}

/**
 * 「這個資料庫真的被刪掉了嗎」——抽成純函式,讓三個結局都能被單元測試餵輸入
 * (同 permissions.ts 的 decidePermission:把唯一有判斷的那一段變成可以測的東西)。
 *
 * `names === null` 代表**這個環境列不出資料庫**(`indexedDB.databases()` 不是每個
 * Chromium 都有)。那一刻唯一誠實的答案是「驗不了」,而不是「沒拋例外就算成功」——
 * 後者會把這個檢查變成一個永遠說好的裝飾品,而它守的正是這個功能唯一不能出的錯。
 */
export function judgeDatabaseDeleted(names: string[] | null, expected: string): string | null {
  if (names === null) return '這個環境無法列出 IndexedDB,沒有辦法確認資料庫真的被刪掉'
  return names.includes(expected) ? `資料庫「${expected}」在刪除之後仍然存在` : null
}

/**
 * 把 IndexedDB 連線接回來(`db.delete()` 之後**,非做不可** —— 見檔頭)。
 *
 * 不拋例外:它回傳的是「接回來了沒」。接不回來時呼叫端要把它變成使用者看得到的
 * 一句話,而不是讓它變成一個沒有人接的 rejected promise(那會讓整支 wipe 失敗在
 * 一個與「刪掉了沒」無關的地方,而已經刪掉的資料也一併被說成沒刪掉)。
 */
async function reopenDatabase(): Promise<string | null> {
  try {
    await db.open()
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

function steps(): WipeStep[] {
  return [
    {
      ids: ['scripts', 'sessions', 'practiceRuns'],
      run: async () => {
        // db.delete():關閉連線並刪掉整個資料庫(三個 store 一起)。
        await db.delete()
        return judgeDatabaseDeleted(await listDatabaseNames(), db.name)
      }
    },
    {
      ids: ['preferences'],
      run: async () => {
        for (const k of localStorageKeys()) localStorage.removeItem(k)
        const left = localStorageKeys()
        return left.length ? `還有 ${left.length} 個偏好鍵沒清掉(${left.slice(0, 3).join('、')})` : null
      }
    },
    {
      ids: ['modelCache'],
      run: async () => {
        // 沒有 Cache Storage 就沒有模型快取 —— 那不是失敗。
        if (typeof caches === 'undefined') return null
        const keys = await caches.keys()
        const refused: string[] = []
        for (const k of keys) {
          if (!(await caches.delete(k))) refused.push(k)
        }
        const after = await caches.keys()
        if (after.length) return `還有 ${after.length} 個快取沒清掉(${after.slice(0, 3).join('、')})`
        if (refused.length) return `快取 ${refused.slice(0, 3).join('、')} 回報刪除失敗`
        return null
      }
    }
  ]
}

/**
 * 清掉 renderer 這一側的全部本機資料,並逐項回報結果。
 *
 * 每一步**獨立**:一個快取刪不掉不該讓偏好也不清。理由與 main 那側逐檔刪除
 * 相同 —— 部分失敗變成整體失敗的話,使用者按第二次也只會得到同一句失敗,
 * 而他已經失去的那一半也不會回來。
 */
export async function wipeRendererLocalData(): Promise<WipeOutcome> {
  const removed: LocalDataItemId[] = []
  const failed: { id: LocalDataItemId; detail: string }[] = []

  for (const step of steps()) {
    let detail: string | null
    try {
      detail = await step.run()
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err)
    }
    if (detail === null) {
      removed.push(...step.ids)
    } else {
      // 一步涵蓋多個 id(IndexedDB 那一步是三個 store)時,失敗就是**三個都還在**。
      for (const id of step.ids) failed.push({ id, detail })
    }
  }

  // 收尾:**一定要走這一步**,而且與「有沒有刪成功」無關 —— 失敗的那一步可能
  // 根本沒碰到資料庫,但資料庫那一步一旦跑過就把連線標成不再自動開啟(見檔頭)。
  const dbReopenError = await reopenDatabase()

  return { removed, failed, ok: failed.length === 0, dbReopenError }
}

/**
 * renderer 這一側失敗時,除了「哪一項沒刪掉」之外**必須**一起說的那一句。
 *
 * 為什麼需要它:失敗的訊息(`wipeFailureSentence`)只說「這些刪不掉」,而這條路徑
 * 是**逐項**的 —— 前面成功的那些已經刪掉了。只說「刪不掉」會讓剛失去整份會議紀錄的
 * 人以為什麼都沒發生,於是他就這樣繼續用下去(或以為重開之後會回來)。
 *
 * 兩件事各自獨立,而且都要說:
 *   1. 已經刪掉的是哪幾項 —— 這是「你失去了什麼」的答案,而它必須準確;
 *   2. 接不回資料庫時,要他立刻重開 App —— 那一刻連「存一份新講稿」都會失敗,
 *      而他不會從「刪除未完成」這句話猜到這件事。
 *
 * 抽成純函式(吃 outcome,回字串)是為了讓這兩句話能被斷言 —— 與 captureNotice.ts
 * 同一個理由:真正需要被驗證的是「哪一種結果要說什麼話」。
 */
export function localWipeContextMessage(
  outcome: Pick<WipeOutcome, 'removed' | 'dbReopenError'>
): string {
  const parts: string[] = []
  if (outcome.removed.length > 0) {
    parts.push(`已經刪掉的是:${outcome.removed.map((id) => localDataLabel(id)).join('、')}。`)
  }
  if (outcome.dbReopenError) {
    parts.push('資料庫的連線沒有接回來,現在存不了任何新內容 —— 請立刻重新啟動 App。')
  }
  return parts.join(' ')
}
