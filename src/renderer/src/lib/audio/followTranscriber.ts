/**
 * followTranscriber.ts — 語音跟讀的「一段 PCM → 文字」來源。
 *
 * 為什麼有這個檔(第十一輪實走):設定頁的「語音辨識」可以選「雲端 API」,README 也寫
 * 「語音跟讀……也可以改接自己的 OpenAI 相容雲端服務」—— 但跟讀其實**永遠**走本地
 * Whisper:選了雲端的人照樣要先下載 ~145MB 模型,離線時還會卡在下載。雲端引擎過去只有
 * 個人化校準的語速量測在用。
 *
 * 這裡把兩種來源收成同一個介面,跟讀只管「送一段、拿文字」:
 *   - local:沿用 WhisperClient(需要先載入模型)。
 *   - cloud:每段編成 16 kHz WAV 經主程序上傳(window.api.cloudTranscribe,
 *     與校準同一條已過稽核的路徑:https 限制、不跟隨轉址、金鑰由主程序補)。
 *     雲端請求是並行的,回來的順序不保證 —— 跟讀的對位是「單調前進」,晚到的前一段
 *     會把位置往回拉不了、卻可能讓後一段被判成落後。所以**依序**送出、依序交回。
 */
import { encodeWav } from './wav'
import { createCloudBackoff } from './cloudBackoff'
import type { AppSettings } from '@shared/types'
import type { CloudTranscribeArgs } from '@shared/api'

export interface SegmentTranscriber {
  /** 需不需要先下載/載入本地模型 */
  readonly needsModel: boolean
  transcribe(audio: Float32Array, language: string): Promise<string>
}

type CloudFn = (args: CloudTranscribeArgs) => Promise<{ ok: boolean; text?: string; error?: string; fatal?: boolean }>

/**
 * 雲端設定不完整時的說明(給跟讀狀態條);完整則回 null。
 * 跟校準的 fail-fast 同一條件:Base URL 與模型都要有(金鑰可以存在主程序的安全儲存,
 * renderer 這端看不到,不能拿來判斷)。
 */
export function cloudFollowConfigError(stt: AppSettings['stt']): string | null {
  if (stt.engine !== 'cloud') return null
  if (stt.cloud.baseUrl.trim() && stt.cloud.model.trim()) return null
  return '雲端語音辨識還沒設定好：到「設定 → 語音辨識」填好 Base URL 與模型，或改回本地 Whisper。'
}

export function createCloudTranscriber(stt: AppSettings['stt'], cloud: CloudFn, now: () => number = Date.now): SegmentTranscriber {
  let chain: Promise<unknown> = Promise.resolve()
  const backoff = createCloudBackoff()
  return {
    needsModel: false,
    transcribe(audio, language) {
      const run = async (): Promise<string> => {
        const { baseUrl, apiKey, model } = stt.cloud
        // 退避中：不把使用者的聲音送出去，直接重複上次的失敗原因
        const wait = backoff.blocked(now())
        if (wait !== null) throw new Error(wait)
        const res = await cloud({ baseUrl, apiKey, model, audio: encodeWav(audio, 16000), language })
        if (!res.ok) {
          const msg = res.error || '雲端辨識失敗'
          backoff.failed(now(), msg, res.fatal === true)
          throw new Error(msg)
        }
        backoff.succeeded()
        return res.text ?? ''
      }
      const p = chain.then(run, run)
      chain = p.catch(() => undefined)
      return p
    }
  }
}
