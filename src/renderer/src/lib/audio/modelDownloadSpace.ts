/**
 * modelDownloadSpace.ts — 下載語音模型之前,先問一句「這台電腦還有空間嗎」。
 *
 * ── 這一支補的是 P0-3 裡最便宜的那一半 ──
 *
 *   首次使用要從 HuggingFace Hub 抓 75–500MB 的模型,而**下載前的磁碟空間檢查
 *   不存在**。所以「磁碟快滿的舊筆電」下載到一半失敗時,使用者看到的是我們對
 *   下載失敗說的那一句 —— 「請確認這台電腦連得上外網 —— 公司網路或代理常會擋住它」。
 *   那是一個自信但**錯誤**的診斷:他的網路沒問題,而照著那句話去查代理設定
 *   不會有任何結果。這一支的目的是讓「磁碟」與「網路」在畫面上分得開。
 *
 * ── 兩件事,都不是「擋路」 ──
 *
 *   1. **下載前**:帶一個提醒就開始下載(`warning`)。**不阻止**。
 *      理由是一個事實:模型可能**早就快取在 Cache Storage 裡**了,那時一行都不會下載,
 *      而阻止他按「開始」就是一個憑空發明的失敗(這個 repo 對「做不到的建議」與
 *      「假診斷」的立場都是不要)。提醒的代價是他看一眼,擋路的代價是他用不了。
 *   2. **下載失敗之後**:如果本機查得到的原因(空間不足)成立,把它放在錯誤訊息**前面**
 *      (`downloadFailureMessage`)。錯誤字串是外部給的,而剩餘空間是這台機器的事實。
 *
 * ── 「問不到」不是「沒有空間」 ──
 *
 *   `window.api.diskSpace()` 回 `ok: false` 代表問不到(main 端的 statfs 失敗、
 *   平台不支援、舊版 preload 沒有這條通道)。那時 `level` 是 `'unknown'`、
 *   `warning` 是 null —— 回到修這條之前的行為,一個字都不多說。
 *   把「不知道」講成「滿了」會擋下正常的機器,而那比少說一句糟得多。
 */
import { describeError } from '../describeError'
import { formatBytes } from '../utils'
import { WHISPER_MODELS, type WhisperModelKey } from './whisperClient'

export type SpaceLevel = 'ok' | 'tight' | 'insufficient' | 'unknown'

export interface SpaceVerdict {
  level: SpaceLevel
  /** 問不到時是 null(不是 0) */
  freeBytes: number | null
  /** 這次下載的估算需求(模型本身的估算大小,未乘係數) */
  needBytes: number
  /** 要顯示給使用者的那一句;不需要說時是 null */
  warning: string | null
}

/**
 * 需求要乘的係數。
 *
 * 為什麼不是 1:同一個模型在不同裝置上抓的是不同檔案(WebGPU = fp32 encoder +
 * q4 decoder,wasm = q8),加上 tokenizer / config 與 Cache Storage 的額外開銷。
 * 而**低估的代價是這整支模組的意義消失**(下載還是會失敗,只是這次我們先說過
 * 「空間夠」)。所以寧可早一點提醒。
 *
 * 為什麼不是 5:係數太大時,一個有 1GB 空間的機器會被叫去清磁碟才能下載 145MB ——
 * 那是另一種錯誤的診斷,只是方向反過來。
 */
export const SPACE_TIGHT_FACTOR = 3
export const SPACE_INSUFFICIENT_FACTOR = 1.5

/**
 * 純函式:剩多少空間、需多少空間 → 該不該說話。
 *
 * 邊界刻意用 `>=` 判定「還行」:門檻本身已經是不確定的估算,再讓它變成
 * 「剛好等於門檻就示警」只會多一次沒有意義的提醒。
 */
