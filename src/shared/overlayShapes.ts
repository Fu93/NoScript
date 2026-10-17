/**
 * overlayShapes.ts — 浮層三形態的尺寸契約（單一來源）。
 *
 * 為什麼要放在 shared:
 *   這組數字有兩個必須一致的消費者 —— renderer 的 morph 動畫（要長成多大）與
 *   main 的視窗最小尺寸（不准被縮到比形態需求更小）。寫成兩份就一定會漂移，
 *   而漂移的症狀正是這輪修掉的那個 bug:視窗被允許縮到 280×40，但藥丸的內容
 *   需要約 300px、貼鏡需要 640×170 —— 於是最後一顆按鈕（展開鈕，也是藥丸唯一
 *   的出口）被 overflow 裁掉，貼鏡的正文整段消失。
 *
 * 為什麼「每個形態各自有下限」而不是統一個 280×40:
 *   280×40 是「展開形態」的下限 —— 使用者拖右下角就拖得到（見 EXPANDED_MIN:
 *   四邊/四角的 WM_NCHITTEST 都是可調整大小的邊框）。藥丸與貼鏡則是我們自己
 *   算出來的固定版面，讓視窗小於它們需要的尺寸沒有任何人受益 —— 只會製造出
 *   一個內容對不上視窗的狀態。
 *
 * 為什麼藥丸還需要一個「倍率」:
 *   島的大小是「螢幕大小 / DPI / 視力 / 桌面留白」的問題，不是美感偏好 ——
 *   1080p 與 4K、筆電與大螢幕需要的大小本來就不同。與其由我們在原始碼裡替
 *   所有人決定一個常數，不如給一個有界範圍（0.8×–1.3×）讓使用者在設定頁調，
 *   並用「內容需求」夾住下限，任何倍率下都不會有人被裁掉。
 *   倍率只縮放膠囊本體:字級與 28px 的按鈕不動 —— 縮小觸控目標是無障礙問題，
 *   不是「等比例縮小」可以帶過的。
 */

/**
 * 藥丸（compact）在 1.00× 的設計尺寸。
 *
 * 為什麼是 320×48:靈動島的「島感」幾乎全部來自比例與留白 —— 真島約 3.4:1，
 * 而 460×56 是 8.2:1，讀起來是「一條狀態列 / 通知條」，不是島。
 * 48 這個高度則讓 border-radius = h/2 = 24 → 真正的體育場形（橢圓端），
 * 這是「讀成橢圓而不是圓角長方形」的硬條件（稽核會斷言 radius ≥ h/2）。
 *
 * 寬度 320 不是美感值，是下面 PILL_BUDGET 逐項加出來的：核心 PILL_CORE_W = 208，
 * 加上音柱與關鍵詞之後是 PILL_WITH_BARS_W = 229 與滿載的 PILL_WITH_KEYWORD_W = 324。
 *
 * 320 **裝不下**滿載內容（差 4px）—— 這正是降級階梯存在的原因：關鍵詞在較窄的
 * 視窗縮字數（pillKeywordCharsOf；1.00× 放得下 5 個字）而不是被裁掉，而三顆按鈕
 * （藥丸唯一的出口）在任何倍率都完整。這裡刻意不再複述總和，以常數為準
 * （overlayShapes.test.ts 斷言 pillSizeOf(1).w < PILL_WITH_KEYWORD_W）。
 *
 * 上一版寫的「核心 208 + 音柱 21 + 關鍵詞 74 = 303，留約 17px 餘裕」是關鍵詞實測
 * 從 66px 修正到 87px 之後留下的過期數字，而它會讓人推出「滿載永遠放得下」——
 * 那個結論已經被上述斷言否證。
 */
export const PILL_BASE = { w: 320, h: 48 } as const

/** 藥丸在 1.00× 的最小尺寸（展開鈕永不被裁掉的那條線） */
export const PILL_MIN_BASE = { w: 260, h: 48 } as const

/**
 * 浮層三個形態共用的面板圓角(px)。
 *
 * 為什麼不是「高度的一半」(舊版的 rounded-full 膠囊):那個半徑來自 iOS 的
 * 動態島,是**別的產品**的形狀語彙 —— 貼在別人的識別上,而且它讓藥丸讀成
 * 「一顆膠囊」而不是「一塊提詞機的牌子」。這一版把圓角收斂到與展開面板、
 * 貼鏡同一個 14px:三個形態在 morph 時輪廓是連續的,不需要插值,而且它們
 * 讀起來是同一台機器換大小,不是三種不同的東西。
 *
 * 14 這個值本身:48px 高的牌子取 14px 是「明確的圓角、但不是膠囊」的那條線
 * (高度的一半是 24,那才是膠囊)。面板與卡片都用同一階(CSS 的
 * `.overlay-radius` 與 `.card`),所以浮層縮成藥丸時形狀語彙不變。
 *
 * CSS 沒辦法讀 TS 常數,所以 `.overlay-radius` 與 `.is-shape-morphing` 裡的
 * 14px 由 overlayShapes.test.ts 釘著等於這個值。
 */
