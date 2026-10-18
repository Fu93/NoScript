/**
 * tour.ts — 首次啟動 3 步引導的狀態(純函式 + localStorage)。
 *
 * 設計:引導「不擋操作」,所以狀態只有四種:
 *   - 沒紀錄:第一次,自動開始
 *   - done:走完了
 *   - skipped:使用者按「跳過」—— 永不自動再出現(只能從設定重播)
 *   - snoozed:使用者按「稍後再說」—— SNOOZE_MS 之後下次啟動再出現一次
 * 存 localStorage 而非設定檔:這是一次性里程碑,不該跟備份跑到別台電腦
 * (理由同 oneTimeHints.ts)。
 */
export const TOUR_KEY = 'ai-tp.tour.v1'
export const TOUR_EVENT = 'ai-tp:tour'
export const SNOOZE_MS = 24 * 60 * 60 * 1000

export type TourStepId = 'script' | 'overlay' | 'precheck'

export interface TourStep {
  id: TourStepId
  title: string
  body: string
  /** 依序嘗試的 CSS 選擇器,第一個存在的就是高亮目標 */
  targets: string[]
  /** 這一步建議使用者去的頁面(給「帶我去」按鈕) */
  page: 'dashboard' | 'scripts' | 'calibration' | 'settings'
  actionLabel: string
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'script',
    title: '1 / 3 · 貼上講稿',
    body: '到「提詞講稿」貼上或匯入你的稿子。沒有稿?總覽頁有範例稿可以先玩。',
    targets: ['[data-tour="nav-scripts"]'],
    page: 'scripts',
    actionLabel: '帶我去'
  },
  {
    id: 'overlay',
    title: '2 / 3 · 開浮層',
    body: '提詞內容在另一個浮在螢幕上的小視窗。按熱鍵或這裡的按鈕就能叫出來。',
    targets: ['[data-tour="overlay-hotkey"]'],
    page: 'dashboard',
    actionLabel: '顯示浮層'
  },
  {
    id: 'precheck',
    title: '3 / 3 · 分享前測試',
    body: '錄影或分享畫面前,先跑一次「錄影前自檢」,確認浮層不會被拍到、麥克風正常。',
    targets: ['[data-tour="precheck"]', '[data-tour="nav-dashboard"]'],
    page: 'dashboard',
    actionLabel: '前往自檢'
  }
]

export type TourRecord = { state: 'done' } | { state: 'skipped' } | { state: 'snoozed'; until: number }

export function parseTourRecord(raw: string | null): TourRecord | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as { state?: string; until?: number }
    if (v.state === 'done' || v.state === 'skipped') return { state: v.state }
    if (v.state === 'snoozed' && typeof v.until === 'number') return { state: 'snoozed', until: v.until }
  } catch {
    /* 壞值當沒紀錄 */
  }
  return null
}

export function shouldAutoStartTour(rec: TourRecord | null, now: number): boolean {
  if (!rec) return true
  if (rec.state === 'snoozed') return now >= rec.until
  return false
}

/** 下一步的索引;走完回 null */
export function nextStepIndex(i: number): number | null {
  return i + 1 < TOUR_STEPS.length ? i + 1 : null
}

export function readTourRecord(): TourRecord | null {
  try {
    return parseTourRecord(localStorage.getItem(TOUR_KEY))
  } catch {
    return null
  }
}

export function writeTourRecord(rec: TourRecord | null): void {
  try {
    if (rec) localStorage.setItem(TOUR_KEY, JSON.stringify(rec))
    else localStorage.removeItem(TOUR_KEY)
  } catch {
    /* 隱私模式:只在本次有效 */
  }
}

/** 設定頁「重播引導」:清掉紀錄並通知元件從第 1 步開始 */
export function replayTour(): void {
  writeTourRecord(null)
  try {
    window.dispatchEvent(new Event(TOUR_EVENT))
  } catch {
    /* 無 window */
  }
}