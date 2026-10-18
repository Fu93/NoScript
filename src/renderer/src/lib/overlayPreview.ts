/**
 * overlayPreview.ts — 設定頁調字級/不透明度時的「即時預覽」最小版(B4)。
 *
 * 浮層在顯示時本來就會即時套用設定;問題是設定頁調整時它多半是隱藏的,
 * 使用者看不到自己在調什麼。最小版:隱藏時短暫顯示,停手 holdMs 後自動隱藏。
 *
 * 限制(已知,不是 bug):
 *   - 預覽用的是浮層「目前載入的那份稿」;從沒載入過稿時顯示的是「尚未載入講稿」的空狀態,
 *     看得到位置/不透明度,看不到字級。
 *   - 預覽會顯示浮層視窗(不搶焦點,與熱鍵顯示同一條路);不是設定頁內嵌的縮圖。
 *   - 原本就顯示著的浮層一律不動 —— 絕不替使用者關掉他自己開的浮層。
 */
export interface OverlayPreviewDeps {
  isVisible: () => Promise<boolean>
  show: () => Promise<void>
  hide: () => Promise<void>
  holdMs?: number
}

export interface OverlayPreview {
  ping: () => Promise<void>
  dispose: () => Promise<void>
}

export function createOverlayPreview(deps: OverlayPreviewDeps): OverlayPreview {
  const holdMs = deps.holdMs ?? 2500
  let timer: ReturnType<typeof setTimeout> | null = null
  /** 目前的浮層是不是「我們」為了預覽而顯示的 */
  let shownByUs = false
  let busy: Promise<void> | null = null

  const clear = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const release = async (): Promise<void> => {
    clear()
    if (!shownByUs) return
    shownByUs = false
    await deps.hide()
  }

  return {
    async ping() {
      // 連續 ping(拖滑桿)串行處理,避免 isVisible 競態造成重複 show
      const run = async (): Promise<void> => {
        if (!shownByUs) {
          if (await deps.isVisible()) return // 使用者自己開的:不碰
          await deps.show()
          shownByUs = true
        }
        clear()
        timer = setTimeout(() => void release(), holdMs)
      }
      busy = (busy ?? Promise.resolve()).then(run, run)
      await busy
    },
    async dispose() {
      await busy?.catch(() => undefined)
      await release()
    }
  }
}