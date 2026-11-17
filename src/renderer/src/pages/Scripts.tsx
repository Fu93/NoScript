import type { JSX } from "react"
import { useEffect, useCallback, useMemo, useRef, useState } from 'react'
import { FileDown, FilePlus2, FolderOpen, Info, Loader2, Pause, Play, Save, Search, Sparkles, Trash2, Video, X } from 'lucide-react'
import { db } from '../lib/db'
import type { OverlayDisplayMode, Script } from '@shared/types'
import { cn, formatClock, formatDateTime, formatDuration, normalizeScriptTitle } from '../lib/utils'
import { AUTOSAVE_DELAY_MS, createAutosave, saveRetryDelayMs } from '../lib/autoSave'
import { createScriptWriteQueue } from '../lib/scriptWriteQueue'
import { toast } from '../lib/toast'
import { reportError } from '../lib/reportError'
import { describeError } from '../lib/describeError'
import { DEMO_SCRIPT_CONTENT, DEMO_SCRIPT_TITLE } from '../lib/demoScript'
import { appRecordUrl } from '@shared/appOrigin'
import { useSettings } from '../lib/store'
import { registerAuditControl } from '../lib/auditBridge'
import { confirmDialog } from '../lib/confirm'
import { runCloseFlush, useCloseGuard } from '../lib/closeGuard'
import { setCaptureIndicator } from '../lib/captureIndicator'
import { describeImportTooLarge, describeImportUnsupported } from '../lib/scriptImport'
import { buildImportPreview, describeImportFailure, type ImportPreview } from '../lib/import'
import { ImportPreviewDialog } from '../components/ImportPreviewDialog'
import { isDiscardableEmptyScript, shouldReuseEmptyDraft, UNTITLED_TITLE } from '../lib/scriptDraft'
import { formatLastUsed, sortScripts } from '../lib/scriptOrder'
import type { ScriptOrder } from '../lib/scriptOrder'
// 估時的唯一出處。為什麼不是一行 `content.length / 240`:那個常數與浮層實際的
// 節奏無關,而預設的連續捲動是 120 字/分 —— 見 lib/promptPace.ts 的檔頭。
import { estimatePromptLabel, promptPace } from '../lib/promptPace'
import { WhisperClient, WHISPER_MODELS, type WhisperModelKey } from '../lib/audio/whisperClient'
import { buildSrt } from '../lib/export/srt'
import { DEFAULT_PACE_CPM } from '@shared/scrollPace'
// 倒數偏好的鍵(單一出處)
import { REC_COUNTDOWN_OFF_KEY, markCountedDown } from '../lib/oneTimeHints'
import { describeRecordingStartError, probeMediaPresence } from '../lib/recordingErrors'
import { rendererPlatform } from '../lib/rendererPlatform'
import { cleanScriptText } from '../lib/scriptText'

/** 刪除鈕連點守衛的時間窗(毫秒),見 remove() */
const DELETE_GUARD_MS = 700

