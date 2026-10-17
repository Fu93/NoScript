/**
 * oneTimeHints.ts — 「不要再提醒我」的那些一次性偏好,以及**回頭路**。
 *
 * ── 為什麼需要這個檔(這是這一輪在使用者旅程上找到的一個單向門)──
 *
 * 這個 App 有兩處「提示看過一次就不再出現」,而它們全部存在 localStorage(刻意的:
 * 見 onboarding.ts 對 PROMPTED_KEY 的說明 —— 一次性里程碑不該跟著備份跑到別台
 * 電腦上)。問題出在**它們的切換點都在提示自己身上**:
 *
 *   1. 錄影前的 3-2-1 倒數:「這次之後不再顯示倒數」那顆 checkbox 長在
 *      **倒數浮層裡面**(Scripts.tsx)。勾下去之後浮層不再出現 ——
 *      於是那顆唯一的取消勾選框也不再出現。使用者後悔時回不去。
 *   2. 開始前檢查卡被忽略的項目(`ai-tp.preflight.dismissed`)。那張卡片已經隨
 *      「先檢查 Ollama 與模型再開始」那整套前置檢查一起移除(PreflightCard.tsx
 *      與 lib/preflight.ts 都不在了,全碼沒有任何地方會再寫這個鍵),所以對
 *      新使用者它永遠不會出現。留著它的唯一理由是**舊版本的機器上那個鍵還在**
 *      —— 重設一次就清得掉,而別人的鍵我們不擅自忽略。
 *
 * 兩者都不是 bug 報告等級的壞掉,而是**使用者做了一個當下正確的決定,之後無法
 * 撤回**:他換了新電腦用途、想把倒數打開給同事看、或想清掉舊版本留下的紀錄。
 * 修法不必新增任何設定頁開關(那會讓「一次性提示」變成兩套系統),只要一顆
 * 「重設一次性提示」—— 設定頁的疑難排解區是它自然的家。
 *
 * ── 為什麼刻意**不**包含 `ai-tp.firstrun.prompted` ──
 *
 * 那個旗標記的是「使用者真的把有內容的稿推上過浮層」,是**成就**不是提示。
 * 清掉它會讓總覽頁的 3 分鐘上手從 3/3 退回 0/3,對一個已經用了一個月的人說
 * 「你還沒開始」—— 那不是回復原狀,那是說謊。分辨法很簡單:
 *   提示 = 「我告訴過你不要再顯示這個」  →可重設
 *   成就 = 「我做過這件事」              →不可重設
 */

import { OVERLAY_HINT_OFF_KEY } from './overlayHint'

/**
 * 倒數提示的旗標。Scripts.tsx 讀它決定要不要跑 3-2-1。
 *
 * 搬進來的原因:它先前是 Scripts.tsx 裡的**字面字串**(而且出現在三個地方),
 * 而現在重設功能要動同一個鍵 —— 兩份字串各自漂移的結果是「重設按了但倒數
 * 沒回來」,而且沒有任何錯誤訊息。
 */
export const REC_COUNTDOWN_OFF_KEY = 'rec-countdown-off'

/**
 * 舊版「開始前檢查卡」已忽略的項目(JSON 陣列字串)。
 *
 * 寫它的那一張卡片已經不存在了(見檔頭),所以這是一個**只會被清掉、
 * 不會再被寫入**的鍵 —— 重設功能仍然認得它,是為了讓升級上來的使用者
 * 有辦法把舊紀錄清乾淨。
 */
export const PREFLIGHT_DISMISSED_KEY = 'ai-tp.preflight.dismissed'

/**
 * 「一次性提示的紀錄變了」廣播的事件名。
 *
 * 目前只有一個方向:使用者在設定頁按下「重設一次性提示」之後,任何讀同一份
 * localStorage 的元件(那行「目前有 N 項被你關掉了」的狀態文字,以及倒數浮層
 * 自己的開關)必須當場跟著變 —— 少了這個通知,那顆鈕就在他眼前沒反應,
 * 而那比不做還糟:它讓人以為功能壞了,然後放棄。
 *
 * 名字留在「兩個方向都成立」的形式上:下一個「個別忽略」的 UI 只要有切換點,
 * 它要廣播的就是同一個事件(見檔頭的單向門說明)。
 */
export const ONE_TIME_HINTS_CHANGED_EVENT = 'ai-tp:one-time-hints-changed'

/** 通知畫面上其他讀同一份 localStorage 的元件(見上方說明)。 */
export function notifyOneTimeHintsChanged(): void {
  try {
    window.dispatchEvent(new Event(ONE_TIME_HINTS_CHANGED_EVENT))
  } catch {
    /* 沒有 window(單元測試環境)時不必廣播 */
  }
}

