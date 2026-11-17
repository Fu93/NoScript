import { Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import { markBlocksStale, startWarmBlocks } from './lazyBlocks'
import { splitLongText } from './blockSplit'
import type { JSX, ReactNode } from 'react'
import { AlignJustify, AudioLines, List, Type } from 'lucide-react'
import type { AppSettings, OverlayDisplayMode } from '@shared/types'
import { columnMaxWidthPx } from '@shared/scrollPace'
import { LENS_BODY_FONT_PX, LENS_CONTEXT_FONT_PX } from '@shared/overlayShapes'
import { cn } from '../lib/utils'
import type { FollowChunk } from '../lib/follow'
import { PhraseVisuals } from '../lib/teleprompter/constants'
import type { EngineState } from '../lib/teleprompter/engine'
import type { ScriptModel } from '../lib/teleprompter/scriptModel'
import { tokenGapAt } from '../lib/teleprompter/modeTransforms'
import { splitChapterText } from '../lib/teleprompter/chapterText'

export const MODES: Array<{ id: OverlayDisplayMode; label: string; icon: typeof AlignJustify }> = [
  { id: 'scroll', label: '連續捲動', icon: AlignJustify },
  { id: 'phrase', label: '逐句短語', icon: Type },
  { id: 'bullet', label: '重點要點', icon: List },
  { id: 'karaoke', label: '逐詞高亮', icon: AudioLines }
]

/**
 * ToolBtn — 浮層工具列的圖示按鈕。
 *
 * ── 為什麼說明不再只靠 title ──
 *   改動前這裡的唯一說明就是原生 tooltip:
 *   要 hover 約一秒才出現、內容是一整句(貼鏡那顆 40 字),而工具列本身是
 *   可橫捲的容器 —— 說明還沒出現,捲動位置已經把按鈕帶走了。更糟的是
 *   `title` 會與展開面板的說明列同時出現,使用者在兩個地方讀到同一句話。
 *   現在說明由**底欄說明列**負責(見 OverlayApp 的 toolbarHint):游標或鍵盤
 *   焦點落在哪一顆,底欄就報哪一顆,而底欄是既有的一列、不被裁切、不佔寬度。
 *   兩個一起留著:**說明列**給「一眼知道這顆是什麼」,title 給「停久一點看完整
 *   說明」;兩者的關係見下面 title 那一行的註解。
 *
 * ── 為什麼名稱仍然只有 title(不另外寫 aria-label)──
 *   這是純圖示按鈕(可見文字是空的),而它需要一個可及名稱 —— title 就是。
 *   瀏覽器把 title 當成 accessible name 的來源,而專案自己的
 *   `no-accessible-name` 規則也把它算成合格名稱(改動前就是這樣全綠的,
 *   不是這一輪要動的東西)。
 *
 *   ⚠️ 不要「順手」補一個 `aria-label={title}`:那看起來更保險,實際上會
 *   悄悄改掉**每一顆工具的覆蓋率身分**。列舉端(effect-inventory 的
 *   ENUMERATE)對名稱的規則是 text → aria-label → title,而且只對 title 做
 *   收斂(在第一個括號/冒號處切斷,因為那是作者寫補充說明的地方)。
 *   aria-label 一旦與 title 並存,身分就從收斂後的「暫停」變成整句的
 *   「暫停(空白鍵)」—— 登記表裡 20 幾筆 key 當場對不上,報告會同時出現
 *   probe-not-found(登記的鈕「從沒出現過」)與 no-effect-probe(畫面上的
 *   「新」鈕沒人登記)。兩個都是假紅燈,而原因只是一行看起來更無障礙的屬性。
 *
 * ── 兩個 data 屬性 ──
 *   說明列由工具列容器以事件委派讀取(見 OverlayApp)。20 顆按鈕各自接一個
 *   onHover 會讓每個呼叫端都要記得傳,而「忘了傳」的症狀是「某一顆永遠不
 *   解釋自己」—— 那種缺陷沒有人會發現。委派 + 屬性讓「有沒有接上」變成
 *   資料上可檢查的事(audit-deep 的浮層工具列規則就是查這兩個屬性)。
 */
/**
 * Divider — 工具列的分組分隔線。
 *
 * 20 顆純圖示按鈕排成一條,沒有分隔時「哪幾顆屬於同一組」只能靠使用者自己猜
 * —— 而這正是上一輪「展開面板看不懂」的一部分:它是一條沒有段落的長句子。
 * 分組用最窄的可見形式:1px 豎線 + 各 2px 邊距(合計 5px)。四條 = 20px,
 * 換來「四組各 2–7 顆」的結構;那筆寬度花得比再多一顆按鈕值得。
 */
export function Divider(): JSX.Element {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-white/12" />
}

export function ToolBtn({
  onClick,
  active,
  title,
  label,
  effectId,
  children
}: {
  onClick: () => void
  active?: boolean
  /** 完整說明(一句話)。指向 aria-label 與說明列的第二行。 */
  title: string
  /**
   * 說明列上的短標籤(2–4 字,例如「播放」「貼鏡」「穿透」)。
   * 沒給就退回 title —— 但 title 是一整句,底欄放不下也不好看,
   * 所以工具列上的每一顆都應該給。
   */
  label?: string
  /**
   * 效果稽核的穩定身分(data-effect-id)。只有**名稱會變動**的控制項需要
   * (見 effect-inventory 的身分規則);一般按鈕用 title 就夠。
   */
  effectId?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <button
      // title **必須留著**,即使說明列已經有短標籤。三個理由,每一個都是實測的:
      //   1. 六支稽核(deep / effects / glass-edge)與 probe-* 都用 title 找浮層
      //      上的控制項(例如 `title === '收合成精簡列(低存在感)'`)。拿掉 title
      //      會讓它們回報「找不到控制項」—— 那是**工具壞了**,不是 UI 壞了。
      //   2. e2e 也一樣:`[title^="暫停"]`、`[title*="收合成精簡列"]` 之類的定位器
      //      散在 pill-progress / pill-notice / blindspot / playtest3 等 spec。
      //   3. 貼鏡模式的四顆沒有說明列(那裡的視窗只有 170px 高),title 是它們
      //      唯一的長說明。
      // 說明列負責的是「一眼知道這顆是什麼」,title 負責的是「游標停久一點看完整
      // 說明」;兩者不衝突,而取消 title 的代價是六處工具同時壞掉。
      title={title}
      data-effect-id={effectId}
      data-tooltip-label={label ?? title}
      data-tooltip-detail={title}
      // 「這一顆有短標籤」的明確記號。說明列的覆蓋率規則要能分辨「給了短標籤」
      // 與「退回整句 title」—— 否則那條規則永遠是綠的(前者才是要的狀態)。
      data-tooltip-short={label ? '1' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer no-drag',
        active ? 'bg-white/15 text-white' : 'text-studio-300 hover:bg-white/10 hover:text-white'
      )}
    >
      {children}
    </button>
  )
}

