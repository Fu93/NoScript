/**
 * edidSize.ts — 由 EDID 取得的螢幕實體尺寸:解析、合理性檢查、與 Electron display 對應(純函式)。
 * 來源:Windows WMI WmiMonitorBasicDisplayParams / 登錄 EDID(不需管理員)。
 * EDID 位元組 66–68 的第一個詳細時序描述子帶 mm 精度的影像尺寸;沒有就用位元組 21/22 的 cm。
 */
export interface MonitorEdid {
  code: string
  widthMm: number
  heightMm: number
}
export interface GdiDisplay {
  x: number
  y: number
  pxW: number
  pxH: number
  primary: boolean
  code: string
}

/** 從 EDID 原始位元組取 mm;無效回 null */
export function sizeMmFromEdid(edid: ArrayLike<number>): { widthMm: number; heightMm: number } | null {
  if (!edid || edid.length < 128) return null
  const header = [0, 255, 255, 255, 255, 255, 255, 0]
  for (let i = 0; i < 8; i++) if (edid[i] !== header[i]) return null
  if (edid[54] !== 0 || edid[55] !== 0) {
    const w = edid[66] | ((edid[68] & 0xf0) << 4)
    const h = edid[67] | ((edid[68] & 0x0f) << 8)
    if (w > 0 && h > 0) return { widthMm: w, heightMm: h }
  }
  const wc = edid[21]
  const hc = edid[22]
  if (wc > 0 && hc > 0) return { widthMm: wc * 10, heightMm: hc * 10 }
  return null
}

/** 合理性:寬 100–1200mm、長寬比與解析度比例差 ≤10%(排除 1×0cm 的虛擬螢幕與錯誤值) */
export function plausibleEdidSize(widthMm: number, heightMm: number, pxW: number, pxH: number): boolean {
  if (![widthMm, heightMm, pxW, pxH].every((n) => Number.isFinite(n) && n > 0)) return false
  if (widthMm < 100 || widthMm > 1200 || heightMm < 60 || heightMm > 800) return false
  const a = widthMm / heightMm
  const b = pxW / pxH
  return Math.abs(a - b) / b <= 0.1
}

/**
 * Electron display → GDI 顯示器(物理解析度 + 主螢幕旗標;無法區分時回 null,不猜)→ 其 EDID。
 */
export function matchDisplaySizeMm(
  display: { pxW: number; pxH: number; primary: boolean },
  gdi: GdiDisplay[],
  edids: MonitorEdid[]
): { widthMm: number; heightMm: number; code: string } | null {
  const cands = gdi.filter((g) => g.pxW === display.pxW && g.pxH === display.pxH)
  const samePrimary = cands.filter((g) => g.primary === display.primary)
  const pick = cands.length === 1 ? cands[0] : samePrimary.length === 1 ? samePrimary[0] : null
  if (!pick) return null
  const e = edids.find((m) => m.code === pick.code)
  if (!e) return null
  if (!plausibleEdidSize(e.widthMm, e.heightMm, pick.pxW, pick.pxH)) return null
  return { widthMm: e.widthMm, heightMm: e.heightMm, code: e.code }
}

/** 實體寬度 mm + 原生像素寬 + 縮放 → CSS dpi */
export function cssDpiFromPhysical(widthMm: number, nativePxW: number, dpr: number): number | null {
  if (![widthMm, nativePxW, dpr].every((n) => Number.isFinite(n) && n > 0)) return null
  return Math.round(((nativePxW / (widthMm / 25.4)) / dpr) * 10) / 10
}
