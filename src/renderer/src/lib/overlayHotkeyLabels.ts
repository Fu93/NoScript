/**
 * overlayHotkeyLabels.ts — 浮層工具列 title 上顯示的熱鍵文字(自 OverlayApp 抽出,行為不變)。
 * Electron accelerator 用 Control,畫面上習慣寫 Ctrl。
 */
import { DEFAULT_SETTINGS } from '@shared/types'

export interface HotkeyLike {
  playPause?: string
  speedUp?: string
  speedDown?: string
  nextChapter?: string
  prevChapter?: string
  toggleOverlay?: string
}

/** 沒有設定時退回的就是真正的預設(與 main 註冊的同一份),不另抄一份會漂移的字串 */
const D = DEFAULT_SETTINGS.hotkeys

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
    play: show(h?.playPause ?? D.playPause),
    speedUp: show(h?.speedUp ?? D.speedUp),
    speedDown: show(h?.speedDown ?? D.speedDown),
    nextChapter: show(h?.nextChapter ?? D.nextChapter),
    prevChapter: show(h?.prevChapter ?? D.prevChapter),
    toggleHint: toggle ? `${show(toggle)} 可再開` : '於設定頁設定熱鍵後可再開'
  }
}