export interface OneTimeHint {
  id: string
  key: string
  /** 給 toast 用的短名詞(「已重設:⋯」後面接的那些) */
  label: string
  /** 這個提示為什麼會被關掉(給使用者認出「我就是關了這個」) */
  where: string
}

export const ONE_TIME_HINTS: readonly OneTimeHint[] = [
  {
    id: 'rec-countdown',
    key: REC_COUNTDOWN_OFF_KEY,
    label: '錄影前的倒數',
    where: '講稿頁的錄影倒數浮層'
  },
  {
    id: 'preflight-dismissed',
    key: PREFLIGHT_DISMISSED_KEY,
    label: '舊版本記錄下來的「開始前檢查」',
    // 不能寫「設定頁的檢查卡」:那一區已經不在設定頁上了(它的標題、位置都是
    // 使用者會去找的地方)。只說「舊版本」—— 這是這個鍵唯一還成立的描述。
    where: '舊版本的 App(那個檢查卡已經沒有了)'
  },
  {
    id: 'overlay-hint',
    key: OVERLAY_HINT_OFF_KEY,
    label: '首次啟動的浮層入口提示',
    where: '主視窗頂部的「浮層是另一個視窗」提示'
  }
]

/**
 * 這個提示現在是不是「被關掉的」。
 *
 * 判斷刻意與**讀取端**逐字一致,而不是「非 null 就算」:
 *   - 倒數:`Scripts.tsx` 讀的是 `=== '1'`,`'0'` 或別的殘值對它等於沒關。
 *   - 檢查卡:只認「JSON 陣列且非空」—— 那是它被移除之前的最後一個語意
 *     (舊版讀的是一個把壞值當成「沒有忽略任何一項」的實作)。
 *     對一個只會被清掉、不會再被寫入的鍵來說,這仍然是正確的判斷:
 *     陣列裡有東西 = 這台機器上真的留著舊紀錄。
 *
 * 為什麼要在乎這個一致:兩處不一致的症狀是一顆**按了看起來沒用**的鈕 ——
 * 上面的狀態行說「有 1 項被你關掉」,按下去卻回「沒有東西需要重設」。
 * 壞掉的值(不是我們寫的格式)一律當作「不是我們的紀錄」:留著它比擅自
 * 清掉別人的鍵好,而兩個函式對它說同一句話。
 */
function isHintOff(h: OneTimeHint, raw: string | null): boolean {
  if (raw === null) return false
  if (h.id === 'rec-countdown' || h.id === 'overlay-hint') return raw === '1'
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0
  } catch {
    return false
  }
}

/** 現在有哪些一次性提示是被關掉的(給按鈕的說明文字用)。 */
export function activeOneTimeHints(): OneTimeHint[] {
  return ONE_TIME_HINTS.filter((h) => {
    try {
      return isHintOff(h, localStorage.getItem(h.key))
    } catch {
      return false // 隱私模式下讀不到 —— 當作沒有,而不是讓整頁壞掉
    }
  })
}

/**
 * 重設:把每一個「有被關掉」的提示清掉,回傳真的被清掉的那些。
 *
 * 回傳值不是裝飾 —— 「目前沒有東西可以重設」與「重設成功」必須給不同的回饋。
 * 一顆按下去永遠說「已重設」的鈕會讓使用者以為他修好了某件事。
 */
export function resetOneTimeHints(): OneTimeHint[] {
  const cleared: OneTimeHint[] = []
  for (const h of ONE_TIME_HINTS) {
    try {
      // 與 activeOneTimeHints 共用同一個判斷:一邊說「有」、另一邊清不到
      // 就是一顆看起來壞掉的鈕(見 isHintOff 的說明)。
      if (!isHintOff(h, localStorage.getItem(h.key))) continue
      localStorage.removeItem(h.key)
      cleared.push(h)
    } catch {
      /* localStorage 不可得:當作清不掉,不列入 cleared(不謊報成功) */
    }
  }
  if (cleared.length > 0) notifyOneTimeHintsChanged()
  return cleared
}

/** 人類看得懂的一行結果字串(呼叫端直接丟進 toast)。 */
export function describeOneTimeHintReset(cleared: OneTimeHint[]): string {
  if (cleared.length === 0) return '目前沒有被關掉的提示 —— 沒有東西需要重設。'
  return `已重設:${cleared.map((h) => h.label).join('、')}。相關提示會在下次出現時重新顯示。`
}
