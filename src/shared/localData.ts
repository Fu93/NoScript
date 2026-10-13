/**
 * localData.ts — 「所有本機資料」到底是哪幾項(跨進程的**單一出處**)。
 *
 * ── 為什麼需要這一份清單,而不是各寫各的 ──
 *
 * 「刪除所有本機資料」這個功能有三個地方必須說同一件事:
 *   1. 設定頁的說明文字(「會被刪掉:講稿、會議紀錄與逐字稿、⋯」)
 *   2. 刪不掉時的訊息(「會議紀錄與逐字稿 刪不掉:EBUSY」)
 *   3. 兩支清除程式(main 的檔案、renderer 的瀏覽器儲存)真的去刪的東西
 *
 * 三處各自寫一份字串的清單,漂移是必然的 —— 而且漂移的方向**永遠是同一種**:
 * 說明文字比程式碼多寫了一項(或程式碼刪的比廣告的多)。前者讓使用者在按下
 * 不可逆的按鈕之前,對「會失去什麼」有一個錯的印象;後者更糟:他以為某個東西
 * 會被留下來,而它被刪掉了。這正是這個專案記過最多次的失敗形狀
 * (紀錄層/說明層說的與現場發生的不是同一件事)。
 *
 * 所以:清單在這裡是**資料**,不是文案。`side` 欄位同時是這份清單與兩支
 * 清除程式之間的對帳依據 —— 兩邊的單元測試各自斷言「我這一側的 id 集合
 * 等於清單上屬於我這一側的集合」。多一項、少一項都會紅。
 *
 * ── 為什麼放在 shared/ 而不是 renderer ──
 * 與錯誤碼同一個理由:它是**跨進程的識別碼**(renderer 產生、main 落盤與刪除)。
 * 放進 renderer 就得靠字串在 IPC 上漂。
 */

/**
 * 會被刪掉的一項本機資料。
 *
 * 命名維度刻意是「使用者的什麼東西」而不是「我們的哪個模組/哪個檔案」:
 * 這份清單唯一的讀者是要決定「要不要按下這顆不可逆的按鈕」的人,
 * 而他不認識 `keys.enc` 或 `practiceRuns`。
 */
export type LocalDataItemId =
  /** 提詞講稿(IndexedDB 的 scripts) */
  | 'scripts'
  /** 會議紀錄與逐字稿(IndexedDB 的 sessions) */
  | 'sessions'
  /** 面試練習紀錄(IndexedDB 的 practiceRuns) */
  | 'practiceRuns'
  /** localStorage:一次性提示、講稿排序等介面偏好 */
  | 'preferences'
  /** Cache Storage:Whisper 模型(145MB 起跳,重裝後第一次錄音會重新下載) */
  | 'modelCache'
  /** userData/settings.json */
  | 'settings'
  /** userData/keys.enc(safeStorage 加密的 API 金鑰) */
  | 'apiKeys'
  /** userData/logs/*.log */
  | 'logs'

/** 這一項住在哪一側。兩支清除程式各自認領自己那一半。 */
export type LocalDataSide = 'main' | 'renderer'

export interface LocalDataItem {
  id: LocalDataItemId
  /**
   * 使用者看得懂的名字。
   *
   * 刻意不含 `settings.json` / `keys.enc` 這種檔名嗎?**含**。因為使用者手上
   * 真的可能已經打開過那個資料夾(設定頁就有一顆「開啟記錄資料夾」),
   * 對照得起來才是可查證的;而「設定檔」這種模糊的說法,在他想自己動手
   * 確認「到底刪乾淨了沒」時幫不上忙。
   */
  label: string
  side: LocalDataSide
  /**
   * 刪掉它之後,使用者會失去什麼感覺(設定頁那句話用;**不**出現在失敗訊息裡)。
   *
   * 為什麼需要:這一項是「不可逆」這個詞的具體內容。少了它,確認框只有
   * 「刪除之後無法復原」這句正確但空泛的話,而使用者最需要知道的是
   * 「我錄過的 40 場會議逐字稿會不見」。
   */
  consequence: string
}

export const LOCAL_DATA_ITEMS: readonly LocalDataItem[] = [
  {
    id: 'scripts',
    label: '提詞講稿',
    side: 'renderer',
    consequence: '你自己寫過的稿全部不見'
  },
  {
    id: 'sessions',
    label: '會議紀錄與逐字稿',
    side: 'renderer',
    consequence: '錄過的每一場會議、逐字稿與 AI 摘要全部不見'
  },
  {
    id: 'practiceRuns',
    label: '面試練習紀錄',
    side: 'renderer',
    consequence: '每一次練習的題目、回答與評分全部不見'
  },
  {
    id: 'preferences',
    label: '介面偏好與「不要再提醒我」的紀錄',
    side: 'renderer',
    consequence: '一次性提示會重新出現(倒數、開始前的檢查卡)'
  },
  {
    id: 'modelCache',
    label: '語音模型快取(Whisper,約 145MB 起)',
    side: 'renderer',
    consequence: '下次錄音要重新下載一次模型'
  },
  {
    id: 'settings',
    label: '設定檔(settings.json)',
    side: 'main',
    consequence: '浮層外觀、校準結果、場景與供應商設定回到預設'
  },
  {
    id: 'apiKeys',
    label: '加密的 API 金鑰(keys.enc)',
    side: 'main',
    consequence: '雲端 API Key 要重新輸入'
  },
  {
    id: 'logs',
    label: '主日誌(logs/)',
    side: 'main',
    consequence: '出問題時要查的記錄檔會清空'
  }
]

/** 這一側要負責刪掉的項目(唯一的對帳依據,見檔頭)。 */
export function localDataIdsFor(side: LocalDataSide): LocalDataItemId[] {
  return LOCAL_DATA_ITEMS.filter((i) => i.side === side).map((i) => i.id)
}

/** 取人話名字。找不到時退回 id —— 寧可顯示一個醜字串,也不要顯示 undefined。 */
export function localDataLabel(id: LocalDataItemId): string {
  return LOCAL_DATA_ITEMS.find((i) => i.id === id)?.label ?? id
}
