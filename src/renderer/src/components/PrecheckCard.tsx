import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSettings } from '../lib/store'
import { AlertTriangle, Check, CircleSlash, Copy, Loader2, ShieldCheck, X } from 'lucide-react'
import { collectPrecheckInputs } from '../lib/precheck/collect'
import {
  evaluatePrecheck,
  formatPrecheckReport,
  overallOf,
  statusText,
  type CheckResult,
  type CheckStatus,
  type FixId
} from '../lib/precheck/evaluate'
import { toast } from '../lib/toast'
import { describeError } from '../lib/describeError'

const ICON: Record<CheckStatus, JSX.Element> = {
  pass: <Check size={14} />,
  warn: <AlertTriangle size={14} />,
  fail: <X size={14} />,
  skipped: <CircleSlash size={14} />
}
const TONE: Record<CheckStatus, string> = {
  pass: 'bg-ok-100 text-ok-600',
  warn: 'bg-ink-800 text-ink-100',
  fail: 'bg-bad-100 text-bad-600',
  skipped: 'bg-ink-850 text-ink-400'
}

/** 總覽頁的「錄影前自檢」卡:一鍵跑完,逐項狀態 + 一鍵修復/指引,結果可複製成報告。 */
export function PrecheckCard({ onNavigate }: { onNavigate: (p: 'scripts' | 'calibration') => void }): JSX.Element {
  const [results, setResults] = useState<CheckResult[] | null>(null)
  const [running, setRunning] = useState(false)
  const [at, setAt] = useState<Date | null>(null)
  const runId = useRef(0)
  // 浮層實際開關(含熱鍵/系統匣)變了 → 已有結果就重跑,讓「顯示浮層/關閉浮層」鈕跟上現況
  const overlayVisible = useSettings((s) => s.overlayVisible)
  const seenVisible = useRef(overlayVisible)

  const run = useCallback(async (): Promise<void> => {
    const id = ++runId.current
    setRunning(true)
    try {
      const inputs = await collectPrecheckInputs()
      if (id !== runId.current) return
      setResults(evaluatePrecheck(inputs))
      setAt(new Date())
    } catch (e) {
      toast.error(`自檢沒跑完：${(e as Error).message}`)
    } finally {
      if (id === runId.current) setRunning(false)
    }
  }, [])

  useEffect(() => {
    if (seenVisible.current === overlayVisible) return
    seenVisible.current = overlayVisible
    if (results) void run()
  }, [overlayVisible, results, run])

  const fix = async (id: FixId, arg?: number): Promise<void> => {
    // 呼叫端是 `void fix(...)`(按鈕 onClick):不接住的話,任何一個 IPC reject 都會
    // 變成無人看的 unhandledRejection,而「一鍵修復」失敗正是使用者最需要知道的事。
    try {
      await fixInner(id, arg)
    } catch (err) {
      toast.error(`修復動作失敗。${describeError(err)}`)
    }
    await run()
  }

  const fixInner = async (id: FixId, arg?: number): Promise<void> => {
    switch (id) {
      case 'goto-scripts':
        onNavigate('scripts')
        return
      case 'goto-calibration':
        onNavigate('calibration')
        return
      case 'enable-capture-protection':
        await window.api.overlaySetCaptureProtection(true)
        break
      case 'disable-click-through':
        await window.api.overlaySetClickThrough(false)
        break
      case 'hide-overlay':
        await window.api.overlayToggle()
        await new Promise((r) => setTimeout(r, 400))
        break
      case 'show-overlay':
        await window.api.overlayToggle()
        await new Promise((r) => setTimeout(r, 400))
        break
      case 'recenter-overlay':
        await window.api.recenterOverlay()
        await new Promise((r) => setTimeout(r, 300))
        break
      case 'apply-font':
        if (typeof arg === 'number') await window.api.setSettings({ overlay: { fontSize: arg } })
        break
      case 'recheck':
        break
    }
  }

  const copy = async (): Promise<void> => {
    if (!results || !at) return
    let v: string | undefined
    try {
      v = (await window.api.appInfo()).version
    } catch {
      /* 沒版本也能複製 */
    }
    try {
      await navigator.clipboard.writeText(formatPrecheckReport(results, at, v))
      toast.success('自檢報告已複製。')
    } catch {
      toast.error('無法寫入剪貼簿。')
    }
  }

  const overall = results ? overallOf(results) : null
  return (
    <section className="card p-6" data-tour="precheck" data-precheck="1">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-sm font-medium text-ink-200">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-100">
            <ShieldCheck size={14} className="text-ink-950" />
          </span>
          錄影前自檢
        </div>
        <div className="flex items-center gap-2">
          {results && (
            <button data-precheck-copy className="btn-outline text-xs" onClick={() => void copy()}>
              <Copy size={13} /> 複製報告
            </button>
          )}
          <button data-precheck-run className="btn-primary text-xs" disabled={running} onClick={() => void run()}>
            {running ? <Loader2 size={13} className="animate-spin" /> : null}
            {results ? '重新檢查' : '開始自檢'}
          </button>
        </div>
      </div>
      {!results && !running && (
        <p className="mt-3 text-xs leading-relaxed text-ink-400">
          開錄或分享畫面前按一下：一次檢查擷取隱形、麥克風、攝影機、字級、浮層位置、跟讀模型與磁碟空間。每一項都會告訴你怎麼修。
          <span className="mt-1 block text-ink-500">
            檢查會<strong className="text-ink-400">短暫開啟</strong>麥克風與攝影機（只探測可用性，不錄任何東西；macOS 會在這時詢問系統權限）。
          </span>
        </p>
      )}
      {overall && (
        <div data-precheck-overall={overall} className={`mt-4 rounded-lg px-3 py-2 text-xs font-medium ${TONE[overall]}`}>
          {overall === 'pass' ? '全部通過，可以開錄。' : overall === 'warn' ? '有幾項警告 —— 通常不影響，但建議看一下。' : '有項目失敗 —— 建議先處理再錄影。'}
        </div>
      )}
      {results && (
        <ul className="mt-3 divide-y divide-rule">
          {results.map((r) => (
            <li key={r.id} data-precheck-row={r.id} data-status={r.status} className="flex items-start gap-3 py-3">
              <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${TONE[r.status]}`} title={statusText(r.status)}>
                {ICON[r.status]}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm text-ink-100">
                  {r.title} <span className="ml-1 text-[11px] text-ink-500">{statusText(r.status)}</span>
                </div>
                <div className="mt-0.5 text-xs leading-relaxed text-ink-300">{r.detail}</div>
                {r.guidance && <div className="mt-0.5 text-[11px] leading-relaxed text-ink-400">{r.guidance}</div>}
              </div>
              {r.fix && (
                <button data-precheck-fix={r.fix.id} className="btn-outline shrink-0 text-xs" onClick={() => void fix(r.fix!.id, r.fix!.arg)}>
                  {r.fix.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}