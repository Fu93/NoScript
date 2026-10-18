import type { JSX } from 'react'
import { useState } from 'react'

export interface SummaryRow { key: string; label: string; value: string; tag: '量測' | '手動' | '預設' | '沿用' | '推導'; note?: string; onRedo?: () => void; redoLabel?: string }

/** 結果摘要:每個參數一行(數值 / 來源 / 信心說明),可回頭重量或手動改。 */
export function SummaryCard({ rows, advanced }: { rows: SummaryRow[]; advanced?: string[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border border-rule" data-testid="cal-summary">
      <ul className="divide-y divide-rule">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3" data-summary-row={r.key}>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-ink-400">{r.label}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                <span className="text-sm font-medium tabular-nums text-ink-100">{r.value}</span>
                <span className="rounded-md border border-rule px-1.5 py-px text-[10px] text-ink-300" data-summary-tag>{r.tag}</span>
              </div>
              {r.note && <div className="mt-0.5 whitespace-normal break-words text-[11px] leading-relaxed text-ink-400">{r.note}</div>}
            </div>
            {r.onRedo && <button className="btn-ghost shrink-0 text-xs" onClick={r.onRedo}>{r.redoLabel ?? '重新量測'}</button>}
          </li>
        ))}
      </ul>
      {advanced && advanced.length > 0 && (
        <div className="border-t border-rule px-4 py-2">
          <button className="btn-ghost -ml-2 text-[11px]" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? '收起進階細節' : '展開進階細節'}</button>
          {open && <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-ink-400">{advanced.map((a) => <li key={a}>{a}</li>)}</ul>}
        </div>
      )}
    </div>
  )
}