export const OVERLAY_RADIUS_PX = 14

/**
 * 藥丸在**目前倍率**下的圓角(px)。
 *
 * 為什麼**不**跟著倍率走(舊版是 h/2,所以它只能是膠囊):圓角是這一台機器的
 * 形狀,不是尺寸的函式。0.8×–1.3× 之間牌子高 38–62px,而 14px 在整個區間裡都
 * 落在「明確的圓角、而不是膠囊」那一格(膠囊線是 19–31px)。倍率改變的是牌子
 * 多大,不是它多圓。
 *
 * 為什麼還留著函式而不是直接把常數散出去:呼叫端問的是「藥丸的圓角」,不是
 * 「浮層的圓角」—— 這兩個問題哪天真的分家時,這裡是唯一的入口。
 * 參數留著是介面契約(呼叫端手上只有倍率),今天的答案與倍率無關。
 *
 * 這一點讓 morph 變得簡單:三個形態同一個圓角,所以 .is-shape-morphing 的插值
 * 在每個倍率下都收到同一個值。
 */
export function pillRadiusOf(scale: number): number {
  void scale
  return OVERLAY_RADIUS_PX
}

/** 藥丸倍率的可調範圍與步進（設定頁滑桿與夾取共用同一組定義） */
export const PILL_SCALE_MIN = 0.8
export const PILL_SCALE_MAX = 1.3
export const PILL_SCALE_STEP = 0.05

/**
 * 藥丸列的寬度預算（px）。數字全部對應 OverlayApp 藥丸列的實際 class，不是估的。
 *
 * 這份清單是「藥丸唯一的出口是展開鈕」這件事的量化形式：只要按鈕都放得下，
 * 其餘都可以降級；放不下就必須讓視窗變寬，而不是讓展開鈕被裁掉 ——
 * 使用者會看到一顆按不到的按鈕，且沒有任何線索說它在那裡。
 *
 * 注意 `buttonCount` 仍然是 **3**，而藥丸列現在只渲染兩顆（播放/暫停、展開）：
 * 那個多出來的 28px 是上一版救援鈕留下的預算。它的方向是**保守**的（少算幾個
 * 關鍵詞字，不會裁掉任何東西），所以改與不改都不會壞；但改它就是改幾何
 * （PILL_CORE_W / PILL_WITH_BARS_W / PILL_CONTENT_MIN_W 全部連動），
 * 那是設計決定，不是清理動作。
 */
export const PILL_BUDGET = {
  /** px-3.5 兩側 */
  padding: 28,
  /** gap-2。根層三個（層↔鈕、鈕↔鈕、鈕↔鈕），內容層的 gap 另外算 */
  gap: 8,
  /** h-2 w-2 的狀態點 */
  statusDot: 8,
  /** min-w-[3.5rem]，8 個中文字的標題下限 */
  titleMin: 56,
  /** 跟讀中的三根音柱（只在 followStatus==='listening' 時存在） */
  voiceBars: 13,
  /** h-7 w-7:播放/暫停、展開(見上方說明：預算仍以三顆計) */
  button: 28,
  buttonCount: 3,
  /**
   * 「下一個關鍵詞」:degrade(next, 6) 的六個中文字 @ text-[11px]。
   * 它是 shrink-0 whitespace-nowrap —— 不會自己變小，所以寬度不夠時
   * 必須由這裡主動不放，而不是讓它去擠掉同樣 shrink-0 的展開鈕。
   */
  keyword: 87,
} as const

/**
 * 關鍵詞每個中文字的實測寬度(text-[11px],Noto Sans TC)。
 * 由「六個字 = 87px」推出;稽核的 overlay.pill.Nx.loaded note 每次都會記下實寬,
 * 換字體時這個數字要跟著量。
 */
export const PILL_KEYWORD_CHAR_W = 14.5

/** 關鍵詞的字數上限:再多就會把「提示下一句」變成雜訊 */
export const PILL_KEYWORD_MAX_CHARS = 6

/**
 * 內容層裡「不含關鍵詞」的部分:狀態點 + 標題下限 + 跟讀音柱 + 三個間距。
 * 由稽核實測的段落清單加總(8 + 56 + 13 + 8×3 = 101)。
 */
export const PILL_ROW_BASE_W =
  PILL_BUDGET.statusDot + PILL_BUDGET.titleMin + PILL_BUDGET.voiceBars + PILL_BUDGET.gap * 3

