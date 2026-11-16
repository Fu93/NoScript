import { create } from 'zustand'
import type { AppSettings } from '@shared/types'

interface SettingsState {
  settings: AppSettings | null
  loaded: boolean
  load: () => Promise<void>
  update: (patch: Record<string, unknown>) => Promise<void>
  overlayVisible: boolean
  setOverlayVisible: (v: boolean) => void
}

// 同一個 renderer 生命週期只綁一次 main 廣播。
let broadcastBound = false
// App 與 SidebarHotkeyHint 的掛載 effect 都會呼叫 load();併發時共用同一次 IPC。
let loadPromise: Promise<void> | null = null
// 初始 IPC 讀取較慢時,不得用舊快照蓋過期間收到的 main 廣播。
let settingsBroadcastVersion = 0
let visibilityBroadcastVersion = 0
/**
 * 尚未收到回覆的 setSettings 數量。
 *
 * 為什麼(2026-10-19 pill-scale 偶發失敗的根因,產品 bug):滑桿是受控元件,value 來自
 * store.settings,而 update() 舊版要等 IPC 回來才 set。等待期間 React 會把 <input> 拉回舊值,
 * 下一次按鍵(或按住方向鍵的自動重複、快速拖曳)便從舊值算起 —— **步進被吃掉**。
 * 完整 e2e 負載下 IPC 變慢,10 次 ArrowLeft 只走了 9 格(1.3 → 0.85,不是 0.8)。
 * 修正:先把 patch 樂觀合併進本地狀態;有更新在途時忽略廣播(它們是途中的舊快照),
 * 全部寫入結束後重新讀取 main 的權威值(含 main 端夾限/其他來源的變更)。
 * IPC 回覆可能亂序;最後抵達的回覆不一定包含最後送出的修改。
 */
let pendingUpdates = 0

type Plain = Record<string, unknown>
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v)
/** 與 main 端 setSettings 相同的語意:純物件遞迴合併,其餘(含陣列)整個取代 */
export function mergeSettingsPatch<T>(base: T, patch: Plain): T {
  if (!isPlain(base)) return base
  const out: Plain = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isPlain(v) && isPlain(out[k]) ? mergeSettingsPatch(out[k], v) : v
  }
  return out as T
}

export const useSettings = create<SettingsState>((set) => ({
  settings: null,
  loaded: false,
  overlayVisible: false,

  load: async () => {
    if (loadPromise) return loadPromise

    // 先訂閱再讀快照:避免查詢期間發生的更新落在「尚未訂閱」的縫隙。
    if (!broadcastBound) {
      window.api.onSettingsChanged((settings) => {
        settingsBroadcastVersion += 1
        if (pendingUpdates > 0) return // 在途更新的中間快照;最後的回覆會帶來權威值
        set({ settings })
      })
      window.api.onOverlayVisibility((visible) => {
        visibilityBroadcastVersion += 1
        set({ overlayVisible: visible })
      })
      broadcastBound = true
    }

    const settingsVersion = settingsBroadcastVersion
    const visibilityVersion = visibilityBroadcastVersion
    const request = (async () => {
      const [settings, overlayVisible] = await Promise.all([
        window.api.getSettings(),
        window.api.overlayIsVisible()
      ])
      set((state) => ({
        // IPC 快照可能在廣播後才回來;只採用未被更新事件取代的欄位。
        settings: settingsBroadcastVersion === settingsVersion ? settings : state.settings,
        overlayVisible: visibilityBroadcastVersion === visibilityVersion ? overlayVisible : state.overlayVisible,
        loaded: true
      }))
    })()
    loadPromise = request
    try {
      await request
    } finally {
      if (loadPromise === request) loadPromise = null
    }
  },

  update: async (patch) => {
    pendingUpdates += 1
    set((state) => (state.settings ? { settings: mergeSettingsPatch(state.settings, patch) } : {}))
    try {
      await window.api.setSettings(patch)
    } finally {
      pendingUpdates -= 1
      if (pendingUpdates === 0) {
        // 最後抵達的 setSettings 回覆可能是較早的請求。等全部結束後讀一次
        // main 狀態;讀取期間若又有更新或廣播,舊快照不能蓋回畫面。
        const version = settingsBroadcastVersion
        const settings = await window.api.getSettings().catch(() => null)
        if (settings && pendingUpdates === 0 && settingsBroadcastVersion === version) {
          set({ settings })
        }
      }
    }
  },

  setOverlayVisible: (v) => set({ overlayVisible: v })
}))