// ── 模式畫面 ──

/**
 * 章節標題渲染(捲動模式)。
 * 慣例(提詞機/字幕 UI):標題是「路標」不是台詞 —— 比正文小、半透明、上方留白拉開段落,
 * 且不顯示 Markdown 的 `#` 標記。標記字元仍留在 DOM(寬度 0 的 inline-block 內),
 * 因為跳章靠 DOM 文字長度對回原文位置;見 lib/teleprompter/chapterText.ts。
 */
/** 逐句/逐詞模式顯示時去掉章節標記「# 」(連續捲動由 renderChapterText 處理;2026-10-19 截圖發現逐句與逐詞會把 # 原樣顯示) */
/** 只由標點/空白組成 */
export const isPunctOnly = (t: string): boolean => /^[\s\p{P}]+$/u.test(t)

/**
 * 顯示用分組:短語開頭的標點(「,但不要」的「,」)與純標點短語(「。」)併到前一組尾端。
 * 不改引擎的短語索引(indices 記住每組包含哪些原短語),只改「畫在哪一塊」。
 */
export function groupPhrases(texts: string[]): Array<{ text: string; first: number; indices: number[] }> {
  const out: Array<{ text: string; first: number; indices: number[] }> = []
  texts.forEach((t, i) => {
    // 只搬「收尾」標點;開括號、開引號屬於後面的短語(「(note)」不能變成「Hello(」)
    const lead = /^[\s,.;:!?、，。；：！？)）」』】…]+/u.exec(t)?.[0] ?? ''
    const rest = t.slice(lead.length)
    const prev = out[out.length - 1]
    if (prev && lead.trim()) prev.text = prev.text.trimEnd() + lead.trim()
    if (rest) out.push({ text: prev || !lead ? rest : lead + rest, first: i, indices: [i] })
    else if (prev) prev.indices.push(i)
    else out.push({ text: t, first: i, indices: [i] })
  })
  // 切句器會在詞與句尾標點之間插空白(「只修一個地方 。」):顯示時拿掉收尾標點前的空白
  for (const g of out) g.text = g.text.replace(/\s+(?=[,.;:!?、，。；：！？)）」』】])/gu, '')
  return out
}