/** 核心寬度需求（狀態點 + 標題 + 三顆按鈕 + padding + gap）≈ 208 */
export const PILL_CORE_W =
  PILL_BUDGET.padding +
  PILL_BUDGET.gap * 3 +
  PILL_BUDGET.statusDot +
  PILL_BUDGET.gap +
  PILL_BUDGET.titleMin +
  PILL_BUDGET.button * PILL_BUDGET.buttonCount

/** 核心 + 跟讀音柱 ≈ 229 */
export const PILL_WITH_BARS_W = PILL_CORE_W + PILL_BUDGET.gap + PILL_BUDGET.voiceBars

/** 核心 + 跟讀音柱 + 「下一個關鍵詞」= 324(滿載;1.00× 的設計寬 320 裝不下 —— 見 PILL_BASE 與 pillKeywordCharsOf) */
export const PILL_WITH_KEYWORD_W = PILL_WITH_BARS_W + PILL_BUDGET.gap + PILL_KEYWORD_MAX_CHARS * PILL_KEYWORD_CHAR_W

/**
 * 藥丸在任何倍率下都必須容得下的寬度（內容預算，不隨倍率打折）。
 *
 * 下限是「核心 + 跟讀音柱」PILL_WITH_BARS_W = 229 之上的 232(229 + 3px),
 * 而不是等比縮出來的值:0.8× 時 260×0.8 = 208 只夠核心,音柱與關鍵詞都放不下。
 * 三顆按鈕仍放得下,這才是這條線存在的唯一理由(測試以
 * `pillMinOf(scale).w >= PILL_WITH_BARS_W` 釘住它)。
 */
const PILL_CONTENT_MIN_W = 232

/** 這個倍率下的視窗還塞得下哪些可選段落。降級順序固定：先關鍵詞，再音柱。 */
export interface PillFit {
  /** 跟讀音柱放得下（第二個讓位的） */
  voiceBars: boolean
  /** 「下一個關鍵詞」放得下（第一個讓位的） */
  keyword: boolean
}

/**
 * 依實際視窗寬度決定藥丸列的降級層級。
 *
 * 為什麼用「視窗寬」而不是「設計寬 × 0.94」:藥丸的視窗可以被使用者拖到比設計寬更小
 * （下限由 pillMinOf 決定，1.00× 是 260 < 設計 320），用設計寬當門檻時，
 * 視窗已經不夠寬了而關鍵詞還在 —— 而它是 shrink-0，於是被它擠掉的是同樣 shrink-0
 * 的展開鈕。症狀是「藥丸沒有出口」，而使用者看不出有東西被裁掉。
 */
export function pillFitOf(scale: number, winW: number): PillFit {
  void scale // 門檻只跟內容有關;倍率改變的是設計寬與下限,不是各段落的寬度
  return {
    voiceBars: winW >= PILL_WITH_BARS_W,
    keyword: pillKeywordCharsOf(winW) >= 1,
  }
}

/**
 * 這個視窗寬度下,「下一個關鍵詞」還能放幾個字(0 = 整段不渲染)。
 *
 * 為什麼是「縮字數」而不是「整個藏起來」:實測顯示 1.00× 的設計寬 320 裝不下六個字
 * (完整內容需要 324),但裝得下五個。只用二元的顯示/隱藏,會讓 0.8× 到 1.3× 之間
 * **全部**失去這個功能 —— 連預設的 1.00× 也沒有。那是一個沒有必要的損失。
 * 正確的降級方向是「資訊變粗略」而不是「資訊消失」:三個字仍然看得出下一句開頭,
 * 而展開鈕(藥丸唯一的出口)永遠完整。
 *
 * 這個函式取代了原本「拿設計寬乘 0.94」那條門檻:後者與寬度預算無關,所以
 * 視窗一旦比設計寬窄就會失準(而窄視窗正是內容被擠爆的時候)。
 */
export function pillKeywordCharsOf(winW: number): number {
  const rowFree =
    winW - PILL_ROW_BASE_W - PILL_BUDGET.padding - PILL_BUDGET.gap * 3 - PILL_BUDGET.button * PILL_BUDGET.buttonCount
  if (rowFree < PILL_KEYWORD_CHAR_W) return 0
  return Math.min(PILL_KEYWORD_MAX_CHARS, Math.floor(rowFree / PILL_KEYWORD_CHAR_W))
}

/** 把任意輸入（設定檔、IPC、滑桿）夾成合法的藥丸倍率 */
export function clampPillScale(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 1
  const stepped = Math.round(n / PILL_SCALE_STEP) * PILL_SCALE_STEP
  const clamped = Math.min(PILL_SCALE_MAX, Math.max(PILL_SCALE_MIN, stepped))
  return Math.round(clamped * 100) / 100
}

