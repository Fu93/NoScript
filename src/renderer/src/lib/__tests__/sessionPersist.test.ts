import { describe, it, expect, beforeEach } from 'vitest'
// fake-indexeddb 必須在 db.ts 被 import 之前掛上去(見 backup.test.ts 的說明)
import 'fake-indexeddb/auto'

import {
  autoSaveNotice,
  createSessionPersister,
  SNAPSHOT_INTERVAL_MS,
  SNAPSHOT_INTERVAL_SECONDS
} from '../sessionPersist'
import { db } from '../db'
import type { TranscriptSegment } from '@shared/types'

function segs(n: number, textPrefix = '這是一段逐字稿內容'): TranscriptSegment[] {
  return Array.from({ length: n }, (_, i) => ({
    start: i * 10,
    end: i * 10 + 8,
    text: `${textPrefix} ${i}`,
    speaker: i % 2 === 0 ? 'me' : 'them'
  }))
}

const base = { startedAt: 1_700_000_000_000, endedAt: 1_700_000_060_000 }

describe('createSessionPersister', () => {
  beforeEach(async () => {
    // 刻意不 db.close():關掉之後下一個 clear() 會撞 DatabaseClosedError,
    // 而那與這個檔要驗的行為無關(同 backup.test.ts 的理由)。
    await db.sessions.clear()
  })

  it('有段落時寫入一場會議,並帶上報告', async () => {
    const p = createSessionPersister()
    expect(await p.persist({ ...base, segments: segs(3) })).not.toBeNull()
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(3)
    expect(rows[0].report).toBeTruthy()
    expect(p.hasPersisted()).toBe(true)
  })

  it('回傳存進去的那一筆(含 Dexie 發的 id)—— 報告只算一次', async () => {
    const p = createSessionPersister()
    const saved = await p.persist({ ...base, segments: segs(3) })
    expect(saved).not.toBeNull()
    expect(saved?.id).toBeTypeOf('number')
    // 呼叫端(Record 頁的會後報告卡)重用的必須是**同一份計算結果**。
    // 用 toEqual 而不是 toBe:toArray() 讀回來的是 IndexedDB 的結構化複製,
    // 參考相等本來就不成立 —— 釘住的是內容相同,而不是同一個物件。
    expect(saved?.report).toEqual((await db.sessions.toArray())[0].report)
    expect(saved?.report).toBeTruthy()
  })

  it('沒有標題時用固定名稱,而非帶時間戳的標題', async () => {
    // 這一條原本斷言 `toMatch(/^會議 /)`,而舊實作是
    // `會議 ${formatDateTime(startedAt)}`。那正是第四輪 P1-2 的缺陷:清單列的
    // 標題下方又印一次 `{formatDateTime(s.startedAt)} · N 段`,所以每一場沒命名
    // 的會議都變成
    // `會議 2026/10/04 12:48 2026/10/04 12:48 · 1 段 · 未摘要`
    // —— 同一個時間戳印兩次,看起來像渲染壞掉。而「不命名」是多數人的預設路徑。
    //
    // 時間由清單列下方那一行負責,所以這裡只負責「沒有名字」這件事。
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(1), title: '   ' })
    const rows = await db.sessions.toArray()
    expect(rows[0].title).toBe('未命名會議')
    // 關鍵不變量:標題裡不得再出現日期時間,否則又會與下方那行重複
    expect(rows[0].title).not.toMatch(/\d{4}\/\d{2}\/\d{2}/)
    expect(rows[0].title).not.toMatch(/\d{2}:\d{2}/)
  })

  it('自訂標題優先於自動生成', async () => {
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(1), title: '客戶訪談' })
    expect((await db.sessions.toArray())[0].title).toBe('客戶訪談')
  })

  /**
   * 這是「只寫一次」的核心:兩條路徑(按停止 / 退出前存檔)可能同時成立。
   * 寫兩次的後果是使用者看到「我明明只開了一次會,為什麼有兩筆」——
   * 比少一筆更難向他解釋。
   */
  it('同一場不會被寫入兩次', async () => {
    const p = createSessionPersister()
    expect(await p.persist({ ...base, segments: segs(2) })).not.toBeNull()
    expect(await p.persist({ ...base, segments: segs(2) })).toBeNull()
    expect(await db.sessions.toArray()).toHaveLength(1)
  })

  /**
   * 反方向的那一半:守衛如果不會重置,第二場會議會因為第一場存過而被拒絕 ——
   * 那是更糟的靜默資料遺失,而且使用者完全不會知道自己少了一場。
   */
  it('reset 之後下一場可以正常寫入', async () => {
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(2) })
    p.reset()
    expect(p.hasPersisted()).toBe(false)
    expect(await p.persist({ ...base, segments: segs(5) })).not.toBeNull()
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(2)
    expect(rows[1].segments).toHaveLength(5)
  })

  it('沒有段落時不寫入(避免幽靈會議紀錄)', async () => {
    const p = createSessionPersister()
    expect(await p.persist({ ...base, segments: [] })).toBeNull()
    expect(await db.sessions.toArray()).toHaveLength(0)
    expect(p.hasPersisted()).toBe(false)
  })

  it('講完但一個字都沒辨識出來 → 仍然不寫', async () => {
    const p = createSessionPersister()
    expect(await p.persist({ ...base, segments: segs(0, 'x') })).toBeNull()
    expect(await db.sessions.toArray()).toHaveLength(0)
  })

  /**
   * 防Regression:抽出共用寫入函式時真的踩過。
   *
   * stop() 會在呼叫寫入器**之前**把 startedAt 的 ref 歸零。如果寫入器自己
   * 去讀那些 ref,它會讀到 0 → durationSec = 0 → 會後報告卡因為
   * `durationSec > 0` 不成立而整張不出現,症狀看起來像「報告不顯示」,
   * 和真正的病因(時間算錯)完全無關。
   *
   * 這裡釘住的是:startedAt 與 endedAt 決定 durationSec,兩者相等時為 0。
   * 呼叫端必須傳對 —— 這個測試讓那個錯誤在 sessionPersist 這一層就看得見。
   */
  it('startedAt 決定 durationSec —— 傳錯會讓整張報告卡消失', async () => {
    const p = createSessionPersister()
    const saved = await p.persist({ ...base, segments: segs(2) })
    expect(saved?.report?.durationSec).toBe(60)

    await db.sessions.clear()
    const p2 = createSessionPersister()
    // 模擬「refs 已被歸零」的情況:兩個時間點相同
    const zeroed = await p2.persist({
      segments: segs(2),
      startedAt: base.endedAt,
      endedAt: base.endedAt
    })
    expect(zeroed?.report?.durationSec).toBe(0)
  })

  it('報告是完整的一份(不是空物件),且帶入個人語速基準', async () => {
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(4), personalCpm: 220 })
    const report = (await db.sessions.toArray())[0].report
    expect(report).toBeDefined()
    if (!report) throw new Error('報告不存在')
    // 退出前存檔與會後報告必須是同一份算法 —— 否則同一場會議會有兩種統計
    expect(report.durationSec).toBe(60)
    expect(report.myCpm).toBeGreaterThan(0)
    expect(report.generatedAt).toBeGreaterThan(0)
  })

  it('coachingCounts 有帶入就存,沒帶就不憑空造一個欄位', async () => {
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(2), coachingCounts: { filler: 3 } })
    const report = (await db.sessions.toArray())[0].report
    expect(report?.coachingCounts).toEqual({ filler: 3 })

    await db.sessions.clear()
    const p2 = createSessionPersister()
    await p2.persist({ ...base, segments: segs(2) })
    expect((await db.sessions.toArray())[0].report?.coachingCounts).toBeUndefined()
  })
})

