import { useCallback, useEffect, useRef, useState } from 'react'
import type { JSX, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { Ellipsis } from 'lucide-react'
import { cn } from '../lib/utils'

/**
 * MoreMenu — 工具列的「更多」溢出選單。
 *
 * 為什麼存在:預設 720 寬時,工具列要放 15 顆按鈕,捲動殼只有 507px,
 * 右側的貼鏡/擷取隱形/穿透被切到視窗外(點下去 = 點到視窗外 =「沒反應」)。
 * 主要操作常駐,次要操作收進這裡 —— 不靠滾輪、不靠看不見的捲軸。
 *
 * 契約(e2e/overlay-exit-reachable、overlay-min-size 守住):
 *   - 觸發鈕常駐、在可見區內;開啟後每一項都在視窗內且是命中目標。
 *   - 鍵盤:Enter/Space 開啟並聚焦第一項;方向鍵/Home/End 移動;Esc 關閉並把焦點還給觸發鈕;
 *     Tab 離開選單即關閉。
 *   - 點選單外面、選了一項都會關閉。
 *   - 視覺:無陰影,細框 + 圓角,與面板同一套深色(不用 backdrop-filter,避免形變時重算)。
 */
export interface MoreMenuItem {
  id: string
  /** 可見文字 */
  label: string
  /** 完整說明;與舊工具列按鈕的 title 相同(e2e/稽核以 title 前綴定位) */
  title: string
  icon: ReactNode
  active?: boolean
  effectId?: string
  onSelect: () => void
}

export function MoreMenu({ items }: { items: MoreMenuItem[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const close = useCallback((restoreFocus: boolean): void => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  // 開啟時聚焦第一項
  useEffect(() => {
    if (open) itemRefs.current[0]?.focus()
  }, [open])

  // 點選單外面關閉(pointerdown 用捕獲,不被內部 stopPropagation 吃掉)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  const move = (to: number): void => {
    const n = items.length
    itemRefs.current[((to % n) + n) % n]?.focus()
  }

  const onMenuKey = (e: ReactKeyboardEvent): void => {
    const cur = itemRefs.current.findIndex((b) => b === document.activeElement)
    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        close(true)
        return
      case 'ArrowRight':
        move(cur + 1)
        break
      case 'ArrowLeft':
        move(cur - 1)
        break
      case 'ArrowDown':
        move(cur + 2)
        break
      case 'ArrowUp':
        move(cur - 2)
        break
      case 'Home':
        move(0)
        break
      case 'End':
        move(items.length - 1)
        break
      case 'Tab':
        setOpen(false)
        return
      default:
        return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div ref={rootRef} className="relative shrink-0" data-more-menu="1">
      <button
        ref={triggerRef}
        type="button"
        title="更多（字級、鏡像、貼鏡、擷取隱形、穿透…）"
        aria-haspopup="menu"
        aria-expanded={open}
        data-tooltip-label="更多"
        data-more-trigger="1"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
        className={cn(
          'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors',
          open ? 'bg-white/15 text-white' : 'text-studio-300 hover:bg-white/10 hover:text-white'
        )}
      >
        <Ellipsis size={14} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="更多"
          data-more-popover="1"
          onKeyDown={onMenuKey}
          className="absolute right-0 top-full z-30 mt-1 grid max-h-[max(160px,calc(100vh-44px))] w-[236px] grid-cols-2 gap-0.5 overflow-y-auto rounded-[14px] border border-studio-rule p-1"
          style={{ background: 'rgba(12, 14, 20, 0.97)' }}
        >
          {items.map((it, i) => (
            <button
              key={it.id}
              ref={(el) => {
                itemRefs.current[i] = el
              }}
              type="button"
              role="menuitem"
              title={it.title}
              data-effect-id={it.effectId}
              data-more-item={it.id}
              onClick={() => {
                close(false)
                it.onSelect()
              }}
              className={cn(
                'flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] px-2 text-left text-[11px] transition-colors',
                it.active ? 'bg-white/15 text-white' : 'text-studio-300 hover:bg-white/10 hover:text-white'
              )}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">{it.icon}</span>
              <span className="truncate whitespace-nowrap">{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}