/** 某倍率下的藥丸設計尺寸（寬高等比；半徑永遠是高度的一半 = 真膠囊） */
export function pillSizeOf(scale: number): { w: number; h: number } {
  const s = clampPillScale(scale)
  return { w: Math.round(PILL_BASE.w * s), h: Math.round(PILL_BASE.h * s) }
}

/** 某倍率下的藥丸最小尺寸（寬度另有內容需求的下限） */
export function pillMinOf(scale: number): { w: number; h: number } {
  const s = clampPillScale(scale)
  return {
    // 高度不夾:28px 的按鈕在 38px 的列裡還放得下,再往上夾只會讓 0.8× 的滑桿
    // 在高度方向變成空行程(視窗高度下限 38 < pillSizeOf(0.8).h 也是 38,已一致)
    w: Math.max(PILL_CONTENT_MIN_W, Math.round(PILL_MIN_BASE.w * s)),
    h: Math.round(PILL_MIN_BASE.h * s),
  }
}

/**
 * 貼鏡（lens）的設計尺寸。
 *
 * 寬 420 → 640 是 DESIGN_RESEARCH P0-1 的「行寬鎖 30–34 字/行」(W3C 中文排版
 * 甜蜜點):正文兩側 px-4 共 32px、字級 LENS_BODY_FONT_PX=19,640 下每行
 * (640−32)/19 ≈ 32 字。舊寬 420 只放得下約 20 字 —— 行太短,讀者每隔兩三字
 * 就要回掃一次,而「當前句 ±1 句」的上下文行在 420 下也沒有位置放。
 * 行寬是否守住由 overlayShapes.test.ts 斷言,改字級或內距時它會紅。
 */
export const LENS_SIZE = { w: 640, h: 170 } as const

/** 貼鏡正文(當前句/要點/詞組)字級 —— Surfaces.tsx 的 LensSurface 共用這個數字 */
export const LENS_BODY_FONT_PX = 19

/** 貼鏡上下文行(上一句/下一句)字級 —— 比正文小一級,視覺上退到「背景資訊」 */
export const LENS_CONTEXT_FONT_PX = 17

/**
 * 貼鏡「camera band」(當前句頂緣)在視窗內的垂直偏移(px)。
 *
 * 工具列 h-9 = 36 + 正文 pt-1.5 ≈ 6 + 上下文行(LENS_CONTEXT_FONT_PX ×
 * leading-snug 1.375 = 23.4,無顯式 gap,靠行距呼吸)= 65。
 *
 * 這個數字是凝視偏移角的一半(另一半是錨點距螢幕上緣的距離):
 * GazeInfo.offsetPx = 錨點距離 + 這裡。它變,設定頁顯示的角度就變 ——
 * 所以要改 LensSurface 的垂直結構(加行/換行距)時,這裡必須跟著重算,
 * 不然角度會安靜地謊報。
 */
export const LENS_BAND_TOP_PX = 65

/**
 * 展開形態的最小尺寸 —— **使用者真的拖得到**。
 *
 * 這一段在 2026-10-17 被重新驗證過，因為它是「280×40 該不該有版面」的前提:
 *   - `resizable: true`，而且 `BrowserWindow.isResizable()` 在浮層上回 true。
 *   - main 端的 setMinimumSize(280, 40) 把拖曳的下限釘在這裡。
 *   - 滑鼠停在邊框上時 Windows 回 WM_NCHITTEST = 10..17（HTLEFT/HTBOTTOM/
 *     HTBOTTOMRIGHT…，四邊與四角都有）—— 那是「這裡可以拖」的 OS 級答案。
 *
 * ⚠️ 不要從 GWL_STYLE 有沒有 WS_THICKFRAME 推論:浮層是 frame:false +
 * thickFrame:false + transparent:true，樣式裡確實沒有 WS_THICKFRAME，但
 * Chromium 的 frameless 視窗是用自己的 hit-test 縮放，不看那個位元。39 版曾經
 * 把這條路弄壞（electron#48554），40 起由 #49428 修回 transparent 視窗的
 * 使用者縮放 —— 本專案跑的是 44。**先量，再下結論**。
 *
 * 所以 280×40 不是「只有稽核才到得了的角落」:它就是使用者把右下角往左上拖到
 * 抵住的那一刻，工具列必須在那裡仍然可用（見 TOOLBAR_BAR_MAX_W）。
 */
export const EXPANDED_MIN = { w: 280, h: 40 } as const