/** 超過這個字數才啟用分段容器(短稿一次排版只要幾 ms,不值得引入暖機狀態) */
export const LAZY_BLOCKS_MIN_CHARS = 8000

export const stripHeadingMark = (t: string): string => t.replace(/^\s*#{1,6}\s*/, '')

/**
 * lazyBlocks:把章節之間的正文包成 content-visibility block(見 overlay/lazyBlocks.ts)。
 * 只在**非跟讀**的連續捲動用:跟讀模式已經是逐 chunk 的 span,而且需要逐字精確位置。
 */
/**
 * 正文裡的換行怎麼畫(捲動表面是 white-space: pre-line):
 *   - 單一換行 = 換行(作者一行一句的節奏要保留);
 *   - 空行(連續兩個以上換行)= 段落間距 0.6em,而不是一整行空白 —— 字級 30px 時
 *     一整行空白是 45px,260px 高的浮層裡一段空行就佔掉五分之一,讀起來像斷掉;
 *   - 緊接在章節標題後面的換行 = 0 高度(標題本身已經有 margin)。
 * 換行字元**留在 DOM 裡**(包在 block span 裡、以 white-space: normal 摺掉):
 * 章節跳轉與跟讀定位都是以「原文字元位置 → DOM 文字節點」換算的(domOffsets),
 * 拿掉任何一個字元,後面所有位置都會錯一格。
 */
function renderParagraphs(text: string, afterHeading: boolean, keyBase: string): ReactNode {
  const parts = text.split(/((?:\r?\n){2,})/)
  if (parts.length === 1 && !(afterHeading && /^\r?\n/.test(text))) return text
  const out: ReactNode[] = []
  parts.forEach((part, j) => {
    if (!part) return
    if (j % 2 === 1) {
      out.push(
        <span key={`${keyBase}-g${j}`} data-para-gap="1" style={PARA_GAP_STYLE(j === 1 && afterHeading && parts[0] === '')}>
          {part}
        </span>
      )
      return
    }
    // 標題後面只有一個換行(沒有空行)時,它出現在正文開頭:同樣摺成 0 高度
    const lead = j === 0 && afterHeading ? /^\r?\n/.exec(part)?.[0] : undefined
    if (lead) {
      out.push(
        <span key={`${keyBase}-l`} data-para-gap="1" style={PARA_GAP_STYLE(true)}>
          {lead}
        </span>
      )
      out.push(part.slice(lead.length))
    } else out.push(part)
  })
  return out
}

/** 以全形標點收尾(字面帶半格空白)的短語 */
const FULLWIDTH_END = /[，。、；：！？」』）】〉》]$/u

const PARA_GAP_STYLE = (collapse: boolean): React.CSSProperties => ({
  display: 'block',
  height: collapse ? 0 : '0.6em',
  overflow: 'hidden',
  whiteSpace: 'normal'
})

export function renderChapterText(text: string, opts?: { lazyBlocks?: boolean }): ReactNode {
  const segs = splitChapterText(text)
  return segs.map((seg, i) => {
    if (seg.kind === 'text') {
      const afterHeading = i > 0 && segs[i - 1].kind === 'heading'
      if (!opts?.lazyBlocks) return <Fragment key={i}>{renderParagraphs(seg.text, afterHeading, String(i))}</Fragment>
      // 章節之間的正文再依長度切塊(blockSplit.ts):一整段十萬字的稿子原本是**一個**塊,
      // 每次重排都要整段重排。短的段落仍是一塊,DOM 與以前完全相同。
      const pieces = splitLongText(seg.text)
      return pieces.map((piece, k) => (
        <span
          key={`${i}-${k}`}
          data-cv-block="1"
          className="block"
          style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${Math.max(1, Math.ceil(piece.length / 20))}lh` }}
        >
          {renderParagraphs(piece, afterHeading && k === 0, `${i}-${k}`)}
        </span>
      ))
    }
    return (
      <span
        key={i}
        data-chapter-heading="1"
        className="block first:mt-0"
        style={{
          fontSize: '0.6em',
          lineHeight: 1.4,
          letterSpacing: '0.16em',
          opacity: 0.7,
          marginTop: '1.6em',
          marginBottom: '0.5em'
        }}
      >
        <span data-chapter-mark="1" style={{ display: 'inline-block', width: 0, overflow: 'hidden', verticalAlign: 'top' }}>
          {seg.mark}
        </span>
        {seg.title}
        {seg.eol}
      </span>
    )
  })
}

export function ScrollSurface({
  model,
  settings,
  onTogglePlay,
  scrollRef,
  followChunks,
  activeChunk,
  chunkElRef,
  onWheelAdjust,
  bottomInset = 0
}: {
  model: ScriptModel
  settings: AppSettings['overlay']
  onTogglePlay: () => void
  scrollRef: React.RefObject<HTMLDivElement | null>
  followChunks: FollowChunk[] | null
  activeChunk: number
  chunkElRef: (i: number, el: HTMLSpanElement | null) => void
  onWheelAdjust: (deltaY: number) => void
  /** 底部固定留白(px):章節徽章住在這一條,捲動的正文不會滑到它底下 */
  bottomInset?: number
}): JSX.Element {
  // 分段容器的分幀暖機(見 lazyBlocks.ts):改字級/行高/欄寬/視窗寬或換稿後,
  // 畫面外的 block 高度過期 → 每幀在預算內排幾塊,不讓任何一幀卡住捲動。
  const lazy = !followChunks && model.content.length >= LAZY_BLOCKS_MIN_CHARS
  useEffect(() => {
    const el = scrollRef.current
    if (!lazy || !el) return
    let cancel = (): void => undefined
    const restart = (): void => {
      cancel()
      markBlocksStale(el)
      cancel = startWarmBlocks(el)
    }
    restart()
    let lastW = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== lastW) {
        lastW = el.clientWidth
        restart()
      }
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancel()
    }
  }, [lazy, scrollRef, model.content, settings.fontSize, settings.lineHeight, settings.columnChars])

  return (
    <div
      ref={scrollRef}
      data-scroll-surface="1"
      // 鍵盤可聚焦（Tab）才能用方向鍵捲動；沒有它，只用鍵盤的人完全進不到講稿區（axe：scrollable-region-focusable）
      tabIndex={0}
      role="region"
      aria-label="講稿內容"
      className="min-h-0 flex-1 cursor-pointer overflow-y-auto px-7 py-5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-studio-300"
      style={{ scrollbarWidth: 'none', marginBottom: bottomInset }}
      onClick={followChunks ? undefined : onTogglePlay}
      onWheel={(e) => onWheelAdjust(e.deltaY)}
    >
      <div
        className="tp-text font-medium text-studio-100 select-none"
        style={{
          fontSize: settings.fontSize,
          lineHeight: settings.lineHeight,
          textShadow: '0 1px 6px rgba(0,0,0,0.85), 0 0 2px rgba(0,0,0,0.9)',
          // 字間距設定走 --tp-letter-spacing(OverlayApp 根);0.02em 是未設定的舊基線
          letterSpacing: 'var(--tp-letter-spacing, 0.02em)',
          // 保留作者的換行與空行(編輯器明說「空行會作為段落分隔」)。原本換行被折成
          // 空白,一行一句寫好的稿在主要的捲動模式裡變成一整片字牆,中文句間還多出空格。
          // 連續空白仍會合併(pre-line),貼上來的縮排不會撐出奇怪的空隙。
          whiteSpace: 'pre-line',
          ...(settings.columnChars > 0
            ? { maxWidth: columnMaxWidthPx(settings.columnChars, settings.fontSize), marginInline: 'auto' }
            : {})
        }}
      >
        {followChunks
          ? followChunks.map((chunk, i) => {
              const isActive = i === activeChunk
              const isRead = activeChunk >= 0 && i < activeChunk
              return (
                <span
                  key={i}
                  ref={(el) => chunkElRef(i, el)}
                  className={cn(
                    'transition-colors duration-300',
                    isActive && 'rounded bg-white/15',
                    // 已讀回退到 studio-400 而不是 studio-500:500 階在黑底上
                    // 只有 2.9:1,而這一行是**文字**(不是裝飾)。退回一階仍然讀得出
                    // 「這句已經過去了」,又過得了 domAudit 的對比規則。
                    isRead && 'text-studio-400'
                  )}
                >
                  {renderChapterText(chunk.text + chunk.breakAfter)}
                </span>
              )
            })
          : renderChapterText(model.content, { lazyBlocks: model.content.length >= LAZY_BLOCKS_MIN_CHARS })}
      </div>
      {/* 尾端留白:讓最後一行能捲過導讀線。語速換算捲速時要扣掉它(data-scroll-tail,見 useTeleprompterEngine) */}
      <div className="h-[40vh]" data-scroll-tail="" />
    </div>
  )
}

/**
 * 正文用的字級 = 使用者字級 × 縮放係數(--fit,由 FitColumn 量出來寫進去)。
 * 所有 FitColumn 內的字級都要走這個函式,否則該段文字不會跟著縮。
 */
export const fitPx = (px: number): string => `calc(var(--fit, 1) * ${px}px)`

/** 縮到最小也不低於這個字級(再小就不是提詞了;放不下的部分由 overflow-hidden 裁掉,不會蓋到工具列) */
const FIT_MIN_PX = 14

/**
 * FitColumn — 逐句 / 重點 / 逐詞三個「單頁式」表面的正文容器。
 *
 * 2026-10-18 旅程體驗抓到的缺陷:原本是 `flex-col justify-center`,內容比容器高時
 * 往**上下兩側**溢出 —— 720×260、字級 30 的逐句短語,文字上緣進到工具列(10 顆按鈕 9 顆被
 * 文字蓋住,連真實滑鼠都點不到,使用者出不了這個模式)。
 *
 * 修法三件事:
 *   1. 容器 overflow-hidden:再怎麼樣都不會蓋到容器之外(工具列在容器之外)。
 *   2. 安全置中:內層用 `my-auto` 而不是父層 justify-center —— 放得下時置中,放不下時
 *      貼齊頂端而不是兩邊溢出。
 *   3. 依可用高度自動縮字:量內層高度,超過容器就把 --fit 往下調(最多縮到 FIT_MIN_PX)。
 *      這個量測在 useLayoutEffect 裡同步完成,瀏覽器畫出來之前就定案,不會閃一下大字。
 *      每次 render 都重量(內容換句、視窗改尺寸、字級改都會重量),從 1 開始往下收斂。
 */
export function FitColumn({
  fontSize,
  className,
  children
}: {
  /** 使用者設定的字級(用來算「縮到不低於 FIT_MIN_PX」的係數下限) */
  fontSize: number
  className?: string
  children: ReactNode
}): JSX.Element {
  const outerRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)

  const fit = (): void => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner) return
    const cs = getComputedStyle(outer)
    const avail = outer.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    const minScale = Math.min(1, FIT_MIN_PX / Math.max(1, fontSize))
    let s = 1
    inner.style.setProperty('--fit', '1')
    for (let k = 0; k < 6; k++) {
      const need = inner.offsetHeight
      if (need <= avail + 0.5 || s <= minScale) break
      s = Math.max(minScale, s * (avail / need) * 0.97)
      inner.style.setProperty('--fit', String(s))
    }
  }

  useLayoutEffect(fit)

  // 視窗縮放(使用者拖大小)也要重量;內容沒變所以上面的 effect 不會觸發
  useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => fit())
    ro.observe(outer)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontSize])

  return (
    <div ref={outerRef} className={cn('flex min-h-0 flex-1 flex-col overflow-hidden px-7 py-4', className)}>
      <div ref={innerRef} className="my-auto">
        {children}
      </div>
    </div>
  )
}
export function PhraseSurface({
  model,
  state,
  fontSize
}: {
  model: ScriptModel
  state: EngineState
  fontSize: number
}): JSX.Element {
  const phrases = model.phrases[state.sentenceIndex] ?? []
  const nextSentence = model.sentences[state.sentenceIndex + 1] ?? null
  // 預讀:當前步驟將在 500ms 內結束時,先亮起下一短語
  const readAhead =
    state.status === 'playing' &&
    state.stepDurationMs - state.stepElapsedMs <= PhraseVisuals.UPCOMING_PHRASE_ADVANCE_MS

  return (
    <FitColumn fontSize={fontSize}>
      {/* 行寬鎖 30-35 字(W3C 中文排版甜蜜點),一眼掃完不動頭 */}
      <div
        data-phrase-text="1"
        className="tp-text flex max-w-[32em] flex-wrap gap-x-3 gap-y-1 font-semibold select-none"
        style={{ fontSize: fitPx(fontSize), lineHeight: PhraseVisuals.LINE_HEIGHT }}
      >
        {groupPhrases(phrases.map((p) => p.text)).map((g) => {
          // 標點併入前一個短語顯示(避免「說話 。」與行首孤立的「。」);高亮仍依原短語索引
          const i = g.first
          const isActive = g.indices.includes(state.phraseIndex)
          const isNext = readAhead && g.indices.includes(state.phraseIndex + 1) && !isActive
          const opacity = isActive
            ? PhraseVisuals.ACTIVE_PHRASE_OPACITY
            : isNext
              ? PhraseVisuals.UPCOMING_PHRASE_OPACITY
              : i < state.phraseIndex
                ? PhraseVisuals.PREV_LINE_OPACITY
                : PhraseVisuals.NEXT_LINE_OPACITY
          return (
            <span
              key={i}
              className="transition-opacity duration-150"
              style={{
                opacity,
                color: isActive ? '#fff' : isNext ? 'var(--color-studio-300)' : undefined,
                textShadow: '0 1px 3px rgba(0,0,0,0.85), 0 0 8px rgba(0,0,0,0.5)',
                // 全形標點本身就帶半格空白:句讀結尾的短語再加 gap-x-3,「五分鐘，＋空格＋帶你」的
                // 間隔是其他短語的兩倍,讀起來像多斷了一拍。收掉標點自帶的那半格。
                marginRight: FULLWIDTH_END.test(g.text) ? '-0.35em' : undefined
              }}
            >
              {i === 0 ? stripHeadingMark(g.text) : g.text}
            </span>
          )
        })}
      </div>
      {nextSentence && (
        <div
          className="mt-3 truncate border-t border-studio-rule pt-2 text-studio-400 select-none"
          style={{ fontSize: fitPx(Math.max(14, fontSize * 0.55)) }}
          title={nextSentence}
        >
          下一句：{stripHeadingMark(nextSentence)}
        </div>
      )}
    </FitColumn>
  )
}

export function BulletSurface({
  model,
  state,
  fontSize
}: {
  model: ScriptModel
  state: EngineState
  fontSize: number
}): JSX.Element {
  const bullet = model.bullets[state.bulletIndex]

  if (!bullet) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center text-sm text-studio-400 select-none">
        此講稿無法切出重點
      </div>
    )
  }

  return (
    <FitColumn fontSize={fontSize * 1.05} className="select-none">
      <div
        data-bullet-title="1"
        className="font-semibold text-white"
        style={{ fontSize: fitPx(fontSize * 1.05), lineHeight: 1.7, textShadow: '0 1px 6px rgba(0,0,0,0.85)' }}
      >
        {bullet.title}
      </div>
      {bullet.subPoints.length > 0 && (
        <ul className="tp-text mt-2 space-y-1 text-studio-300" style={{ fontSize: fitPx(Math.max(14, fontSize * 0.58)) }}>
          {bullet.subPoints.map((sp, i) => (
            <li key={i} className="flex gap-1.5">
              <span className="text-studio-400">•</span>
              <span>{sp}</span>
            </li>
          ))}
        </ul>
      )}
      <div data-bullet-page="1" className="mt-3 text-[10px] tabular-nums text-studio-400">
        {state.bulletIndex + 1} / {model.bullets.length} ・ ← → 切換
      </div>
    </FitColumn>
  )
}

/**
 * 貼鏡模式表面(v3 TeleprompterGazeSurface 的幾何錨定 lite 版):
 * 當前行鎖定在鏡頭下方 ~2° 視角的 camera band,下面依 0.62/0.38 淡出預讀。
 * 文字距鏡頭 <5cm 時眼球偏轉角極小,錄出來就像直視鏡頭。
 */
export function LensSurface({
  model,
  state,
  displayMode,
  suppressBottom
}: {
  model: ScriptModel
  state: EngineState
  displayMode: OverlayDisplayMode
  /** 貼鏡提示(lensHint)顯示的 6 秒內收起底部預讀行 —— 提示與預讀是絕對定位
   *  的同一段高度,疊印在一起兩行都讀不了(提示是暫態,預讀下一輪還會回來)。 */
  suppressBottom?: boolean
}): JSX.Element {
  if (displayMode === 'bullet') {
    const bullet = model.bullets[state.bulletIndex]
    const next = model.bullets[state.bulletIndex + 1]
    return (
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-1.5 select-none">
        <div className="font-semibold leading-snug text-studio-300 reading-shadow" style={{ fontSize: LENS_BODY_FONT_PX }}>
          {bullet?.title ?? '—'}
        </div>
        {bullet && bullet.subPoints.length > 0 && (
          <div className="mt-0.5 truncate text-[11px] text-studio-400" style={{ opacity: 0.8 }} title={bullet.subPoints[0]}>
            {bullet.subPoints[0]}
          </div>
        )}
        {!suppressBottom && (
          <div className="mt-auto truncate pb-1.5 text-[11px] text-studio-400" style={{ opacity: 0.7 }} title={`下一點：${next?.title ?? '（結束）'}`}>
            下一點：{next?.title ?? '（結束）'}
          </div>
        )}
      </div>
    )
  }

  if (displayMode === 'karaoke') {
    const words = model.karaokeWordChunks[state.karaokeChunkIndex] ?? []
    const spacing = model.karaokeTokenSpacing[state.karaokeChunkIndex]
    const nextChunk = model.karaokeChunks[state.karaokeChunkIndex + 1]
    return (
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-1.5 select-none">
        {/* 詞距只留在原文有空白的邊界:逐字切出來的中文字序列若套 gap,
            字與字之間會被拉開 6px,整行讀起來像被拆散。 */}
        <div className="tp-text flex flex-wrap font-semibold leading-snug reading-shadow" style={{ fontSize: LENS_BODY_FONT_PX }}>
          {words.map((w, i) => (
            <span
              key={i}
              className={tokenGapAt(spacing, i + 1) ? 'mr-1.5' : undefined}
              style={{
                color:
                  i === state.karaokeWordIndex
                    ? '#fff'
                    : i < state.karaokeWordIndex
                      ? 'var(--color-studio-300)'
                      : 'var(--color-studio-400)'
              }}
            >
              {w.startsWith('#') ? stripHeadingMark(w) : w}
            </span>
          ))}
        </div>
        {!suppressBottom && (
          <div className="mt-auto truncate pb-1.5 text-[11px] text-studio-400" style={{ opacity: 0.7 }} title={`下一詞組：${nextChunk ?? '（結束）'}`}>
            下一詞組：{nextChunk ?? '（結束）'}
          </div>
        )}
      </div>
    )
  }

  // phrase / scroll:上下文 ±1 句 + 當前句 band(DESIGN_RESEARCH P0-1)
  //
  // ── 為什麼上一句在 band **上方**、而且永遠佔位 ──
  // 讀序自上而下:上一句 → 當前句(band) → 下一句。上一句行用 min-h 固定幾何
  // (第一句時沒有上一句,列仍在),band 頂緣因此恆在 LENS_BAND_TOP_PX ——
  // 那是凝視偏移角的一半(另一半是錨點距螢幕上緣),改行數/行距必須同步改
  // overlayShapes 的常數,不然設定頁的角度會安靜地謊報。
  //
  // ── 行寬 30–34 字/行 ──
  // 由 LENS_SIZE=640 與 LENS_BODY_FONT_PX=19 決定((640−32)/19 ≈ 32),
  // 守在 overlayShapes.test.ts。舊寬 420 只有約 20 字,而且放不下上下文行。
  const phrases = model.phrases[state.sentenceIndex] ?? []
  const prevSentence = model.sentences[state.sentenceIndex - 1] ?? null
  const nextSentence = model.sentences[state.sentenceIndex + 1] ?? null
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pt-1.5 select-none">
      <div
        className="min-h-[23px] truncate leading-snug text-studio-300 reading-shadow"
        style={{ fontSize: LENS_CONTEXT_FONT_PX, opacity: 0.5 }}
        title={prevSentence ?? undefined}
      >
        {prevSentence}
      </div>
      <div
        className="tp-text flex min-h-0 flex-1 flex-wrap gap-x-2 overflow-hidden font-medium leading-snug reading-shadow"
        style={{ fontSize: LENS_BODY_FONT_PX }}
      >
        {phrases.map((p, i) => (
          <span
            key={i}
            style={{
              color: i === state.phraseIndex ? '#fff' : undefined,
              opacity:
                i === state.phraseIndex
                  ? 1
                  : i === state.phraseIndex + 1
                    ? 0.62
                    : i < state.phraseIndex
                      ? 0.22
                      : 0.38
            }}
          >
            {p.text}
          </span>
        ))}
      </div>
      {!suppressBottom && (
        <div
          className="truncate pb-1.5 leading-snug text-studio-300 reading-shadow"
          style={{ fontSize: LENS_CONTEXT_FONT_PX, opacity: 0.7 }}
          title={nextSentence ? `下一句：${nextSentence}` : undefined}
        >
          下一句：{nextSentence ?? '—'}
        </div>
      )}
    </div>
  )
}

export function KaraokeSurface({
  model,
  state,
  fontSize
}: {
  model: ScriptModel
  state: EngineState
  fontSize: number
}): JSX.Element {
  const words = model.karaokeWordChunks[state.karaokeChunkIndex] ?? []
  const spacing = model.karaokeTokenSpacing[state.karaokeChunkIndex]
  const totalChunks = model.karaokeChunks.length

  return (
    <FitColumn fontSize={fontSize} className="select-none">
      {/* 同 LensSurface:詞距只留在原文有空白的邊界(見 karaokeTokenSpacing) */}
      <div
        data-karaoke-text="1"
        className="tp-text flex flex-wrap gap-y-0.5 font-semibold"
        style={{ fontSize: fitPx(fontSize), lineHeight: PhraseVisuals.LINE_HEIGHT }}
      >
        {words.map((w, i) => {
          const done = i < state.karaokeWordIndex
          const active = i === state.karaokeWordIndex
          return (
            <span
              key={i}
              className={cn('transition-colors duration-100', tokenGapAt(spacing, i + 1) && 'mr-2')}
              style={{
                color: active ? '#fff' : done ? 'var(--color-studio-400)' : 'var(--color-studio-400)',
                textShadow: active
                  ? '0 0 12px rgba(255,255,255,0.35), 0 1px 6px rgba(0,0,0,0.85)'
                  : undefined
              }}
            >
              {w.startsWith('#') ? stripHeadingMark(w) : w}
            </span>
          )
        })}
      </div>
      <div className="mt-2 text-[10px] tabular-nums text-studio-400">
        {Math.min(state.karaokeChunkIndex + 1, totalChunks)} / {totalChunks}
      </div>
    </FitColumn>
  )
}

/**
 * 閱讀線:一條細橢圓線(無陰影),只在連續捲動顯示。
 * pointer-events:none,不影響點擊/拖曳/穿透。
 */
export function GuideLine({ pos, width }: { pos: number; width: number }): JSX.Element {
  return (
    <div
      data-guide-line="1"
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-6 rounded-full bg-warn-300/70"
      style={{ top: `${pos * 100}%`, height: width }}
    />
  )
}
