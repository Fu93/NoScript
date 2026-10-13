import type { EventName } from '@shared/observability'

/**
 * captureNotice.ts — 「擷取被中斷了」要對使用者說的那一句話(純函式)。
 *
 * ── 這一支補的是哪一個洞 ──
 *   這個 App 的擷取來源有四種中斷方式,而**四種都不會說任何話**:
 *     1. 麥克風被系統靜音 / 裝置被拔掉(Windows 換耳機、藍牙斷線、OS 靜音)
 *     2. 使用者按了 Chromium 的「停止分享」,或分享的視窗被關掉
 *     3. 筆電闔蓋 / 睡眠再回來(OS 常常讓既有的擷取軌失效)
 *     4. **裝置清單變了**:正在用的麥克風從這台電腦上消失,而軌還活著、也沒被靜音
 *        (`device-removed`,2026-10-08 補上)。前三種都有事件可以聽(`mute` / `muted` /
 *        `ended` / 主進程的 `powerMonitor`),而第四種**沒有**:它唯一的訊號是
 *        `navigator.mediaDevices` 的 `devicechange`,而那條監聽在全專案是零命中。
 *   它們的共同形狀是這個 repo 記載過最多次的失敗模式:**看起來在工作** ——
 *   指示燈亮著、畫面寫著「錄音中」、UI 完全正常,而一個字都不會再進來。
 *   使用者要到會議結束、看到空白的逐字稿才會發現。
 *
 * ── 為什麼是純函式 ──
 *   與 `shared/appUrl.ts`、`main/permissions.ts` 的 `decidePermission` 同一個
 *   理由:真正需要被驗證的是「哪一種中斷要說什麼話」,而不是 DOM 事件怎麼綁。
 *   把訊息抽出來之後,每一種 (事件 × 擷取種類 × 成因) 的組合都可以被窮舉,
 *   不需要真的拔一條耳機。接線在 `captureHealth.ts`。
 *
 * ── 訊息的三個規矩 ──
 *   1. **說出下一步**,不是只報告狀態。「麥克風中斷了」讓使用者只能發呆;
 *      「請按停止再按開始」是他真的做得到的動作。
 *   2. **不含裝置名稱**。`track.label` 是硬體名(有時是使用者自己取的名字),
 *      它對使用者沒有幫助(他自己知道剛才拔了什麼),卻會進診斷報告。
 *      報告只需要知道「音訊/視訊」與「哪一種中斷」。
 *   3. **不誇大**。「系統剛睡醒」的那一則用「若…請」的條件句:那一刻我們
 *      無法確定軌有沒有壞,而把不確定講成故障,會讓人下次不再相信這些提示。
 */

/** 被中斷的擷取種類。刻意不含裝置名(見檔頭規矩 2)。 */
export type CaptureKind = 'audio' | 'video'

/**
 * 中斷的成因。這四個字串會進診斷報告的 fields,所以要穩定、可 grep。
 *
 * `device-removed` 與 `device-mute` 的分野是**有沒有收到事件的機會**:
 *   裝置被靜音/拔掉時,Chromium 通常會把軌 `mute` 或 `ended` 掉(那是前兩個成因);
 *   但還有一種情況是軌**活著、沒被靜音,而它對應的裝置已經不在這台電腦上了**
 *   (藍牙耳麥斷線後 Windows 把端點收掉、部分 USB 音效裝置被停用)——
 *   那時沒有任何事件,只有裝置清單少了一項(見 isTrackDeviceGone)。
 */
export type CaptureInterruptionCause = 'device-mute' | 'source-ended' | 'system-resume' | 'device-removed'

export type CaptureEvent = 'interrupted' | 'recovered' | 'resume-unverified'

export interface CaptureNotice {
  toastKind: 'error' | 'success' | 'info'
  message: string
  /**
   * 要不要記一筆結構化事件。
   *
   * `resume-unverified` 刻意**不記**:它不是失敗,只是「有可能」——
   * 把一個條件句寫進錯誤統計,會讓「這個功能壞了幾次」變成猜謎。
   */
  log: boolean
  /** 進診斷報告的結構化欄位(已遮蔽規則不影響它們:它們是列舉值) */
  fields: Record<string, string>
}

const STOP_RESTART = '請按「停止」再按「開始」重新連線。'

function audioMessage(cause: CaptureInterruptionCause): string {
  switch (cause) {
    case 'device-mute':
      return `麥克風沒有聲音了(裝置被系統靜音、拔除,或睡醒後失效)。逐字稿不會再增加,${STOP_RESTART}`
    case 'source-ended':
      return `麥克風已經中斷(裝置被移除或關閉)。逐字稿不會再增加,${STOP_RESTART}`
    case 'system-resume':
      return `系統剛從睡眠回來,麥克風已經沒有聲音。逐字稿不會再增加,${STOP_RESTART}`
    case 'device-removed':
      return `你正在用的麥克風已經從這台電腦上消失(藍牙斷線、USB 被拔掉,或裝置被關閉)。逐字稿不會再增加,${STOP_RESTART}`
  }
}

