import type { JSX } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { X } from 'lucide-react'
import {
  SNOOZE_MS,
  TOUR_EVENT,
  TOUR_STEPS,
  nextStepIndex,
  readTourRecord,
  shouldAutoStartTour,
  writeTourRecord
} from '../lib/tour'

/** e2e / 除錯模式預設不自動開始(免得蓋住其他測試要點的鈕);tour 測試用這個鍵強制開 */
export const TOUR_FORCE_KEY = 'ai-tp.tour.force'

type Rect = { top: number; left: number; width: number; height: number }

function findTarget(targets: string[]): Rect | null {
  for (const sel of targets) {
    const el = document.querySelector(sel)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return { top: r.top, left: r.left, width: r.width, height: r.height }
  }
  return null
}

/**
 * 首次啟動 3 步引導。不擋操作:高亮框 pointer-events:none,說明卡固定在右下角,
 * 任何時候都能「跳過」(永久)或「稍後再說」(隔天再出現)。無陰影:用 1px 邊框與
 * 2px 高亮框表達層級。
 */
export function OnboardingTour({ goto }: { goto: (page: 'dashboard' | 'scripts' | 'calibration' | 'settings') => void }): JSX.Element | null {
  const [step, setStep] = useState<number | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)

  const start = useCallback(() => setStep(0), [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      let debug = false
      try {
        const info = await window.api.appInfo()
        debug = !!info.debug || !!info.e2e
      } catch {
        /* 取不到就當一般模式 */
      }
      if (cancelled) return
      let forced = false
      try {
        forced = localStorage.getItem(TOUR_FORCE_KEY) === '1'
      } catch {
        /* ignore */
      }
      if (debug && !forced) return
      if (shouldAutoStartTour(readTourRecord(), Date.now())) setStep(0)
    })()
    window.addEventListener(TOUR_EVENT, start)
    return () => {
      cancelled = true
      window.removeEventListener(TOUR_EVENT, start)
    }
  }, [start])

  const cur = step === null ? null : TOUR_STEPS[step]
  useEffect(() => {
    if (!cur) return
    const tick = (): void => setRect(findTarget(cur.targets))
    tick()
    const t = setInterval(tick, 300)
    window.addEventListener('resize', tick)
    return () => {
      clearInterval(t)
      window.removeEventListener('resize', tick)
    }
  }, [cur])

  if (step === null || !cur) return null

  const next = (): void => {
    const n = nextStepIndex(step)
    if (n === null) {
      writeTourRecord({ state: 'done' })
      setStep(null)
    } else setStep(n)
  }
  const skip = (): void => {
    writeTourRecord({ state: 'skipped' })
    setStep(null)
  }
  const later = (): void => {
    writeTourRecord({ state: 'snoozed', until: Date.now() + SNOOZE_MS })
    setStep(null)
  }
  const act = (): void => {
    if (cur.id === 'overlay') void window.api.overlayToggle()
    else goto(cur.page)
  }

  return (
    <>
      {rect && (
        <div
          data-tour-ring={cur.id}
          aria-hidden="true"
          className="pointer-events-none fixed z-40 rounded-lg border-2 border-ink-100 transition-all duration-200"
          style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }}
        />
      )}
      <div
        data-tour-card={cur.id}
        role="dialog"
        aria-label="新手引導"
        className="fixed bottom-5 right-5 z-50 w-80 rounded-xl border border-rule bg-ink-850 p-4 text-sm text-ink-200"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="font-medium text-ink-100">{cur.title}</div>
          <button data-tour-skip className="text-ink-400 hover:text-ink-100" onClick={skip} title="跳過引導" aria-label="跳過引導">
            <X size={14} />
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-300">{cur.body}</p>
        <div className="mt-3 flex items-center gap-2">
          <button data-tour-act className="btn-outline text-xs" onClick={act}>
            {cur.actionLabel}
          </button>
          <button data-tour-next className="btn-primary text-xs" onClick={next}>
            {nextStepIndex(step) === null ? '完成' : '下一步'}
          </button>
          <span className="flex-1" />
          <button data-tour-later className="btn-ghost text-xs" onClick={later}>
            稍後再說
          </button>
        </div>
        <div className="mt-2 text-right">
          <button data-tour-skip-text className="text-[11px] text-ink-500 underline hover:text-ink-300" onClick={skip}>
            跳過,不再顯示
          </button>
        </div>
      </div>
    </>
  )
}