/**
 * 展開態工具列的密度分級。
 *
 * 為什麼需要分級(2026-10-17 在真實 Electron DOM 量到的):整條工具列的內容
 * 需要約 876px（左側狀態點+標題 95px、模式切換 160px、捲動壳裡的 621px）。
 * 視窗 720px 時壳只剩 429px（超過的部分靠水平捲動，現狀），而視窗 280px 時
 * 壳的寬度是 **0** —— 壳裡面的每一個字、每一顆按鈕（包括 240字/分 的讀數）
 * 都在 `overflow-x:hidden` 的祖先之外，看不到也点不到。
 *
 * 分級不是「藏缺陷」:它把**說話時真的會用到的**留在最窄的一級，把其餘的
 * 按尺寸分成兩級補回來。每級都有自己的預算，而且都是在 280×40 真的量過的。
 *
 *   bar      (< 400px)  狀態點 + 跟讀 + 播放/暫停 + 語速(或倍率)讀數算 ±
 *                       + 收成藥丸 + 關閉。實測 266px，280 還有 14px 餘量。
 *   compact  (400–719)  bar 的內容 + 已播/剩餘時間。約 365px。
 *   full     (>= 720)   現狀（全部控制項，超出部分可水平捲動）。
 *
 * 為什麼 720 是 full 的起點:那是展開形態的預設寬度，也是稽核/設定頁看到的那個
 * 尺寸 —— 預設尺寸下的工具列必須與以前一模一樣。
 */
export type ToolbarTier = 'full' | 'compact' | 'bar'

export const TOOLBAR_FULL_MIN_W = 720
export const TOOLBAR_COMPACT_MIN_W = 400

export function toolbarTierOf(winW: number): ToolbarTier {
  // 非有限值(NaN/Infinity)不是「很窄」的証據:退回 full，與 renderer 的其他
  // 寬度判斷同一個方向（寧可捲動，不要因為一個壞值把控制項藏掉）。
  if (!Number.isFinite(winW)) return 'full'
  if (winW >= TOOLBAR_FULL_MIN_W) return 'full'
  if (winW >= TOOLBAR_COMPACT_MIN_W) return 'compact'
  return 'bar'
}

/** 1.00× 的藥丸尺寸（相容常數:稽核腳本與既有呼叫端用得到） */
export const PILL_SIZE = PILL_BASE

/** 1.00× 的藥丸最小尺寸（相容常數） */
export const PILL_MIN = PILL_MIN_BASE

/** 貼鏡的最小尺寸就是它的設計尺寸:170 已經是「扣掉工具列與底部提示後的正文下限」。 */
export const LENS_MIN = { w: LENS_SIZE.w, h: LENS_SIZE.h } as const

/** 展開態工具列高度(OverlayApp 頂列的 `h-9`;牆上的一個數字,只在這條預算裡出現一次) */
export const OVERLAY_TOOLBAR_H = 36
/** 底部回饋堆疊離視窗底邊的距離(OverlayApp 的 `bottom-4`) */
export const OVERLAY_STACK_BOTTOM = 16
/**
 * 底部狀態條(工具列說明列 / 跟讀狀態條)可見時,堆疊改用的距離(OverlayApp 的 `bottom-12`)。
 *
 * 為什麼是 48 而不是「狀態條高 + 間隙」:狀態條自己貼在 `bottom-1.5`(6px)、高 23px
 * (audit-deep 實測),上緣在 29px;48 留了 19px 呼吸空間,兩塊不會貼在一起。
 * 這是**第二條位移路徑**:第一版只算了 bottom-4,於是狀態條一出現,讀數就
 * 少了 32px 的可用高度(稽核實測 720x100 時與工具列重疊 8px)。
 */
export const OVERLAY_STACK_BOTTOM_LIFTED = 48
/** 底部狀態條自己的高度(audit-deep 實測 23px:`py-1` + `text-[10px]` 的一行) */
export const OVERLAY_STATUS_BAR_H = 23
/** 狀態條離視窗底邊的距離(`bottom-1.5` = 6px) */
export const OVERLAY_STATUS_BAR_BOTTOM = 6
/**
 * 瞬時節奏讀數 chip 的實測高度。
 *
 * 來源不是估算:audit-deep 的 `overlay.pace.geometry` 在 720x260 的展開態量到
 * `115x25`(`py-1` + `text-[11px]` + 11px 圖示)。改動 chip 的內距或字級時,
 * 這個數字要跟著重量一次 —— 而稽核會在門檻附近直接報出來。
 */
export const PACE_READOUT_H = 25
/**
 * 放得下底部讀數的最小展開態高度(36 + 16 + 25 = 77px) —— 堆疊貼在 bottom-4 時。
 *
 * 為什麼需要它:讀數 chip 是絕對定位在視窗底部的**持續型**元件 —— 它不像
 * 狀態列上那些暫時性的提示會自己退場("暫態貼到東西上"可以接受,因為它
 * 幾秒後就不見了)。而展開形態的最小高度是 EXPANDED_MIN.h = 40px,比 77 還小:
 * 使用者把浮層拖到最小、又剛好在講話時,chip 會**永久**蓋住工具列的前幾顆
 * 按鈕(它 pointer-events-none,點得到,但看不到自己在點什麼)。
 *
 * 所以門檻的方向是「沒有空間就不畫」—— 與藥丸/貼鏡不放讀數是同一個決定:
 * 讀數是「看著自己」的資訊,工具列是「操作提詞機」的入口,後者不能被蓋掉。
 */