export default function Scripts({
  onDirtyChange,
  onGuardChange,
  onNavigate
}: {
  onDirtyChange?: (dirty: boolean) => void
  onGuardChange?: (msg: string | null) => void
  onNavigate?: (page: 'dashboard' | 'scripts' | 'calibration' | 'settings') => void
} = {}): JSX.Element {
  const [scripts, setScripts] = useState<Script[]>([])
  const [loadingScripts, setLoadingScripts] = useState(true)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ title: string; content: string }>({ title: '', content: '' })
  const [query, setQuery] = useState('')
  const [importPending, setImportPending] = useState<{ name: string; preview: ImportPreview } | null>(null)
  /**
   * 清單排序。預設 edited —— 與原本的 orderBy(updatedAt).reverse() 完全一致,
   * 所以加上這個功能之後,使用者看到的預設排列不會變。
   *
   * 記在 localStorage 而不是 settings.json:它是「這個裝置上我习惯怎麼看清單」,
   * 這是裝置偏好,不值得進 settings.json 的同步層。讀不到就退回預設,
   * 不能讓整頁壞掉。
   */
  const [order, setOrder] = useState<ScriptOrder>(() => {
    try {
      return localStorage.getItem('scripts-order') === 'used' ? 'used' : 'edited'
    } catch {
      return 'edited'
    }
  })
  const changeOrder = (next: ScriptOrder): void => {
    setOrder(next)
    try {
      localStorage.setItem('scripts-order', next)
    } catch {
      /* localStorage 不可得(隱私模式)時放棄記得,而不是讓整頁壞掉 */
    }
  }
  const [dirty, setDirty] = useState(false)
  /** 寫入在途時仍可繼續輸入；舊快照完成後不能把新修改標成已儲存。 */
  const editRevisionRef = useRef(0)
  /** IndexedDB 更新依開始順序落盤，避免慢的舊寫入蓋掉快的新寫入。 */
  const scriptWriteQueueRef = useRef<ReturnType<typeof createScriptWriteQueue>>(createScriptWriteQueue())
  const writeScript = (id: number, values: Pick<Script, 'title' | 'content' | 'updatedAt'>): Promise<number> => {
    return scriptWriteQueueRef.current.run(() => db.scripts.update(id, values))
  }
  /** 最近一次寫入的時間戳;只在「已儲存」提示需要暫時顯示時才用到 */
  /**
   * 最近一次**寫入磁碟**的時間。用途只有一個:讓自動存檔看得見。
   *
   * 為什麼需要:自動存檔設計上完全無感(不跳 toast、不動清單)。但「無感」
   * 和「不存在」在使用者看起來是一樣的 —— 他只能靠「關掉 App 再打開,
   * 剛打的字還在」來確認自己其實一直在被保護。顯示「已儲存 14:32」就是把
   * 這個確認從一個小實驗變成一眼可見的事實。
   */
  const [savedAt, setSavedAt] = useState<number | null>(null)
  /**
   * 自動存檔失敗(磁碟滿等)的狀態(第十三輪 P2-2)。以前只寫一行日誌,畫面與「還沒到點」完全一樣,
   * 使用者以為存了,實際上沒有。現在:紅字說清楚「還沒存進去、內容還在」,並用指數退避重試。
   */
  const [saveFailure, setSaveFailure] = useState<{ attempts: number } | null>(null)
  const saveFailureRef = useRef<{ attempts: number } | null>(null)
  const saveRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 講稿庫讀不出來(IndexedDB 打不開):不能裝成「尚未建立講稿」(第十三輪 P2-3) */
  const [loadError, setLoadError] = useState<string | null>(null)

  /**
   * 自動存檔的接線。
   *
   * 為什麼是 ref 而不是直接 `useEffect(..., [dirty])`:自動存檔的計時器必須
   * 在**整個元件生命週期**是同一個實例,切換選取時取消、卸載時取消。而
   * persistQuietly 每次 render 都是新的閉包,所以計時器呼叫的是
   * `persistQuietlyRef.current` —— 永遠拿到當下最新的那一版,不會存到舊稿。
   */
  const persistQuietlyRef = useRef<(() => Promise<boolean>) | null>(null)
  const autosaveRef = useRef<ReturnType<typeof createAutosave> | null>(null)
  if (autosaveRef.current === null) {
    autosaveRef.current = createAutosave(AUTOSAVE_DELAY_MS, () => {
      void persistQuietlyRef.current?.()
    })
  }
  const fileInputRef = useRef<HTMLInputElement>(null)

  /**
   * 「scripts-dirty」的沖刷入口(第十一輪)。
   *
   * 參考必須**穩定**(它在 useCloseGuard 的 effect deps 裡),而內容每次
   * render 都要拿到最新的 dirty/persistQuietly —— 所以先登記一個經 ref
   * 間接呼叫的函式,由下面每次 render 都跑的 effect 更新 ref,
   * 與 persistQuietlyRef 完全同一個理由。
   */
  const flushDirtyRef = useRef<(() => Promise<boolean>) | null>(null)
  const flushDirty = useCallback(
    (): Promise<boolean> => flushDirtyRef.current?.() ?? Promise.resolve(true),
    []
  )

  // 每次 render 更新一次:計時器到點時呼叫的一定是當下的閉包
  useEffect(() => {
    persistQuietlyRef.current = persistQuietly
    // 同一個 render 的 dirty 也鏡像進 flusher ref:關窗、側欄導航、退出
    // 三條路都從 closeGuard 的登記表叫它(見下面 useCloseGuard 的第三個
    // 參數)—— 先存再決定問不問,存得了就沒有東西需要「放棄」。
    flushDirtyRef.current = async () => (dirty ? await persistQuietly() : true)
  })

  // 切換選取時取消 —— 還沒落地的寫入屬於**剛才那份稿**,帶到新稿上是錯的。
  // savedAt 同理:那是**上一份稿**的寫入時間,留在按鈕上會說謊。
  useEffect(() => {
    autosaveRef.current?.cancel()
    setSavedAt(null)
    clearSaveFailure()
  }, [selectedId])

  // 卸載時取消。反過來說:**切換頁面不會取消**,使用者打了字還沒停手就離開,
  // 那一次寫入仍然必須發生 —— 否則離開這一頁就等於回到沒有自動存檔的世界。
  useEffect(() => () => {
    autosaveRef.current?.cancel()
    if (saveRetryTimerRef.current !== null) clearTimeout(saveRetryTimerRef.current)
  }, [])

  // 未存變更狀態上報給 App:側欄切頁前的防呆要看到這個旗標
  useEffect(() => {
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])

  // 關閉視窗時的守衛。側欄切頁有阻擋,關窗沒有,而關窗損失更徹底。
  // 第三個參數(flushDirty)是第十一輪的修法:有 pending 自動存檔時,
  // 關窗流程先把它沖刷掉 —— 衝刷成功就不再問(沒有東西會掉),失敗才回到
  // 「放棄並關閉」(那時這句話是真的)。規則見 lib/closeGuard.ts 檔頭。
  useCloseGuard(
    'scripts-dirty',
    dirty ? `「${draft.title || '未命名講稿'}」有未儲存的修改。` : null,
    flushDirty
  )

  // 稽核用:直接選取第 N 篇講稿。不經 UI 點擊,因為「選取後畫面沒變」
  // 無法區分「狀態沒到達」與「狀態本來就長這樣」(第一份稿會被自動選取)。
  useEffect(
    () =>
      registerAuditControl('scripts.selectIndex', (arg) => {
        const i = Number(arg)
        const target = scripts[i]
        if (!target) return false
        setSelectedId(target.id ?? null)
        // 編輯器渲染的是 draft,不是 selectedId 對應的稿 —— 只設 id 的話,
        // 清單高亮與編輯器內容會各講各的(目檢截圖量到的不一致)。
        setDraft({ title: target.title, content: target.content })
        return true
      }),
    [scripts]
  )

  // unmount 清理:錄影中切頁要收掉計時器、錄音器與攝影機/麥克風 track;
  // recorder.onstop 會在離頁後觸發,此時 mainWindow 還在所以 saveRecording 對話框仍會跳出——
  // 這比資料無聲消失好,但不該讓攝影機燈在背景亮著
  useEffect(() => {
    return () => {
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current)
        recTimerRef.current = null
      }
      countdownAttemptRef.current += 1
      countdownRunningRef.current = false
      recordingAttemptRef.current += 1
      recordingStartRef.current = false
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          // Ignore a device teardown race; tracks are stopped below regardless.
        }
      }
      recStreamRef.current?.getTracks().forEach((t) => t.stop())
      recStreamRef.current = null
    }
  }, [])
  // 欄位選擇器:這一頁最重(全清單排序 + 過濾),浮層每開/關(熱鍵、系統匣都會)
  // 不該多付一次整頁重渲染。
  const settings = useSettings((s) => s.settings)

  /** 最新的選取 / 草稿鏡像,給「離開時丟棄空白稿」用(unmount 與切換都讀同一份) */
  const liveRef = useRef<{ id: number | null; draft: { title: string; content: string } }>({
    id: null,
    draft: { title: '', content: '' }
  })
  liveRef.current = { id: selectedId, draft }

  /** 目前選取的稿若是空白未編輯的「未命名講稿」就從 DB 丟掉。回傳是否丟了 */
  const discardCurrentIfEmpty = async (): Promise<boolean> => {
    const { id, draft: d } = liveRef.current
    if (id == null || !isDiscardableEmptyScript(d)) return false
    try {
      await db.scripts.delete(id)
      return true
    } catch {
      return false
    }
  }

  // 離開本頁(unmount):空白未編輯的稿自動丟棄,不讓清單越用越髒。
  // 有 pending 自動存檔的 dirty 稿不會走到這裡的判定 —— 草稿有內容就不是空白。
  useEffect(
    () => () => {
      const { id, draft: d } = liveRef.current
      if (id != null && isDiscardableEmptyScript(d)) void db.scripts.delete(id).catch(() => undefined)
    },
    []
  )

  const loadScripts = async (): Promise<void> => {
    const list = await db.scripts.orderBy('updatedAt').reverse().toArray()
    setScripts(list)
    if (list.length > 0) {
      const first = list[0]
      setSelectedId(first.id ?? null)
      setDraft({ title: first.title, content: first.content })
    }
  }

  useEffect(() => {
    // 開啟清單時先掃掉歷史遺留的空白「未命名講稿」(只刪內容全空白者;有內容的不動),
    // 再載入。程式本身不會在開啟時自動新建講稿。
    void (async () => {
      try {
        const all = await db.scripts.toArray()
        const junk = all.filter((s) => s.id != null && isDiscardableEmptyScript(s)).map((s) => s.id as number)
        if (junk.length > 0) await db.scripts.bulkDelete(junk)
      } catch {
        /* 清掃失敗不影響使用 */
      }
      try {
        await loadScripts()
      } catch (err) {
        reportError('講稿清單載入失敗', err, { event: 'storage_read_failed', store: 'read' })
        setLoadError(describeError(err, { store: 'read' }))
      } finally {
        setLoadingScripts(false)
      }
    })()
  }, [])

  /** 未存變更的共用確認:稿子有三個入口會把它丢掉,文案要一致 */
  const confirmDiscard = (body: string, confirmLabel: string): Promise<boolean> =>
    confirmDialog({ title: '講稿有未儲存的修改', body, confirmLabel })

  /**
   * 確保「目前有一份正在編輯的講稿」,沒有就建立一份並選取它。
   *
   * 為什麼匯入需要這個:編輯器只在 selectedId != null 時渲染。全新使用者
   * (或剛刪光講稿的人)沒有任何選取,而原本的 importFile 只 setDraft + setDirty ——
   * 內容被寫進一個永遠不會顯示的 state:使用者選了檔案、畫面毫無變化,內容其實
   * 已經丢了;更糟的是 dirty 變成 true,之後切頁或關窗會為一份他根本看不到的
   * 內容跳「有未儲存的修改」。先讓內容有地方落腳,守衛才不會守一個幽靈。
   */
  const ensureTarget = async (title: string): Promise<void> => {
    if (selectedId != null) return
    const now = Date.now()
    const script = { title, content: '', createdAt: now, updatedAt: now }
    const id = await db.scripts.add(script)
    setScripts((list) => [{ ...script, id }, ...list])
    setSelectedId(id)
  }

  const select = async (s: Script): Promise<void> => {
    // 倒數中換稿:取消倒數(舊閉包會用選錯的稿開錄)
    cancelCountdown()
    // 點目前這篇不應重新載入清單快照。清單列的 s 來自點擊前的 render；
    // 若先沖刷 dirty 草稿，再用這份舊 s 回填編輯器，畫面會倒退到舊版。
    if (s.id === selectedId) return
    // 先沖刷再問(第十一輪):pending 自動存檔落在**這一份稿自己的列**上,
    // 存下去就沒有東西可放棄 —— 停手 1.5 秒後才切本來就不會問,差 1 秒
    // 不該有兩種命運。沖刷失敗(磁碟滿等)才回到誠實的確認框。
    if (
      dirty &&
      !(await runCloseFlush('scripts-dirty')) &&
      !(await confirmDiscard('切換到其他講稿會遺失目前的修改。', '放棄變更並切換'))
    )
      return
    // 離開目前這份:若是空白未編輯的就丟掉(切到自己時不動)
    const oldId = selectedId
    if (s.id !== oldId && (await discardCurrentIfEmpty())) {
      setScripts((list) => list.filter((item) => item.id !== oldId))
    }
    setSelectedId(s.id ?? null)
    setDraft({ title: s.title, content: s.content })
    setDirty(false)
  }

  /**
   * 「新講稿」連點防護:連點兩下原本會連建兩份**空的**「未命名講稿」
   * (對照 loadDemo 有 demoBusy —— 同一頁同一種動作不該兩種標準)。
   * 規則(純函式)在 lib/scriptDraft.ts。
   */
  const newBusyRef = useRef(false)

  const newScript = async (): Promise<void> => {
    if (newBusyRef.current || loadingScripts) return
    // 同 select:先沖刷(存進**舊稿**的列),成功就不再問。新稿是另一列,
    // 不受這次沖刷影響。
    if (
      dirty &&
      !(await runCloseFlush('scripts-dirty')) &&
      !(await confirmDiscard('建立新講稿會遺失目前的修改。', '放棄變更並新增'))
    )
      return
    // 目前這份稿還沒開始寫(空的「未命名講稿」):再按「新講稿」不該又生一筆 ——
    // 使用者要的東西已經在畫面上了。連點防護擋的是「同一拍的重複請求」,
    // 這一條擋的是「過一會兒又按一次」;兩者都會在清單裡留下多餘的空稿。
    if (selectedId != null && shouldReuseEmptyDraft(draft, dirty)) {
      toast.info('已經有一份空白講稿了——直接在右邊寫下你的內容吧。')
      return
    }
    newBusyRef.current = true
    try {
      const now = Date.now()
      const id = await db.scripts.add({
        title: UNTITLED_TITLE,
        content: '',
        createdAt: now,
        updatedAt: now
      })
      setScripts((list) => [{ id, title: UNTITLED_TITLE, content: '', createdAt: now, updatedAt: now }, ...list])
      setSelectedId(id)
      setDraft({ title: UNTITLED_TITLE, content: '' })
      setDirty(false)
    } catch (err) {
      reportError('無法建立講稿', err, { event: 'storage_write_failed' })
    } finally {
      newBusyRef.current = false
    }
  }

  /**
   * 存檔後同步浮層。盡力而為:同步失敗**不能**讓存檔看起來失敗 ——
   * 稿子確實存好了,而浮層多半根本沒開著。失敗只寫日誌。
   */
  const syncOverlayScript = (scriptId: number, title: string, content: string): void => {
    void window.api
      .overlaySync({ scriptId, title, content })
      .catch((err: unknown) => {
        void window.api.logFromRenderer(
          'WARN',
          `浮層同步失敗：${err instanceof Error ? err.message : String(err)}`
        )
      })
  }

  /**
   * 安靜寫入:只把內容落盤。
   *
   * 為什麼不能直接呼叫 save():它會 (a) 更新排序時間,讓清單跳位,(b) 把內容推給
   * 浮層。自動存檔每 1.5 秒就會跑一次 —— 那會讓使用者停止打字後清單跳動,
   * 讓**正在用浮層講話**的他講的稿跟著游標跳動。自動存檔只同步清單的文字快照。
   *
   * 失敗時**不**靜默:使用者會以為存好了,實際上沒有。但也**不**跳紅色 toast
   * —— 使用者只是打了一段字,不是執行了一個動作。留 dirty 讓他在關窗時還被問,
   * 並寫進診斷日誌。
   */
  const clearSaveFailure = (): void => {
    if (saveRetryTimerRef.current !== null) {
      clearTimeout(saveRetryTimerRef.current)
      saveRetryTimerRef.current = null
    }
    saveFailureRef.current = null
    setSaveFailure(null)
  }

  /** 自動存檔失敗:第一次跳 toast(寫進診斷),之後只更新紅字並排下一次重試。 */
  const noteSaveFailure = (err: unknown): void => {
    const first = saveFailureRef.current === null
    const attempts = (saveFailureRef.current?.attempts ?? 0) + 1
    saveFailureRef.current = { attempts }
    setSaveFailure({ attempts })
    if (first) reportError('自動儲存失敗', err, { event: 'storage_write_failed', store: 'write' })
    if (saveRetryTimerRef.current !== null) clearTimeout(saveRetryTimerRef.current)
    saveRetryTimerRef.current = setTimeout(() => {
      saveRetryTimerRef.current = null
      void persistQuietlyRef.current?.()
    }, saveRetryDelayMs(attempts))
  }

  /** 存好了:若先前失敗過,明講「剛才的修改沒有遺失」。 */
  const noteSaveRecovered = (): void => {
    if (saveFailureRef.current === null) return
    clearSaveFailure()
    toast.success('已存好了，剛才的修改沒有遺失。')
  }

  const persistQuietly = async (): Promise<boolean> => {
    if (selectedId == null || !dirty) return false
    const id = selectedId
    const revision = editRevisionRef.current
    const updatedAt = Date.now()
    const storedTitle = normalizeScriptTitle(draft.title)
    try {
      const updated = await writeScript(id, {
        title: storedTitle,
        content: draft.content,
        updatedAt
      })
      if (updated === 0) throw new Error('講稿已不存在，請重新開啟講稿')
    } catch (err) {
      void window.api
        .logFromRenderer('WARN', `講稿自動儲存失敗：${err instanceof Error ? err.message : String(err)}`)
        .catch(() => undefined)
      noteSaveFailure(err)
      return false
    }
    noteSaveRecovered()
    // 切換講稿時編輯器從清單快照載入。只更新已落盤的文字，不動排序時間，
    // 避免自動存檔讓清單跳位；即使寫入期間又有新編輯，這份快照仍須反映 DB。
    setScripts((list) => list.map((item) => item.id === id
      ? { ...item, title: storedTitle, content: draft.content }
      : item))
    // 只改 dirty,不動 draft —— 任何寫回受控欄位的動作都可能截斷原生 Ctrl+Z 的堆疊。
    if (revision !== editRevisionRef.current || liveRef.current.id !== id) return false
    setDirty(false)
    setSavedAt(Date.now())
    return true
  }

  const save = async (): Promise<boolean> => {
    if (selectedId == null) return false
    const id = selectedId
    const revision = editRevisionRef.current
    const updatedAt = Date.now()
    // 存進 DB 的標題是「trim 後空則回填未命名講稿」;編輯器要跟著對齊,
    // 否則清單顯示「未命名講稿」而輸入框仍是空的,兩邊各講各的
    const storedTitle = normalizeScriptTitle(draft.title)
    try {
      const updated = await writeScript(id, {
        title: storedTitle,
        content: draft.content,
        updatedAt
      })
      if (updated === 0) throw new Error('講稿已不存在，請重新開啟講稿')
    } catch (err) {
      // 寫入失敗(磁碟滿/隱私模式等)要有聲:保持 dirty 讓使用者重試,而不是看著「已儲存」以為存好了
      toast.error(`儲存失敗。${describeError(err, { store: 'write' })}`)
      return false
    }
    noteSaveRecovered()
    setScripts((list) => list.map((item) => item.id === id
      ? { ...item, title: storedTitle, content: draft.content, updatedAt }
      : item))
    if (revision !== editRevisionRef.current || liveRef.current.id !== id) return false
    setDirty(false)
    setSavedAt(Date.now())
    if (draft.title !== storedTitle) {
      setDraft((d) => editRevisionRef.current === revision ? { ...d, title: storedTitle } : d)
    }
    // 浮層正在講同一份稿時把它換成剛存的內容(規則見 shared/overlayScript.ts)。
    // 這是「改一句稿 → 立刻上台」的主流程:沒有這一步,上台講的是舊版。
    syncOverlayScript(id, storedTitle, draft.content)
    return true
  }

  /**
   * Ctrl/Cmd+S 立即儲存。
   *
   * 為什麼值得加:這是所有文字編輯器共有的肌肉記憶,沒有它的話使用者第一次
   * 按下去什麼事都沒發生 —— 然後他會以為「這個 App 不吃 Ctrl+S」,而實際上
   * 是我們沒接。用 Cmd+S 一起處理是因為同一份程式碼在 mac 上也該成立。
   *
   * 走完整的 save() 而不是 persistQuietly:按鍵是明確的「存」,應該連動清單
   * 與浮層,和按那顆按鈕完全一樣。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      if (e.key.toLowerCase() !== 's') return
      e.preventDefault()
      void save()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /**
   * 刪除 = 立刻刪 + 十秒內可復原(第十一輪)。
   *
   * 以前是「確認框 → 刪掉 → 無法復原」:按下那顆小垃圾桶旁邊就是「匯出」,誤觸要多按
   * 一次確認才救得回來,而一般人會習慣性按「刪除」。改成與 Gmail 同一套心智:
   * 先做、給一個看得見的後悔窗口。快照取的是**畫面上的草稿**(含尚未存檔的修改):
   * 復原要回到「刪掉前一秒你看到的樣子」,不是回到上一次存檔。
   */
  const lastRemoveAtRef = useRef(0)
  const remove = async (): Promise<void> => {
    if (selectedId == null) return
    // 連點守衛(第十三輪 P1-2):垃圾桶連點兩下,第一下刪完會立刻選到下一份,第二下就把
    // 那份也刪了(實測一次刪兩份)。一次「刪除」之後的 DELETE_GUARD_MS 內,按鈕不再受理 ——
    // 真正想連刪兩份的人不會在 0.7 秒內做到,而誤觸的第二下一定在 0.3 秒內。
    const now = Date.now()
    if (now - lastRemoveAtRef.current < DELETE_GUARD_MS) return
    lastRemoveAtRef.current = now
    const id = selectedId
    const stored = scripts.find((s) => s.id === id)
    const snapshot: Script = {
      ...(stored ?? { createdAt: Date.now() }),
      id,
      title: normalizeScriptTitle(draft.title),
      content: draft.content,
      updatedAt: dirty || !stored ? Date.now() : stored.updatedAt
    }
    // 這一步以前寫在 transaction 裡,因為當時還有「其他紀錄指向這份講稿」的參照
    // 要一起清掉。那些紀錄整條移除之後,講稿是唯一一種產出,沒有任何東西再
    // 指向它 —— 單列刪除就是完整的語意,而 transaction 只剩下一個動作,
    // 讀起來反而讓人以為還有別的事發生。
    try {
      await db.scripts.delete(id)
    } catch (err) {
      reportError('無法刪除講稿', err, { event: 'storage_write_failed' })
      return
    }
    autosaveRef.current?.cancel()
    const remaining = scripts.filter((s) => s.id !== id)
    const next = sortScripts(remaining, order)[0]
    setScripts(remaining)
    setSelectedId(next?.id ?? null)
    setDraft(next ? { title: next.title, content: next.content } : { title: '', content: '' })
    setDirty(false)
    const revisionAfterDelete = editRevisionRef.current
    const autoSelectedId = next?.id ?? null
    const restore = async (): Promise<void> => {
      try {
        await db.scripts.put(snapshot)
      } catch (err) {
        toast.error(`無法復原講稿。${describeError(err)}`)
        return
      }
      setScripts((list) => (list.some((s) => s.id === id) ? list : [snapshot, ...list]))
      // 只有「刪完之後使用者什麼都沒動」才把復原的稿子直接打開;
      // 他已經去編輯別份時,不能把他手上的內容換掉。
      const untouched =
        liveRef.current.id === autoSelectedId && editRevisionRef.current === revisionAfterDelete
      if (untouched) {
        setSelectedId(id)
        setDraft({ title: snapshot.title, content: snapshot.content })
        setDirty(false)
      }
      toast.info(`已復原「${snapshot.title}」。`)
    }
    toast.success(`已刪除「${snapshot.title}」。`, { label: '復原', kind: 'undo', onClick: restore })
  }

  const importFile = async (file: File): Promise<void> => {
    if (loadingScripts) return
    // 先擋大小再讀內容:file.text() 會把整份檔案變成字串,選到影片或資料備份
    // 時就是直接吃光 renderer 的記憶體,而且畫面上什麼都不會說(見 scriptImport.ts)。
    const unsupported = describeImportUnsupported(file.name)
    if (unsupported) {
      toast.error(unsupported)
      return
    }
    const tooLarge = describeImportTooLarge(file.size, file.name)
    if (tooLarge) {
      toast.error(tooLarge)
      return
    }
    // 讀成位元組 → 解析 → 先給使用者預覽,確認後才寫進編輯器(applyImport)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const preview = await buildImportPreview(file.name, bytes)
      setImportPending({ name: file.name, preview })
    } catch (err) {
      toast.error(describeImportFailure(file.name, err))
    }
  }

  const applyImport = async (fileName: string, text: string): Promise<void> => {
    if (dirty && !(await confirmDiscard('匯入的內容會覆蓋目前的修改。', '放棄變更並匯入'))) return
    const title = fileName.replace(/\.[^./\\]+$/, '') || '未命名講稿'
    // 先確定有編輯目標,否則下面的 setDraft 會被寫進不渲染的 state(見 ensureTarget)
    try {
      await ensureTarget(title)
    } catch (err) {
      // 建立失敗時保留匯入預覽；使用者可以排除磁碟問題後重試同一份內容。
      reportError('無法建立匯入講稿', err, { event: 'storage_write_failed' })
      return
    }
    setImportPending(null)
    editRevisionRef.current += 1
    setDraft({ title, content: text })
    setDirty(true)
    // 匯入的檔案可能很大,使用者匯入後不會停下來把內容重新打一遍,
    // 但他可能立刻去做別的事 —— 這裡不排自動存檔,匯入就等於白做。
    autosaveRef.current?.schedule()
  }

  const launch = async (): Promise<void> => {
    if (selectedId == null || !draft.content.trim()) return
    // 儲存失敗就停:浮層若照開,使用者看到的是舊稿,比不開更糟
    if (dirty && !(await save())) return
    try {
      await db.scripts.update(selectedId, { lastUsedAt: Date.now() })
    } catch (err) {
      reportError('最近使用時間無法更新', err, { event: 'storage_write_failed', quiet: true })
    }
    try {
      await window.api.overlayShow({
        scriptId: selectedId,
        title: normalizeScriptTitle(draft.title),
        content: draft.content
      })
    } catch (err) {
      reportError('無法開啟提詞浮層', err, { event: 'overlay_show_failed' })
    }
  }

  /**
   * 首用入口(與總覽頁同一顆钮):建立內建範例稿 → 存起來 → 直接開浮層。
   *
   * 為什麼需要它:浮層需要「有內容的講稿」才會出現,所以全新使用者必須先
   * 自己想出一段稿子才看得到這個產品的門面。這一顆钮把那個門檻拿掉。
   * 建立的是一份**真的、可以編輯的講稿**(不是唯讀 demo)—— 使用者第一眼
   * 看到的浮層就是他等一下要用的那份稿,而不是另一種東西。
   */
  const loadDemo = async (): Promise<void> => {
    if (newBusyRef.current || loadingScripts) return
    newBusyRef.current = true
    try {
      const now = Date.now()
      const script = { title: DEMO_SCRIPT_TITLE, content: DEMO_SCRIPT_CONTENT, createdAt: now, updatedAt: now }
      const id = await db.scripts.add(script)
      setScripts((list) => [{ ...script, id }, ...list])
      setSelectedId(id)
      setDraft({ title: DEMO_SCRIPT_TITLE, content: DEMO_SCRIPT_CONTENT })
      // 這一顆只會出現在「沒有選取任何講稿」的空狀態,所以沒有未存變更要守。
      setDirty(false)
      try {
        await db.scripts.update(id, { lastUsedAt: Date.now() })
      } catch (err) {
        reportError('最近使用時間無法更新', err, { event: 'storage_write_failed', quiet: true })
      }
      try {
        await window.api.overlayShow({ scriptId: id, title: DEMO_SCRIPT_TITLE, content: DEMO_SCRIPT_CONTENT })
        toast.info('已建立範例講稿——它是真的稿子，可以直接改成你自己的內容。')
      } catch (err) {
        reportError('範例講稿已建立，但無法開啟提詞浮層', err, { event: 'overlay_show_failed' })
      }
    } catch (err) {
      reportError('無法建立範例講稿', err, { event: 'storage_write_failed' })
    } finally {
      newBusyRef.current = false
    }
  }

  // ── 錄影提詞:攝影機+麥克風 MediaRecorder,浮層對錄影隱形 ──
  const [recording, setRecording] = useState(false)
  const [recPaused, setRecPaused] = useState(false)
  const [recSec, setRecSec] = useState(0)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [preview, setPreview] = useState<{
    url: string
    path?: string
    /** 檔案落在可服務的根目錄內 → 可以在 App 內播放;否則降級為只給路徑 */
    playable: boolean
    /** 只有稽核強制的預覽是真 Blob URL(需要 revoke) */
    isBlob: boolean
  } | null>(null)
  /** 逐字稿(SRT)匯出:影片 → 抽音訊 → 本機 Whisper(帶時間戳)→ SRT。 */
  const [srtBusy, setSrtBusy] = useState(false)
  const [srtNote, setSrtNote] = useState<string | null>(null)
  /** 在飛的轉錄 client:取消(關 modal/切頁/按取消)時 dispose — worker 與模型(數百 MB)跟著釋放 */
  const srtClientRef = useRef<WhisperClient | null>(null)
  useEffect(() => {
    return () => {
      // 切頁/關窗:進度已無顯示載體,模型不該被一個沒人看的轉錄扣住
      srtClientRef.current?.dispose()
      srtClientRef.current = null
    }
  }, [])

  /** 每稿匯出:內文本身已含章節標記(#),存成 Markdown 就是可攜的講稿檔。 */
  const exportScript = async (): Promise<void> => {
    try {
      const saved = await window.api.exportFile({ defaultName: `${normalizeScriptTitle(draft.title)}.md`, content: draft.content })
      if (saved.ok) toast.success(`講稿已匯出${saved.filePath ? `：${saved.filePath}` : ''}。`)
      else if (saved.error && saved.error !== 'canceled') toast.error(`講稿匯出失敗。${saved.error}`)
      // error:'canceled' = 使用者在存檔對話框按了取消(main 端契約永遠帶 error)— 不打擾
    } catch (err) {
      toast.error(`講稿匯出失敗。${describeError(err)}`)
    }
  }

  const exportSrt = async (): Promise<void> => {
    if (!preview?.path || !preview.playable || srtBusy) return
    setSrtBusy(true)
    setSrtNote('讀取影片…')
    // client 在**最前面**就建好掛進 ref:讀取/解碼(長片可達一分鐘以上)階段的
    // 「取消」才真的有用 — 否則取消鈕在這段是 no-op,轉錄照樣往下跑。
    const client = new WhisperClient()
    srtClientRef.current = client
    try {
      // app://rec 只服務兩個錄影根目錄內的檔案(preview.playable 就代表這件事)
      const res = await fetch(preview.url)
      if (srtClientRef.current !== client) return // 已取消
      if (!res.ok) throw new Error(`無法讀取影片檔（${res.status}）`)
      const buf = await res.arrayBuffer()
      if (srtClientRef.current !== client) return // 已取消
      setSrtNote('抽取音訊…')
      const ctx = new AudioContext({ sampleRate: 16000 })
      let decoded: AudioBuffer
      try {
        decoded = await ctx.decodeAudioData(buf)
      } finally {
        void ctx.close().catch(() => undefined)
      }
      // 先擋時長再 mixdown:3 小時的檔解碼本身就要 ~1.4GB,晚一步都是白付
      if (decoded.duration > 7200) throw new Error('影片超過 2 小時，逐字稿轉錄不支援這麼長的檔案。')
      // 立體聲 → 單聲道平均(Whisper 收 16k 單聲道 Float32)
      const channels = decoded.numberOfChannels
      const audio = new Float32Array(decoded.length)
      for (let c = 0; c < channels; c++) {
        const data = decoded.getChannelData(c)
        for (let i = 0; i < decoded.length; i++) audio[i] += data[i] / channels
      }
      // 解碼緩衝與影片 bytes 用完即釋:2h 影片的峰值可達 2.5–3.5GB,不放手 8GB 機器會崩頁
      const durationSec = decoded.duration

      const modelId = settings && settings.stt.localModel in WHISPER_MODELS ? settings.stt.localModel : 'base'
      const key = modelId as WhisperModelKey
      client.onProgress = (pr) => {
        if (pr.progress != null) setSrtNote(`下載語音模型 ${Math.round(pr.progress)}%（只需一次，之後離線）`)
      }
      client.onStatus = (m) => setSrtNote(m)
      await client.load(key)
      setSrtNote('辨識中…（長影片需要幾分鐘；可按「取消」停止）')
      // 看門狗依音訊時長給:CPU 回退時整支影片可能要即時長度的數倍
      const chunks = await client.transcribeStamped(audio, 'auto', Math.max(90_000, durationSec * 10_000))
      setSrtNote('產生 SRT…')
      const srt = buildSrt(chunks)
      if (!srt) throw new Error('沒有辨識出任何語音內容（影片裡可能沒有說話）。')
      const base = preview.path.split(/[\\/]/).pop() ?? 'recording'
      const saved = await window.api.exportFile({
        defaultName: `${base.replace(/\.(webm|mp4)$/i, '')}.srt`,
        content: srt
      })
      if (saved.ok) toast.success(`逐字稿（SRT）已匯出${saved.filePath ? `：${saved.filePath}` : ''}。`)
      else if (saved.error && saved.error !== 'canceled') throw new Error(saved.error)
      // canceled = 轉錄成功了、只是沒存 — 靜默(成果在記憶體裡,重按可重新匯出)
    } catch (err) {
      // 取消(按下取消鈕/關 modal/切頁)會讓 dispose reject 在飛轉錄 — 訊息含「已釋放」,
      // 使用者剛剛已經看到「已取消」toast,不要再用紅色「轉出失敗」疊一條打臉自己
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('已釋放')) {
        toast.info('逐字稿轉錄已取消。')
      } else {
        toast.error(`逐字稿轉出失敗。${describeError(err)}`)
      }
    } finally {
      client?.dispose()
      if (srtClientRef.current === client) srtClientRef.current = null
      setSrtBusy(false)
      setSrtNote(null)
    }
  }
  /**
   * 上次錄影中斷留下的未完成檔(進程在錄影中死掉時分片已經寫到磁碟)。
   *
   * 沒有這個提示的話,分片落盤只是把「資料不見」換成「資料在一個使用者
   * 永遠不會去的暫存目錄裡」—— 那不是修好,那是把損失延後。
   */
  const [orphans, setOrphans] = useState<Array<{ path: string; bytes: number }>>([])
  const [resolvingOrphans, setResolvingOrphans] = useState(false)
  const resolvingOrphansRef = useRef(false)

  useEffect(() => {
    void window.api.videoRecordingOrphans().then(setOrphans).catch(() => setOrphans([]))
  }, [])

  const resolveOrphans = async (mode: 'keep' | 'discard'): Promise<void> => {
    if (resolvingOrphansRef.current) return
    resolvingOrphansRef.current = true
    setResolvingOrphans(true)
    try {
      if (mode === 'discard' && !(await confirmDialog({
        title: `清除 ${orphans.length} 段未完成錄影？`,
        body: '暫存檔會永久刪除，已錄到磁碟的片段也無法再救回。',
        confirmLabel: '永久清除錄影片段',
        variant: 'danger'
      }))) return
      const res = await window.api.videoRecordingResolveOrphans({ mode })
      if (!res.ok) {
        toast.error(`處理未完成錄影失敗。${res.error ?? '未知錯誤'}`)
        return
      }
      if (mode === 'keep') toast.success(`已把 ${res.moved ?? 0} 段未完成的錄影放到「影片/ScriptZen」`)
      else toast.info('已清除未完成的錄影暫存檔')
    } catch (err) {
      toast.error(`處理未完成錄影失敗。${describeError(err)}`)
    } finally {
      // 部分搬移失敗或同時又產生新檔時，提示必須反映磁碟上的剩餘檔案。
      await window.api.videoRecordingOrphans().then(setOrphans).catch(() => undefined)
      resolvingOrphansRef.current = false
      setResolvingOrphans(false)
    }
  }
  const recorderRef = useRef<MediaRecorder | null>(null)
  /**
   * 分片的送達順序。
   *
   * MediaRecorder 每 500ms 丟一片,而 `ipcRenderer.invoke` 是並行的 —— 不串接
   * 的話後一片可能先落地,WebM 就會壞掉(它只有第一片帶 header,後續片的順序
   * 必須與錄製順序一致)。所以這裡用一條 promise 鏈把每一片排在前一片後面。
   *
   * 也正因為分片是**直接寫到磁碟**(見 main/videoRecording.ts),renderer
   * 手上不再留副本:舊版攢在 recChunksRef 裡、停止時一次性過 IPC 的做法,
   * 等於把整段錄影的存亡押在一次幾百 MB 的複製上。
   */
  const chunkQueueRef = useRef<Promise<void>>(Promise.resolve())
  /** 第一片送達失敗(磁碟滿/唯讀)時記下原因;onstop 讀它決定要不要報錯 */
  const chunkErrorRef = useRef<string | null>(null)
  /** 退出流程呼叫 flush 時設起:只收尾,不彈存檔對話框(關機時沒人能回答) */
  const quittingRef = useRef(false)
  /**
   * quitGuard 的 flush 掛鉤與 onstop 之間的交接。
   *
   * 為什麼需要:關檔(videoRecordingFinish)**只有 onstop 做一次** —— 掛鉤若
   * 自己再 finish 一次,第二發會落在「沒有進行中的錄影」上回 false,quitGuard
   * 於是把它記成「退出前存檔失敗」,而檔案其實好好的。掛鉤只負責 stop +
   * 等 onstop 做完,onstop 在 quitting 分支把結果放進 flushResultRef 並喚醒等待方。
   */
  const flushDoneRef = useRef<(() => void) | null>(null)
  const flushResultRef = useRef(false)
  const recStreamRef = useRef<MediaStream | null>(null)
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const recPausedRef = useRef(false)
  const countdownAttemptRef = useRef(0)
  const countdownRunningRef = useRef(false)
  const recordingAttemptRef = useRef(0)
  const recordingStartRef = useRef(false)

  /**
   * 稽核用:強制開啟錄影預覽 modal。
   *
   * 這個 modal 裡有兩個東西從未被量過:一個 `truncate` 的完整檔案路徑
   * （截斷後沒有替代文字 = 使用者不知道錄影存在哪）和一個只有圖示的
   * 關閉鈕（沒有 aria-label、沒有 title,也沒有 28px 命中區）。
   * 觸發條件是 MediaRecorder 錄完,headless 不可能真的錄一段。
   */
  useEffect(
    () =>
      registerAuditControl('scripts.preview', (arg) => {
        setPreview({
          url: URL.createObjectURL(new Blob([], { type: 'video/webm' })),
          path:
            typeof arg === 'string'
              ? arg
              : 'C:\\Users\\user\\Videos\\ScriptZen\\2026-09-30-自我介紹-第二版-take3.webm',
          playable: true,
          isBlob: true
        })
        return true
      }),
    []
  )

  // 錄影預覽的來源現在是 `app://rec/<檔名>`(檔案已經在磁碟上),不是 Blob URL:
  // 分片落盤之後 renderer 手上沒有 bytes,把它讀回來會把這一輪剛拆掉的
  // 「一次性幾百 MB 複製」原封不動裝回去。isBlob 只給稽核強制預覽用,由它自己收。
  // cleanup 要讀 ref 而不是閉包:空依賴陣列捕獲的是**第一次 render** 的 preview
  // (必為 null),直接讀的話這個 cleanup 永遠是 no-op —— 被 eslint-disable
  // 壓掉的正是會抓到這件事的警告。
  const previewRef = useRef(preview)
  previewRef.current = preview
  useEffect(() => {
    return () => {
      const p = previewRef.current
      if (p?.isBlob) URL.revokeObjectURL(p.url)
    }
  }, [])

  // 錄影中的環境指示(見 lib/captureIndicator.ts):
  // 錄影提詞會把攝影機+麥克風開著數分鐘到數小時,最小化後「還在錄」原本不可見。
  useEffect(() => {
    setCaptureIndicator('scripts-rec', recording ? '● 錄影中 — 真詞 ScriptZen' : null)
  }, [recording])
  // 離頁必還原(unmount 清理雖然會停掉錄影,但那時 recording state 已不更新)
  useEffect(() => () => setCaptureIndicator('scripts-rec', null), [])

  /**
   * 關閉視窗的守衛(錄影那條)。
   *
   * 為什麼要有第二個 useCloseGuard 而不是把訊息掛到 'scripts-dirty' 上:
   * closeGuard 是 `Map<name, fn>`,本來就支援多個守衛併存,而這兩件事的
   * 「解決辦法」不同 —— 未存變更是「去按儲存」,錄影中是「去按停止錄影」。
   * 混成一句的話,使用者會在一個只提到儲存的對話框裡被告知要停止錄影。
   *
   * 這一輪之前錄影**一道守衛都沒有**(只有 dirty):按 X → 主視窗銷毀 →
   * renderer 跟著死 → recorder.onstop 根本不跑 → 存檔對話框不出現 →
   * 整段錄影無聲消失。錄影是三道俱全的那一種:closeGuard + 側欄離頁守衛
   * + 退出前 flush。
   */
  useCloseGuard(
    'scripts-recording',
    recording ? '正在錄影。請先按「停止錄影」再關閉，否則這段影片不會留下任何檔案。' : null
  )

  /**
   * 側欄切頁的守衛。沒有它,錄影中點「總覽」會讓 unmount 直接 recorder.stop(),
   * 使用者只是想看一下別的頁,卻被丟一個存檔對話框 —— 而且錄影已經結束了。
   * 訊息由頁面上報、App.navigate 攔下確認(與「未存變更」同一模式)。
   */
  useEffect(() => {
    onGuardChange?.(recording ? '正在錄影。離開「提詞講稿」會停止這段錄影並要求存檔。' : null)
    return () => onGuardChange?.(null)
  }, [recording, onGuardChange])

  /**
   * 錄影中阻擋系統睡眠。
   *
   * 一直只有麥克風那條路徑接上 powerSaveStart,錄影沒有 —— 也就是說筆電一睡,一段
   * 可能長達數小時的錄影會在沒有人知道的情況下停掉,而畫面上的計時器
   * 已經跟著凍結了,使用者醒來只看到一個「停在某個時間」的介面。
   */
  useEffect(() => {
    if (!recording) return
    void window.api.powerSaveStart()
    return () => {
      void window.api.powerSaveStop()
    }
  }, [recording])

  /**
   * 退出前的鉤子(main 用 executeJavaScript 呼叫它,名稱是那個契約的一半)。
   *
   * 這個鉤子**不用存任何東西** —— 錄影的分片已經在磁碟上了。它只需要把錄音器
   * 收尾,讓暫存檔成為一個完整可播的檔,然後回 true 告訴 quitGuard「有在處理」。
   *
   * quittingRef 是為了不彈存檔對話框:OS 關機時沒有人能回答它,而它會把
   * 退出流程卡住(這正是 quitGuard 存在的理由)。檔案下一次啟動會被
   * listOrphanRecordings() 撿回來,由使用者自己決定留不留。
   */
  useEffect(() => {
    const w = window as Window & { __aiTpFlushRecording?: () => Promise<boolean> }
    w.__aiTpFlushRecording = async () => {
      const rec = recorderRef.current
      if (!rec) return false
      quittingRef.current = true
      flushResultRef.current = false
      const done = new Promise<void>((r) => {
        flushDoneRef.current = r
      })
      try {
        if (rec.state !== 'inactive') rec.stop()
      } catch {
        // 錄音器可能在 stop 的瞬間被裝置層拿掉;onstop 不會來,下面的逾時放行
      }
      // 收尾**只有 onstop 做一次**(它排空分片佇列、關檔):這裡等它,
      // 而不是自己再 finish 一遍。5 秒是後備 —— 裝置被拔掉等 onstop 不來的
      // 情況下,退出不能被一個已經消失的錄音器卡住(quitGuard 還有自己的逾時)。
      await Promise.race([done, new Promise((r) => setTimeout(r, 5000))])
      flushDoneRef.current = null
      return flushResultRef.current
    }
    return () => {
      delete w.__aiTpFlushRecording
    }
  })

  const pickMime = (): string => {
    const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || ''
  }

  /**
   * 先拿到相機＋麥克風，再倒數（第十一輪）。
   *
   * 原本的順序是「倒數 3-2-1 → 才去要相機」：權限被拒、沒有麥克風、相機被占用，都要等
   * 倒數完（約 3.6 秒）才告訴你；而相機暖機也落在倒數之後 —— 使用者照著「1」開口，
   * 開頭幾個字根本沒錄到。現在倒數時相機已經開著，倒數一結束就真的在錄。
   */
  const acquireRecordingStream = async (): Promise<MediaStream | null> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: { echoCancellation: true, noiseSuppression: true }
      })
    } catch (err) {
      toast.error(describeRecordingStartError(err, await probeMediaPresence(), rendererPlatform()))
      return null
    }
  }

  const beginRecording = async (preStream?: MediaStream): Promise<void> => {
    if (recordingStartRef.current || selectedId == null || !draft.content.trim()) {
      preStream?.getTracks().forEach((t) => t.stop())
      return
    }
    // Claim the start synchronously and mark its attempt before any save/permission await.
    // Unmount invalidates it, so a late save or permission response cannot start a camera.
    recordingStartRef.current = true
    const attempt = ++recordingAttemptRef.current
    try {
      if (dirty && !(await save())) {
        preStream?.getTracks().forEach((t) => t.stop())
        return
      }
      if (attempt !== recordingAttemptRef.current) {
        preStream?.getTracks().forEach((t) => t.stop())
        return
      }
      const stream =
        preStream ??
        (await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: { echoCancellation: true, noiseSuppression: true }
        }))
      // Page may have been left while the permission prompt was open.
      if (attempt !== recordingAttemptRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      recStreamRef.current = stream
      const activeRecorderAttempt = attempt
      // 暫存檔:第一片之前就開好。失敗(磁碟滿/唯讀)要在開錄之前就知道 ——
      // 錄了十分鐘才發現寫不進去,比一開始就失敗糟得多。
      const begun = await window.api.videoRecordingBegin()
      if (!begun.ok) {
        stream.getTracks().forEach((t) => t.stop())
        throw new Error(`無法建立錄影暫存檔：${begun.error ?? '未知錯誤'}`)
      }
      if (attempt !== recordingAttemptRef.current) {
        void window.api.videoRecordingAbort()
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      chunkQueueRef.current = Promise.resolve()
      chunkErrorRef.current = null
      quittingRef.current = false
      const mimeType = pickMime()
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorder.ondataavailable = (e) => {
        if (e.data.size === 0) return
        const blob = e.data
        chunkQueueRef.current = chunkQueueRef.current
          .then(async () => {
            const bytes = new Uint8Array(await blob.arrayBuffer())
            const res = await window.api.videoRecordingChunk(bytes)
            if (!res.ok && !chunkErrorRef.current) {
              chunkErrorRef.current = res.error ?? '寫入失敗'
              // 寫不進去就停:繼續錄只會讓計時器照走而畫面永遠是空的
              toast.error(`錄影無法寫入磁碟，已停止。${chunkErrorRef.current}`)
              stopRec()
            }
          })
          .catch((err: unknown) => {
            if (!chunkErrorRef.current) {
              chunkErrorRef.current = describeError(err)
              toast.error(`錄影無法寫入磁碟，已停止。${chunkErrorRef.current}`)
              stopRec()
            }
          })
      }
      recorder.onstop = async () => {
        if (recTimerRef.current) {
          clearInterval(recTimerRef.current)
          recTimerRef.current = null
        }
        recStreamRef.current?.getTracks().forEach((t) => t.stop())
        recStreamRef.current = null
        if (recorderRef.current === recorder) recorderRef.current = null
        // 分片全部落地才能收尾:finish 會關檔,先關就永遠少最後幾片
        let fin: { ok: boolean; bytes: number; error?: string }
        try {
          await chunkQueueRef.current
          fin = await window.api.videoRecordingFinish()
        } catch (err) {
          // IPC 本身也可能 reject；照失敗流程收掉 UI 與退出掛鉤，避免留下假錄影狀態。
          fin = { ok: false, bytes: 0, error: describeError(err) }
        }
        if (quittingRef.current) {
          // 退出流程(OS 關機 / 自動更新 / 使用者選了放棄並關閉):
          // 檔案已經在磁碟上,下次啟動會撿回來。不彈任何對話框 ——
          // 那一刻沒有人能回答它,而它會把退出卡住。
          // 結果交還給 flush 掛鉤(quitGuard 憑它記成功/失敗),
          // 並把 UI 狀態放下:錄影確實結束了,介面不該看起來還在錄。
          flushResultRef.current = fin.ok
          flushDoneRef.current?.()
          if (activeRecorderAttempt === recordingAttemptRef.current) setRecording(false)
          return
        }
        try {
          if (chunkErrorRef.current) {
            if (activeRecorderAttempt === recordingAttemptRef.current) {
              toast.error(`錄影沒有完整寫入，未建立檔案（${chunkErrorRef.current}）`)
              void window.api.videoRecordingOrphans().then(setOrphans).catch(() => undefined)
            }
            return
          }
          if (!fin.ok) {
            if (activeRecorderAttempt === recordingAttemptRef.current) {
              toast.info(fin.error === 'empty' ? '錄影沒有產生影像資料，未建立檔案' : `錄影未儲存（${fin.error ?? '未知錯誤'}）`)
              if (fin.error !== 'empty') {
                void window.api.videoRecordingOrphans().then(setOrphans).catch(() => undefined)
              }
            }
            return
          }
          const res = await window.api.videoRecordingSave({
            defaultName: `提詞錄影-${formatDateTime(Date.now()).replace(/[/: ]/g, '-')}.webm`
          })
          if (res.ok && res.filePath) {
            // Leaving the page still offers to save the finished recording, but don't
            // update an unmounted page afterward.
            if (activeRecorderAttempt === recordingAttemptRef.current) {
              setPreview({
                url: appRecordUrl(res.previewName ?? ''),
                path: res.filePath,
                playable: !!res.previewable && !!res.previewName,
                isBlob: false
              })
            }
            toast.success(res.autoSaved ? '已存到「影片/ScriptZen」' : '錄影已儲存')
          } else if (res.error === 'discarded') {
            toast.info('已放棄這段錄影。')
          } else {
            toast.error(`錄影未儲存（${res.error ?? '未知錯誤'}）`)
            // main 保留了失敗的暫存檔；立即顯示救援操作，不必等到重開 App。
            void window.api.videoRecordingOrphans().then(setOrphans).catch(() => undefined)
          }
        } catch (err) {
          toast.error(`錄影儲存失敗。${describeError(err)}`)
          void window.api.videoRecordingOrphans().then(setOrphans).catch(() => undefined)
        } finally {
          if (activeRecorderAttempt === recordingAttemptRef.current) {
            setRecording(false)
            setRecPaused(false)
          }
        }
      }
      // mid-stream error 之後規格仍會 dataavailable + stop(onstop 兜得住),但
      // 沒有這行的話錯誤不會被記 → 截斷的錄影照走存檔對話框,使用者不知道最後
      // 一段可能不完整。chunkErrorRef 正是「錄影沒有完整寫入」分支的旗標。
      recorder.onerror = (e) => {
        if (!chunkErrorRef.current) {
          const name = (e as { error?: { name?: string } }).error?.name ?? 'unknown'
          chunkErrorRef.current = `錄影器錯誤（${name}）`
        }
      }
      recorder.start(500)
      recorderRef.current = recorder
      setRecording(true)
      setRecSec(0)
      setRecPaused(false)
      recPausedRef.current = false
      recTimerRef.current = setInterval(() => {
        if (!recPausedRef.current) setRecSec((s) => s + 1)
      }, 1000)
      // lastUsedAt 是排序資訊,失敗不能拆掉已經啟動的錄影(與 launch/Dashboard 的
      // quiet 待遇一致):放在關鍵 try 裡時,Dexie 一次 DatabaseClosedError 會走進
      // 下面的 catch → 停錄 + 誤報「無法啟動」+ 跳出 0 秒錄影的存檔對話框。
      void db.scripts
        .update(selectedId, { lastUsedAt: Date.now() })
        .catch(() => undefined)
      if (attempt !== recordingAttemptRef.current) return
      await window.api.overlayShow({
        scriptId: selectedId,
        title: normalizeScriptTitle(draft.title),
        content: draft.content
      })
    } catch (err) {
      if (attempt === recordingAttemptRef.current) {
        if (recTimerRef.current) {
          clearInterval(recTimerRef.current)
          recTimerRef.current = null
        }
        const recorder = recorderRef.current
        recorderRef.current = null
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.stop()
          } catch {
            // A device failure can make the recorder inactive between the state check and stop().
          }
        }
        recStreamRef.current?.getTracks().forEach((t) => t.stop())
        recStreamRef.current = null
        // 錄音器從來沒開起來:暫存檔是空的,留著只會讓下次啟動撿到一個
        // 0 位元組的「未完成錄影」。開過了就交給 onstop 走正常存檔路徑。
        if (!recorder) void window.api.videoRecordingAbort()
        // 文案見 lib/recordingErrors.ts(原本借用校準頁的文案,指向這頁沒有的按鈕)
        toast.error(describeRecordingStartError(err, await probeMediaPresence(), rendererPlatform()))
      }
    } finally {
      if (attempt === recordingAttemptRef.current) recordingStartRef.current = false
    }
  }

  /** 倒數 3-2-1 後開錄;使用者可勾選不再顯示(localStorage) */
  const cancelCountdown = (): void => {
    countdownAttemptRef.current += 1
    countdownRunningRef.current = false
    setCountdown(null)
  }

  const startRecLaunch = async (): Promise<void> => {
    if (
      selectedId == null ||
      !draft.content.trim() ||
      countdownRunningRef.current ||
      recordingStartRef.current ||
      recording
    ) return
    const attempt = ++countdownAttemptRef.current
    countdownRunningRef.current = true
    let stream: MediaStream | null = null
    try {
      // 先存檔、再要裝置:兩者失敗都要在倒數**之前**講(見 acquireRecordingStream)
      if (dirty && !(await save())) return
      if (attempt !== countdownAttemptRef.current) return
      stream = await acquireRecordingStream()
      if (!stream || attempt !== countdownAttemptRef.current) return
      if (localStorage.getItem(REC_COUNTDOWN_OFF_KEY) !== '1') {
        for (const n of [3, 2, 1]) {
          if (attempt !== countdownAttemptRef.current) return
          setCountdown(n)
          await new Promise((r) => setTimeout(r, 800))
        }
        if (attempt !== countdownAttemptRef.current) return
        setCountdown(null)
        markCountedDown()
      }
      // 所有權交給 beginRecording(它負責停掉或交給錄音器);finally 不再碰
      const owned = stream
      stream = null
      void beginRecording(owned)
    } finally {
      // 取消倒數、離開頁面、存檔失敗:已經打開的相機與麥克風要關掉,指示燈不能留著亮
      stream?.getTracks().forEach((t) => t.stop())
      if (attempt === countdownAttemptRef.current) countdownRunningRef.current = false
    }
  }

  const toggleRecPause = (): void => {
    const rec = recorderRef.current
    if (!rec) return
    if (rec.state === 'recording') {
      rec.pause()
      recPausedRef.current = true
      setRecPaused(true)
    } else if (rec.state === 'paused') {
      rec.resume()
      recPausedRef.current = false
      setRecPaused(false)
    }
  }

  const stopRec = (): void => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current)
      recTimerRef.current = null
    }
    const recorder = recorderRef.current
    recorderRef.current = null
    if (!recorder || recorder.state === 'inactive') return
    recordingStartRef.current = false
    try {
      recorder.stop()
    } catch (err) {
      toast.error(`無法停止錄影。${describeError(err)}`)
    }
  }

  // 標題與內容統一不分大小寫(原本標題忽略大小寫、內容分,搜尋行為不可預期)
  // memo:這一頁的 render 頻率是「每個按鍵 + 錄影中每秒一次」,而過濾對**每份**
  // 講稿全文 toLowerCase + 掃描(匯入稿可達 1,000,000 字,見 lib/import/limits)。
  // 依賴只有清單/查詢/排序,錄影計時的 re-render 不該重付這筆帳。
  const q = query.toLowerCase()
  const filtered = useMemo(
    () =>
      sortScripts(
        scripts.filter((s) => s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)),
        order
      ),
    [scripts, q, order]
  )

  /**
   * 標題列那個「約 N 分鐘」。
   *
   * 貼鏡那一行是必要的:貼鏡模式下 displayMode 仍然是 scroll,但引擎跑的是逐句
   * (規則在 OverlayApp.tsx 的 engineMode:`o?.lensMode && displayMode === 'scroll'
   * ? 'phrase' : displayMode`)。少了它,一個開著貼鏡的使用者會看到捲動模式的估時,
   * 而那不是他等一下會經歷的節奏。
   */
  const overlayMode = settings?.overlay.displayMode ?? 'scroll'
  const estimateMode: OverlayDisplayMode =
    settings?.overlay.lensMode && overlayMode === 'scroll' ? 'phrase' : overlayMode
  // memo 兩層:這一頁的 render 頻率是「每個按鍵 + 錄影中每秒一次」,而
  // promptPace 是純函式、estimatePromptLabel 對**全稿**做 blankHeadingLines +
  // countUnits 逐字掃描(匯入稿可達 1,000,000 字)—— 依賴只有這幾個原始值,
  // 錄影計時與草稿輸入的其他欄位不該重付逐字掃描的帳。
  const pace = useMemo(
    () =>
      promptPace({
        mode: estimateMode,
        timedScrollMin: estimateMode === 'scroll' ? settings?.overlay.timedScrollMin ?? 0 : 0,
        // 連續捲動的字速**就是**設定裡那個字/分 —— 不必知道字級或 px/s。
        // 舊寫法要從 px/s 反推,而那條換算少了行高與每行字數(實測差 13 倍)。
        paceCpm: settings?.overlay.paceCpm ?? DEFAULT_PACE_CPM,
        rate: settings?.overlay.rate ?? 1,
        personalCpm: settings?.personal.profile?.charsPerMin ?? null
      }),
    [estimateMode, settings?.overlay.paceCpm, settings?.overlay.rate, settings?.personal.profile?.charsPerMin, settings?.overlay.timedScrollMin]
  )
  const promptEstimate = useMemo(() => estimatePromptLabel(draft.content, pace), [draft.content, pace])

  return (
    <div className="flex h-full">
      {importPending && (
        <ImportPreviewDialog
          fileName={importPending.name}
          preview={importPending.preview}
          onCancel={() => setImportPending(null)}
          onConfirm={(t) => void applyImport(importPending.name, t)}
        />
      )}
      {/* 講稿列表 */}
      <div className="flex w-72 shrink-0 flex-col border-r border-rule bg-ink-900">
        {/* 頁首標題：給螢幕閱讀器（axe：page-has-heading-one）；畫面上由左側導覽列說明目前頁面 */}
        <h1 className="sr-only">講稿</h1>
        <div className="space-y-2.5 p-4">
          <div className="flex gap-2">
            <button className="btn-primary flex-1 text-xs" disabled={loadingScripts || !!loadError} onClick={() => void newScript()}>
              <FilePlus2 size={14} /> 新講稿
            </button>
            <button
              className="btn-outline text-xs"
              disabled={loadingScripts || !!loadError}
              title="匯入講稿：.txt .md .docx .pptx .pdf .rtf .html .srt .vtt"
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderOpen size={14} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              disabled={loadingScripts}
              accept=".txt,.md,.markdown,.srt,.vtt,.docx,.pptx,.pdf,.rtf,.html,.htm"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void importFile(f)
                e.target.value = ''
              }}
            />
          </div>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-2.5 text-ink-400" />
            <input
              className="input pl-8 text-xs"
              aria-label="搜尋講稿"
              placeholder="搜尋講稿…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        {/* 排序切換。為什麼需要:清單原本只能按「最後編輯」排,而使用者開一個
            演講 App 的典型動作是回到上次講的那一份 ——「最近編輯」答不出那個問題。
            用 segmented control 而不是 <select>:兩個固定選項、下拉框在觸控螢幕上
            反而更難點(這個專案對點擊目標有明確下限),而且不會蓋掉畫面。 */}
        <div className="flex gap-1 px-4 pb-2">
          {(['edited', 'used'] as const).map((o) => (
            <button
              key={o}
              data-effect-id={`scripts-order-${o}`}
              aria-pressed={order === o}
              onClick={() => changeOrder(o)}
              className={cn(
                // h-7 = 28px = domAudit 的 MIN_TAP_PX。實測過:原本的 py-1 量到
                // 24.5px,低於下限 —— 單元測試完全看不出來(排序規則與版面無關),
                // 但 audit:ui 會報 small-tap-target。h-7 與 PreflightCard / ToastHost 同值。
                'flex h-7 flex-1 items-center justify-center rounded-lg px-2 text-[11px] transition-colors',
                order === o ? 'bg-ink-100 text-ink-950' : 'text-ink-400 hover:bg-ink-850'
              )}
            >
              {o === 'edited' ? '最近編輯' : '最近使用'}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {filtered.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-ink-400">
              {loadingScripts ? '載入講稿中…' : loadError ? (
                <span className="text-bad-600" data-load-error="list">講稿庫讀不出來</span>
              ) : scripts.length === 0 ? '尚未建立講稿' : (
                <>
                  沒有符合的講稿
                  {query && (
                    <button className="btn-ghost text-xs mt-2" onClick={() => setQuery('')}>清除搜尋</button>
                  )}
                </>
              )}
            </div>
          )}
          {filtered.map((s) => (
            <button
              key={s.id}
              // 名稱是使用者自己取的講稿標題 → 動態,必須有穩定身分
              data-effect-id="script-row"
              onClick={() => void select(s)}
              className={cn(
                'w-full border-b border-l-2 border-rule px-3 py-2.5 text-left transition-colors cursor-pointer',
                s.id === selectedId ? 'border-l-ink-100 bg-ink-850' : 'border-l-transparent hover:bg-ink-900'
              )}
            >
              {/* 列表欄位只有 247px 寬,長標題一定會被 truncate 截斷。
                  給 title 讓滑鼠停留能看到全文,否則使用者只會看到半句話。*/}
              <div
                className={cn('truncate text-sm font-medium', s.id === selectedId ? 'text-ink-100' : 'text-ink-300')}
                title={s.title}
              >
                {s.title}
              </div>
              <div
                className="mt-0.5 truncate text-[11px] text-ink-400"
                title={s.content ? s.content.slice(0, 40) : '（空白）'}
              >
                {s.content ? s.content.slice(0, 40) : '（空白）'}
                <span className="block tabular-nums">{formatDateTime(s.updatedAt)}</span>
                {/* 「最後使用」只在「最近使用」排序下出現,而且只在真的用過時出現。
                    理由見 scriptOrder.ts 的 formatLastUsed:對一個大多數時候是
                    預期狀態的事情說「從未使用」,只會白佔掉欄位寬度。
                    綁在排序上是刻意的——使用者切過去就是要看這個欄位。 */}
                {order === 'used' &&
                  (() => {
                    const used = formatLastUsed(s.lastUsedAt, Date.now())
                    return used !== null ? <span className="block text-ink-500">{used}用過</span> : null
                  })()}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 編輯器 */}
      <div className="relative flex flex-1 flex-col overflow-hidden">
        {/* 未完成的錄影(上次進程在錄影中死掉)。放在最上面而不是 toast:
            toast 4 秒就沒了,而這件事要等到使用者自己決定留不留才結束。 */}
        {orphans.length > 0 && !recording && (
          <div
            data-orphan-banner="1"
            role="alert"
            className="flex flex-wrap items-center gap-3 border-b border-warn-500/40 bg-warn-100 px-6 py-3 text-xs text-warn-600"
          >
            <span className="flex-1">
              找到 {orphans.length} 段未完成的錄影（錄影中斷或存檔失敗後，已經寫到磁碟的部分）。
            </span>
            <button
              data-effect-id="rec-orphans-keep"
              className="btn-primary text-xs"
              disabled={resolvingOrphans}
              onClick={() => void resolveOrphans('keep')}
            >
              保留到「影片/ScriptZen」
            </button>
            <button
              data-effect-id="rec-orphans-discard"
              className="btn-outline text-xs"
              disabled={resolvingOrphans}
              onClick={() => void resolveOrphans('discard')}
            >
              清除
            </button>
          </div>
        )}
        {/* 錄影倒數 */}
        {countdown !== null && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-ink-950/95">
            <div key={countdown} className="anim-rise text-7xl font-bold tabular-nums text-tally-500">{countdown}</div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-400">
              <input
                type="checkbox"
                className="accent-ink-100"
                onChange={(e) => {
                  // 兩個方向都要寫。原本只有勾選時才寫,取消勾選什麼都不做 ——
                  // 而這是一個**非受控** checkbox:DOM 會乖乖變成未勾選,偏好卻
                  // 還留著,於是使用者看到一個沒勾的框,下一次錄影照樣不倒數。
                  // 「畫面上寫的」與「程式記住的」不一致,是這裡最不該有的東西。
                  //
                  // 這個偏好一旦寫下,倒數就永遠不再出現。原本這裡的註解說「回頭路做在
                  // 設定頁的疑難排解」,但那個入口已不存在(gap 文件 139 行)—— 說的和
                  // 做的不一致比沒有回頭路更糟:勾選前使用者以為隨時可以反悔。
                  // 想恢復,把 localStorage 的這個 key 清掉,或補回設定頁的重設鈕。
                  if (e.target.checked) localStorage.setItem(REC_COUNTDOWN_OFF_KEY, '1')
                  else localStorage.removeItem(REC_COUNTDOWN_OFF_KEY)
                }}
              />
              這次之後不再顯示倒數
            </label>
            <div className="text-[11px] text-ink-500">想再看到倒數：設定 → 疑難排解 → 重設一次性提示</div>
            <button type="button" className="btn-outline text-xs" onClick={cancelCountdown}>
              取消倒數
            </button>
          </div>
        )}
        {/* 錄影預覽 modal */}
        {preview && (
          <div
            // data-modal-backdrop:與 ConfirmDialog 同一個宣告。錄影預覽是模態
            // (背景不可操作),而「模態蓋住背景」正是模態的定義。
            // 沒有它, domAudit 的 text-covered 會把底下的講稿列表、工具列
            // 全部報成缺陷 —— 那是必然的覆蓋,留在報告裡只會訓練人忽略報告。
            data-modal-backdrop="preview"
            className="absolute inset-0 z-30 flex items-center justify-center bg-ink-950/90 p-6"
          >
            <div className="glass anim-rise w-full max-w-2xl rounded-[14px] p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <span className="text-sm font-semibold">錄影完成</span>
                <span
                  // title 是因為這是完整路徑且用 truncate:截斷後使用者
                  // 永遠不知道錄影到底存在哪,而「開啟所在資料夾」壞掉時
                  // 這是他唯一能拿到的線索。
                  className="flex-1 truncate text-[11px] text-ink-400"
                  title={preview.path}
                >
                  {preview.path}
                </span>
                <button
                  // 與 toast 關閉鈕同一個處理:28px 命中區、15px 圖示不變。
                  // 原本是 15x15 —— 這個彈窗剛好出現在「錄完一段、要決定
                  // 留不留」的當下,那時使用者的注意力在錄影內容上。
                  className="-mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-400 hover:bg-ink-800 hover:text-ink-100"
                  aria-label="關閉錄影預覽"
                  title={srtBusy ? '關閉並取消逐字稿轉錄' : '關閉錄影預覽'}
                  onClick={() => {
                    if (srtBusy) {
                      srtClientRef.current?.dispose()
                      srtClientRef.current = null
                    }
                    if (preview.isBlob) URL.revokeObjectURL(preview.url)
                    setPreview(null)
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              {preview.playable ? (
                <video src={preview.url} controls autoPlay className="w-full rounded-lg border border-rule" />
              ) : (
                // 檔案被存到兩個可服務根目錄之外(例如使用者自己選了桌面)。
                // 擺一個永遠轉不出畫面的 player 比明說更糟 —— 使用者會以為
                // 檔案壞了。降級成「它在哪、怎麼開」,那兩件事永遠成立。
                <div className="rounded-lg border border-rule bg-ink-950 px-4 py-8 text-center text-xs text-ink-400">
                  影片已存到上面這個位置，App 內不預覽；
                  <br />
                  按下方「開啟所在資料夾」，再用系統播放器打開。
                </div>
              )}
              {srtBusy && srtNote && (
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ink-400">
                  <span className="flex items-center gap-2">
                    <Loader2 size={12} className="animate-spin" /> {srtNote}
                  </span>
                  <button
                    className="btn-outline shrink-0 px-2 py-0.5 text-[11px]"
                    onClick={() => {
                      // dispose 會 reject 在飛轉錄並釋放 worker 與模型;finally 收掉狀態
                      srtClientRef.current?.dispose()
                      srtClientRef.current = null
                    }}
                  >
                    取消
                  </button>
                </div>
              )}
              <div className="mt-3 flex gap-2">
                {preview.playable && preview.path && (
                  <button
                    data-preview-srt
                    className="btn-outline text-xs"
                    disabled={srtBusy}
                    title="用本機 Whisper 把這支影片轉成逐字稿（SRT）—— 影片與文字都不會離開這台電腦"
                    onClick={() => void exportSrt()}
                  >
                    {srtBusy ? '轉錄中…' : '轉出逐字稿（SRT）'}
                  </button>
                )}
                <button
                  className="btn-primary text-xs"
                  onClick={() => preview.path && void window.api.revealPath(preview.path)}
                >
                  <FolderOpen size={13} /> 開啟所在資料夾
                </button>
                <button
                  className="btn-outline text-xs"
                  onClick={() => {
                    if (srtBusy) {
                      srtClientRef.current?.dispose()
                      srtClientRef.current = null
                    }
                    if (preview.isBlob) URL.revokeObjectURL(preview.url)
                    setPreview(null)
                  }}
                >
                  關閉
                </button>
              </div>
            </div>
          </div>
        )}
        {selectedId == null ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-ink-400">
            {loadError && !loadingScripts ? (
              <div role="alert" data-load-error="panel" className="flex max-w-md flex-col items-center gap-3 text-center">
                <span className="text-base font-medium text-ink-100">講稿庫暫時讀不出來</span>
                <span className="text-xs leading-relaxed text-ink-300">{loadError}</span>
                <button className="btn-outline text-xs" onClick={() => window.location.reload()}>
                  重新讀取
                </button>
              </div>
            ) : (
              <span>{loadingScripts ? '載入講稿中…' : '選擇或建立一份講稿'}</span>
            )}
            {!loadingScripts && !loadError && (
              <>
                <div className="flex items-center gap-2">
                  <button className="btn-primary text-xs" onClick={() => void newScript()}>
                    <FilePlus2 size={14} /> 建立第一份講稿
                  </button>
                  {/* 第二條路:先看到成品再說。放這一顆的理由見 loadDemo 的說明。 */}
                  <button
                    data-effect-id="demo-script"
                    className="btn-outline text-xs"
                    onClick={() => void loadDemo()}
                  >
                    <Sparkles size={14} /> 用範例稿試提詞
                  </button>
                </div>
                <span className="max-w-[280px] text-center text-[11px] leading-relaxed text-ink-400">
                  範例稿是一份真的講稿，會存進你的清單，可以直接改成自己的內容。
                </span>
              </>
            )}
          </div>
        ) : (
          <>
            {/* 標題列。視窗最小寬度 960px 時,編輯區只剩 464px,這個列同時要
                裝下標題輸入 + 預估時長 + 刪除 + 儲存 + 開始提詞 + 錄影提詞。
                原本是單行不換行,而且每個子項都是 flex-shrink:1 / min-width:auto:
                flex-1 的輸入框不肯縮到比內容更小,於是所有按鈕被壓成逐字換行的
                直條(「開始提詞」變成 64x96),最後一顆還整顆溢出容器 46px 而點不到。
                flex-wrap 讓窄視窗時整組按鈕落到第二行,shrink-0 讓按鈕維持應有大小。*/}
            <div className="flex flex-wrap items-center gap-2 border-b border-rule px-6 py-3.5">
              <input
                className="min-w-[12rem] flex-1 truncate bg-transparent text-lg font-semibold text-ink-100 outline-none placeholder:text-ink-400"
                placeholder="講稿標題"
                value={draft.title}
                onChange={(e) => {
                  editRevisionRef.current += 1
                  setDraft({ ...draft, title: e.target.value })
                  setDirty(true)
                  // 標題輸入框也要排自動存檔。漏掉它的後果很具體:
                  // 只改標題的使用者(匯入一份稿後改個名字就走)永遠不會
                  // 觸發寫入 —— 自動存檔變成「只在按到內文框時才生效」。
                  autosaveRef.current?.schedule()
                }}
              />
              {/* data-prompt-estimate:這個數字有沒有真的跟著顯示模式、捲動速度與
                  校準語速動,只有真畫面量得到(單元測試只蓋得到純函式)。
                  basis 放 title:它是一句解釋,放在標題列會把版面撐爆,
                  但它必須在**滑得到的地方**——一個沒有依據的數字使用者無法判斷可不可信。 */}
              <span
                data-prompt-estimate="1"
                title={pace.basis}
                className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-ink-400"
              >
                {promptEstimate}
              </span>
              <button className="btn-ghost shrink-0 text-ink-400 hover:bg-bad-100 hover:text-bad-600 focus-visible:text-bad-600" onClick={remove} title="刪除這份講稿（10 秒內可復原）" aria-label="刪除這份講稿">
                <Trash2 size={15} />
              </button>
              <button
                className="btn-outline shrink-0 text-xs"
                title="把這份講稿（含章節標記）存成 Markdown 檔"
                disabled={!draft.content.trim()}
                onClick={() => void exportScript()}
              >
                <FileDown size={14} /> 匯出
              </button>
              <button className="btn-outline shrink-0 text-xs" onClick={save} disabled={!dirty}>
                <Save size={14} /> {dirty ? '儲存' : '已儲存'}
              </button>
              {/* 寫入時間刻意**不**放在按鈕裡面。
                  按鈕的文字就是效果稽核的控制項身分(見 lib/effect-inventory.mjs 的
                  key()),而時間會讓同一顆鈕變成不同的 key——09:05 一個、14:32 一個。
                  那個登記表會開始漏掉新的按鈕身分,於是「按了沒效果」的檢查
                  對**這一頁**失效,而它失效的原因正是我加的這行字。
                  非互動的 <span> 不會被列舉成控制項,所以時間放這裡是安全的。 */}
              {dirty && saveFailure && (
                <span
                  role="status"
                  data-save-failed="1"
                  className="shrink-0 text-[11px] leading-tight text-bad-600"
                  title="自動儲存失敗，程式會自動重試；也可以按「儲存」立刻再試一次。"
                >
                  還沒存進去，內容仍在畫面上，會自動重試
                </span>
              )}
              {!dirty && savedAt != null && (
                <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-ink-400">
                  已寫入 {formatClock(savedAt)}
                </span>
              )}
              <button
                className="btn-primary shrink-0 text-xs"
                onClick={launch}
                disabled={!draft.content.trim()}
                title={draft.content.trim() ? undefined : '先輸入講稿內容再開始提詞'}
              >
                <Play size={14} /> 開始提詞
              </button>
              {recording ? (
                <>
                  <button
                    data-effect-id="rec-pause"
                    className="btn-outline shrink-0 text-xs"
                    onClick={toggleRecPause}
                    title={recPaused ? '續錄' : '暫停（計時凍結）'}
                  >
                    {recPaused ? <Play size={14} /> : <Pause size={14} />}
                  </button>
                  <button data-effect-id="rec-stop" className="btn-danger shrink-0 text-xs tabular-nums" onClick={stopRec}>
                    <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                    {recPaused ? '停止錄影·已暫停' : '停止錄影'} {formatDuration(recSec)}
                  </button>
                </>
              ) : (
                <button
                  className="btn-outline shrink-0 text-xs"
                  title="錄下你的演出；浮層不會被錄進去（可用「分享前模擬測試」驗證）"
                  onClick={() => void startRecLaunch()}
                  disabled={!draft.content.trim()}
                >
                  <Video size={14} /> 錄影提詞
                </button>
              )}
            </div>
            {/*
             * 空稿的說明列。
             *
             * 為什麼需要它(而不是只靠那兩顆按鈕的 title):「開始提詞」與
             * 「錄影提詞」在空稿時是 `disabled`,而 **Chromium 不對 disabled 的
             * 表單控制項派送滑鼠事件** —— 掛在它們身上的 title 永遠不會出現。
             * 於是全新使用者按完「新講稿」看到的是兩顆灰掉的鈕加上一片空白,
             * 而畫面上沒有任何人、任何一句話告訴他為什麼不能按。tooltip 是留給
             * 「能看到」的人的,看不到的話就必須寫在畫面上。
             */}
            {!draft.content.trim() && (
              <div
                data-scripts-empty-hint="1"
                className="flex items-start gap-2 border-b border-rule bg-ink-900 px-6 py-2 text-[11px] leading-relaxed text-ink-400"
              >
                <Info size={13} className="mt-0.5 shrink-0 text-ink-500" />
                <span>
                  還沒有內容 ——「開始提詞」與「錄影提詞」要有一份寫了內容的講稿才能按。
                  在下方輸入，或按左上角的資料夾圖示匯入 Word、PowerPoint、PDF、字幕檔、Markdown 或純文字。
                </span>
              </div>
            )}
            <textarea
              // 這是編輯講稿的主要控制項,沒有無障礙名稱時螢幕閱讀器只會報「文字區塊」。
              // placeholder 會隨內容消失,不能當名稱用(這也是 no-accessible-name
              // 判定 placeholder 不足的原因);title 才有機會在內容非空時仍然可讀。
              //
              // data-effect-id:aria-label 裡帶著講稿標題(使用者自己取的字串),
              // 所以名稱**會隨資料變**。稽核要量的是「編輯器內容有沒有真的寫進
              // IndexedDB」這個控制項的行為,不是「這一份稿叫什麼名字」——
              // 名稱會變的話,每一輪量到的都是不同的控制項,覆蓋率會靜默縮水。
              data-effect-id="script-body"
              aria-label={`講稿內容${draft.title ? `：${draft.title}` : ''}`}
              className="flex-1 resize-none bg-transparent px-6 py-5 text-[15px] leading-[1.75] text-ink-100 outline-none"
              placeholder={'在這裡貼上或輸入講稿…\n\n換行與空行會照樣顯示在提詞浮層；用「# 標題」開一行就是一個章節，播放時可以直接跳章。'}
              value={draft.content}
              onPaste={(e) => {
                // 從網頁 / Word 貼上會夾帶零寬空格、不換行空格、U+2028:清掉再插入。
                // 用 execCommand 插入以保留復原(Ctrl+Z)堆疊;取不到純文字就交給瀏覽器預設。
                const raw = e.clipboardData?.getData('text/plain')
                if (!raw) return
                const cleaned = cleanScriptText(raw)
                if (cleaned === raw.replace(/\r\n?/g, '\n')) return
                e.preventDefault()
                document.execCommand('insertText', false, cleaned)
              }}
              onChange={(e) => {
                editRevisionRef.current += 1
                setDraft({ ...draft, content: e.target.value })
                setDirty(true)
                autosaveRef.current?.schedule()
              }}
            />
            {settings && (
              <div className="flex items-center gap-3 border-t border-rule px-6 py-2.5 text-[11px] text-ink-400">
                <span>
                  浮層將以 {settings.overlay.fontSize}px、
                  {estimateMode === 'scroll' && settings.overlay.timedScrollMin > 0
                    ? `定時 ${settings.overlay.timedScrollMin} 分鐘捲完，`
                    : `每分鐘 ${settings.overlay.paceCpm} 字滾動，`}
                  於
                  <button
                    className="inline-block min-h-[28px] px-1 underline decoration-dotted underline-offset-2 transition-colors hover:text-ink-200"
                    onClick={() => onNavigate?.('settings')}
                  >
                    「設定」頁
                  </button>
                  調整
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
