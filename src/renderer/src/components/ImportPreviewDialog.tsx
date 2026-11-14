import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, X } from 'lucide-react'
import { FORMAT_LABEL, type ImportPreview } from '../lib/import'
import { applySplitMode, detectSplitMode, parseChapters, type SplitMode } from '../lib/import/chapters'
import { useEscape } from '../lib/useEscape'
import { useConfirm } from '../lib/confirm'

/** 匯入前預覽:格式、編碼、章節、警告;可選「依空行切章」,按確認才真的寫進編輯器。 */
export function ImportPreviewDialog({
  fileName,
  preview,
  onConfirm,
  onCancel
}: {
  fileName: string
  preview: ImportPreview
  onConfirm: (text: string) => void
  onCancel: () => void
}): JSX.Element {
  const [mode, setMode] = useState<SplitMode>(() => detectSplitMode(preview.text))
  const text = useMemo(() => applySplitMode(preview.text, mode), [preview.text, mode])
  const chapters = useMemo(() => parseChapters(text), [text])
  const hasNativeHeadings = useMemo(() => parseChapters(preview.text).length > 0, [preview.text])
  // Esc = 取消(與 ConfirmDialog 同一待遇):modal 開著卻收不到鍵盤逃生,
  // 鍵盤使用者只能 Tab 到「取消」再按 Enter —— 而背景編輯器還可以亂入。
  // active 有條件:確認對話框(confirm.ts 的 host)會疊在本對話框**之上**,
  // 而 useEscape 的優先序是「註冊時間」(stopImmediatePropagation 擋後註冊者)——
  // 本對話框先掛載、confirm 後開,時間序上會搶走 Esc。這裡讓位給開啟中的
  // 確認對話框(useConfirm 是反應式的:confirm 開 → 本 listener 卸下 → confirm 拿到)。
  const confirmOpen = useConfirm((s) => s.current !== null)
  useEscape(onCancel, !confirmOpen)
  // 開啟時把焦點放進對話框(取消鈕,破壞性操作不讓 Enter 直達「匯入」):
  // 沒有這步的話,Tab 從背景元素起跳,aria-modal 對鍵盤使用者是假的。
  const cancelRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    cancelRef.current?.focus()
    // focus trap(與 ConfirmDialog 同契約):Tab 循環留在 dialog 內
    const trap = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const focusable = dialogRef.current?.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
      if (!focusable || focusable.length === 0) return
      const first = focusable[0] as HTMLElement
      const last = focusable[focusable.length - 1] as HTMLElement
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', trap, true)
    return () => document.removeEventListener('keydown', trap, true)
  }, [])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/70 p-6" data-import-preview="1" data-modal-backdrop="1">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="匯入預覽" className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl border border-rule bg-ink-850 p-5 text-sm text-ink-200">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 font-medium text-ink-100">
            <FileText size={16} className="shrink-0 text-ink-300" />
            <span className="truncate" title={fileName}>匯入預覽 · {fileName}</span>
          </div>
          <button ref={cancelRef} className="-mr-1 flex h-7 w-7 items-center justify-center text-ink-400 hover:text-ink-100" onClick={onCancel} aria-label="取消匯入">
            <X size={15} />
          </button>
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-ink-400">格式</dt>
          <dd data-import-format>{FORMAT_LABEL[preview.format]}</dd>
          {preview.encodingText && (
            <>
              <dt className="text-ink-400">編碼</dt>
              <dd data-import-encoding>{preview.encodingText}</dd>
            </>
          )}
          <dt className="text-ink-400">字數</dt>
          <dd>{text.replace(/\s/g, '').length.toLocaleString()}</dd>
          <dt className="text-ink-400">章節</dt>
          <dd data-import-chapters>{chapters.length > 0 ? `${chapters.length} 章` : '未分章'}</dd>
        </dl>
        {preview.warnings.map((w) => (
          <div key={w} data-import-warning className="mt-2 rounded-lg border border-rule bg-ink-900 px-3 py-2 text-xs text-ink-300">
            {w}
          </div>
        ))}
        {!hasNativeHeadings && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-ink-300">
            <input
              type="checkbox"
              data-import-split
              checked={mode === 'blank-lines'}
              onChange={(e) => setMode(e.target.checked ? 'blank-lines' : 'none')}
            />
            依空行自動切章（每一段成為一章，浮層可跳章）
          </label>
        )}
        {chapters.length > 0 && (
          <ol className="mt-3 max-h-24 list-decimal space-y-0.5 overflow-y-auto pl-5 text-xs text-ink-300">
            {chapters.slice(0, 30).map((c, i) => (
              <li key={i} className="truncate">{c.title}</li>
            ))}
            {chapters.length > 30 && <li className="list-none text-ink-500">…還有 {chapters.length - 30} 章</li>}
          </ol>
        )}
        <pre data-import-text className="mt-3 min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap rounded-lg border border-rule bg-ink-950 p-3 text-xs leading-relaxed text-ink-200">
          {text.slice(0, 1200)}
          {text.length > 1200 ? '\n…（預覽只顯示前 1200 字）' : ''}
        </pre>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-outline text-xs" onClick={onCancel}>取消</button>
          <button data-import-confirm className="btn-primary text-xs" onClick={() => onConfirm(text)}>匯入到編輯器</button>
        </div>
      </div>
    </div>
  )
}