/**
 * 中途快照(P0-13)。
 *
 * 這一組守的是「崩潰之後還有一場會議可以讀」這個承諾,以及它不會用另一種方式
 * 弄壞資料:同一場會議變成兩筆、或者定案之後被晚到的快照還原成未完成。
 *
 * 每一條都刻意用**真實的 Dexie + fake-indexeddb** 跑(與這個檔其他測試一致)——
 * 把 db 換成 mock 的話,驗的是「我以為 Dexie 會怎麼做」,而 put/add 的鍵語意
 * 正好是這一組的核心。
 */
describe('中途快照(P0-13)', () => {
  beforeEach(async () => {
    await db.sessions.clear()
  })

  it('快照先寫一筆未完成的會議,而且這一筆是完整可讀的', async () => {
    const p = createSessionPersister()
    const saved = await p.snapshot({ ...base, segments: segs(3) })
    expect(saved).not.toBeNull()
    expect(p.hasSnapshot()).toBe(true)
    // 「有快照」不等於「已定案」—— 這兩個事實必須分得開,否則退出流程會以為
    // 已經存完了(而那正是崩潰救援要防的事)。
    expect(p.hasPersisted()).toBe(false)

    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].unfinished).toBe(true)
    expect(rows[0].segments).toHaveLength(3)
    // 救援回來的必須是**同一份**內容:報告沒有缺席才是可讀的會議
    expect(rows[0].report?.durationSec).toBe(60)
  })

  it('後面的快照覆寫同一列,不是每 30 秒多一場會議', async () => {
    const p = createSessionPersister()
    const first = await p.snapshot({ ...base, segments: segs(2) })
    const second = await p.snapshot({ ...base, segments: segs(5) })
    expect(second?.id).toBe(first?.id)
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(5)
    expect(rows[0].unfinished).toBe(true)
  })

  it('快照之後正常停止:同一列定案,標記被移除,不是兩筆', async () => {
    const p = createSessionPersister()
    const snap = await p.snapshot({ ...base, segments: segs(2) })
    const done = await p.persist({ ...base, segments: segs(6) })
    expect(done?.id).toBe(snap?.id)
    expect(p.hasPersisted()).toBe(true)

    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(6)
    // 刻意斷言 `undefined` 而不是 falsy:定案是把欄位**移除**,不是寫 false
    expect(rows[0].unfinished).toBeUndefined()
  })

  it('定案之後的快照是無作用的 —— 不能把紀錄還原成未完成', async () => {
    const p = createSessionPersister()
    await p.persist({ ...base, segments: segs(4) })
    expect(await p.snapshot({ ...base, segments: segs(9) })).toBeNull()
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(4)
    expect(rows[0].unfinished).toBeUndefined()
  })

  it('reset 之後,下一場是自己的新一筆(不會沿用上一場的列)', async () => {
    const p = createSessionPersister()
    await p.snapshot({ ...base, segments: segs(2) })
    await p.persist({ ...base, segments: segs(2) })
    p.reset()
    expect(p.hasSnapshot()).toBe(false)
    const next = await p.snapshot({ segments: segs(7), startedAt: base.endedAt + 1000, endedAt: base.endedAt + 61_000 })
    expect(next?.id).toBeTypeOf('number')
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(2)
    expect(rows[1].segments).toHaveLength(7)
    expect(rows[1].unfinished).toBe(true)
  })

  it('沒有段落時快照不寫入(不製造幽靈會議)', async () => {
    const p = createSessionPersister()
    expect(await p.snapshot({ ...base, segments: [] })).toBeNull()
    expect(await db.sessions.toArray()).toHaveLength(0)
    expect(p.hasSnapshot()).toBe(false)
  })

  /**
   * 順序不變量。兩條路徑真的會撞在一起:使用者在「每 30 秒那一次」的當下按停止,
   * 而退出流程也可能同時跑。不排隊的話最後落地的是比較舊的那一份 ——
   * 而它的症狀(逐字稿比畫面上少)只有在崩潰或關機之後才看得到,永遠不會被回報。
   */
  it('快照與定案同時送出時,最終留在磁碟上的是定案那一份', async () => {
    const p = createSessionPersister()
    const a = p.snapshot({ ...base, segments: segs(2) })
    const b = p.persist({ ...base, segments: segs(8) })
    await Promise.all([a, b])
    const rows = await db.sessions.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(8)
    expect(rows[0].unfinished).toBeUndefined()
  })

  it('reset 之後,上一場還在飛的快照不會寫進新的一場', async () => {
    const p = createSessionPersister()
    const stale = p.snapshot({ ...base, segments: segs(3) })
    p.reset()
    const fresh = p.snapshot({ segments: segs(4), startedAt: base.endedAt + 1000, endedAt: base.endedAt + 61_000 })
    // 這一行是這一條測試的真正內容:`null` = 「一個位元組都沒寫」。
    // 負向驗證逼出來的 —— 原本只斷言「最後有幾列、最後那列的段落數」,
    // 而拿掉世代檢查時它**仍然全綠**:過期的那一筆先寫了一列,新的一筆再把同一列
    // 覆寫回去,結果「看起來完全正常」。取消寫入這件事只有回傳值說的出來。
    expect(await stale).toBeNull()
    await fresh
    const rows = await db.sessions.toArray()
    // 上一場那一筆被丟棄:它屬於已經結束的世代
    expect(rows).toHaveLength(1)
    expect(rows[0].segments).toHaveLength(4)
    expect(rows[0].startedAt).toBe(base.endedAt + 1000)
  })
})

