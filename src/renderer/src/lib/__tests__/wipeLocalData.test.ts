/**
 * wipeLocalData.test.ts — renderer 這一側「刪除所有本機資料」。
 *
 * ── 為什麼是真的跑一次而不是驗 mock ──
 *
 * 這條路徑的價值全在「東西真的不見了嗎」。所以:
 *   - IndexedDB 用 `fake-indexeddb`(與 backup.test.ts 同一招)—— 真的寫進去、
 *     真的刪掉、再真的列一次資料庫清單;
 *   - localStorage / Cache Storage 用最小的記憶體替身(node 沒有這兩個全域),
 *     而斷言看的是**替身裡的內容**,不是「某個函式被呼叫過幾次」。
 *
 * ── 兩個刻意的對照 ──
 *
 * 1. **每一項**在成功路徑上都必須出現在 `removed` 裡。這是與 shared 清單的
 *    對帳:清單上多一項而沒有人認領時,說明文字就在說謊,而這一行會紅。
 * 2. 失敗時**不吞**:`ok` 必須是 false、`failed` 必須指出是哪一項,
 *    而且其他項仍然被清掉(部分失敗變成整體失敗會讓使用者連重試都沒意義)。
 */
import 'fake-indexeddb/auto' // 必須在任何 import 到 db.ts 之前

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_DATA_ITEMS, localDataIdsFor } from '@shared/localData'
import { db } from '../db'
import {
  judgeDatabaseDeleted,
  localWipeContextMessage,
  rendererLocalDataIds,
  wipeRendererLocalData
} from '../wipeLocalData'

const GLOBALS = globalThis as unknown as Record<string, unknown>

let prefs = new Map<string, string>()
let cacheStore = new Set<string>()

/** 最小的 localStorage 替身(node 沒有它)。 */
function installLocalStorage(initial: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>(Object.entries(initial))
  GLOBALS.localStorage = {
    get length(): number {
      return map.size
    },
    key: (i: number): string | null => Array.from(map.keys())[i] ?? null,
    getItem: (k: string): string | null => map.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      map.set(k, String(v))
    },
    removeItem: (k: string): void => {
      map.delete(k)
    },
    clear: (): void => {
      map.clear()
    }
  }
  return map
}

/** 最小的 Cache Storage 替身。`refuse` 裡的快取會「回報刪除失敗但不真的刪」。 */
function installCaches(initial: string[], refuse: string[] = []): Set<string> {
  const store = new Set(initial)
  const refused = new Set(refuse)
  GLOBALS.caches = {
    keys: async (): Promise<string[]> => Array.from(store),
    delete: async (k: string): Promise<boolean> => {
      if (refused.has(k)) return false
      return store.delete(k)
    }
  }
  return store
}

beforeEach(async () => {
  prefs = installLocalStorage({
    'rec-countdown-off': '1',
    'ai-tp.preflight.dismissed': '["stt-local-download"]'
  })
  cacheStore = installCaches(['transformers-cache'])
  await db.scripts.add({
    title: '要被刪掉的講稿',
    content: '內容',
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: 1
  })
})

afterEach(() => {
  Reflect.deleteProperty(GLOBALS, 'localStorage')
  Reflect.deleteProperty(GLOBALS, 'caches')
})

