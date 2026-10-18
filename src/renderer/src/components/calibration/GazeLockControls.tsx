import type { JSX } from 'react'
import { useState } from 'react'
import { lockCurrentOverlayPosition, openLensOverlay } from '../../lib/gazeLock'

/** 三顆按鈕:開啟貼鏡浮層 → 鎖定目前浮層位置 →(已鎖定時)重設。結果文字就在按鈕旁。 */
export function GazeLockControls({ anchored, onChanged }: { anchored: boolean; onChanged: () => void }): JSX.Element {
  const [busy, setBusy] = useState<'open' | 'lock' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const run = (kind: 'open' | 'lock', fn: () => Promise<string>): void => {
    setBusy(kind)
    setMsg(null)
    void fn()
      .then(setMsg)
      .catch(() => setMsg('操作失敗,請再試一次。'))
      .finally(() => { setBusy(null); onChanged() })
  }
  return (
    <div className="space-y-2" data-testid="gaze-lock-controls">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn-outline text-xs"
          disabled={busy !== null}
          data-gaze-open
          onClick={() => run('open', async () => { await openLensOverlay(); return '浮層已開成貼鏡細條:請把它拖到攝影機正下方,再按「鎖定目前浮層位置」。' })}
        >
          {busy === 'open' ? '開啟中…' : '開啟貼鏡浮層'}
        </button>
        <button
          className="btn-primary text-xs"
          disabled={busy !== null}
          data-gaze-lock
          onClick={() => run('lock', async () => ((await lockCurrentOverlayPosition()) ? '已鎖定目前浮層位置 ✓ 之後進貼鏡會自動停靠到這裡。' : '鎖定失敗:浮層視窗不存在,請先按「開啟貼鏡浮層」。'))}
        >
          {busy === 'lock' ? '鎖定中…' : anchored ? '重新鎖定目前浮層位置' : '鎖定目前浮層位置'}
        </button>
        {anchored && (
          <button
            className="btn-ghost text-xs"
            disabled={busy !== null}
            data-gaze-reset
            onClick={() => run('lock', async () => { await window.api.setSettings({ overlay: { gazeAnchor: null } }); return '已重設錨點。' })}
          >
            重設錨點
          </button>
        )}
      </div>
      {msg && <div className="text-[11px] text-ink-300" role="status" data-testid="gaze-lock-msg">{msg}</div>}
    </div>
  )
}
