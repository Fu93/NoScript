/** collect.ts — 收集錄影前自檢要用的環境快照(碰 IPC 與瀏覽器 API;判斷在 evaluate.ts)。 */
import type { PrecheckInputs, MediaState } from './evaluate'
import { WHISPER_MODELS, type WhisperModelKey } from '../audio/whisperClient'
import { db } from '../db'

export function mediaStateFromError(err: unknown): MediaState {
  const name = (err as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'not-found'
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy'
  return 'unknown'
}

/**
 * 自檢要看的講稿:最近使用的那篇;一篇都沒用過時退回最近編輯的那篇。
 * lastUsedAt 是 optional,Dexie 的 orderBy 不會列出缺這個欄位的列 —— 只查它,
 * 新使用者剛建好稿、還沒開過浮層時,自檢會誤報「還沒有講稿內容」。
 */
export async function latestScriptContent(): Promise<string | null> {
  const latest = (await db.scripts.orderBy('lastUsedAt').last()) ?? (await db.scripts.orderBy('updatedAt').last())
  return latest?.content ?? null
}

/** 開一下立刻放掉(只探測可不可用,不錄任何東西) */
export async function probeMedia(kind: 'audio' | 'video'): Promise<MediaState> {
  try {
    const s = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: true } : { video: true })
    s.getTracks().forEach((t) => t.stop())
    return 'ok'
  } catch (e) {
    return mediaStateFromError(e)
  }
}

/** transformers.js 把模型檔放在 Cache API。Whisper 的 WebGPU 路徑有 encoder(fp32)與
 *  decoder(q4)兩個 .onnx、wasm 路徑兩個 q8 —— **至少兩個** .onnx 才算已下載:
 *  下載中斷(沒有重試/續傳,斷線=從零重下)後常見「encoder 在、decoder 缺」,
 *  只看「有一個」會在殘缺快取上誤報 pass,把網路依賴留到首次跟讀才爆。 */
export async function isModelCached(modelId: string): Promise<boolean | null> {
  try {
    if (typeof caches === 'undefined') return null
    const names = await caches.keys()
    for (const n of names) {
      const c = await caches.open(n)
      const keys = await c.keys()
      const onnx = keys.filter((r) => r.url.includes(modelId) && r.url.includes('.onnx')).length
      if (onnx >= 2) return true
    }
    return false
  } catch {
    return null
  }
}

export async function collectPrecheckInputs(): Promise<PrecheckInputs> {
  const [settings, geo, payload, disk] = await Promise.all([
    window.api.getSettings(),
    window.api.precheckGeometry(),
    window.api.overlayGetLastPayload().catch(() => null),
    window.api.diskSpace().catch(() => null)
  ])
  const [mic, camera] = await Promise.all([probeMedia('audio'), probeMedia('video')])
  // Mac Beta 進階擷取排除的狀態(只有 darwin 才問;查不到就當沒有,不影響其他檢查)
  const macBeta = geo.platform === 'darwin' ? await window.api.macCaptureStatus().catch(() => null) : null
  const key = (settings.stt.localModel in WHISPER_MODELS ? settings.stt.localModel : 'base') as WhisperModelKey
  const model = WHISPER_MODELS[key]
  // 跟讀一律載本機模型(見 evaluate 的 model 檢查),快取檢查不看 engine 設定
  const cached = await isModelCached(model.id)
  const cloudConfigured = Boolean(settings.stt.cloud?.baseUrl?.trim() && settings.stt.cloud?.model?.trim())
  // 講稿內容的**權威來源**是最近使用的講稿(db),不是浮層最後收到的 payload:
  // 自檢卡在總覽頁,正是「還沒開過浮層」的階段 —— payload 初始為空,會把「講稿頁
  // 已有完整稿」誤報成「還沒有講稿內容」;反向也成立(昨天開過舊稿、今天改小了,
  // 會用舊 payload 誤報 pass)。浮層 payload 只在沒有任何講稿時作為後備。
  let latestContent: string | null = null
  try {
    // lastUsedAt 是 optional:從沒開過浮層的稿不在這個索引裡。新使用者剛建好稿、
    // 還沒用過時,退回最近編輯的那篇,而不是誤報「還沒有講稿內容」。
    latestContent = await latestScriptContent()
  } catch {
    /* DB 不可用時退回 payload 來源(下方),兩個都是 null 就如實報「沒有內容」 */
  }
  const scriptSource = latestContent ?? payload?.content ?? ''
  return {
    platform: geo.platform,
    captureProtected: settings.overlay.captureProtected,
    macBeta,
    scriptChars: scriptSource.replace(/\s/g, '').length,
    mic,
    camera,
    fontSize: settings.overlay.fontSize,
    viewingDistanceCm: settings.personal.profile?.viewingDistanceCm ?? null,
    overlay: { exists: geo.exists, visible: geo.visible, bounds: geo.bounds },
    displays: geo.displays.map((d) => ({ workArea: d.workArea, primary: d.primary })),
    clickThrough: settings.overlay.clickThrough,
    sttEngine: settings.stt.engine === 'local' ? 'local' : 'cloud',
    cloudConfigured,
    modelCached: cached,
    modelLabel: model.label.split('（')[0],
    disk
  }
}