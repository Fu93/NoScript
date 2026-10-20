import type { JSX } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../../lib/utils'

/** 校準步驟條:7 個階段,目前這一步永遠顯示文字;窄視窗只留圓點 + 目前步驟名,不破版。 */
export function StepBar({ labels, current }: { labels: readonly string[]; current: number }): JSX.Element {
  return (
    <nav aria-label="校準進度" className="mb-6" data-testid="cal-stepbar">
      <ol className="flex items-center gap-1.5">
        {labels.map((s, i) => (
          <li key={s} className="flex min-w-0 flex-1 items-center gap-1.5" aria-current={i === current ? 'step' : undefined}>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-medium tabular-nums transition-colors duration-150',
                i < current ? 'bg-ok-100 text-ok-600' : i === current ? 'bg-ink-100 text-ink-950' : 'border border-rule text-ink-400'
              )}
            >
              {i < current ? <Check size={12} /> : i + 1}
            </span>
            <span className={cn('hidden whitespace-nowrap text-[11px] lg:inline', i === current ? 'text-ink-100' : 'text-ink-400')}>{s}</span>
            {i < labels.length - 1 && <span className="h-px min-w-1 flex-1 bg-ink-800" />}
          </li>
        ))}
      </ol>
      <div className="mt-2 text-xs text-ink-300 lg:hidden" data-testid="cal-stepbar-current">
        第 {current + 1} / {labels.length} 步：{labels[current]}
      </div>
    </nav>
  )
}
