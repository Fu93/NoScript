/**
 * testDisplay.ts — 測試用:把主視窗與浮層的**初始位置**放到指定螢幕(2026-10-20)。
 *
 * 為什麼:在使用者的 Windows 真機上跑整套 e2e 時,上百次開窗會一直佔用主螢幕,
 * 使用者無法同時工作。設 `AI_TP_E2E_DISPLAY=external`(第一個非主螢幕)
 * 或 `AI_TP_E2E_DISPLAY=x,y`(包含該點的螢幕)即可把測試視窗開到別的螢幕。
 *
 * 誰會讀這個變數:windows.ts 的 e2eTestDisplay()。它**刻意不以 E2E / isPackaged 為閘門**
 * —— settings-persistence 不設 AI_TP_E2E,安裝版／Portable 的冒煙與量測跑的是打包版,
 * 它們的視窗都必須一開始就在外接螢幕上。安全邊界是「沒設這個變數就恆為 null」:
 * 一般使用者不會有它,啟動行為完全不變。只影響「沒有存過位置」時的初始座標 —— 測試
 * 自己移動視窗、「置頂置中」回主螢幕(overlay-recenter 驗的正是這件事)等行為照常。
 */
export interface DisplayLike {
  id: number
  workArea: { x: number; y: number; width: number; height: number }
}

/** 純函式:依變數值挑螢幕;沒有符合的(例如只有一台螢幕)回 null = 不介入 */
export function pickTestDisplay<D extends DisplayLike>(value: string | undefined, displays: D[], primaryId: number): D | null {
  if (!value) return null
  if (value === 'external') return displays.find((d) => d.id !== primaryId) ?? null
  const m = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(value)
  if (!m) return null
  const x = Number(m[1])
  const y = Number(m[2])
  return displays.find((d) => x >= d.workArea.x && x < d.workArea.x + d.workArea.width && y >= d.workArea.y && y < d.workArea.y + d.workArea.height) ?? null
}

/** 在螢幕工作區內放一個 w×h 的視窗:水平置中,top = 'center' 垂直置中,數字 = 距上緣 px */
export function placeOnDisplay(d: DisplayLike, w: number, h: number, top: 'center' | number): { x: number; y: number; width: number; height: number } {
  const wa = d.workArea
  const width = Math.min(w, wa.width)
  const height = Math.min(h, wa.height)
  const x = wa.x + Math.round((wa.width - width) / 2)
  const y = top === 'center' ? wa.y + Math.round((wa.height - height) / 2) : wa.y + top
  return { x, y, width, height }
}
