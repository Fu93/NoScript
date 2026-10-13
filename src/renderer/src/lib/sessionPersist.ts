/**
 * sessionPersist.ts — 把一場會議的逐字稿寫進 IndexedDB(中途可快照,最後只定案一次)。
 *
 * ## 中途快照(2026-10-08,P0-13)
 *
 * 原本這條路徑只有「結束」的兩個時機:使用者按停止,以及 App 正常退出前的沖刷。
 * 錄音中逐字稿只存在 renderer 的 React state 裡,所以**程式崩潰、斷電、強制關機或
 * 工作管理員砍掉進程 = 整場會議消失**,而且沒有任何痕跡。錄影那一側早就有分片落盤
 * 與開機救援(見 main/videoRecording.ts),逐字稿沒有等價物。
 *
 * 現在多了第三條路:`snapshot()`。它每 30 秒(見 SNAPSHOT_INTERVAL_MS)把「到目前
 * 為止」的逐字稿寫進**同一列**,並標上 `unfinished`;定案時同一列被覆寫、標記移除。
 * 所以崩潰之後使用者拿到的是一場完整可讀的會議,只少了最多 30 秒。
 *
 * 三條路徑共用同一列、而且**排隊執行**,是這個模組最重要的不變量:
 *
 *   同一列 → 崩潰救援與正常停止不會各留一筆(「我明明只開了一次會,為什麼有兩筆」)
 *   排隊   → 不會出現「快照的 add 還在飛、定案的覆寫已經落地」的順序反轉
 *            (那會讓磁碟上留下比畫面更舊的逐字稿,而它永遠不會被回報)
 *
 * 快照的頻率是刻意的:太密會與 Whisper 的推論搶資源(逐字稿在長、辨識在跑),
 * 太疏則失去意義。30 秒是「最壞情況下會少掉多少內容」的直接答案,而它是一個
 * 使用者可以在畫面上被明確告知的數字。
 *
 * ## 為什麼獨立成一個模組
 *
 * 這段邏輯有兩條呼叫路徑:使用者按下「停止」,以及 App 退出前由 main 端用
 * executeJavaScript 觸發的存檔(見 src/main/quitGuard.ts)。它們必須寫出
 * **同一份東西** —— 兩條路各寫一份的話,改了一邊忘記改另一邊,結果就是
 * 「退出時存的那份沒有報告」或「兩份內容不一致」。而這種缺陷在正常使用下
 * 完全看不出來,只有出事那天才會發現。
 *
 * 它也不能留在 Record.tsx 裡:元件內的函式沒有可測的接縫,而這段的正確性
 * 正是「會不會靜默吃掉一整場會議」那個等級。
 *
 * ## 「只寫一次」為什麼需要一個明確的守衛
 *
 * 兩條路徑可能同時成立:使用者按停止的同時 Windows 正在關機。兩邊都寫的話
 * 會產生兩場幾乎一樣的會議紀錄 —— 使用者看到的是「我明明只開了一次會,
 * 為什麼有兩筆」。這比少一筆更難解釋。
 *
 * 反過來,守衛也必須能重置:第二場會議不能因為第一場存過就被判定成
 * 「已經存過」而拒絕寫入 —— 那是更糟的靜默資料遺失。
 */
import type { CoachingKind, MeetingSession, SessionReport, TranscriptSegment } from '@shared/types'
import { db } from './db'
import { buildSessionReport } from './session-intelligence'
import { formatDuration } from './utils'

/**
 * 沒命名時的會議標題。
 *
 * 為什麼**不含時間戳**(第四輪 P1-2):原本是 `會議 ${formatDateTime(startedAt)}`,
 * 而清單列的標題下方又印一次 `{formatDateTime(s.startedAt)} · N 段 · …`。
 * 兩處各自都合理,合起來每一場沒命名的會議都變成
 * `會議 2026/10/04 12:48 2026/10/04 12:48 · 1 段 · 未摘要` —— 同一個時間戳
 * 印兩次,看起來像渲染壞掉。而「不命名」是多數人的預設路徑,所以整排清單
 * 長這樣。
 *
 * 時間由下方那行負責,這裡只負責「這場沒有名字」這件事。
 *
 * 與講稿的 UNTITLED_SCRIPT_TITLE 分開定義:兩者的顯示情境不同(講稿在編輯器
 * 標題欄,會議在歷史清單),共用一個常數會讓兩個不相干的字串綁在一起。
 */
