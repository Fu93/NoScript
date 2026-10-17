/**
 * modelProgress.ts — 把「多個檔案各自的下載進度」合併成**單一、不倒退**的百分比。
 *
 * 為什麼需要(旅程體驗 2026-10-18 B1/B2):語音模型由 config / tokenizer / encoder / decoder
 * 好幾個檔案組成,transformers.js 對**每個檔案**各自回報 0–100。原本畫面直接顯示事件裡的
 * progress,於是使用者看到的是 0→100→3→61→100→… 反覆倒退的進度,不知道還要等多久。
 *
 * 做法:
 *   - 以位元組(loaded / total)跨檔案加總,而不是各檔百分比平均 —— 小檔不該和 100MB 的檔案等權。
 *   - 輸出取歷史最大值(單調不減):晚出現的檔案讓總量變大時,顯示值停住而不是倒退。
 *   - 上限 99:模型還要初始化(WebGPU/wasm session),真正的 100% 由呼叫端在 load() 完成時給。
 */
import type { WhisperDownloadProgress } from './whisperClient'

export interface ModelProgressTracker {
  /** 餵一個事件,回傳目前合併百分比(整數 0–99);事件沒有可用數字時回 null */
  push(p: WhisperDownloadProgress): number | null
}

export function createModelProgressTracker(): ModelProgressTracker {
  const files = new Map<string, { loaded: number; total: number }>()
  // 已 initiate、但還沒回報過大小的檔案:在它們有大小之前,不能把已完成的小檔當成整體進度
  const unsized = new Set<string>()
  let shown = 0
  let sawNumber = false
  return {
    push(p) {
      const key = p.file ?? '_'
      if (p.status === 'initiate' && !files.has(key)) unsized.add(key)
      if (p.status === 'done' && files.has(key)) {
        const f = files.get(key)!
        f.loaded = f.total
      } else if (typeof p.total === 'number' && p.total > 0 && typeof p.loaded === 'number') {
        files.set(key, { loaded: Math.min(p.loaded, p.total), total: p.total })
        unsized.delete(key)
      } else {
        return sawNumber ? shown : null
      }
      if (unsized.size > 0 && !sawNumber) return null
      sawNumber = true
      let loaded = 0
      let total = 0
      for (const f of files.values()) {
        loaded += f.loaded
        total += f.total
      }
      const pct = total > 0 ? Math.floor((loaded / total) * 100) : 0
      shown = Math.max(shown, Math.min(99, pct))
      return shown
    }
  }
}