describe('wipeRendererLocalData —— 成功路徑', () => {
  it('三種儲存都真的清掉,而且回報的項目剛好是清單上 renderer 那一組', async () => {
    // 前提:東西真的在裡面(不然這個測試在驗一個空的環境)
    expect(await db.scripts.count()).toBe(1)
    expect((await indexedDB.databases()).some((d) => d.name === db.name)).toBe(true)
    expect(prefs.size).toBe(2)
    expect([...cacheStore]).toEqual(['transformers-cache'])

    const outcome = await wipeRendererLocalData()

    expect(outcome.ok, `不該有失敗:${JSON.stringify(outcome.failed)}`).toBe(true)
    // 這一條同時是「覆蓋率」:清單上 side=renderer 的每一項都必須有人認領。
    expect([...outcome.removed].sort()).toEqual([...localDataIdsFor('renderer')].sort())

    // 真的不見了(不是「呼叫過刪除 API」)。
    //
    // 注意這裡量的是「資料庫是空的」而不是「資料庫名字不在清單上」(2026-10-08):
    // 刪完之後連線會被接回來(見 lib/wipeLocalData.ts 檔頭),所以名字一定會再出現 ——
    // 「名字不在清單上」在修前成立只因為那個實例從此死掉,而那正是被修掉的缺陷。
    // 「資料刪掉了」的正確證明是:重建的空資料庫裡一筆都沒有。
    // 「刪除當下真的刪掉了資料庫(而不是只清空 table)」由 judgeDatabaseDeleted 的
    // 單元測試與失敗路徑的 detail 顧。
    expect(await db.scripts.count()).toBe(0)
    // store 只剩講稿一個:會議與練習那兩個 store 隨功能整條移除之後,
    // 不該有任何殘留的表格被留在使用者的資料庫裡。
    expect(db.tables.map((t) => t.name)).toEqual(['scripts'])
    expect(prefs.size).toBe(0)
    expect([...cacheStore]).toEqual([])
  })

  it('沒有 Cache Storage 的環境不算失敗(沒有模型快取要刪)', async () => {
    Reflect.deleteProperty(GLOBALS, 'caches')
    const outcome = await wipeRendererLocalData()
    expect(outcome.ok).toBe(true)
    expect(outcome.failed).toEqual([])
  })
})

describe('wipeRendererLocalData —— 失敗時誠實回報,而且不拖累其他項', () => {
  it('快取刪不掉時:ok=false、指出是 modelCache,而講稿與偏好仍然被清掉', async () => {
    // 假的 Cache Storage 說它刪了但其實沒刪 —— 這正是「以為刪了、其實還在」
    // 的形狀,而它必須被讀回的第二次 keys() 抓到。
    cacheStore = installCaches(['transformers-cache'], ['transformers-cache'])

    const outcome = await wipeRendererLocalData()

    expect(outcome.ok).toBe(false)
    expect(outcome.failed.map((f) => f.id)).toEqual(['modelCache'])
    // 其他項不該被拖累:部分失敗變成整體失敗會讓重試變得沒有意義。
    expect([...outcome.removed].sort()).toEqual(
      [...localDataIdsFor('renderer').filter((id) => id !== 'modelCache')].sort()
    )
    // 講稿真的沒了(理由同上:量「空」而不是量「名字不在」)。
    expect(await db.scripts.count()).toBe(0)
  })
})

describe('刪除之後這個進程要能繼續用', () => {
  /**
   * 這一組是 2026-10-08 修掉的缺陷的迴歸測試,而它修的**不是**測試隔離。
   *
   * `db.delete()` 內部是 `close({ disableAutoOpen: true })`:刪完之後這個 Dexie
   * 實例不再自動重開,任何存取都丟 `DatabaseClosedError`。設定頁在 renderer 這一側
   * 失敗時不重啟(逐項失敗以模型快取最常見),於是使用者在「刪除未完成」之後
   * 伸手去存一份新講稿 —— 拿到的是 `DatabaseClosedError`。
   *
   * 修前這三條全部紅在 `beforeEach` 的 `db.scripts.add`(DatabaseClosedError),
   * 那是同一個缺陷的症狀:連測試自己都存不進去。
   */
  it('刪完之後還能寫入:資料庫是空的,可是它活著', async () => {
    await wipeRendererLocalData()

    // 這一行在修前會丟 DatabaseClosedError —— 而它正是使用者按完刪除之後
    // 做的第一件事(存一份新講稿)。
    await db.scripts.add({
      title: '刪除之後的新講稿',
      content: '',
      tags: [],
      createdAt: 2,
      updatedAt: 2,
      lastUsedAt: 2
    })
    expect(await db.scripts.count()).toBe(1)
    // 空的、而且存在:App 之後要靠它存東西。
    expect(await db.scripts.get(1)).toBeDefined()
  })

  it('逐項失敗(模型快取刪不掉)時,講稿仍然存得進去', async () => {
    // 這是真實世界最常見的失敗形狀:IndexedDB 刪掉了,而 Cache Storage 回報 false。
    cacheStore = installCaches(['transformers-cache'], ['transformers-cache'])

    const outcome = await wipeRendererLocalData()

    expect(outcome.ok).toBe(false)
    expect(outcome.dbReopenError).toBeNull()
    await db.scripts.add({
      title: '失敗之後的講稿',
      content: '',
      tags: [],
      createdAt: 3,
      updatedAt: 3,
      lastUsedAt: 3
    })
    expect(await db.scripts.count()).toBe(1)
  })

  it('成功路徑上 dbReopenError 是 null,而且可以再刪一次', async () => {
    const first = await wipeRendererLocalData()
    expect(first.dbReopenError).toBeNull()

    // 使用者按第二次(或第一次按到一半又按一次):重新開啟之後的實例也要能被刪。
    const second = await wipeRendererLocalData()
    expect(second.ok, `第二次刪除不該失敗:${JSON.stringify(second.failed)}`).toBe(true)
    expect(second.dbReopenError).toBeNull()
    expect([...second.removed].sort()).toEqual([...localDataIdsFor('renderer')].sort())
  })
})