export const UNTITLED_SESSION_TITLE = '未命名會議'

export interface PersistSessionInput {
  segments: TranscriptSegment[]
  startedAt: number
  endedAt: number
  title?: string
  speakerAvailability?: { me: boolean; them: boolean }
  personalCpm?: number | null
  /** 教練觸發計數;取不到就省略,不影響報告本體。
   *  用 Partial 因為 SessionReport.coachingCounts 本來就是 Partial(未觸發者不列) */
  coachingCounts?: Partial<Record<CoachingKind, number>>
}

export interface SessionPersister {
  /**
   * 寫入這場會議,回傳存進去的那一筆(含 Dexie 發的 id 與算好的 report)。
   *
   * 回傳 session 而不是 boolean,是為了讓呼叫端**重用同一份報告**:
   * Record 頁的會後報告卡與寫進 db 的必須是同一份,否則同一場會議會有兩種
   * 統計(而且只在某一次退出路徑上不一致 —— 那是最難重現的那種)。
   * 已經定案或沒有段落時回 null。
   */
  persist: (input: PersistSessionInput) => Promise<MeetingSession | null>
  /**
   * 中途快照(見檔頭):寫入「現在為止」的逐字稿並標成 `unfinished`。
   *
   * 與 `persist()` 共用同一列、同一個寫入器,差別只在結尾要不要標記未完成 ——
   * 兩者算出來的內容必須一模一樣,否則崩潰救援救回來的東西會與正常存下來的不一致。
   * 已經定案之後再呼叫是**無作用**的(不能把定案過的紀錄還原成未完成)。
   */
  snapshot: (input: PersistSessionInput) => Promise<MeetingSession | null>
  /** 新的一場開始時呼叫,清掉這一場的事實 */
  reset: () => void
  /** 測試與診斷用 */
  hasPersisted: () => boolean
  /** 這一場是否已經有快照在磁碟上(測試與診斷用) */
  hasSnapshot: () => boolean
}

/**
 * 中途快照的間隔。
 *
 * 它是「crash 時最多會少掉多少錄音」的直接答案,所以:一是要小到讓損失可接受,
 * 二是要大到不與推論搶資源(機器同時在跑 Whisper 與 IndexedDB 寫入)。
 * 這個數字會出現在畫面文案上(見 Record 頁的未完成提示),改它就要改那句話。
 */
export const SNAPSHOT_INTERVAL_MS = 30_000

/** 秒數版本:文案與排程必須由**同一個**常數導出(見上一段的「這個數字會出現在畫面文案上」)。 */
export const SNAPSHOT_INTERVAL_SECONDS = SNAPSHOT_INTERVAL_MS / 1000

/**
 * 錄音中那一行「逐字稿會留下」的文案 —— **唯一出處**。
 *
 * 為什麼是一個函式而不是把字串寫在 Record 的 JSX 裡:`SNAPSHOT_INTERVAL_MS` 是排程的
 * 事實,而這句話是那個事實的承諾。兩處各自寫死 30 的話,把排程改成 60 之後畫面仍然
 * 寫「每 30 秒」,而沒有任何東西會紅。單元測試直接拿常數比對這句話裡的數字。
 *
 * 為什麼分兩段而不是一句固定的宣稱:**純承諾會說謊。** 錄音中的快照是刻意靜默的
 * (失敗不跳 toast,免得蓋住逐字稿),所以第一段只講機制;拿到第一份真的寫進去的
 * 快照之後才升級成第二段,而第二段的數字來自**那一列自己的時間戳**
 * (saved.endedAt - saved.startedAt)—— 它顯示的是證據,不是承諾。
 * 快照一直失敗的人永遠看不到第二段,而這正是那句話該有的誠實。
 *
 * @param savedElapsedSec 已經落盤那一份的錄音長度(秒);null = 這一場還沒成功過
 */
export function autoSaveNotice(savedElapsedSec: number | null): string {
  if (savedElapsedSec === null) return `逐字稿每 ${SNAPSHOT_INTERVAL_SECONDS} 秒自動保存`
  return `逐字稿已自動保存（錄音 ${formatDuration(savedElapsedSec)}）`
}

