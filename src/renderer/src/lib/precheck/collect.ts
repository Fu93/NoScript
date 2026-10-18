/** collect.ts — 收集錄影前自檢要用的環境快照(碰 IPC 與瀏覽器 API;判斷在 evaluate.ts)。 */
import type { PrecheckInputs, MediaState } from './evaluate'
import { WHISPER_MODELS, type WhisperModelKey } from '../audio/whisperClient'

export function mediaStateFromError(err: unknown): MediaState {
  const name = (err as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'not-found'
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy'
  return 'unknown'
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

/** transformers.js 把模型檔放在 Cache API;有任何屬於該模型的 .onnx 就算已下載 */
export async function isModelCached(modelId: string): Promise<boolean | null> {
  try {
    if (typeof caches === 'undefined') return null
    const names = await caches.keys()
    for (const n of names) {
      const c = await caches.open(n)
      const keys = await c.keys()
      if (keys.some((r) => r.url.includes(modelId) && r.url.includes('.onnx'))) return true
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
  const cached = settings.stt.engine === 'local' ? await isModelCached(model.id) : null
  return {
    platform: geo.platform,
    captureProtected: settings.overlay.captureProtected,
    macBeta,
    scriptChars: (payload?.content ?? '').replace(/\s/g, '').length,
    mic,
    camera,
    fontSize: settings.overlay.fontSize,
    viewingDistanceCm: settings.personal.profile?.viewingDistanceCm ?? null,
    overlay: { exists: geo.exists, visible: geo.visible, bounds: geo.bounds },
    displays: geo.displays.map((d) => ({ workArea: d.workArea, primary: d.primary })),
    clickThrough: settings.overlay.clickThrough,
    sttEngine: settings.stt.engine === 'local' ? 'local' : 'cloud',
    modelCached: cached,
    modelLabel: model.label.split('（')[0],
    disk
  }
}