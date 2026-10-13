/**
 * e2eIsolation.ts — e2e / 稽核的資料隔離:**唯一的決策點**。
 *
 * ## 這個模組補的是兩個洞,而它們是同一件事的兩面
 *
 * ### 1. 它的註解說謊(而後果落在使用者身上)
 *
 * src/main/index.ts 原本寫著「整段程式碼都在 AI_TP_E2E=1 裡,打包後的使用者
 * 永遠走不到」,但那個 `if` 只有 `process.env['AI_TP_E2E'] === '1'` ——
 * **沒有 `!app.isPackaged`**。同一份檔案隔壁的三個旗標全部都有這道界線:
 *
 *     src/main/debug.ts:  export const AUDIT = !app.isPackaged && process.env['AI_TP_AUDIT'] === '1'
 *     src/main/debug.ts:  export const E2E   = !app.isPackaged && process.env['AI_TP_E2E'] === '1'
 *     src/main/debug.ts:  E2E_ENV 的註解甚至寫明「這是安全邊界,不是謹慎」
 *
 * 也就是說:**這道邊界在 debug.ts 裡是規定,在 index.ts 裡卻只是註解。**
 * 後果(安裝版、環境裡剛好有那個變數):
 *   - userData 被搬到暫存目錄 → 使用者看到的是「我的講稿全不見了」;
 *   - 他在那個 session 新寫的講稿/會議/設定**寫進一個下次開機不會再被用到的目錄**;
 *   - `logs/main.log` 也一起搬走,所以回報時連日誌都找不到;
 *   - `AI_TP_E2E_USERDATA` 還能把它指到任意路徑。
 *
 * 「註解宣稱的保證不是程式碼的保證」在這個專案已經吃過一次虧,所以這裡不只補
 * 條件,還把它抽成**單元測試進得去的純函式** —— 判斷留在 index.ts 的話,這條
 * 行為永遠只能靠讀註解相信。
 *
 * ### 2. 隔離只做了一半:資料搬走,垃圾留下
 *
 * userData 換了,`app.getPath('temp')` 與 `app.getPath('videos')` 沒有 ——
 * 而錄影子系統用的正是那兩個(videoRecording.ts 的 tempDir() / videosDir())。
 * 兩個具體後果:
 *
 *   a. **機器層級的共用狀態。** 第十二輪:錄影分片寫進 `%TEMP%\
 *      ai-teleprompter-recordings`(所有人共用),探針留下的 10 份殘檔讓
 *      `audit:effects` 在下一次執行時報 2 筆 no-effect-probe —— 一個閘門
 *      被另一個閘門的殘骸弄紅,而它們之間沒有任何資料關係。當時的修法是
 *      「測試自己在 finally 清乾淨」,**沒有動到共用狀態本身**。
 *
 *   b. **沒有人回收。** 每次啟動(e2e 每一條測試、七支稽核、一次
 *      `npx playwright test`)都建一個 `%TEMP%\ai-teleprompter-e2e-<ts>`,
 *      而沒有任何機制刪掉它。實測這台機器:**5971 個目錄、約 75 GB**
 *      (2026-09-28 → 2026-10-07,中位數 8 MB/個)。它只會長大。
 *
 * 修法是把**三個路徑(含 temp 與 videos)一起**收進同一個隔離根:
 * 回收 = 刪一個目錄(見 scripts/lib/reap-e2e-tmp.mjs)。
 *
 * ## 為什麼純函式 + 呼叫端分離
 *
 * index.ts 是進入點(建視窗、註冊 IPC),單元測試進不去;而上面兩條行為都是
 * 「錯了不會有人發現」的那一種。所以決策留在這裡(`app.*` 由呼叫端餵進來),
 * 副作用(建立目錄、`app.setPath`)留在 index.ts。
 */
import { join } from 'path'

/** 預設隔離根的目錄名前綴。**回收器認的就是它**(見 scripts/lib/reap-e2e-tmp.mjs)。 */
export const E2E_ROOT_PREFIX = 'ai-teleprompter-e2e-'

/**
 * 預設隔離根:放在**系統 temp 之下**(而不是 userData 之下 —— 那時候還沒決定)。
 * 名字帶時間戳,所以同一個機器上的多個並行執行不會撞在一起。
 */
export function defaultE2ERoot(systemTemp: string, now: number): string {
  return join(systemTemp, `${E2E_ROOT_PREFIX}${now}`)
}

export interface E2EIsolationInput {
  /** `app.isPackaged`。**這是安全邊界,不是整潔偏好。** */
  isPackaged: boolean
  /** `process.env['AI_TP_E2E']` */
  e2e: string | undefined
  /** `process.env['AI_TP_E2E_USERDATA']`:測試釘住目錄做跨啟動驗證用 */
  pinned: string | undefined
  /** 呼叫端在**任何 setPath 之前**讀到的 `app.getPath('temp')` */
  systemTemp: string
  /** 預設根名要用的時間戳(由呼叫端注入,測試才能固定它) */
  now: number
}

export interface E2EIsolationPaths {
  /** 隔離根。三個路徑都在它下面,所以「回收」就是刪掉這一個目錄。 */
  root: string
  userData: string
  /** 錄影分片的暫存區(tempDir())住在這裡 */
  temp: string
  /** 錄影「保留」的目的地(videosDir())住在這裡 */
  videos: string
  /** 目錄是不是被 AI_TP_E2E_USERDATA 釘住的(測試要跨啟動讀它,不能回收) */
  pinned: boolean
}

/**
 * 決定「這次啟動要不要隔離、隔離在哪」。
 *
 * 回 `null` = 完全不隔離、一個 `app.setPath` 都不做。
 *
 * 兩個回 null 的分支都必須存在,而它們的理由不同:
 *   - `isPackaged`:打包版的使用者跑的**不是測試**,不該被環境變數搬走資料。
 *     這一條是函式存在的主要理由(見檔頭 1)。
 *   - `e2e !== '1'`:日常 `npm run dev` 也走不隔離 —— 開發時看到的必須是真的
 *     userData,否則「設定怎麼沒存到」會變成一個只有 e2e 才有的假問題。
 */
export function resolveE2EIsolation(input: E2EIsolationInput): E2EIsolationPaths | null {
  if (input.isPackaged) return null
  if (input.e2e !== '1') return null

  const pinned = (input.pinned ?? '').trim()
  const root = pinned !== '' ? pinned : defaultE2ERoot(input.systemTemp, input.now)
  return {
    root,
    userData: root,
    // temp/videos 收進同一個根:不這樣做的話,錄影分片會落在**機器共用**的
    // 目錄裡 —— 跨測試、跨閘門互相汙染,而且沒有任何東西會回收(檔頭 2)。
    temp: join(root, 'temp'),
    videos: join(root, 'videos'),
    pinned: pinned !== ''
  }
}
