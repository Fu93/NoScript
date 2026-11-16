/**
 * recordingErrors.ts — 「錄影提詞」開不起來時給使用者的那一句話（第十一輪）。
 *
 * 走一遍錄影旅程才看到的問題：原本共用 describeError(err, { device: 'camera' })，
 * 而那套文案是**校準頁**寫的 ——「再回本頁按『開啟攝影機偵測』」「下方的『手動填觀看距離』
 * 一樣可以完成校準」。使用者在講稿頁按錄影，被叫去找一個這頁根本沒有的按鈕。
 *
 * 另外兩件事：
 *   - getUserMedia 同時要相機＋麥克風，失敗代碼分不出是哪一個。NotFoundError 時
 *     用 enumerateDevices 的結果講清楚缺的是相機、麥克風還是兩個都缺 ——
 *     只缺麥克風的人不該被叫去檢查相機。
 *   - 每一種都給出路：只想提詞不錄影，用「開始提詞」就好。
 */
import type { PlatformId } from '@shared/platform'

export interface MediaPresence {
  /** enumerateDevices 看得到至少一個 videoinput；null = 查不到（不下結論） */
  camera: boolean | null
  /** enumerateDevices 看得到至少一個 audioinput；null = 查不到 */
  mic: boolean | null
}

const PROMPT_ONLY = '只想提詞、不錄影的話，用「開始提詞」就好。'

function errName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof (err as { name: unknown }).name === 'string') {
    return (err as { name: string }).name
  }
  return ''
}

function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err ?? '')
}

export function describeRecordingStartError(err: unknown, presence: MediaPresence, platform: PlatformId): string {
  const name = errName(err)
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    const where =
      platform === 'darwin'
        ? '到「系統設定 → 隱私權與安全性」的「相機」與「麥克風」允許真詞'
        : '到 Windows「設定 → 隱私權與安全性」的「相機」與「麥克風」，允許桌面應用程式存取'
    return `錄影需要相機與麥克風，但權限被拒絕了。請${where}，再按一次「錄影提詞」。${PROMPT_ONLY}`
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    const missing =
      presence.camera === false && presence.mic === false
        ? '相機和麥克風'
        : presence.camera === false
          ? '相機'
          : presence.mic === false
            ? '麥克風'
            : '相機或麥克風'
    return `找不到可用的${missing}。錄影提詞要同時用到相機與麥克風，請確認裝置已接上、沒有被停用。${PROMPT_ONLY}`
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return `相機或麥克風正被其他程式使用（例如視訊會議、OBS、相機 App）。關掉後再按一次「錄影提詞」。${PROMPT_ONLY}`
  }
  const raw = errMessage(err).trim()
  return `錄影無法啟動${raw ? `：${raw}` : '。'}${raw ? '。' : ''}${PROMPT_ONLY}`
}

/** 查目前看得到的輸入裝置（失敗時回 null，不下結論）。 */
export async function probeMediaPresence(): Promise<MediaPresence> {
  try {
    const list = await navigator.mediaDevices.enumerateDevices()
    return { camera: list.some((d) => d.kind === 'videoinput'), mic: list.some((d) => d.kind === 'audioinput') }
  } catch {
    return { camera: null, mic: null }
  }
}