export const PACE_READOUT_MIN_H = OVERLAY_TOOLBAR_H + OVERLAY_STACK_BOTTOM + PACE_READOUT_H
/**
 * 同一條線,但底部狀態條可見、堆疊被抬到 bottom-12 時(36 + 48 + 25 = 109px)。
 *
 * 為什麼要分成兩條而不是取大的那條:「沒有狀態條時也要求 109px」等於讓讀數
 * 在 77–108px 這個**狀態條不在場**的高度區間白白消失 —— 而那個區間正是
 * 「拖小的長條 + 在講話」這個使用情境。有兩條線,才兩邊都對。
 *
 * 這條與上面那條就是 paceReadoutFits 讀的兩條線(不是文件裡的數字):改這裡,
 * 判斷就跟著改 —— overlayShapes.test.ts 釘住兩者一致。
 */
export const PACE_READOUT_MIN_H_LIFTED = OVERLAY_TOOLBAR_H + OVERLAY_STACK_BOTTOM_LIFTED + PACE_READOUT_H
/**
 * 同一個堆疊裡的其他項:一條暫態提示條的高度(實測 32px —— 它們都是
 * `px-4 py-2 text-xs`)。堆疊裡可能出現更矮的項,但這裡**一律以 32 計**
 * (保守:寧可早幾 px 收起讀數,也不能讓它壓在工具列上)。
 */
export const OVERLAY_HINT_H = 32
/** 堆疊項之間的間距(`gap-2`) */
export const OVERLAY_STACK_GAP = 8
/**
 * 每一個「與讀數同框」的項要為它多留的高度。
 *
 * 為什麼讀數要把別人算進來:堆疊是一個 bottom 錨定的 flex-col,內容比空間高時
 * **最上面的項**被推出頂端 —— 而讀數就是第一項(見 OverlayApp 的堆疊註解)。
 * 稽核實測:720x120 + 狀態條 + 一條提示條時,讀數被推到 `top=8`、與工具列重疊
 * 24px。(以「讀數自己放不放得下」為準的門檻看不見這件事:它問的是自己的高度,
 * 而把它推出去的是別人的高度。)位移由讀數吸收不變 —— 差別是在這種排列裡
 * 它選擇**不出現**,而不是壓在出口按鈕上。
 */
export const PACE_READOUT_PER_ITEM_H = OVERLAY_HINT_H + OVERLAY_STACK_GAP

/**
 * 這個視窗高度放得下底部讀數嗎?不夠就不畫(見 PACE_READOUT_MIN_H 的理由)。
 *
 * `barVisible` = 底部狀態條(說明列/跟讀條)這一刻真的畫在畫面上:它會把整個
 * 堆疊抬到 bottom-12,讀數的可用高度因此少 32px。第一版沒有這個參數,於是
 * 「狀態條可見 + 77–108px」這一小段高度裡,讀數是畫出來的、而且貼在工具列上。
 *
 * `extraItems` = 這一刻與它同在堆疊裡的項數(提示條 / 已靜默的恢復鈕)。每一項要多
 * 留 PACE_READOUT_PER_ITEM_H:堆疊比空間高時被推出頂端的是**第一項**(讀數),
 * 而「讀數自己放得下」不等於「讀數加別人放得下」。沒有這一項的第二版會把讀數
 * 推到工具列上(720x120 + 狀態條 + 一條提示條 → 重疊 24px,稽核實測)。
 */
export function paceReadoutFits(winH: number, barVisible = false, extraItems = 0): boolean {
  if (!Number.isFinite(winH)) return false
  // 非有限的項數(NaN / Infinity)一律視為「不畫」:那是呼叫端的錯,不是「沒有別人」
  // 的證據;負數夾成 0(等於沒有別人)、小數向下取整。
  const items = Number.isFinite(extraItems) ? Math.max(0, Math.floor(extraItems)) : Number.POSITIVE_INFINITY
  // 讀的是上面那兩條**具名**門檻,不是把同一條算式再抄一次。
  //
  // 為什麼這件事要寫出來:門檻是這個檔對外的契約(設定頁、稽核腳本與測試都引用
  // 它),而算式抄在函式裡時,兩份數字就各自獨立 —— 上一版正是如此,於是
  // PACE_READOUT_MIN_H_LIFTED 變成一句沒有任何程式碼在讀的註解,而唯一釘住它的
  // 斷言也跟著被移除。現在改常數就等於改判斷,漂移會直接紅在測試上。
  const base = barVisible ? PACE_READOUT_MIN_H_LIFTED : PACE_READOUT_MIN_H
  return winH >= base + items * PACE_READOUT_PER_ITEM_H
}