/**
 * 錄音中那一行「逐字稿會留下」的文案(U-4)。
 *
 * 為什麼這些斷言值得存在:這一行的內容**兩邊都可能說謊** ——
 *   1. 秒數抄死(把排程改成 60 之後畫面仍然寫「每 30 秒」),而沒有任何東西會紅;
 *   2. 沒有證據就宣稱「已自動保存」,而錄音中的快照是刻意靜默失敗的。
 * 兩者都不會被渲染測試或稽核規則抓到(它們量的都是「有沒有東西」,不是「這句話對不對」)。
 */
describe('autoSaveNotice —— 錄音中「自動保存」那一行', () => {
  it('機制版:秒數由排程常數導出,不是抄死的字面數字', () => {
    // 這裡刻意用 SNAPSHOT_INTERVAL_MS 反推,而不是寫死 30 —— 後者會讓
    // 「函式裡硬寫 30、常數改成 60」這個漂移靜靜地過關。
    expect(autoSaveNotice(null)).toBe(`逐字稿每 ${SNAPSHOT_INTERVAL_MS / 1000} 秒自動保存`)
    expect(autoSaveNotice(null)).toContain(String(SNAPSHOT_INTERVAL_SECONDS))
  })

  it('證據版:數字是那一份快照自己的錄音長度(與錄音列同一個格式)', () => {
    expect(autoSaveNotice(92), '第一份快照落在 1 分 32 秒時,那行字要說得出 1:32').toContain('1:32')
    expect(autoSaveNotice(192), '秒數沒有經過 formatDuration').toContain('3:12')
  })

  it('兩段式:沒有證據時不宣稱已保存,而 0 秒是一個有效的證據', () => {
    expect(autoSaveNotice(null)).not.toContain('已自動保存')
    // 0 秒不是「沒有」:第一份快照可以落在錄音的第一秒,把它當成 null
    // 就會讓一個真的寫進去的快照被顯示成「還沒開始保存」。
    expect(autoSaveNotice(0)).toContain('已自動保存')
    expect(autoSaveNotice(0)).toContain('0:00')
  })
})