export function judgeDownloadSpace(input: {
  freeBytes: number | null
  needBytes: number
  /** 模型的人話名字(訊息裡要說出是哪一個 —— 「145MB」單獨出現時使用者不知道那是什麼) */
  label: string
}): SpaceVerdict {
  const { freeBytes, needBytes, label } = input
  if (freeBytes === null || !Number.isFinite(freeBytes) || freeBytes < 0) {
    return { level: 'unknown', freeBytes: null, needBytes, warning: null }
  }
  const free = formatBytes(freeBytes)
  if (freeBytes >= needBytes * SPACE_TIGHT_FACTOR) {
    return { level: 'ok', freeBytes, needBytes, warning: null }
  }
  /*
   * 訊息刻意**不寫出精確的需求數字**,只寫「還要額外的暫存空間」。
   * 理由:係數是不確定的估算(不同裝置抓不同檔案),而寫出「需要 217MB」
   * 卻讓使用者拿它去減他看到的剩餘空間,就會得到一個假的等式 —— 他會說
   * 「我有 600MB,你說要 500,為什麼說不夠」。說清楚「還有額外的暫存」比
   * 給一個精確但錯的數字更誠實,而數字本身已經在標籤裡(label 帶著 ~145MB)。
   */
  if (freeBytes >= needBytes * SPACE_INSUFFICIENT_FACTOR) {
    return {
      level: 'tight',
      freeBytes,
      needBytes,
      warning: `這台電腦的剩餘空間剩 ${free}。第一次使用要下載 ${label},而下載過程還需要額外的暫存空間 —— 如果失敗,請先清出空間再試一次。`
    }
  }
  return {
    level: 'insufficient',
    freeBytes,
    needBytes,
    warning: `這台電腦的剩餘空間只剩 ${free}。第一次使用要下載 ${label},而下載過程還需要額外的暫存空間 —— 這樣很可能中途失敗。請先清出空間,或到「設定 → 語音辨識」換成 tiny(約 75MB),或改用雲端辨識。`
  }
}

/**
 * 問 main 這台電腦的剩餘空間,並判斷這次下載該不該先提醒。
 *
 * **不拋例外**:問不到(IPC 斷了、舊版 preload、main 回 ok:false)一律變成
 * `level: 'unknown'`。這一支的職責是「說話」,不是「讓下載動起來」——
 * 為了問空間而把一次正常的錄音擋下來,是本末倒置。
 */
/**
 * 等這條 IPC 回來的上限。
 *
 * 為什麼要有上限:`ipcRenderer.invoke` 的 promise 只有在 main 回答時才會落地 ——
 * 而 main 是同步在做事的時候(寫檔、開對話框),它**不會**回答。那時這一支如果
 * 無限等下去,使用者看到的就是「按了開始,面板停在載入中,而一個位元組都沒下載」,
 * 也就是這個 repo 記過最多次的形狀(看起來在工作)。
 *
 * 1.2 秒是「夠快,但不會在磁碟忙的機器上誤判」的量級:它只是一次 statfs,
 * 而這個等待是發生在一個本來就要等幾分鐘的下載之前。超時一律當成「問不到」。
 */
export const DISK_SPACE_TIMEOUT_MS = 1_200

export async function checkModelDownloadSpace(modelKey: WhisperModelKey): Promise<SpaceVerdict> {
  const model = WHISPER_MODELS[modelKey] ?? WHISPER_MODELS.base
  const unknown = (): SpaceVerdict =>
    judgeDownloadSpace({ freeBytes: null, needBytes: model.bytes, label: model.label })
  let freeBytes: number | null = null
  try {
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), DISK_SPACE_TIMEOUT_MS)
    })
    const res = await Promise.race([Promise.resolve(window.api?.diskSpace?.()), timeout])
    if (timer !== null) clearTimeout(timer) // 問得到就不要留一個計時器在後面跑
    if (res && res.ok === true && typeof res.freeBytes === 'number') freeBytes = res.freeBytes
  } catch {
    freeBytes = null // 問不到 ≠ 沒有空間(見檔頭)
  }
  return freeBytes === null ? unknown() : judgeDownloadSpace({ freeBytes, needBytes: model.bytes, label: model.label })
}

/**
 * 下載失敗之後要顯示的那一句。
 *
 * `insufficient` 時把**本機查得到的原因**放前面:錯誤字串來自外部(而且它對
 * 這個情況的說法是錯的),而剩餘空間是我們自己在這台機器上量到的。
 * `tight` 時只把它接在後面 —— 那時網路仍然是更可能的原因,不該搶走診斷。
 */
export function downloadFailureMessage(err: unknown, space: SpaceVerdict): string {
  const base = describeError(err)
  if (!space.warning) return base
  return space.level === 'insufficient' ? `${space.warning} ${base}` : `${base} ${space.warning}`
}