/**
 * 底部狀態條放得下的最小展開態高度(36 + 6 + 23 = 65px)。
 *
 * 為什麼狀態條也要有門檻:它與讀數同一個位置、也**不會自己退場**(跟讀中、
 * 或說明列被焦點/游標叫出來之後就一直留著),而展開態下限 40px 比它需要的 65
 * 還小。實測 720x40(下限本身)時它與工具列重疊 23px、720x60 時 5px —— 蓋住的
 * 是工具列左側那幾顆圖示鈕(它們沒有文字,所以 domAudit 的文字遮擋規則看不到)。
 *
 * 門檻的方向與讀數一致:沒有空間就不畫。狀態條的文字在高度不足時讓位,理由與
 * 讀數相同 —— 工具列是提詞機的出口(它同時是視窗的拖曳把手),不能被蓋住。
 * 狀態條承載的跟讀狀態不會因此消失:按鈕自己的 spinner("loading")與 active 態
 * ("listening")仍在工具列上,藥丸形態也有同一條訊息通道;把視窗拉回來,
 * 狀態條就跟著回來(與讀數的 `overlay-pace-lost` 是同一個「收起後要能回來」的約束)。
 */
export const OVERLAY_STATUS_BAR_MIN_H = OVERLAY_TOOLBAR_H + OVERLAY_STATUS_BAR_BOTTOM + OVERLAY_STATUS_BAR_H

/** 這個視窗高度放得下底部狀態條嗎?不夠就不畫(見 OVERLAY_STATUS_BAR_MIN_H 的理由)。 */
export function statusBarFits(winH: number): boolean {
  return Number.isFinite(winH) && winH >= OVERLAY_STATUS_BAR_MIN_H
}

/**
 * 底欄這一刻是**誰的**:跟讀狀態條、工具列說明列,還是空的。
 *
 * 底欄只有一條,卻有兩個使用者(見 OverlayApp 的 toolbarHint 與 followBarText)。
 * 原本的規則是「說明列一律優先」,而它有三個實測到的死角 —— 每一個都出現在
 * **跟讀真的動起來**之後,而稽核沒有麥克風(跟讀永遠是 idle),所以一個都量不到,
 * 只有真的按下跟讀的 e2e 看得到:
 *
 *   1. 用滑鼠點跟讀鈕之後,游標就停在那一顆鈕上,而說明列只吃 pointerleave/blur
 *      —— 它不會自己退場。於是「載入模型 N%」與「聆聽中…」整段被一句他已經
 *      讀過的話蓋掉。
 *   2. 這不只是少一點資訊:toggleFollow 在 loading/listening 時走的是**停止**
 *      分支,所以「沒有回饋」與「按第二次會把跟讀關掉」長在同一顆鈕上。
 *      使用者看到的畫面是「按了沒反應,再按還是沒反應」,真相是它起來過、
 *      又被第二次點擊關掉了(這條有實據:第九輪被這個畫面騙過一輪,先後把
 *      原因寫成「模型載不起來」與「狀態列不渲染」,而它一直在畫)。
 *
 *   3. 而且「隱藏浮層」這個動作本身**就是按工具列的鈕**(關閉),所以藏起來再打開時,
 *      游標停在工具列上是**必然**,不是巧合 —— 而 notice(「已自動停止語音跟讀」)
 *      同樣被說明列蓋掉。這則告警就是隱私修正的一半:使用者回來看到跟讀自己停了,
 *      沒有這句話就只能以為它壞了。它只顯示 6 秒、而且**沒有任何方法再叫一次**
 *      (在一次隱藏裡只發生一次)。
 *
 * 所以兩個跟讀訊息都在說明列之前 —— 它們都是「使用者剛造成的狀態改變」,
 * 而說明列是「這顆是做什麼的」的靜態回答:重複告一遍的成本是零(游標離開再回來
 * 就重新出現),漏掉一次的成本是一整句不會再說的話。
 *
 * 第三個使用者是**滑鼠穿透**,而它與前兩者的關係不是「誰先搶到」:穿透是這個 App
 * 唯一一個**自己在畫面上沒有任何出口**的狀態(`setIgnoreMouseEvents(true)` 之後
 * 浮層收不到任何滑鼠事件 —— 工具列的每一顆鈕、狀態點的 title 全部到不了)。
 *   所以它必須無條件贏:讓它輸給跟讀或說明列的結果,是使用者在畫面上看不到
 *   任何一行字告訴他怎麼出來。2026-10-16 的回報正是這個形狀(「點不到任何東西」
 *   → 只能強制結束程式),而當時底欄唯一的使用者是說明列與跟讀,穿透完全不在
 *   這張表上。啟用時機也不站在我們這邊:它可以從**主視窗的設定頁**開啟,那時
 *   使用者根本沒在看浮層 —— 所以底欄的這一則不是 6 秒的一次性告知,而是這個
 *   狀態的常駐說明(見 OverlayApp 的渲染分支與 lib/clickThroughCopy.ts)。
 */
