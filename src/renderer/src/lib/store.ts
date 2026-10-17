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
    const settings = await window.api.setSettings(patch)
    set({ settings })
  },

  setOverlayVisible: (v) => set({ overlayVisible: v })
}))
