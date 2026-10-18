import type { JSX } from 'react'
import { useCallback, useEffect, useState } from 'react'
import type { GazeInfo } from '@shared/types'
import { describeGazeStatus } from '../../lib/gazeStatus'
import { ASSUMED_SCREEN_DPI, loadScreenDpi } from '../../lib/screenDpi'

export interface GazeSummary { text: string; calibrated: boolean }

/** 第 6 步:凝視錨點(貼鏡)。可跳過;狀態文字與設定頁共用 describeGazeStatus。 */
export function GazeAnchorCard({
  viewingDistanceCm,
  onNext,
  onResolved
}: {
  viewingDistanceCm: number
  onNext: () => void
  onResolved: (s: GazeSummary) => void
}): JSX.Element {
  const [gaze, setGaze] = useState<GazeInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(() => { void window.api.overlayGazeInfo().then(setGaze).catch(() => setGaze(null)) }, [])
  useEffect(() => {
    refresh()
    const t = window.setInterval(refresh, 2000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(t); window.removeEventListener('focus', refresh) }
  }, [refresh])
  const dpi = loadScreenDpi(typeof localStorage === 'undefined' ? undefined : localStorage) ?? ASSUMED_SCREEN_DPI
  const g = describeGazeStatus(gaze, viewingDistanceCm, dpi)
  useEffect(() => { onResolved({ text: g.summary, calibrated: g.state === 'calibrated' }) }, [g.summary, g.state, onResolved])
  return (
    <div className="card space-y-4 p-6" data-testid="cal-gaze-card">
      <div className="text-sm font-medium">凝視錨點(貼鏡)</div>
      <div className="min-w-0 whitespace-normal break-words rounded-lg border border-rule bg-ink-850 p-3 text-xs leading-relaxed text-ink-300" data-gaze-state={g.state}>
        <div className="font-medium text-ink-100">{g.summary}</div>
        <div>{g.detail}</div>
      </div>
      <div className="text-xs leading-relaxed text-ink-400">
        做法:按「開始校正」打開浮層 → 把它拖到攝影機正下方 → 切到貼鏡模式 → 按工具列「◎ 鎖定」。這一步可以略過,之後在「設定」隨時補做。
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn-outline text-xs"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const p = await window.api.overlayGetLastPayload()
              await window.api.overlayShow(p)
            } finally { setBusy(false) }
          }}
        >
          {busy ? '開啟中…' : '開始校正'}
        </button>
        <button className="btn-primary" onClick={onNext}>{g.state === 'calibrated' ? '下一步' : '略過,下一步'}</button>
      </div>
    </div>
  )
}
