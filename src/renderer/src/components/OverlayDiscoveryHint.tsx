import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { Eye, X } from 'lucide-react'
import { db } from '../lib/db'
import { displayAccelerator } from '@shared/platform'
import { rendererPlatform } from '../lib/rendererPlatform'
import { useSettings } from '../lib/store'
import { OVERLAY_HINT_OFF_KEY, shouldShowOverlayHint } from '../lib/overlayHint'

function readOff(): boolean {
  try {
    return localStorage.getItem(OVERLAY_HINT_OFF_KEY) === '1'
  } catch {
    return false
  }
}

/** 主視窗頂部的一次性提示:浮層是另一個視窗,熱鍵是什麼,一顆鈕直接叫出來。 */
export function OverlayDiscoveryHint(): JSX.Element | null {
  // 欄位選擇器(理由見 Dashboard 同款改動)
  const settings = useSettings((s) => s.settings)
  const overlayVisible = useSettings((s) => s.overlayVisible)
  const [dismissed, setDismissed] = useState(readOff)
  const [everPrompted, setEverPrompted] = useState<boolean | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        setEverPrompted((await db.scripts.filter((s) => !!s.lastUsedAt).count()) > 0)
      } catch {
        setEverPrompted(false)
      }
    })()
  }, [overlayVisible])

  if (everPrompted === null) return null
  if (!shouldShowOverlayHint({ dismissed, overlayVisible, everPrompted })) return null
  const key = displayAccelerator(settings?.hotkeys.toggleOverlay ?? 'Control+Alt+T', rendererPlatform())

  const dismiss = (): void => {
    try {
      localStorage.setItem(OVERLAY_HINT_OFF_KEY, '1')
    } catch {
      /* 隱私模式:只在本次關閉 */
    }
    setDismissed(true)
  }

  return (
    <div
      data-overlay-hint="1"
      role="status"
      className="flex items-center gap-3 border-b border-rule bg-ink-850 px-5 py-2 text-xs text-ink-200"
    >
      <Eye size={14} className="shrink-0 text-ink-300" />
      <span className="min-w-0 flex-1">
        提詞<b>浮層</b>是另一個浮在螢幕上的小視窗。按 <kbd className="rounded bg-ink-800 px-1.5 py-0.5">{key}</kbd> 顯示 / 隱藏，
        {'或到「提詞講稿」按「開始提詞」。'}
      </span>
      <button className="btn-primary shrink-0 text-xs" onClick={() => void window.api.overlayToggle()}>
        <Eye size={13} /> {overlayVisible ? '關閉浮層' : '顯示浮層'}
      </button>
      <button className="btn-outline shrink-0 text-xs" onClick={dismiss}>
        <X size={13} /> 不再顯示
      </button>
    </div>
  )
}