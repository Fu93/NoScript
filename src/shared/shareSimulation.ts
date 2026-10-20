/**
 * shareSimulation.ts — 「分享前模擬測試」要拍哪些螢幕、怎麼排。
 *
 * 先前只取 sources[0]:使用者把浮層放在第二螢幕時,測試截的是另一個沒有浮層的螢幕,
 * 於是「通過」的結論與事實無關。現在每個螢幕都拍,浮層所在的那一張排第一。
 * 純函式:不碰 Electron,可單元測試。
 */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export interface SimDisplay {
  id: number
  primary: boolean
  bounds: Rect
}
export interface SimSource {
  /** desktopCapturer 的 display_id;部分平台為空字串 */
  displayId: string
  dataUrl: string
}
export interface ShareShot {
  label: string
  dataUrl: string
  primary: boolean
  /** 浮層所在的螢幕(浮層重疊面積最大的那個) */
  hasOverlay: boolean
}

export const MAX_SHARE_SHOTS = 8

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

export function planShareShots(sources: SimSource[], displays: SimDisplay[], overlayBounds: Rect | null): ShareShot[] {
  let overlayDisplayId: number | null = null
  if (overlayBounds) {
    let best = 0
    for (const d of displays) {
      const a = overlap(overlayBounds, d.bounds)
      if (a > best) {
        best = a
        overlayDisplayId = d.id
      }
    }
  }
  const noIds = sources.every((s) => !s.displayId)
  const shots = sources.map((s, i) => {
    const di = noIds ? i : displays.findIndex((d) => String(d.id) === s.displayId)
    const d = di >= 0 ? displays[di] : undefined
    const hasOverlay = !!d && d.id === overlayDisplayId
    const primary = !!d?.primary
    const name = d ? `螢幕 ${di + 1}` : `螢幕（未對應 ${i + 1}）`
    const tags = [primary ? '主螢幕' : '', hasOverlay ? '浮層所在' : ''].filter(Boolean)
    return { label: tags.length ? `${name}(${tags.join('、')})` : name, dataUrl: s.dataUrl, primary, hasOverlay, order: i }
  })
  shots.sort((a, b) => Number(b.hasOverlay) - Number(a.hasOverlay) || Number(b.primary) - Number(a.primary) || a.order - b.order)
  return shots.slice(0, MAX_SHARE_SHOTS).map(({ order: _o, ...rest }) => rest)
}