export function createSessionPersister(): SessionPersister {
  /**
   * 這一場在 IndexedDB 裡的那一列。null = 還沒建。
   *
   * 為什麼需要它(而不是一個「寫過就不再寫」的布林):中途快照與最後定案必須是
   * **同一列** —— 否則一場崩潰過的會議會留下兩筆。這個 id 是那條規則的唯一事實來源。
   */
  let savedId: number | null = null
  let finalized = false
  /** 見 reset():讓前後兩場會議的寫入不可能交錯 */
  let generation = 0
  /**
   * 三條寫入路徑(按停止 / 退出前存檔 / 中途快照)全部排隊執行。
   *
   * 不排隊會出現順序反轉:快照的 add 還在飛、定案的覆寫已經落地,最後留在磁碟上的
   * 是**比較舊的那一份**(逐字稿比畫面上看到的少)。而它只在「剛好每 30 秒那一次
   * 撞上按停止」時出現 —— 也就是說它幾乎不會被回報,只會被紀錄。
   */
  let chain: Promise<unknown> = Promise.resolve()

  const buildRow = (input: PersistSessionInput, unfinished: boolean): MeetingSession => {
    const report: SessionReport = buildSessionReport(input.segments, {
      // 上限 24 小時:buildSessionReport 假設 durationSec 與最後一段時間
      // 對得上,而退出前存檔的 endedAt 是當下 —— 這裡夾住是為了不讓
      // 「停了三小時才關機」變成一段荒謬的會議長度。
      durationSec: Math.min((input.endedAt - input.startedAt) / 1000, 24 * 60 * 60),
      speakerAvailability: input.speakerAvailability,
      personalCpm: input.personalCpm ?? null
    })
    if (input.coachingCounts) report.coachingCounts = input.coachingCounts

    const row: MeetingSession = {
      title: input.title?.trim() || UNTITLED_SESSION_TITLE,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      segments: input.segments,
      report
    }
    // 定案時**不放這個欄位**(而不是放 false):見 shared/types 的說明。
    if (unfinished) row.unfinished = true
    return row
  }

  const write = async (input: PersistSessionInput, final: boolean): Promise<MeetingSession | null> => {
    // 沒有段落就不寫:那代表「使用者沒說話」或「辨識全失敗」,兩者在
    // Record 頁各有不同的提示(見 stop() 的分支)。寫一個空會議進去只會
    // 讓歷史列表出現一筆沒有內容的幽靈紀錄。
    if (input.segments.length === 0) return null
    // 定案之後不再寫:晚到的快照不能把已經定案的紀錄還原成「未完成」。
    if (finalized) return null

    const row = buildRow(input, !final)
    // id 省略讓 Dexie 發號(與 backup 匯入的 strip() 同一個理由:帶著舊 id
    // 寫回去會讓「下次新增」拿到一個已存在的鍵)。
    if (savedId === null) {
      savedId = await db.sessions.add(row)
    } else {
      // 同一列覆寫。刻意用 put 而不是 update:update 是部分更新,而快照要保證
      // 「磁碟上那一列 == 剛剛算出來的那一份」—— 逐字稿只會變長,部分更新留下的
      // 舊欄位(例如舊的 report)不會自己消失。
      await db.sessions.put({ ...row, id: savedId })
    }
    // 只有**真的寫進去**才標記完成。寫入丟錯時 finalized 維持 false,
    // 讓呼叫端(退出流程)知道這場沒存成,而不是以為已經存好了。
    if (final) finalized = true
    return { ...row, id: savedId }
  }

  /**
   * 排隊 + 世代檢查。
   *
   * 世代是為了 reset():使用者按了停止之後立刻開始下一場,而上一場最後那一次快照
   * 可能還在飛。沒有世代檢查,它會在新的世代裡寫入(拿到新的一列) —— 也就是說
   * **下一場會議的第一筆紀錄會是上一場的逐字稿**。
   */
  const enqueue = (run: () => Promise<MeetingSession | null>): Promise<MeetingSession | null> => {
    const gen = generation
    const next = chain.then(() => (gen === generation ? run() : null))
    chain = next.catch(() => undefined)
    return next
  }

  return {
    hasPersisted: () => finalized,
    hasSnapshot: () => savedId !== null,
    reset: () => {
      generation += 1
      savedId = null
      finalized = false
    },
    snapshot: (input: PersistSessionInput) => enqueue(() => write(input, false)),
    persist: (input: PersistSessionInput) => enqueue(() => write(input, true))
  }
}
