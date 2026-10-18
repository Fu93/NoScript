/**
 * overlayHotkeyLabels.ts — 浮層工具列 title 上顯示的熱鍵文字(自 OverlayApp 抽出,行為不變)。
 * Electron accelerator 用 Control,畫面上習慣寫 Ctrl。
 */
export interface HotkeyLike {
  playPause?: string
  speedUp?: string
  speedDown?: string
  nextChapter?: string
  prevChapter?: string
  toggleOverlay?: string
}

const show = (s: string): string => s.replaceAll('Control', 'Ctrl')

export function overlayHotkeyLabels(h: HotkeyLike | undefined): {
  play: string
  speedUp: string
  speedDown: string
  nextChapter: string
  prevChapter: string
  toggleHint: string
} {
  const toggle = h?.toggleOverlay
  return {
    play: show(h?.playPause ?? 'Alt+K'),
    speedUp: show(h?.speedUp ?? 'Alt+Up'),
    speedDown: show(h?.speedDown ?? 'Alt+Down'),
    nextChapter: show(h?.nextChapter ?? 'Alt+Right'),
    prevChapter: show(h?.prevChapter ?? 'Alt+Left'),
    toggleHint: toggle ? `${show(toggle)} 可再開` : '於設定頁設定熱鍵後可再開'
  }
}