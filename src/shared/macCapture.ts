/**
 * macCapture.ts(shared)— Mac「進階擷取排除(私有 API)」Beta 的狀態型別與 UI 文案。
 *
 * 未實機驗證:本功能所有 Mac 行為都沒有在真的 Mac 上跑過(開發者沒有 Mac)。
 * 文案刻意不宣稱「保證隱形」,即使狀態是 enabled 也只代表「已呼叫私有 API 且回傳成功」,
 * 不代表任何錄製軟體都看不到浮層。
 */

export type MacCaptureState = 'unsupported' | 'off' | 'enabled' | 'unavailable' | 'failed'

export type MacCaptureReason =
  | 'not-darwin'
  | 'mas-build'
  | 'disabled-by-build'
  | 'user-off'
  | 'applied'
  | 'symbol-missing'
  | 'ffi-load-failed'
  | 'no-window-id'
  | 'cg-error'
  | 'exception'

export interface MacCaptureStatus {
  state: MacCaptureState
  reason: MacCaptureReason
  /** 給使用者/回報用的技術細節(符號名、CGError 碼、例外訊息) */
  detail?: string
}

export const MAC_CAPTURE_BETA_LABEL = '進階擷取排除(私有 API)· Beta · 未實機驗證'

export const MAC_CAPTURE_BETA_WARNING =
  'Beta・未實機驗證:使用 macOS 私有(未公開)API,系統更新後可能失效,也不保證所有錄製軟體都擋得住。' +
  '與上方「螢幕擷取隱形」並存,不取代它;錄影或分享前請務必用你的軟體預錄測試。'

export function describeMacCapture(s: MacCaptureStatus): string {
  const d = s.detail ? `(${s.detail})` : ''
  switch (s.state) {
    case 'unsupported':
      if (s.reason === 'mas-build') return '此版本為 Mac App Store 版,不包含也不會呼叫此私有功能。'
      if (s.reason === 'disabled-by-build') return '此建置未包含此 Beta 功能。'
      return '僅 macOS 直接下載版提供。'
    case 'off':
      return '未啟用。'
    case 'enabled':
      return '已呼叫私有 API 並回報成功(Beta、未實機驗證)。不保證所有錄製軟體都看不到浮層,請務必預錄實測。'
    case 'unavailable':
      return s.reason === 'symbol-missing'
        ? `不可用:此 macOS 版本找不到所需的私有符號${d}。已自動停用,不影響其他功能。`
        : `不可用:無法載入呼叫私有 API 所需的元件${d}。已自動停用,不影響其他功能。`
    case 'failed':
      if (s.reason === 'no-window-id') return '失敗:取不到浮層的視窗編號,未套用。'
      if (s.reason === 'cg-error') return `失敗:系統拒絕了此呼叫${d},未套用。`
      return `失敗:呼叫過程發生錯誤${d},未套用。`
  }
}