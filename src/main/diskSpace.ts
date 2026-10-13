/**
 * diskSpace.ts — 「這台電腦還剩多少空間」在 main 這一側的唯一實作。
 *
 * ── 為什麼這條路一定要經過 main ──
 *
 *   renderer **沒有**任何辦法知道磁碟剩多少:Web 平台刻意不給(StorageManager 只
 *   回答「這個 origin 的配額」,不是磁碟剩餘空間)。而語音模型是 75–500MB 的下載,
 *   所以「磁碟滿了」在畫面上唯一表現得出來的方式,是下載**失敗** —— 而我們對
 *   下載失敗說的話是「確認網路或代理」。那是一個自信但錯誤的診斷,而它會把
 *   使用者導去查他的網路(見 shared/errorCodes.ts 的 E_MODEL_DOWNLOAD_FAILED)。
 *
 * ── 為什麼「問不到」與「沒有空間」必須分開 ──
 *
 *   `statfs` 在某些環境會失敗(容器、被鎖住的磁碟、平台差異)。那時正確的答案是
 *   「不知道」—— 呼叫端要回到原本的行為(照常下載),而不是拿 0 去告訴使用者
 *   「你的磁碟滿了」。把「不知道」講成「沒有」會讓一個正常的機器被擋下來,
 *   而那正是這個 repo 記過很多次的形狀:量測層說的與現場發生的不是同一件事。
 *
 * ── 為什麼抽成注入 statfs 的形狀 ──
 *
 *   與 localData.ts 的 WipeIo 同一個理由:真正需要被驗證的是「從 statfs 的回傳值
 *   算不算得出一個可信的數字」(bsize × bavail,而 bavail 才是非特權使用者能用的
 *   區塊數 —— 用 bfree 會高估),而那個計算不該需要真的把磁碟塞滿才會被測到。
 */
import { statfs } from 'node:fs/promises'

/** statfs 的回傳值裡我們真正用到的那幾個欄位(方便測試注入)。 */
export interface StatfsLike {
  /** 檔案系統區塊大小(位元組) */
  bsize: number
  /** 非特權使用者可用的區塊數 —— 不是 bfree(那是全部可用區塊) */
  bavail: number
}

export type StatfsFn = (path: string) => Promise<StatfsLike>

/**
 * 這個路徑所在的磁碟還有多少位元組可用。問不到時回 `null`(**不是 0**)。
 *
 * `bavail` 而不是 `bfree`:保留給 root 的那 5%(ext4 預設)一般使用者拿不到,
 * 用 bfree 算出來的數字會比使用者真的能寫入的多 —— 而下載正是「使用者能不能寫入」
 * 這件事。Windows 上兩者通常相同,但這個函式不該只有在 Linux 上才是對的。
 */
export async function readFreeBytes(path: string, stat: StatfsFn = defaultStatfs): Promise<number | null> {
  try {
    const s = await stat(path)
    const bsize = Number(s?.bsize)
    const bavail = Number(s?.bavail)
    if (!Number.isFinite(bsize) || !Number.isFinite(bavail)) return null
    if (bsize <= 0 || bavail < 0) return null
    const bytes = bsize * bavail
    // 溢位/荒謬值當成「問不到」:一個負數或 NaN 一旦流進畫面,就會變成一則
    // 看起來很具體的假訊息(「剩餘 -1.2 GB」)。
    if (!Number.isSafeInteger(bytes) || bytes < 0) return null
    return bytes
  } catch {
    // 不存在、權限、平台不支援 —— 一律是「問不到」,由呼叫端決定要不要說。
    return null
  }
}

const defaultStatfs: StatfsFn = async (path: string) => {
  const s = await statfs(path)
  return { bsize: Number(s.bsize), bavail: Number(s.bavail) }
}