describe('失敗時只說「刪不掉」是不夠的', () => {
  it('說出已經刪掉的是哪幾項(逐項失敗時前面成功的那些不會回來)', () => {
    const message = localWipeContextMessage({ removed: ['scripts', 'preferences'], dbReopenError: null })
    expect(message).toContain('已經刪掉的是')
    expect(message).toContain('提詞講稿')
    expect(message).toContain('介面偏好')
    // 沒有接不回來的問題時,不該叫使用者重開 App。
    expect(message).not.toContain('重新啟動')
  })

  it('資料庫接不回來時要明確要他重開 App', () => {
    const message = localWipeContextMessage({ removed: [], dbReopenError: 'blocked' })
    expect(message).toContain('重新啟動 App')
  })

  it('什麼都沒刪到、也沒有接不回來時不硬凑一句話', () => {
    expect(localWipeContextMessage({ removed: [], dbReopenError: null })).toBe('')
  })
})

describe('judgeDatabaseDeleted —— 「驗不了」與「還在」是兩種不同的答案', () => {
  it('清單裡沒有它就是成功', () => {
    expect(judgeDatabaseDeleted(['other'], 'ai-teleprompter')).toBeNull()
  })

  it('清單裡還有它就是失敗,而且訊息要說出是哪一個資料庫', () => {
    const detail = judgeDatabaseDeleted(['other', 'ai-teleprompter'], 'ai-teleprompter')
    expect(detail).not.toBeNull()
    expect(String(detail)).toContain('ai-teleprompter')
  })

  it('拿不到清單(null)時回報失敗,不是回報成功', () => {
    // `indexedDB.databases()` 不是每個 Chromium 都有。把它當成「沒拋例外 = 成功」
    // 會讓這個檢查變成永遠說好的裝飾品 —— 而它守的正是這個功能唯一不能出的錯。
    const detail = judgeDatabaseDeleted(null, 'ai-teleprompter')
    expect(detail).not.toBeNull()
    expect(String(detail)).toContain('無法列出')
  })
})

describe('與 shared 清單的對帳', () => {
  it('renderer 認領的 id 剛好是清單上 side=renderer 的那一組', () => {
    expect([...rendererLocalDataIds].sort()).toEqual([...localDataIdsFor('renderer')].sort())
  })

  it('清單上的每一項都屬於某一側,沒有孤兒', () => {
    // 孤兒項目 = 說明文字說會刪,而兩支清除程式都沒有碰它。
    const owned = new Set<string>([...localDataIdsFor('main'), ...localDataIdsFor('renderer')])
    for (const item of LOCAL_DATA_ITEMS) expect(owned.has(item.id), `${item.id} 沒有人認領`).toBe(true)
  })
})