function videoMessage(cause: CaptureInterruptionCause): string {
  switch (cause) {
    case 'device-mute':
      return '畫面來源被系統靜音或中斷了。這一段錄影可能不完整 —— 請按「停止」再重新開始錄影。'
    case 'source-ended':
      return '畫面分享已經結束(你按了「停止分享」,或分享的視窗被關掉)。這一段錄影可能不完整 —— 請按「停止」再重新開始錄影。'
    case 'system-resume':
      return '系統剛從睡眠回來,畫面來源已經中斷。這一段錄影可能不完整 —— 請按「停止」再重新開始錄影。'
    case 'device-removed':
      // 接線目前**不會**對視訊發出這個成因,但這一分支仍然要寫:型別上它是可能的,
      // 而一個空分支就是一句會變成 `undefined` 的訊息。
      return '攝影機已經從這台電腦上移除。這一段錄影可能不完整 —— 請按「停止」再重新開始錄影。'
  }
}

/**
 * 一條正在被觀察的軌,關於它的事實。
 *
 * 刻意只帶判斷需要的欄位(而且**不含裝置名** —— `label` 是硬體名,使用者自己取的
 * 名字有時就在裡面,而它對使用者沒有幫助卻會進診斷報告,見檔頭規矩 2)。
 */
export interface CapturingTrack {
  kind: CaptureKind
  /** `track.getSettings().deviceId`;空字串 = 這條軌沒有對應的裝置(螢幕擷取就是這樣) */
  deviceId: string
  readyState: 'live' | 'ended'
  muted: boolean
}

/**
 * 裝置清單變動之後,這條軌還指得到它的裝置嗎?—— 純函式,真值表在單元測試裡。
 *
 * ── 為什麼需要它(而不是只聽 `mute` / `ended`) ──
 *   藍牙耳麥斷線、USB 音效裝置被停用之後,Windows 會把端點收掉,而 Chromium
 *   **不一定**會把既有的軌結束或靜音。那一刻畫面寫著「錄音中」、指示燈亮著、
 *   而一個字都不會再進來 —— 這個 repo 記過最多次的失敗形狀。
 *   唯一留下來的線索就是裝置清單少了那一項。
 *
 * ── 四條刻意保守的規則(寧可不說,也不要說錯) ──
 *   1. `deviceId` 是空的 → 不判斷。螢幕擷取的軌就是這樣(它沒有裝置 id),
 *      而螢幕分享「停止」已經由 `ended` 那條路顧到了。
 *   2. 可用清單是空的 → 不判斷。`enumerateDevices()` 在權限不足或失敗時會回空,
 *      那時「找不到這個 id」不代表裝置不見了,只代表**我們看不到**。
 *   3. 軌已經 `ended` 或 `muted` → 不判斷。那兩條路各自會示警,而重複示警會讓
 *      使用者以為同一個問題發生了很多次(遑論那是一張攔住畫面的卡片)。
 *   4. 只有**音訊**參與判斷。視訊有兩種來源(`getUserMedia` 的攝影機與
 *      `getDisplayMedia` 的螢幕),兩者的 `deviceId` 語意不同,而螢幕的那一種
 *      一旦被誤判,使用者會在錄影中途收到「攝影機被移除」這種錯的話。
 *      拔掉 USB 攝影機在 Chromium 上會把軌 `ended` 掉 —— 那條路本來就守著。
 */
export function isTrackDeviceGone(
  track: CapturingTrack,
  availableInputIds: readonly string[]
): boolean {
  if (track.kind !== 'audio') return false
  if (!track.deviceId) return false
  if (track.readyState !== 'live' || track.muted) return false
  if (availableInputIds.length === 0) return false
  return !availableInputIds.includes(track.deviceId)
}

/**
 * 一個擷取事件要對使用者說什麼、要不要記事件。
 *
 * @param event  interrupted = 已經壞了;recovered = 自己好了;resume-unverified = 剛睡醒但看起來沒事
 * @param capture 被影響的擷取種類
 * @param cause  interrupted 時必填。缺了會落到「裝置被靜音」這個最常見的成因 ——
 *   寧可給一個具體但可能不完全精準的下一步,也不要給一句沒有下一步的通用話
 *   (這個專案反對「自信但錯誤的診斷」,但更反對「沒有診斷」)。
 */
export function captureNotice(
  event: CaptureEvent,
  capture: CaptureKind,
  cause?: CaptureInterruptionCause
): CaptureNotice {
  if (event === 'recovered') {
    return {
      toastKind: 'success',
      message: capture === 'audio' ? '麥克風恢復正常了,可以繼續講。' : '畫面來源恢復正常了。',
      log: true,
      fields: { capture, cause: 'recovered' }
    }
  }

  if (event === 'resume-unverified') {
    return {
      toastKind: 'info',
      message: `系統剛從睡眠回來。若逐字稿沒有再增加,${STOP_RESTART}`,
      log: false,
      fields: { capture, cause: 'system-resume' }
    }
  }

  const c: CaptureInterruptionCause = cause ?? 'device-mute'
  return {
    toastKind: 'error',
    message: capture === 'audio' ? audioMessage(c) : videoMessage(c),
    log: true,
    fields: { capture, cause: c }
  }
}

/** interrupted 對應的事件名;recovered 對應另一個。供接線處與測試共用一份對照。 */
export const CAPTURE_EVENT_NAME: Record<Exclude<CaptureEvent, 'resume-unverified'>, EventName> = {
  interrupted: 'capture_interrupted',
  recovered: 'capture_recovered'
}
