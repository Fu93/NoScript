/**
 * morphPlan.ts — useMorph 裡「進出藥丸/貼鏡要以哪個尺寸為基準」的純決策(自 useMorph 抽出,行為不變)。
 */
export interface Size {
  w: number
  h: number
}
export interface MaybeSize {
  w: number | null
  h: number | null
}
export interface OverlaySizeSettings {
  width: number
  height: number
  compact: boolean
}

const complete = (s: MaybeSize | null): Size | null => (s && s.w !== null && s.h !== null ? { w: s.w, h: s.h } : null)

/** 進入藥丸前的展開尺寸:定案值 → 貼鏡前尺寸 → 設定值 */
export function pickExpandedForCompact(settled: Size | null, lensPrev: MaybeSize | null, o: OverlaySizeSettings): Size {
  return settled ?? complete(lensPrev) ?? { w: o.width, h: o.height }
}

/** 進入貼鏡前的展開尺寸:定案值 → (藥丸中才採用的)暫存展開尺寸 → 設定值 */
export function pickExpandedForLens(settled: Size | null, expandedStash: Size | null, o: OverlaySizeSettings): Size {
  return settled ?? (o.compact ? expandedStash : null) ?? { w: o.width, h: o.height }
}

/** 退出貼鏡:有完整展開尺寸 → 回展開;否則(進貼鏡前本來就是藥丸)→ 回藥丸 */
export function planExitLens(prev: MaybeSize | null): { kind: 'expanded'; size: Size } | { kind: 'pill' } {
  const size = complete(prev)
  return size ? { kind: 'expanded', size } : { kind: 'pill' }
}