export function bottomBarOwnerOf(o: {
  /** 滑鼠穿透中(見下方說明:它是單向門,所以無條件優先) */
  clickThrough: boolean
  /** 工具列說明列這一刻在不在(游標/焦點落在工具列上) */
  hint: boolean
  /** 跟讀不是 idle(loading / listening / error 都算) */
  followActive: boolean
  /** 有一次性告知(已自動停止語音跟讀…);只存在 6 秒,而且無法再叫一次 */
  notice: boolean
}): 'clickThrough' | 'follow' | 'legend' | null {
  if (o.clickThrough) return 'clickThrough'
  if (o.followActive) return 'follow'
  if (o.notice) return 'follow'
  return o.hint ? 'legend' : null
}

export type OverlayShape = 'expanded' | 'pill' | 'lens'

/** 由設定的兩個旗標決定形態。判斷順序必須與 OverlayApp 的渲染順序一致（compact 優先）。 */
export function overlayShapeOf(o: { compact: boolean; lensMode: boolean }): OverlayShape {
  if (o.compact) return 'pill'
  if (o.lensMode) return 'lens'
  return 'expanded'
}

/**
 * 該形態宣告的最小視窗尺寸（DIP）。
 *
 * 藥丸的下限跟著 pillScale 走:main 端的 setMinimumSize 與 renderer 的 morph 目標
 * 必須用同一個倍率算，否則「使用者把藥丸調大」會變成「下限還停在 1.00× 的 260」。
 */
export function overlayShapeMin(o: { compact: boolean; lensMode: boolean; pillScale?: number }): {
  w: number
  h: number
} {
  switch (overlayShapeOf(o)) {
    case 'pill': {
      const m = pillMinOf(o.pillScale ?? 1)
      return { w: m.w, h: m.h }
    }
    case 'lens':
      return { w: LENS_MIN.w, h: LENS_MIN.h }
    default:
      return { w: EXPANDED_MIN.w, h: EXPANDED_MIN.h }
  }
}

/** 該形態的「設計尺寸」:展開形態沒有設計值（只能用使用者存的寬高），所以回傳 null。 */
export function overlayShapeDesignSize(o: {
  compact: boolean
  lensMode: boolean
  pillScale?: number
}): { w: number; h: number } | null {
  switch (overlayShapeOf(o)) {
    case 'pill':
      return pillSizeOf(o.pillScale ?? 1)
    case 'lens':
      return { w: LENS_SIZE.w, h: LENS_SIZE.h }
    default:
      return null
  }
}

/**
 * SettingsSet 的 patch 會不會改變**原生視窗**本身(main 要不要跑 applyOverlayWindowSettings)。
 *
 * 為什麼需要這道閘:設定頁每敲一個字都是一次 SettingsSet,而 main 端原本無條件
 * 呼叫 applyOverlayWindowSettings —— 每次都是 3 個原生視窗呼叫(setContentProtection /
 * setIgnoreMouseEvents / setAlwaysOnTop)加尺寸比對,與 patch 內容無關也照跑
 * (第九輪實測:10 次不相干寫入 = 10/10/10 次)。同函式內部早就為同類浪費做過防護
 * (setResizable 先比對再改、morph live path 刻意不走這裡),缺的一直是**入口**這道閘。
 *
 * 鍵集 = applyOverlayWindowSettings(含 applyOverlayMinSize)實際讀取的全部欄位:
 *   captureProtected / clickThrough / alwaysOnTop —— 三件直接套用的原生狀態;
 *   compact / lensMode / pillScale —— 形態、最小尺寸與設計尺寸;
 *   width / height —— 展開形態的使用者尺寸。
 * 少列 = 該套沒套(視窗停在舊狀態);多列 = 只多跑一次,不會壞。新增會影響視窗的
 * overlay 欄位時這裡是必須同步的第二份清單 —— 兩側由 settingsSetApply 單測錨住。
 */
const OVERLAY_WINDOW_SETTING_KEYS = [
  'captureProtected',
  'clickThrough',
  'alwaysOnTop',
  'compact',
  'lensMode',
  'pillScale',
  'width',
  'height',
] as const

export function patchTouchesOverlayWindow(patch: unknown): boolean {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return false
  const overlay = (patch as Record<string, unknown>).overlay
  if (typeof overlay !== 'object' || overlay === null || Array.isArray(overlay)) return false
  return OVERLAY_WINDOW_SETTING_KEYS.some((k) => k in overlay)
}
