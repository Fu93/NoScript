import type { JSX } from 'react'
import { useEffect, useRef, useState } from 'react'
import { createOverlayPreview } from '../lib/overlayPreview'
import { ChevronRight, Loader2, Ruler, ScanEye, Trash2 } from 'lucide-react'
import { describeGazeStatus } from '../lib/gazeStatus'
import { GazeLockControls } from '../components/calibration/GazeLockControls'
import { cssDpiFromPhysical } from '@shared/edidSize'
import { ASSUMED_SCREEN_DPI, dpiErrorPercent, dpiFromSpec, dpiNeedsCorrection, loadScreenDpi, saveScreenDpi, type ScreenDpi } from '../lib/screenDpi'
import { useSettings } from '../lib/store'
import { COLUMN_CHARS_MAX, COLUMN_CHARS_MIN, clampColumnChars, clampGuidePos, clampGuideWidth, clampPlayCountdown, scrollLayout } from '@shared/scrollPace'
import { describeError } from '../lib/describeError'
import {
  clampPillScale,
  PILL_SCALE_MAX,
  PILL_SCALE_MIN,
  PILL_SCALE_STEP,
  pillKeywordCharsOf,
  pillSizeOf
} from '@shared/overlayShapes'
import { toast } from '../lib/toast'
import { hotkeyChoices, useHotkeyConflicts } from '../lib/hotkeys'
import { cn, formatDateTime } from '../lib/utils'
import type { AppSettings, GazeInfo } from '@shared/types'
import {
  MAX_PACE_CPM,
  MIN_PACE_CPM,
  PACE_STEP_CPM,
  READABLE_PACE_CPM,
  paceReadability,
  snapPace
} from '@shared/scrollPace'
import { Segmented } from '../components/Segmented'
import { BackupSection } from '../components/BackupSection'
import { AboutLine } from '../components/AboutLine'
import { DataTrustPanel } from '../components/DataTrustPanel'
import { buildIssueUrl, formatDiagnosticsReport } from '@shared/observability'
import { LOCAL_DATA_ITEMS, localDataLabel, type LocalDataItemId } from '@shared/localData'
import { reportError } from '../lib/reportError'
import { confirmDialog } from '../lib/confirm'
import { currentCounts } from '../lib/backup'
import { localWipeContextMessage, wipeRendererLocalData } from '../lib/wipeLocalData'
import { DENSITY_MODE_LABEL, suggestDisplayMode } from '../lib/densityAdvice'
import { SETTINGS_SECTIONS } from '../lib/settingsSections'
import { replayTour, TOUR_KEY } from '../lib/tour'
import { REC_COUNTDOWN_OFF_KEY } from '../lib/oneTimeHints'
import { OVERLAY_HINT_OFF_KEY } from '../lib/overlayHint'
import { captureProtectionNote, displayAccelerator, shareTestNote } from '@shared/platform'
import { rendererPlatform } from '../lib/rendererPlatform'
import { MAC_CAPTURE_BETA_LABEL, MAC_CAPTURE_BETA_WARNING, describeMacCapture, type MacCaptureStatus } from '@shared/macCapture'
// 「穿透中怎麼出來」的單一出處(浮層底欄、狀態點 title 也讀同一份)
import { clickThroughSwitchHint, usableEscapeKeys } from '../lib/clickThroughCopy'


/** 熱鍵欄位名稱 → 顯示名(衝突提示用) */
const HOTKEY_LABELS: Record<string, string> = {
  toggleOverlay: '顯示浮層',
  hideOverlay: '隱藏浮層',
  playPause: '播放 / 暫停',
  speedUp: '語速 +',
  speedDown: '語速 −',
  nextChapter: '下一章',
  prevChapter: '上一章'
}


/**
 * 把「哪一項 + 為什麼刪不掉」組成一句使用者看得懂的話。
 *
 * 名字取自 shared/localData 的 label —— 與畫面上那份「會被刪掉」的清單是
 * 同一份資料(理由見該檔檔頭):這裡若自己再寫一份字串,漂移的症狀就是
 * 「訊息說某項刪不掉,而那項根本不在清單上」。原始錯誤(EBUSY / EPERM)
 * 留在括號裡,回報時可以對照日誌。
 *
 * 後半句給了**兩個可行的下一步**,而不是只說「失敗了」:檔案被其他程式
 * 鎖住最常見的原因就是還有進程在用它,而重試或手動刪都在他的能力範圍內。
 */
function wipeFailureSentence(failed: Array<{ id: LocalDataItemId; detail: string }>): string {
  const parts = failed.map((f) => `${localDataLabel(f.id)}(${f.detail})`)
  return (
    `${parts.join('、')} 刪不掉，可能還留在這台電腦上。` +
    '檔案被別的程式鎖住時會這樣——請關閉 App 後再按一次，或用上面的「開啟記錄資料夾」' +
    '往上層找到 App 的資料夾手動刪除。'
  )
}

// 區塊目錄本體在 lib/settingsSections.ts(純模組,單元測試直接驗 id 與標題)。
// 這裡只 import:側欄、開始前檢查卡與設定頁必須用同一份 id。

/**
 * 一個設定區塊。
 *
 * id 有兩個消費者:(1) 頁首目錄的錨點跳轉, (2) 離線稽核用來驗
 * 「每個區塊都出現在目錄裡」—— 那就是加 id 的理由,不只是為了美觀。
 * scroll-mt-6:沒有它,跳過去的區塊上緣會被頁面頂端貼齊到看不見標題。
 */
/**
 * 「進階設定」折疊群組(第十一輪)。
 *
 * 為什麼:提詞浮層區塊有 20 幾個控制項、一頁 2000px 以上,而一般使用者只會碰
 * 模式、字級、速度、行距這幾個。把「很少調、調錯也看不出所以然」的項目
 * (精簡列大小、貼鏡錨點、字間距、定時捲動、欄寬、穿透、置頂)收起來,
 * 預設畫面才看得出重點;要用的人一步就展開。展開狀態記在 localStorage,
 * 調過的人下次不用再開一次。
 *
 * 用原生 <details>:鍵盤(Enter / Space)與螢幕閱讀器的展開/收合語意免費,
 * 不必自己維護 aria-expanded。
 */
function AdvancedGroup({
  id,
  summary,
  hint,
  children
}: {
  id: string
  summary: string
  hint: string
  children: React.ReactNode
}): JSX.Element {
  const key = `ai-tp.settings.adv.${id}`
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  return (
    <details
      data-settings-advanced={id}
      open={open}
      onToggle={(e) => {
        const next = (e.currentTarget as HTMLDetailsElement).open
        setOpen(next)
        try {
          localStorage.setItem(key, next ? '1' : '0')
        } catch {
          /* 隱私模式:這次不記就是了 */
        }
      }}
      className="group rounded-xl border border-ink-700 bg-ink-900/60"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-ink-100 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={15} className="shrink-0 text-ink-400 transition-transform duration-200 group-open:rotate-90" aria-hidden />
        <span>{summary}</span>
        <span className="min-w-0 truncate text-[11px] font-normal text-ink-400" title={hint}>{hint}</span>
      </summary>
      <div className="space-y-5 border-t border-ink-700 px-4 pb-4 pt-4">{children}</div>
    </details>
  )
}

function Section({
  id,
  title,
  desc,
  children
}: {
  id: string
  title: string
  desc?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <div id={id} data-settings-section={id} className="card scroll-mt-6 p-6">
      <div className="mb-5">
        {/*
         * 真正的標題元素,不是一個 div。
         *
         * 為什麼:這一頁 1264 行裡只有一個 <h1>(頁首的「設定」),九個區塊標題
         * 全部是 div.eyebrow —— 而螢幕閱讀器/輔助工具的「跳到下一個標題」是
         * 長頁唯一實用的導航方式,沒有標題元素時那條路等於不存在,只能從
         * 頂部那九顆 chip 一步一步來。.eyebrow 的樣式全部留在同一個 class 上,
         * 所以外觀不變(global.css 只對 h1/h2 加 letter-spacing)。
         */}
        <h2 className="eyebrow">{title}</h2>
        {desc && <div className="mt-0.5 text-xs text-ink-400">{desc}</div>}
      </div>
      <div className="space-y-5">{children}</div>
    </div>
  )
}

/**
 * 金鑰欄位的狀態說明。
 *
 * 為什麼需要:金鑰欄位在讀到安全儲存之前是 disabled 的,而「灰色不能打」與
 * 「壞掉了」在畫面上長得一模一樣 —— 使用者能做的最合理推論是後者。原本只有
 * 一個 `disabled={!secureKeysLoaded}` 與 `disabled:opacity-40`,沒有任何一句話
 * 說明它為什麼不能按、要等多久(見 docs/UX_FINDINGS.md P1-4)。
 *
 * 兩種狀態共用一個元件而不是各寫一次:它們是同一件事的兩個結局
 * (还在讀 / 讀不到),分開寫遲早會有一邊忘了更新。
 */
function KeyStatus({ loading, note }: { loading: boolean; note: string | null }): JSX.Element | null {
  if (loading) {
    return (
      <div data-key-status="loading" className="mt-1.5 text-[11px] text-ink-400">
        正在讀取已儲存的金鑰…（載入完成前先不開放編輯，避免空值把已存的金鑰蓋掉）
      </div>
    )
  }
  if (note) {
    return (
      <div data-key-status="unreadable" className="mt-1.5 text-[11px] leading-relaxed text-warn-600">
        {note}
      </div>
    )
  }
  return null
}

function Switch({
  checked,
  onChange,
  label,
  hint
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}): JSX.Element {
  return (
    <button
      // data-effect-id:頁面上有 8 個開關,而稽核要逐個驗「它真的翻了對應的設定」。
      // 用 label 當 key 也行,但 label 文案是產品會改的東西 —— 那一族的重複實例
      // 用同一個穩定 id 涵蓋,逐個對應的責任留給探針(它會列出 8 組 label→設定路徑)。
      data-effect-id="switch"
      onClick={() => onChange(!checked)}
      // 這是開關不是一般按鈕:螢幕閱讀器預設會報「按鈕」而完全不報狀態,
      // 使用者不知道現在是開還是關。role/aria-checked 是 toggle 的必要條件。
      role="switch"
      aria-checked={checked}
      // py-2 讓列高從 24px 拉到 40px。原本沒有任何內距,按鈕高度剛好等於
      // 視覺開關本身,文字與開關完全貼在一起,點目標也偏小。
      className="flex w-full items-center justify-between gap-4 py-2 text-left cursor-pointer"
    >
      <div>
        <div className="text-sm">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] text-ink-400">{hint}</div>}
      </div>
      <span
        className={cn(
          // 開狀態 = 一塊墨。關狀態必須看得出來在紙上(ink-700 的純填色在紙面上只有
          // 1.2:1,所以那一圈細線是必要的,不是裝飾) —— 開關的「現在是哪一邊」
          // 不能靠顏色深淺去猜。
          'relative h-6 w-11 shrink-0 rounded-full border transition-colors',
          checked ? 'border-ink-100 bg-ink-100' : 'border-ink-600 bg-ink-700'
        )}
      >
        <span
          className={cn(
            'absolute top-[1px] h-5 w-5 rounded-full bg-ink-850 shadow-sm transition-all',
            checked ? 'left-[21px]' : 'left-[1px]'
          )}
        />
      </span>
    </button>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  format,
  hint,
  band,
  marker,
  warning,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  /** 覆寫右側數值的顯示方式(例如倍率固定兩位小數:1.00× / 0.80×) */
  format?: (v: number) => string
  /**
   * 這一欄在哪些顯示模式下有作用。
   *
   * 為什麼需要它(而不是把說明寫在區塊標題上):提詞引擎的參數是**依模式分開**
   * 讀的 —— `tickScroll` 只讀 scrollSpeed、逐句/逐詞只讀 rate、重點要點是手動
   * 翻頁(見 lib/teleprompter/engine.ts 的 computeStepDuration)。也就是說
   * 無論現在是哪一種模式,畫面上**永遠有一顆拖了不會動的滑桿**,而先前它沒有
   * 任何提示告訴使用者這件事。試探性地拖它、確認沒反應、再懷疑提詞壞了,
   * 是這個畫面很容易製造的一次誤會。
   */
  hint?: string
  /**
   * 在軌道上畫出「有實證支持」的那一段（例:語速的可讀帶）。
   *
   * 為什麼是畫帶而不是夾限:這個帶的上界是**文獻說得過去**的最後一格,不是「不能
   * 超過的值」—— 有人真的就是把字級調很小在看。硬把滑桿停在那裡會拿掉他需要的
   * 功能,而不說一句話地讓他走進去是另一種不誠實。所以帶畫出來、值照樣能拉,
   * 越過帶就讓 `warning` 說話。
   */
  band?: { upto: number; label: string }
  /**
   * 在軌道上標一個**不屬於這支旋鈕**的參考值(例:校準量到的語速)。
   *
   * 為什麼需要:語速設定只落在 20 字/分的格線上,所以量到的 470 套用後是 480。
   * 這個落差不能只寫在校準頁 —— 使用者在**這裡**看到 480,而他記得自己量到 470。
   * 標記是唯讀的參照點:拖動旋鈕不會移動它(它代表那次量測,不是現在的值)。
   */
  marker?: { at: number; label: string }
  /** 值落在實證帶外時的提示（warn 色） */
  warning?: string | null
  onChange: (v: number) => void
}): JSX.Element {
  // 帶的右端佔全軌道多少——夾限過,免得壞掉的 min/max 讓它畫到軌道外
  const bandPct =
    band && max > min ? Math.min(100, Math.max(0, ((band.upto - min) / (max - min)) * 100)) : 0
  /**
   * 標記的位置。夾在 0–100 之間:量測值可能落在帶外(校準允許 60–480 的
   * 任意整數,而那和滑桿的範圍是同一條),夾限只是不讓它畫到軌道外。
   */
  const markerPct = marker && max > min ? Math.min(100, Math.max(0, ((marker.at - min) / (max - min)) * 100)) : 0
  /** 讀數的同一句話,給螢幕閱讀器 —— 見下面 aria-valuetext 的說明 */
  const valueText = format ? format(value) : `${value}${unit ?? ''}`
  return (
    <div>
      <div className="mb-2 flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-xs tabular-nums text-ink-400">{valueText}</span>
      </div>
      {(band || marker) && (
        <div className="mb-1 text-[10px] text-ink-500">
          {/*
           * 這一條**必須與下面的滑桿同寬**。
           *
           * 原本說明文字與這條並排(flex row),於是這條的寬度 = 整個欄寬 − 說明
           * 文字,實際在真實視窗量到 504px,而滑桿是 654px。帶與標記都畫在這條上,
           * 所以「你量到 470」的刻度落在滑桿的 75% 處 —— 視覺上像量到 376,而它與
           * 滑桿拇指的位置差 154px。改成說明文字排在軌道下面,寬度就與 input(w-full)
           * 一致,剩下的殘差只有原生拇指的半徑(18px 拇指 → 兩端各 ≤9px,而刻度
           * 就落在拇指底下)。
           */}
          <div className="relative h-1 w-full rounded-full bg-ink-800">
            {band && (
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-ok-500"
                style={{ width: `${bandPct}%` }}
              />
            )}
            {marker && (
              <div
                // 2px 而不是 1px:在 4px 高的軌道上 1px 幾乎看不見
                className="absolute inset-y-0 w-0.5 bg-ink-300"
                style={{ left: `calc(${markerPct}% - 1px)` }}
                title={marker.label}
                data-effect-id="slider-marker"
              />
            )}
          </div>
          {/* 帶的說明與標記的說明排在同一列:兩者都在講「軌道上那個位置」 */}
          <div className="mt-0.5 tabular-nums">
            {[band?.label, marker?.label].filter(Boolean).join(' · ')}
          </div>
        </div>
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        // 上方的 label 是視覺文字,不會自動成為表單控制的無障礙名稱
        aria-label={label}
        // 單位只存在於視覺讀數裡時,螢幕閱讀器只會唸「480」—— 是字/分、px
        // 還是倍率看不出來(APG:aria-valuetext 就是把單位接上去的地方)。
        aria-valuetext={valueText}
        // 命中帶高度由 global.css 的 `input[type='range']` 決定(已 22 → 28px,
        // 第四輪 P2-2)。不要在這裡加 h-7 之類的高度 class:元素特異度
        // (0,1,1) 高於 Tailwind 的 (0,1,0),加了也不會生效 —— 實測過。
        className="w-full cursor-pointer accent-ink-100"
      />
      {hint && <div className="mt-1.5 text-[11px] leading-relaxed text-ink-400">{hint}</div>}
      {warning && <div className="mt-1 text-[11px] leading-relaxed text-warn-600">{warning}</div>}
    </div>
  )
}

export default function SettingsPage({
  onNavigate,
  focusSection
}: {
  onNavigate?: (
    page: 'dashboard' | 'scripts' | 'calibration' | 'settings',
    section?: string
  ) => void
  /**
   * 「帶我去這一區」。
   *
   * 為什麼需要(這是這一輪在使用者旅程上找到的一個**做不到的建議**):
   * 側欄的熱鍵衝突鈕寫著「N 顆熱鍵沒有註冊成功 —— 到設定頁修改」,而快速鍵
   * 是七個區塊的**第五個** —— 按下去的人落在最頂端,然後要自己往下
   * 找。(原本還有「到設定 → AI 助理填入 API Key」這第二個例子;那一區隨功能
   * 一起移除之後,這條規則不變,只是少了一個受害者。)
   * 一句「去那裡改」若不能真的把人帶到那裡,它就只是一個願望。
   *
   * `at` 是一個**每次導航都不同的時間戳**:同一個區塊連按兩次也要能再次捲過去
   * (只傳 id 的話,第二次的值沒變 → effect 不重跑 → 什麼都不會發生)。
   */
  focusSection?: { id: string; at: number } | null
}): JSX.Element {
  // 欄位選擇器:兩百多個控制項的長頁,store 任何欄位(含 overlayVisible)變化
  // 都會重渲染整頁。update 是 store 上的穩定函式參照,分開訂閱。
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  // 更新待安裝的橫幅已經搬到 App 層(見 App.tsx 的 UpdateBanner 與 lib/update.ts):
  // 它原本只長在這裡,而使用者幾乎不會為了「看看有沒有更新」進設定頁 ——
  // 提示長在他不會去的地方,與靜默安裝是同一件事。
  const [sttApiKey, setSttApiKey] = useState('')
  const [secureKeysLoaded, setSecureKeysLoaded] = useState(false)
  /**
   * 安全儲存**沒有回應**時要說的那句話。
   *
   * 原本這個旗標只有兩個結局:讀到了(欄位解鎖)或拋錯(欄位解鎖 + toast)。
   * 但 IPC 也可能**永遠不回來**(主程序卡在磁碟或 safeStorage),那時欄位就
   * 一直灰著,沒有任何訊息、沒有任何出口 —— 使用者只能重開 App。
   * 所以給它一個上限:4 秒之後就當作「讀不到舊金鑰」,把欄位交還給使用者
   * (輸入新的一定覆蓋得了舊的,而「不能輸入」比「可能覆蓋」嚴重得多)。
   */
  const [secureKeysNote, setSecureKeysNote] = useState<string | null>(null)
  const secureKeysRef = useRef<Record<string, unknown>>({})
  const pendingKeysRef = useRef<Partial<Record<'sttApiKey', string>>>({})
  const keyTimersRef = useRef<Partial<Record<'sttApiKey', ReturnType<typeof setTimeout>>>>({})
  const keyWriteChainRef = useRef<Promise<void>>(Promise.resolve())
  const [simBusy, setSimBusy] = useState(false)
  // Mac Beta 進階擷取排除的最新狀態(只有 darwin 才會查)
  const [macStatus, setMacStatus] = useState<MacCaptureStatus | null>(null)
  useEffect(() => {
    if (rendererPlatform() !== 'darwin') return
    void window.api.macCaptureStatus().then(setMacStatus).catch(() => undefined)
  }, [])
  const [simShots, setSimShots] = useState<Array<{ label: string; dataUrl: string; hasOverlay: boolean }> | null>(null)
  const [gaze, setGaze] = useState<GazeInfo | null>(null)
  /** 螢幕實體尺度:尺量驗證 / 手動 / 96dpi 假設(Electron 不提供實體 mm,見 lib/screenDpi.ts) */
  const [screenDpi, setScreenDpi] = useState<ScreenDpi>(() => loadScreenDpi(typeof localStorage === 'undefined' ? undefined : localStorage))
  const [diagInch, setDiagInch] = useState('')
  /** 免輸入:主程序讀 EDID 的結果;undefined = 還沒回來,null = 讀不到/不合理 */
  const [edidDpi, setEdidDpi] = useState<ScreenDpi | null | undefined>(undefined)
  const [edidInfo, setEdidInfo] = useState<string>('')
  const [showManualDpi, setShowManualDpi] = useState(false)
  useEffect(() => {
    let alive = true
    void window.api.displaySize().then((r) => {
      if (!alive) return
      const dpi = r.ok && r.widthMm && r.nativePxW && r.scaleFactor ? cssDpiFromPhysical(r.widthMm, r.nativePxW, r.scaleFactor) : null
      setEdidDpi(dpi ? { cssDpi: dpi, source: 'edid' } : null)
      if (r.ok) setEdidInfo(`${Math.round((r.widthMm ?? 0))}×${Math.round(r.heightMm ?? 0)} mm`)
    }).catch(() => alive && setEdidDpi(null))
    return () => { alive = false }
  }, [])
  // 有效 dpi:手動/手填 > EDID > 假設
  const effectiveDpi: ScreenDpi = screenDpi.source !== 'assumed' ? screenDpi : edidDpi ?? ASSUMED_SCREEN_DPI
  const [dpiDraft, setDpiDraft] = useState('')
  const applyDpi = (d: ScreenDpi | null): void => {
    const next = d ?? ASSUMED_SCREEN_DPI
    setScreenDpi(next)
    saveScreenDpi(typeof localStorage === 'undefined' ? undefined : localStorage, d)
  }
  // 離開設定頁:縮圖一併丟棄(不留在記憶體)
  useEffect(() => () => setSimShots(null), [])
  /**
   * 「刪除所有本機資料」正在跑。
   *
   * 為什麼需要:這個動作會先清 renderer 的儲存(IndexedDB / localStorage /
   * 模型快取)再叫 main 刪檔,兩段都是非同步,而中間那幾百毫秒畫面上什麼都
   * 不會變 —— 一顆按下去沒反應的鈕會讓使用者再按一次。而第二次會撞上
   * confirmDialog 的「同一時間只會有一個」規則(見 lib/confirm.ts):前一個
   * 以 false 結算,於是那個確認框會憑空消失。
   */
  const [wiping, setWiping] = useState(false)
  /** 目前捲到哪一區(給目錄 chip 的「現在位置」用) */
  const [currentSection, setCurrentSection] = useState<string | null>(null)
  /** 觀測帶裡的區塊(IntersectionObserver 只回「變化的那些」,所以要自己記集合) */
  const inBandRef = useRef<Set<string>>(new Set())

  /**
   * 目錄的「現在位置」:用一條靠近頁面上方的簿帶決定哪一區是主場。
   *
   * 為什麼用 IntersectionObserver 而不是 scroll 事件:這一頁十二個區塊、兩百多個
   * 控制項,而 scroll 監聽要在**每一個捲動頁面**上算十二次 getBoundingClientRect ——
   * 長演講時浮層主視窗就在旁邊,沒必要讓一個指示器跟它搶主線程。
   *
   * rootMargin 的 -10%/-80% 就是那條簿帶:上緣 10% 到 20% 之間。落在裡面的
   * 區塊像素數最多一個;真的一個都沒有時(例如高速捲動的畫面中間)**不歸零** ——
   * 指示器閃一下再回來比短暫停在上一區更難看,而它只是方向感,不是狀態。
   */
  // 只在「settings 從無到有」時建立一次:樂觀合併讓每次 patch 都換新根物件,
  // 把 settings 物件放進依賴的話,拖任何一顆滑桿都會拆掉重建 observer +
  // 全頁 getBoundingClientRect 掃描,而這裡只需要「區塊已經渲染出來」這個事實。
  const sectionsReady = settings != null
  useEffect(() => {
    // 區塊要等 settings 載入之後才在畫面上(在那之前整頁是「載入中…」)
    if (!sectionsReady) return
    const els = SETTINGS_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (e): e is HTMLElement => e !== null
    )
    if (els.length === 0) return

    /**
     * **進頁時的第一格。**
     *
     * 獨立 UI/UX 實測(scripts/verify-ui-live.mjs)在最小視窗上抓到:剛從側欄
     * 進這一頁時,九顆 chip **没有任何一顆是「現在位置」** —— 簿帶在 10%–20%,
     * 而頁首那條是 h1 + 目錄卡,第一個區塊的頂端還在簿帶**下方**,所以觀察器的
     * 集合是空的。使用者剛到這一頁看到九顆一模一樣的 chip,而這正是這個指示器
     * 要解決的事(「按過 chip 與沒按過在看畫面上一模一樣」)。
     *
     * 不歸零的規則(見下方)是給**高速捲動**用的:畫面停在兩區之間時不要閃。
     * 但「剛進來、一個都沒進帶」不是那個情況,而是「還沒看到第一區的標題」——
     * 那時正確的答案是**第一區**(他正要去讀的地方)。
     */
    const scroller = els[0].closest('main')
    const bandBottom =
      (scroller?.getBoundingClientRect().top ?? 0) + (scroller?.clientHeight ?? window.innerHeight) * 0.2
    let initial = SETTINGS_SECTIONS[0]?.id ?? null
    for (const s of SETTINGS_SECTIONS) {
      const el = document.getElementById(s.id)
      if (el && el.getBoundingClientRect().top <= bandBottom) initial = s.id
    }
    setCurrentSection(initial)

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inBandRef.current.add(e.target.id)
          else inBandRef.current.delete(e.target.id)
        }
        const top = SETTINGS_SECTIONS.find((s) => inBandRef.current.has(s.id))
        if (top) setCurrentSection(top.id)
      },
      { rootMargin: '-10% 0px -80% 0px' }
    )
    els.forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [sectionsReady])

  /**
   * 從別頁指定的「帶我去這一區」(見 props 的 focusSection)。
   *
   * 為什麼不是改網址 hash:主視窗的 hash 已經被 App.tsx 拿去記頁面(#/settings),
   * 在這裡動它會把頁面路由踢掉(目錄 chip 的註解記的是同一個坑)。
   */
  useEffect(() => {
    if (!focusSection) return
    const el = document.getElementById(focusSection.id)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setCurrentSection(focusSection.id)

    /**
     * **補正:平滑捲動的終點會被「捲動期間的版面變動」抹掉。**
     *
     * 實測(e2e/settings-section-nav.spec.ts 的第一版):從總覽頁指定區塊
     * 進來,settle 之後那一區的 top 停在 373px,而不是它的
     * `scroll-mt-6`(24px)—— 使用者看到的是「按了之後我在設定頁,但不知道
     * 它在指哪裡」。
     *
     * 成因不是捲動壞了,是它到得太早:這一頁進來之後還有東西在把下面的內容
     * 推高或拉矮 —— 金鑰狀態列要等 safeStorage 回來才 settle、語音模型的下載
     * 進度列會長高 —— 而 `scrollIntoView` 的平滑動畫算的是**開始那一刻**的終點。
     * 版面一變,目標位置就不在那裡了(這就是「平滑捲動 + 非同步載入」的標準
     * 病)。
     *
     * 所以不是「捲一次就好」,而是「捲過去、等它停、再看一眼」:兩次檢查分別
     * 在動畫結束前後(400ms / 1200ms),真的偏了就瞬時抩到定位(不帶 behavior
     * 的 scrollIntoView 是瞬時的,而且會取消還在跑的平滑動畫)。
     * 容忍值 60px 不是隨便挑的:這個區塊自己會長高長矮,而「差 60px」在
     * 1300 行的頁面上仍在同一眼的範圍內;差 300px 就不是了。
     */
    const scroller = el.closest('main')
    const anchor = () =>
      el.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0)
    const TOLERANCE_PX = 60
    const passes = [400, 1200]
    const timers = passes.map((delay) =>
      window.setTimeout(() => {
        if (Math.abs(anchor() - 24) > TOLERANCE_PX) el.scrollIntoView({ block: 'start' })
      }, delay)
    )
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [focusSection])

  // 凝視錨點狀態(DESIGN_RESEARCH P0-1):進頁時取一次 —— App 的路由是條件渲染,
  // 離開再回來就是重新掛載,所以在浮層裡「◎ 鎖定」之後重開設定頁就會看到新值。
  useEffect(() => {
    let alive = true
    void window.api.overlayGazeInfo().then((g) => {
      if (alive) setGaze(g)
    })
    return () => {
      alive = false
    }
  }, [])

  /**
   * **作業系統層級註冊失敗的熱鍵。**
   *
   * 上一行的重複偵測只看得見「自己和自己衝突」。但熱鍵更常是
   * **被別的程式佔走** —— Ctrl+Alt+T 這種組合在 Windows 上很容易撞到
   * 常駐軟體,而 Alt+Up / Alt+Down 是某些視窗管理器的標準鍵。
   * main 端 `globalShortcut.register` 會回 false 並記進 state.hotkeyConflicts,
   * 但那個值**從來沒有被任何畫面讀過**。
   *
   * 結果:設定頁寫著「全域熱鍵，任何應用程式上方都有效」,
   * 使用者挑了一組組合、存檔成功、設定看起來完全正常 ——
   * 按下去什麼都不發生,而且沒有任何地方告訴他為什麼。
   * 這種故障在每一個 DOM 稽核裡都長得跟正常的一模一樣。
   *
   * 這是 audit:effects 抓到的(它量的是「按了之後系統有沒有變」)。
   */
  const hotkeyConflicts = useHotkeyConflicts()

  // 讀取金鑰的保險絲:讀得到就沒有這回事,沒回應時讓欄位自己解鎖(理由見上)。
  useEffect(() => {
    if (secureKeysLoaded) return
    const t = setTimeout(() => {
      setSecureKeysNote('讀不到已儲存的金鑰（安全儲存沒有回應）—— 直接輸入新的即可，會以你輸入的為準。')
      setSecureKeysLoaded(true)
    }, 4000)
    return () => clearTimeout(t)
  }, [secureKeysLoaded])

  /**
   * **每次熱鍵設定改變都要重新問一次。**
   *
   * 第一版只在 mount 時讀一次 `appInfo().hotkeyConflicts`，而 main 是在
   * `SettingsSet` 之後重新註冊熱鍵的 —— 所以使用者把衝突的那幾顆改掉之後，
   * 畫面還是拿著**舊的那份名單**。
   *
   * 後果比沒有提示更糟：
   *   1. 使用者已經修好了，警告卻還說「6 顆熱鍵沒有註冊成功」，
   *      而且列的是他已經改掉的組合 —— 他會以為自己的修改沒生效。
   *   2. 反查「這顆是哪個功能」時，`settings.hotkeys` 已經是新的了，
   *      用舊名單去比對永遠比不到，於是每顆都退化成一串按鍵代碼。
   *
   * 這個缺陷是 audit:effects 抓到的：它的熱鍵探針為了驗「熱鍵下拉有沒有
   * 效果」會把組合改掉，於是快照與現況對不上 —— 訊息裡明明白白寫著
   * 「有 6 顆」而列出的組合和當下的設定無關。
   */
  // 熱鍵衝突的取得與新鮮度已經抽到 lib/hotkeys.ts —— 同一份判斷現在有三個
  // 使用端(這裡、側欄提示、總覽頁 footer),留在這裡就會變成三份會漂移的實作。
  // watcher 本身由 App.tsx 掛一次(依賴 settings.hotkeys),這裡只讀結果。


  /**
   * 安全金鑰讀不到時的 fallback 值,直接從 settings 取。
   *
   *   提成具名的值(而不是在 effect 裡寫 settings.xxx):依賴陣列本來就列的是
   *   這個欄位,讓 effect 內文也用同一組名稱,「什麼變了才重讀金鑰」才是
   *   一句看得出來、也驗得出來的話 —— 而不是「依賴兩個欄位、內文卻讀整個物件」。
   */
  const sttKeyFallback = settings?.stt.cloud.apiKey
  /** 設定還沒回來之前不讀金鑰。store 初始是 `null` 不是 `undefined`
   *  (見 lib/store.ts),寫 `!== undefined` 會讓守衛永遠為真 —— 那是死碼。 */
  const settingsLoaded = settings != null

  useEffect(() => {
    if (!settingsLoaded) return
    let mounted = true
    void window.api.keysGet().then((keys) => {
      if (!mounted) return
      const stored = keys ?? {}
      secureKeysRef.current = stored
      const pending = pendingKeysRef.current
      setSttApiKey(
        typeof pending.sttApiKey === 'string'
          ? pending.sttApiKey
          : typeof stored.sttApiKey === 'string'
            ? stored.sttApiKey
            : sttKeyFallback ?? ''
      )
      setSecureKeysLoaded(true)
    }).catch((err) => {
      if (!mounted) return
      setSecureKeysLoaded(true)
      toast.error(`讀取安全金鑰失敗。${describeError(err)}`)
    })
    return () => {
      mounted = false
    }
  }, [settingsLoaded, sttKeyFallback])

  /**
   * 存金鑰去作業系統安全儲存(safeStorage)。
   *
   * 為什麼改成 debounce 而不是只有 onBlur:
   *   原本兩個金鑰欄位是「離開欄位才存」,而同一頁其他 14 個欄位都是
   *   onChange 立刻存。使用者的實際動作是「打完金鑰 → 直接關掉視窗」——
   *   那個 blur 事件不一定會發生(金鑰沒送到焦點的情況下關窗、App 被關閉、
   *   系統直接結束行程),於是他輸入的字**整個遺失,而且沒有任何提示**。
   *   使用者下次打開會看到空的金鑰欄位,以為自己記錯了。
   *   這是「改了但沒存」裡最貴的一種:它牽涉使用者付費的東西,而且使用者
   *   不會收到任何回饋。
   *
   * 為什麼 debounce 而不是每敲一個字就寫一次:
   *   金鑰是十幾個字,每敲一個字都過一次 IPC + safeStorage 加密是不必要的負擔
   *   (而 Windows DPAPI 每次呼叫都不便宜)。600ms 讓「停頓」才寫,
   *   使用者打完字繼續動作時已經存好了。
   *
   * **blur 時仍然立刻寫一次**:debounce 會讓「打完直接關窗」的最後一段
   *   有機會落在計時器裡來不及寫,所以 blur 是最後一道保險。
   */
  const writeSecureKey = (name: 'sttApiKey', value: string): void => {
    if ((secureKeysRef.current[name] ?? '') === value) {
      delete pendingKeysRef.current[name]
      return
    }
    // Serialize full-object writes and merge at execution time. Keep the ref as the
    // last successfully persisted object: failed writes must remain retryable, and
    // independently edited keys must never overwrite one another.
    keyWriteChainRef.current = keyWriteChainRef.current
      .then(async () => {
        // A newer keystroke may have superseded this queued debounce/blur write.
        if (pendingKeysRef.current[name] !== value) return
        if ((secureKeysRef.current[name] ?? '') === value) {
          if (pendingKeysRef.current[name] === value) delete pendingKeysRef.current[name]
          return
        }
        const next = { ...secureKeysRef.current, [name]: value }
        const ok = await window.api.keysSet(next)
        if (!ok) {
          toast.error('作業系統安全儲存不可用，API 金鑰未儲存')
          return
        }
        secureKeysRef.current = next
        if (pendingKeysRef.current[name] === value) delete pendingKeysRef.current[name]
        window.dispatchEvent(new Event('ai-tp:keys-changed'))
      })
      .catch((err) => toast.error(`金鑰儲存失敗。${describeError(err)}`))
  }
  const saveSecureKey = (name: 'sttApiKey', value: string): void => {
    pendingKeysRef.current[name] = value
    const currentTimer = keyTimersRef.current[name]
    if (currentTimer) clearTimeout(currentTimer)
    keyTimersRef.current[name] = setTimeout(() => {
      delete keyTimersRef.current[name]
      writeSecureKey(name, value)
    }, 600)
  }
  /** blur 時呼叫:立刻寫,不等 debounce。見上方「為什麼改成 debounce」。 */
  const flushSecureKey = (name: 'sttApiKey', value: string): void => {
    const currentTimer = keyTimersRef.current[name]
    if (currentTimer) clearTimeout(currentTimer)
    delete keyTimersRef.current[name]
    writeSecureKey(name, value)
  }
  // 離頁時同步 flush 所有欄位的最新輸入;計時器分欄位,一個金鑰不會取消另一個。
  useEffect(
    () => () => {
      for (const name of ['sttApiKey'] as const) {
        const timer = keyTimersRef.current[name]
        if (timer) clearTimeout(timer)
        delete keyTimersRef.current[name]
        const pending = pendingKeysRef.current[name]
        if (pending !== undefined) writeSecureKey(name, pending)
      }
    },
    []
  )

  /**
   * 複製診斷報告。
   *
   * 報告由 **main 端**組裝並已遮蔽(見 src/main/diagnostics.ts)——
   * 刻意不在 renderer 拼:任何一條未來新增的取值路徑都會漏掉遮蔽,
   * 而遮蔽是這個功能唯一不能出錯的部分。
   */
  const copyDiagnostics = async (): Promise<void> => {
    try {
      const report = await window.api.diagnosticsReport()
      const text = formatDiagnosticsReport(report)
      await navigator.clipboard.writeText(text)
      toast.success('診斷報告已複製。貼到問題回報時請順便說明你當下在做什麼。')
    } catch (err) {
      // 複製失敗仍然要說人話:clipboard 在某些環境不可用,而使用者
      // 此刻正要回報問題 —— 讓他自己開記錄資料夾是可行的退路。
      reportError('複製診斷報告失敗', err, { event: 'diagnostics_report_failed' })
      toast.info('可以改用「開啟記錄資料夾」，把 main.log 附在回報裡。')
    }
  }

  /**
   * 匯出診斷包（zip）：報告＋系統／顯示器資訊＋日誌，由 main 組裝並遮蔽（見 main/diagnosticsBundle.ts）。
   * 實機測試時用它把問題寄回來；寄之前使用者可以自己打開看。
   */
  const [exportingBundle, setExportingBundle] = useState(false)
  const exportDiagnosticsBundle = async (): Promise<void> => {
    if (exportingBundle) return
    setExportingBundle(true)
    try {
      const r = await window.api.diagnosticsExportBundle()
      if (r.ok) toast.success(`診斷包已存好，並在資料夾中標示出來：${r.filePath ?? ''}。把這個 zip 寄給開發者即可。`)
      else if (r.error !== 'canceled') toast.error('診斷包沒有存成功。可以改用「開啟記錄資料夾」，把 main.log 附在回報裡。')
    } catch (err) {
      reportError('匯出診斷包失敗', err, { event: 'diagnostics_report_failed' })
      toast.info('可以改用「開啟記錄資料夾」，把 main.log 附在回報裡。')
    } finally {
      setExportingBundle(false)
    }
  }

  /**
   * 回報問題:開啟**預填好**的 GitHub issue,並把完整報告放進剪貼簿。
   *
   * 為什麼需要這一顆(P1-7):在「複製診斷報告」與「開啟記錄資料夾」之前,
   * 使用者要自己找到 GitHub、自己開 issue、自己貼上 —— 也就是說我們把望遠鏡
   * 造好了卻放在他家。而這個 App 沒有遙測(刻意的),使用者主動回報是**唯一**
   * 的現場訊號來源。預填把「只有 1% 的人會回報」變成「5% 的人會回報」,
   * 零後端成本。
   *
   * 為什麼完整報告是走剪貼簿而不是 URL:URL 由 shell.openExternal 送出,
   * Windows 的 ShellExecute 上限約 2048 字元,而報告是數 KB 的中文(編碼後
   * 每字 9 字元)。所以 URL 只帶版本/平台/錯誤碼,完整內容由剪貼簿補上 ——
   * 兩條路任一成功都還是一次有用的回報。
   */
  const reportIssue = async (): Promise<void> => {
    try {
      const report = await window.api.diagnosticsReport()
      try {
        await navigator.clipboard.writeText(formatDiagnosticsReport(report))
      } catch (err) {
        // 剪貼簿不可用**不該擋住回報**(所以不再往外丟):URL 裡已經有版本、
        // 平台與錯誤碼,少了完整報告仍然是一次有用的回報。但這一步失敗要留痕,
        // 而且用 quiet —— 使用者接下來看到的畫面(瀏覽器開起來)是對的,
        // 再跳一個紅色錯誤只會讓他以為整套回報壞了。
        reportError('複製診斷報告到剪貼簿失敗', err, { event: 'clipboard_failed', quiet: true })
      }
      await window.api.openExternal(buildIssueUrl(report))
      toast.success('已開啟回報頁面；完整診斷報告也複製到剪貼簿了——貼在指示的那一行下面即可。')
    } catch (err) {
      reportError('開啟問題回報頁面失敗', err, { event: 'issue_report_failed' })
      toast.info('可以改用「複製診斷報告」，自己開 GitHub issue 貼上。')
    }
  }

  /**
   * 刪除所有本機資料(P1-5)。
   *
   * 為什麼需要這一顆:這個 App 對使用者的承諾是「資料只在你的電腦上」,
   * 而承諾的另一半是「那你也要能把它從我的電腦刪掉」。在這之前唯一的辦法是
   * 使用者自己找到 `%APPDATA%` 底下的資料夾手動砍 —— 而他得先知道它在哪。
   *
   * 兩個刻意的決定:
   *
   * 1. **兩段確認**。這不是囉唆:它沒有任何復原路徑,而它刪掉的是使用者幾個月
   *    累積的產出(一份份寫好的講稿)。第一段把「會失去什麼」寫成具體的
   *    清單與筆數,第二段才是「確定」。只做一段時,使用者習慣性地按「確定」
   *    就結束了 —— 那正是這個對話框要防的事。
   *
   * 2. **先清 renderer、成功才動 main**。renderer 那一步會逐項讀回驗證
   *    (見 lib/wipeLocalData.ts);它失敗時我們不去碰 main 的檔案。部分刪除
   *    之後才失敗,使用者面對的是「一半的資料沒了,而他不知道是哪一半」——
   *    那比「什麼都沒刪」更難收拾。
   */
  const deleteAllData = async (): Promise<void> => {
    if (wiping) return

    // 筆數是「你會失去什麼」的具體數字。讀不到時**不編數字**:一個壞掉的
    // IndexedDB 不該被講成「0 份講稿」—— 那會讓人在最需要準確的時刻收到
    // 一個錯的安心感。
    let counts: Awaited<ReturnType<typeof currentCounts>> | null = null
    try {
      counts = await currentCounts()
    } catch {
      counts = null
    }
    const held = counts
      ? `這台電腦目前有 ${counts.scripts} 份講稿。`
      : '目前讀不到筆數（資料庫可能有問題），但有的話一樣會被刪掉。'

    const first = await confirmDialog({
      title: '刪除所有本機資料',
      body: [
        held,
        '',
        '會永久刪除：',
        ...LOCAL_DATA_ITEMS.map((i) => `・${i.label}——${i.consequence}`),
        '',
        '不會被刪除：你已經匯出的備份檔，以及存到硬碟的錄影檔。',
        '刪除之後無法復原，App 會立刻重新啟動。',
        '不確定的話，先按上面的「匯出備份」存一份。'
      ].join('\n'),
      confirmLabel: '我了解，繼續',
      cancelLabel: '取消',
      variant: 'danger'
    })
    if (!first) return

    const second = await confirmDialog({
      title: '最後一次確認',
      body: [
        '真的要刪除這台電腦上的全部資料嗎？',
        '',
        '按下去就沒有回頭路了——講稿、校準結果與設定都不會回來，',
        'App 接下來會自己重新啟動。'
      ].join('\n'),
      confirmLabel: '永久刪除',
      cancelLabel: '取消',
      variant: 'danger'
    })
    if (!second) return

    setWiping(true)
    try {
      const local = await wipeRendererLocalData()
      if (!local.ok) {
        // 訊息必須包含「已經刪掉的是哪幾項」與「資料庫接不回來時要重開 App」:
        // 這一側是**逐項**的,前面成功的那些不會回來,而使用者從「刪不掉」
        // 三個字推不出這件事(見 lib/wipeLocalData.ts 的 localWipeContextMessage)。
        const context = localWipeContextMessage(local)
        reportError(
          '刪除本機資料未完成',
          new Error([wipeFailureSentence(local.failed), context].filter(Boolean).join(' ')),
          { event: 'local_data_wipe_failed' }
        )
        return
      }
      // main 刪檔並重啟。成功時這個 Promise **不會** resolve(App 已經在重啟了),
      // 所以下面那一段只有「main 有檔案沒刪掉」時才會跑到。
      const main = await window.api.deleteAllLocalData()
      if (!main.ok) {
        reportError('刪除資料檔案未完成', new Error(wipeFailureSentence(main.failed)), {
          event: 'local_data_wipe_failed'
        })
      }
    } catch (err) {
      // 走到這裡 = main 沒能把結果回報(IPC 斷了、main 掛了)。訊息必須說清楚
      // 現況:renderer 那一側**已經**清掉了,所以這不是「什麼都沒發生」。
      reportError('刪除本機資料失敗', err, { event: 'local_data_wipe_failed' })
      toast.info('瀏覽器儲存裡的資料已經清掉了，但 App 檔案可能還在。請重開 App 後再試一次。')
    } finally {
      setWiping(false)
    }
  }

  /**
   * 即時預覽(B4 最小版,限制見 lib/overlayPreview.ts):調字級/不透明度/行距時,
   * 浮層若隱藏就短暫顯示,停手後自動隱藏;離開設定頁立即收回。
   * ⚠️ 這兩個 hook 必須在下面「if (!settings) return」之前:放在後面會讓設定載入前後
   * hook 數量不同(rules-of-hooks),React 會直接丟錯。
   */
  const previewRef = useRef<ReturnType<typeof createOverlayPreview> | null>(null)
  if (!previewRef.current) {
    previewRef.current = createOverlayPreview({
      isVisible: () => window.api.overlayIsVisible(),
      show: () => window.api.overlayToggle(),
      hide: () => window.api.overlayHide()
    })
  }
  useEffect(() => {
    const pv = previewRef.current
    return () => void pv?.dispose()
  }, [])
  if (!settings) return <div className="p-8 text-sm text-ink-400">載入中…</div>

  const o = settings.overlay
  /**
   * 滾動速度落在文獻的哪一段。
   *
   * 為什麼要說(而不是只給一條 60–480 的滑桿):480 是「一個數字還可能是真的」的
   * 上界(沿用 isPlausibleRate),不是「這個速度還看得動嗎」。移動文字的文獻上限
   * 約 205–225 字/分,中文 RSVP 到 350 仍良好、430 最差 —— 也就是滑桿有一大段
   * 是**已知有代價**的區間,而先前它不發一語。出處見 shared/scrollPace.ts。
   */
  const paceRead = paceReadability(o.paceCpm)
  /**
   * 校準真的量過語速時才有的參考值(樣本秒數 > 0)。
   *
   * 為什麼要它:設定頁的讀數是**旋鈕**(只落在 20 字/分的格線上),而校準量到的
   * 可以是任意整數(470)。兩者不同時,軌道上留一個標記說「你量到 470」——
   * 不然使用者只會看到一個他沒量過的 480,而沒有任何線索解釋它從哪來。
   * sampleSeconds > 0 是「這是他真的講出來的」的判準(見 Calibration 的 cpmSource)。
   */
  const measuredRaw =
    settings.personal.profile && settings.personal.profile.sampleSeconds > 0
      ? settings.personal.profile.charsPerMin
      : null
  /**
   * 手改的 settings.json 可以讓這裡是字串或 NaN,而標記的 left 會變成
   * `calc(NaN% - 1px)`(整條規則被丟掉 → 刻度落在最左邊)且說明寫「你量到 abc」。
   * 這裡是顯示層,壞值就不畫 —— 量測值本身仍原樣留在 profile 裡。
   */
  const measuredCpm =
    typeof measuredRaw === 'number' && Number.isFinite(measuredRaw) && measuredRaw > 0
      ? Math.round(measuredRaw)
      : null

  /**
   * 提詞密度建議(roadmap P3 的重寫版):唯讀,只在有校準而且語速落在
   * 快/慢兩側時出現。不自動切換模式 —— 理由見 lib/densityAdvice.ts 檔頭。
   */
  const densityAdvice = suggestDisplayMode(settings.personal.profile, o.displayMode)
  const patchO = (patch: Partial<AppSettings['overlay']>): Promise<void> =>
    update({ overlay: patch })

  const patchPreview = (patch: Partial<AppSettings['overlay']>): Promise<void> => {
    void previewRef.current?.ping().catch(() => undefined)
    return patchO(patch)
  }
  /**
   * **逃生熱鍵:穿透這一顆開關的退路。**
   *
   * 為什麼要從衝突名單裡扣一遍(而不是直接讀設定值):熱鍵「設定裡有值」與「按下去真的
   * 會動」是兩件事(main 的 globalShortcut.register 回 false 時設定檔完全正常)。
   * 一顆按了沒反應的熱鍵寫在提示上,比不寫更糟 —— 使用者會照著按,然後確信整個 App 壞了,
   * 而這次的處境正是「沒人告訴他怎麼出來」(2026-10-16 的回報:只能強制結束程式)。
   * 規則本身住在 clickThroughCopy 的 usableEscapeKeys(浮層那一句話也讀同一份),
   * 這裡只負責把「當下這台機器」的衝突名單(delay 過的 appInfo)匾下去。
   */
  const clickThroughKeys = usableEscapeKeys(
    { hideKey: settings.hotkeys.hideOverlay, toggleKey: settings.hotkeys.toggleOverlay },
    hotkeyConflicts
  )
  const noEscapeHotkey = !clickThroughKeys.hideKey && !clickThroughKeys.toggleKey

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-8 py-8">
      <h1 className="border-b border-rule pb-3 text-2xl font-semibold">設定</h1>

      {/* 區塊目錄:七個區塊的單一長捲動頁需要一條索引(見 SETTINGS_SECTIONS) */}
      <nav
        data-settings-toc="1"
        aria-label="設定區塊"
        className="card flex flex-wrap gap-1.5 p-3"
      >
        {SETTINGS_SECTIONS.map((s) => (
          <button
            key={s.id}
            // 九顆 chip 共用同一個身分。效果稽核的列舉端對 data-effect-id 一律
            // 收斂成 `${page}|id:${id}`,重複的實例只加 #n 序號、基礎鍵不變 ——
            // 所以一筆登記(settings|id:settings-toc)就涵蓋九顆,不必為了讓
            // 對帳對得上而登記九筆一模一樣的東西(那九筆會隨區塊增減而漂移)。
            data-effect-id="settings-toc"
            data-settings-toc-link={s.id}
            /**
             * 目前在哪一段。
             *
             * 為什麼需要:九顆 chip 先前**完全沒有「現在位置」這個狀態** ——
             * 跳過去之後(或自己捲動之後)畫面不告訴使用者他在哪一區。
             * 對一個 1264 行的抽屜式長頁來說,這條指示就是唯一的方向感:
             * 沒有它,按過 chip 與沒按過在看畫面上一模一樣。
             * aria-current 是給輔助技術的那一半,底色是給看得見的人那一半。
             */
            aria-current={currentSection === s.id ? 'true' : undefined}
            // py-1.5(而不是 py-1):第一版是 py-1,高度 25px,低於 28px 的點擊目標
            // 下限 —— audit:ui 當場報了五筆 small-tap-target(五個不同寬度各一筆)。
            // 這一條正是「先修、後開門檻」的反面教材:新加的 UI 也要自己通過舊門檻。
            className={cn(
              // min-h-[28px] 把點擊目標的下限從「靠內距撐出來的」變成寫死的
              // (上方 py-1.5 的理由)。選取狀態 = 一塊反白的墨,與分段控制、
              // 「引擎 / 供應商」那幾顆大按鈕共用同一套「現在是這個」的語彙。
              'flex min-h-[28px] cursor-pointer items-center rounded-lg border px-2.5 text-[11px] transition-colors',
              currentSection === s.id
                ? 'border-ink-100 bg-ink-100 font-medium text-ink-950'
                : 'border-rule text-ink-400 hover:border-ink-600 hover:text-ink-100'
            )}
            onClick={() => {
              // scrollIntoView 而不是改 hash:主視窗的網址被 App.tsx 拿去記頁面
              // (#/settings),在這裡動 hash 會把頁面路由踢掉。
              document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <Section id="calibration" title="個人化校準" desc="以你的觀看距離與語速自動產生字級、滾動速度與預估時長">
        {settings.personal.profile ? (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-3 text-center">
              <div className="rounded-lg border border-rule bg-ink-950 p-3">
                <div className="text-[10px] text-ink-400">
                  瞳距{settings.personal.profile.ipdSource === 'measured' ? '（估計）' : settings.personal.profile.ipdSource === 'manual' ? '（手動）' : '（預設）'}
                </div>
                <div className="mt-0.5 text-lg font-semibold">
                  {settings.personal.profile.ipdMm}
                  <span className="text-xs text-ink-400">mm</span>
                </div>
                <div className="text-[10px] text-ink-400">
                  {settings.personal.profile.ipdSource === 'measured'
                    ? `相機估計 ±${settings.personal.profile.ipdErrorMm ?? '?'}mm`
                    : settings.personal.profile.ipdSource === 'manual' ? '手動輸入' : '預設值，未量測'}
                </div>
              </div>
              <div className="rounded-lg border border-rule bg-ink-950 p-3">
                <div className="text-[10px] text-ink-400">視距</div>
                <div className="mt-0.5 text-lg font-semibold">
                  {settings.personal.profile.viewingDistanceCm}
                  <span className="text-xs text-ink-400">cm</span>
                </div>
              </div>
              <div className="rounded-lg border border-rule bg-ink-950 p-3">
                <div className="text-[10px] text-ink-400">語速</div>
                <div className="mt-0.5 text-lg font-semibold">
                  {settings.personal.profile.charsPerMin}
                  <span className="text-xs text-ink-400">字/分</span>
                </div>
              </div>
              <div className="rounded-lg border border-rule bg-ink-950 p-3">
                <div className="text-[10px] text-ink-400">字級／速度</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums">
                  {settings.personal.profile.derivedFontSize}
                  <span className="text-xs font-normal text-ink-400">px / </span>
                  {settings.personal.profile.derivedSpeed}
                  {/* 單位補齊:旁邊的 px 有單位而這個數字沒有,「32px · 90」
                      讀不出 90 是什麼(見 UX_FINDINGS 第三輪 P1-2)。 */}
                  <span className="text-xs text-ink-400">px/s</span>
                </div>
              </div>
            </div>
            {/* 「視距 60cm」與「語速 240 字/分」這兩句話是**怎麼來的**，決定了
                它們有多可信：一次性鏡頭校正（在已知距離量到的像素瞳距）不依賴
                65° 視場角假設，手動輸入是使用者自己量的，而其餘情況是那個假設
                算出來的——三者只看數字分不出來（見 W4 / W6）。 */}
            <div className="space-y-1 text-[11px] text-ink-400">
              <div>
                {settings.personal.profile.scaleRefDistanceCm != null &&
                settings.personal.profile.scaleRefPixelIpd != null
                  ? `視距由鏡頭校正推得（參考 ${settings.personal.profile.scaleRefDistanceCm}cm ↔ ${Math.round(
                      settings.personal.profile.scaleRefPixelIpd
                    )}px），不依賴 65° 視場角假設。`
                  : settings.personal.profile.hfovDeg === 0
                    ? '視距是你手動輸入的實測值，不依賴攝影機視場角假設。'
                    : `視距由 ${settings.personal.profile.hfovDeg}° 水平視場角假設推得（完成鏡頭校正可提高準確度）。`}
              </div>
              <div>
                {settings.personal.profile.rateSamples &&
                settings.personal.profile.rateSamples.length > 1
                  ? `語速為 ${settings.personal.profile.rateSamples.length} 段朗讀的時間加權平均（合計 ${settings.personal.profile.sampleSeconds} 秒、${settings.personal.profile.sampleChars} 字）。`
                  : settings.personal.profile.sampleSeconds > 0
                    ? `語速量測自 ${settings.personal.profile.sampleSeconds} 秒朗讀（${settings.personal.profile.sampleChars} 字）。`
                    : '語速尚未量測，目前用的是預設假設值。'}
              </div>
            </div>
            <div className="flex items-center justify-between text-[11px] text-ink-400">
              <span>校準於 {formatDateTime(settings.personal.profile.calibratedAt)}</span>
              <button className="btn-outline text-xs" onClick={() => onNavigate?.('calibration')}>
                <Ruler size={13} /> 重新校準
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <div className="text-xs leading-relaxed text-ink-400">
              尚未校準——目前使用通用預設值。
              <br />
              校準後會自動產生適合你的字級與滾動速度。
            </div>
            <button className="btn-primary shrink-0 text-xs" onClick={() => onNavigate?.('calibration')}>
              <Ruler size={13} /> 開始校準
            </button>
          </div>
        )}
      </Section>

      <Section id="overlay" title="提詞浮層" desc="外觀與行為，變更即時生效">
        <div>
          <div className="label">顯示模式</div>
          <Segmented
            ariaLabel="顯示模式"
            options={[
              { id: 'scroll', label: '連續捲動' },
              { id: 'phrase', label: '逐句短語' },
              { id: 'bullet', label: '重點要點' },
              { id: 'karaoke', label: '逐詞高亮' }
            ]}
            value={o.displayMode}
            onChange={(id) => patchO({ displayMode: id })}
          />
          <div className="mt-1.5 text-[11px] text-ink-400">
            {settings.personal.profile
              ? `逐句/逐詞以你的個人語速 ${settings.personal.profile.charsPerMin} 字/分為基準推進（倍率 1×＝你自己的語速）；重點要點自動切出 Markdown 大綱或段落，手動翻頁（在浮層內按 ← →）。`
              : '逐句/逐詞以 120 WPM 為基準推進（完成個人化校準後改以你的語速為基準）；重點要點自動切出 Markdown 大綱或段落，手動翻頁（在浮層內按 ← →）。'}
          </div>
          {/* 密度建議:出現在「做決定的地方」——使用者正在看這四顆模式鈕。 */}
          {densityAdvice && (
            <div className="mt-1.5 text-[11px] text-ink-400" data-density-advice="1">
              建議：{DENSITY_MODE_LABEL[densityAdvice.mode]}模式 — {densityAdvice.reason}
            </div>
          )}
        </div>
        {/*
          字級是**量出來的整數 px**(校準 0.58 px/cm × 視距,例如 60cm → 35px),
          而這支滑桿原本是 `step=2`:35 不在格點上,Chromium 會把拇指吸附到
          36,**讀數卻仍寫 35px**(與語速滑桿同一個 bug,已在真實 App 上量到:
          拇指 36 / 讀數 35)。改 `step=1` 讓每一個整數都到得了——比把量到的
          35 改成 36 誠實(浮層的 A± 每次 ±2,也一樣落在這條格線上)。
        */}
        <Slider label="字體大小" value={o.fontSize} min={16} max={72} step={1} unit="px" onChange={(v) => patchPreview({ fontSize: v })} />
        {/*
          滑桿調的是**語速(字/分)**,不是 px/s。

          為什麼改單位:px/s 的意義取決於版面——同一句 9 px/s 在 30px 字級是 233
          字/分,在 16px 字級是 820 字/分(差 3.5 倍)。要讓這一欄說的是「你的語速」,
          它就得存字/分,而 px/s 由浮層依當下版面推導(見 shared/scrollPace.ts)。
          舊值(px/s)一律忽略:升級後回到預設 240 字/分。
        */}
        <Slider
          label="滾動速度"
          value={o.paceCpm}
          min={MIN_PACE_CPM}
          max={MAX_PACE_CPM}
          step={PACE_STEP_CPM}
          unit=" 字/分"
          hint={`只在「連續捲動」有效；每格 ${PACE_STEP_CPM} 字/分；240 字/分 ≈ 一般朗讀速度。逐句短語 / 逐詞高亮看的是「語速倍率」，重點要點靠浮層內的 ← → 翻頁；貼鏡模式也是逐句推進，所以那時這一欄同樣不作用。`}
          band={{ upto: READABLE_PACE_CPM, label: `實證可讀帶 ≤ ${READABLE_PACE_CPM}` }}
          marker={
            measuredCpm !== null && measuredCpm !== o.paceCpm
              ? { at: measuredCpm, label: `你量到 ${measuredCpm}` }
              : undefined
          }
          warning={paceRead.level === 'evidence' ? null : paceRead.note}
          // 原生 range 給的已經是格點,但**這支滑桿的值也可能從別處進來**
          // (校準的套用、備份還原、手改的 settings.json)。非格點值會讓 DOM
          // 把它吸附到最近格點,而上方讀數仍顯示原值 —— 拇指與數字各說各話,
          // 而且按「←」讀數會變大(見 shared/scrollPace.ts 的 snapPace)。
          onChange={(v) => patchO({ paceCpm: snapPace(v) })}
        />
        <Slider
          label="語速倍率"
          value={o.rate}
          min={0.5}
          max={3}
          step={0.1}
          unit="×"
          hint="只在「逐句短語」「逐詞高亮」與貼鏡模式有效（1× ＝ 你的個人語速，未校準時以 120 WPM 為基準）。連續捲動是固定節奏、重點要點是手動翻頁。"
          onChange={(v) => patchO({ rate: Math.round(v * 10) / 10 })}
        />
        <Slider label="不透明度" value={o.opacity} min={0.15} max={1} step={0.01} onChange={(v) => patchPreview({ opacity: v })} />
        {/* 版面:行距 / 欄寬 / 閱讀線 / 播放倒數(顯示模式的周邊,依 docs/research/display-modes-benchmark.md) */}
        <div data-settings="display-layout" className="space-y-3">
          <Slider
            label="行距"
            value={o.lineHeight}
            min={1.1}
            max={2.4}
            step={0.1}
            format={(v) => v.toFixed(1)}
            // 走 patchPreview(字級/不透明度同一待遇):行距是即時看得到的視覺屬性,
            // 預覽要跟著動。這是原本區塊外的舊「行距」滑桿(不吸附、無 format)合併
            // 進來的結果 —— 同名兩顆會讓螢幕閱讀器與使用者各調到不同的那一顆。
            // min 保留 1.1(不用 display-layout 的 1.2):既有使用者可能存過 1.1,
            // 設定驗證不夾範圍,min 1.2 會讓 thumb 視覺位置與實際值各說各話。
            onChange={(v) => patchPreview({ lineHeight: Math.round(v * 10) / 10 })}
          />
          <Switch label="閱讀線" hint="只在「連續捲動」顯示一條細線，幫你定位正在唸的那一行；其他三個模式的焦點本來就在畫面中央" checked={o.guideLine} onChange={(v) => patchO({ guideLine: v })} />
          {o.guideLine && (
            <>
              <Slider label="閱讀線位置（距文字區頂端）" value={o.guideLinePos} min={0.15} max={0.6} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patchO({ guideLinePos: clampGuidePos(v) })} />
              <Slider label="閱讀線粗細" value={o.guideLineWidth} min={1} max={6} step={1} format={(v) => `${v}px`} onChange={(v) => patchO({ guideLineWidth: clampGuideWidth(v) })} />
            </>
          )}
          <Slider
            label="播放倒數"
            value={o.playCountdown}
            min={0}
            max={5}
            step={1}
            format={(v) => (v <= 0 ? '關' : `${v} 秒`)}
            onChange={(v) => patchO({ playCountdown: clampPlayCountdown(v) })}
          />
          <div className="text-[11px] text-ink-400">
            在浮層按「播放」（從頭開始時）先倒數再開始；暫停後繼續不倒數。錄影前的 3-2-1 剛數完就不會再數一次。
          </div>
        </div>
        <Switch label="鏡像模式" hint="透過反射罩拍攝時使用（左右翻轉）" checked={o.mirror} onChange={(v) => patchO({ mirror: v })} />
        <Switch label="螢幕擷取隱形" hint="開啟後，多數視訊軟體的分享畫面與錄影看不到浮層（各軟體差異見下方說明）" checked={o.captureProtected} onChange={(v) => void window.api.overlaySetCaptureProtection(v).catch((e) => toast.error(`擷取隱形設定失敗：${describeError(e)}`))} />
        <p data-capture-note={captureProtectionNote(rendererPlatform()).level} className="text-xs opacity-70">
          {captureProtectionNote(rendererPlatform()).text}
        </p>
        {rendererPlatform() === 'darwin' && (
          <div data-mac-capture-beta="1" className="rounded-lg border border-rule px-3 py-2">
            <Switch
              label={MAC_CAPTURE_BETA_LABEL}
              hint={MAC_CAPTURE_BETA_WARNING}
              checked={o.macPrivateCapture === true}
              onChange={async (v) => {
                if (v) {
                  const ok = await confirmDialog({
                    title: '開啟 Beta 實驗功能？',
                    body:
                      '這會呼叫 macOS 私有（未公開）API，把浮層排除在系統擷取之外。' +
                      '它尚未在真的 Mac 上驗證，可能在系統更新後失效，也不保證所有錄製軟體都看不到浮層；' +
                      '它與「螢幕擷取隱形」並存，不取代它。開啟後請務必用你的錄影/分享軟體預錄測試。' +
                      '呼叫失敗時會自動停用並在此顯示原因，不影響其他功能。',
                    confirmLabel: '我了解，開啟 Beta'
                  })
                  if (!ok) return
                }
                try {
                  setMacStatus(await window.api.macCaptureSetBeta(v))
                } catch (e) {
                  toast.error(`Mac Beta 擷取排除設定失敗：${describeError(e)}`)
                }
              }}
            />
            {macStatus && (
              <p data-mac-capture-status={macStatus.state} className="mt-1 text-xs opacity-80">
                狀態：{describeMacCapture(macStatus)}
              </p>
            )}
          </div>
        )}
        <div>
          <button
            className="btn-outline text-xs"
            onClick={async () => {
              setSimBusy(true)
              setSimShots(null)
              try {
                const res = await window.api.shareSimulation()
                if (res.ok && res.shots && res.shots.length > 0) setSimShots(res.shots)
                else if (res.ok && res.dataUrl) setSimShots([{ label: '螢幕', dataUrl: res.dataUrl, hasOverlay: true }])
                else toast.error(res.error ?? '擷取失敗')
              } finally {
                setSimBusy(false)
              }
            }}
            disabled={simBusy}
          >
            {simBusy ? <Loader2 size={13} className="animate-spin" /> : <ScanEye size={13} />}
            分享前模擬測試
          </button>
          <div className="mt-1.5 text-[11px] text-ink-400">
            {shareTestNote(rendererPlatform()).intro}
          </div>
          {rendererPlatform() === 'darwin' && macStatus && macStatus.state !== 'off' && macStatus.state !== 'unsupported' && (
            <div data-mac-capture-share-note="1" className="mt-1 text-[11px] text-ink-400">
              Beta 進階擷取排除（未實機驗證）：{describeMacCapture(macStatus)}
            </div>
          )}
          {simShots && (
            <div className="anim-rise mt-2 overflow-hidden rounded-lg border border-rule">
              {simShots.map((shot, i) => (
                <div key={i} data-share-shot={shot.hasOverlay ? 'overlay' : 'other'}>
                  {simShots.length > 1 && <div className="bg-ink-100 px-3 py-1 text-[11px] text-ink-400">{shot.label}</div>}
                  <div className="relative">
                    <img src={shot.dataUrl} alt="螢幕擷取模擬" className="w-full" />
                    <button
                      type="button"
                      data-testid="sim-shot-close"
                      aria-label="刪除這張縮圖"
                      className="absolute right-2 top-2 rounded-md bg-ink-950/80 px-2 py-0.5 text-xs text-white"
                      onClick={() => setSimShots((cur) => { const n = (cur ?? []).filter((_, k) => k !== i); return n.length ? n : null })}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[11px] text-ink-400">縮圖只在記憶體裡，不寫入磁碟、不上傳；關閉即丟棄。</span>
                <button className="btn-outline text-xs" onClick={() => setSimShots(null)}>關閉並刪除</button>
              </div>
              {/* 結論跟著保護狀態走:保護關閉(或不支援的平台)時,縮圖裡看得到浮層
                  是**預期行為**,不能再給無條件的綠色「沒有看到」—— 信任功能在失敗
                  情境說謊一次,全部信任作廢。 */}
              {o.captureProtected && rendererPlatform() === 'win32' ? (
                <div className="bg-ok-100 px-3 py-1.5 text-[11px] text-ok-600">
                  {shareTestNote(rendererPlatform()).pass}
                </div>
              ) : (
                <div className="bg-bad-100 px-3 py-1.5 text-[11px] text-bad-600">
                  {shareTestNote(rendererPlatform()).fail}
                </div>
              )}
              {simShots.length > 1 && (
                <div className="px-3 py-1.5 text-[11px] text-ink-400">
                  已拍下全部 {simShots.length} 個螢幕，浮層所在的螢幕排第一；請逐張確認浮層沒有出現。
                </div>
              )}
            </div>
          )}
        </div>
        <AdvancedGroup id="overlay" summary="進階設定" hint="精簡列大小、滑鼠穿透、永遠置頂、貼鏡、字間距、定時捲動、欄寬（點開調整）">
        <div>
          <Slider
            label="精簡列大小"
            value={o.pillScale}
            min={PILL_SCALE_MIN}
            max={PILL_SCALE_MAX}
            step={PILL_SCALE_STEP}
            // 固定兩位小數:滑桿的步進是 0.05,顯示 1× / 1.2× / 0.8× 會讓
            // 「1」看不出是 1.00× 還是被夾住的 1.3×(使用者視角試用發現的不一致)
            format={(v) => `${v.toFixed(2)}×`}
            onChange={(v) => patchO({ pillScale: clampPillScale(v) })}
          />
          {/* 倍率是抽象的數字:把它換算成使用者眼前真正會看到的尺寸。
              這裡的數字與實際視窗是同一個值——藥丸/貼鏡的視窗被設成不可調整大小
              (只有展開形態能拖,見 windows.ts 的 applyOverlayWindowSettings),
              所以「倍率 = 你會看到的尺寸」是精確的,不需要寫「約」。
              順帶把「下一個關鍵詞」會縮到幾字一起講:那是這個寬度下唯一會變的東西。 */}
          <div className="mt-1.5 text-[11px] text-ink-400">
            收合成精簡列時的實際尺寸：{pillSizeOf(o.pillScale).w}×{pillSizeOf(o.pillScale).h}（無法用滑鼠拖曳改大小，這就是實際尺寸）；只縮放列本身，字級與按鈕大小不變。「下一個關鍵詞」在這個寬度下顯示 {pillKeywordCharsOf(pillSizeOf(o.pillScale).w)} 字。
          </div>
        </div>
        <div>
          <div className="label">凝視錨點（貼鏡）</div>
          {/* 把「眼神自然」從感覺變成度數:角度 = atan(實體偏移 ÷ 臉距)。
              px→cm 用 calibration.ts 的 96dpi 假設(與 visualAngleDeg 同一套);
              offsetPx 的幾何(錨點距螢幕物理上緣 + 文字帶在視窗內的偏移)
              在 main/gaze.ts。臉距未校準時用文獻典型值 50cm 並**標明**,不裝作精確。 */}
          {(() => {
            const g = describeGazeStatus(gaze, settings.personal.profile?.viewingDistanceCm, effectiveDpi)
            return (
              <div className="mt-1.5 min-w-0 whitespace-normal break-words text-[11px] leading-relaxed text-ink-400" data-gaze-state={g.state}>
                <div className="font-medium text-ink-200">{g.summary}</div>
                <div>{g.detail}</div>
              </div>
            )
          })()}
          <div className="mt-3 min-w-0 rounded-lg border border-rule p-3 text-[11px] text-ink-400" data-testid="dpi-verify">
            <div className="font-medium text-ink-200">螢幕實體尺寸</div>
            {edidDpi === undefined && <div className="mt-1">正在讀取螢幕資訊…</div>}
            {edidDpi && (
              <div className="mt-1" data-dpi-source="edid">
                已自動讀到螢幕實體尺寸 {edidInfo}（EDID，免輸入）→ {edidDpi.cssDpi} dpi。{screenDpi.source !== 'assumed' ? '你手動設定的值優先。' : ''}
                {!showManualDpi && <button className="btn-ghost ml-1" onClick={() => setShowManualDpi(true)}>手動覆寫</button>}
              </div>
            )}
            {edidDpi === null && <div className="mt-1">讀不到可信的螢幕尺寸（外接/虛擬螢幕或系統不提供），請手動填寫螢幕對角線。</div>}
            {(edidDpi === null || showManualDpi || screenDpi.source !== 'assumed') && (<>
            <div className="mt-1">
              填入你螢幕銘牌/規格上的對角線英寸（例如 15.6、24、27）。程式用原生解析度 {Math.round(window.screen.width * window.devicePixelRatio)}×{Math.round(window.screen.height * window.devicePixelRatio)}（縮放 {window.devicePixelRatio}）算出實體 dpi，視線偏角會改用它。
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input aria-label="螢幕對角線，單位英寸" type="number" min={5} max={100} step={0.1} className="input w-24" value={diagInch} onChange={(e) => setDiagInch(e.target.value)} />
              <span>英寸</span>
              <button
                className="btn-outline text-xs"
                onClick={() => {
                  const d = dpiFromSpec(window.screen.width * window.devicePixelRatio, window.screen.height * window.devicePixelRatio, Number(diagInch), window.devicePixelRatio)
                  if (!d) toast.error('算不出合理的 dpi，請確認對角線英寸（5–100）')
                  else applyDpi(d)
                }}
              >
                套用
              </button>
              <input aria-label="手動覆寫螢幕 dpi" placeholder="或手動填 dpi" type="number" className="input w-32" value={dpiDraft} onChange={(e) => setDpiDraft(e.target.value)} />
              <button
                className="btn-outline text-xs"
                onClick={() => {
                  const v = Number(dpiDraft)
                  if (Number.isFinite(v) && v >= 50 && v <= 250) applyDpi({ cssDpi: v, source: 'manual' })
                  else toast.error('dpi 需在 50–250 之間')
                }}
              >
                手動覆寫
              </button>
              {screenDpi.source !== 'assumed' && (
                <button className="btn-outline text-xs" onClick={() => applyDpi(null)}>還原 96dpi 假設</button>
              )}
            </div>
            <div className="mt-1" data-dpi-source={screenDpi.source}>
              目前：{screenDpi.cssDpi} dpi（{screenDpi.source === 'spec' ? '螢幕規格計算' : screenDpi.source === 'manual' ? '手動' : '96dpi 假設，未校正'}）
              {screenDpi.source !== 'assumed' && `，與 96dpi 假設相差 ${dpiErrorPercent(screenDpi)}%${dpiNeedsCorrection(screenDpi) ? '，已用於視線偏角（假設值偏差較大）' : '，偏差在 3% 內'}`}
              。精度取決於標示的對角線（通常約 ±0.5%）。
            </div>
            </>)}
            {edidDpi && screenDpi.source === 'assumed' && <div className="mt-1">目前採用：{edidDpi.cssDpi} dpi（螢幕 EDID，估計；EDID 回報的是面板可視區，誤差通常 ±1–2%）。</div>}
          </div>          <div className="mt-2 flex flex-wrap gap-2">
            <GazeLockControls anchored={!!gaze?.anchored} onChanged={() => void window.api.overlayGazeInfo().then(setGaze)} />
          </div>
        </div>
        <div data-settings="display-layout-advanced" className="space-y-3">
          <Slider
            label="字間距"
            value={o.letterSpacing}
            min={0}
            max={0.2}
            step={0.01}
            format={(v) => (v <= 0 ? '預設' : `${v.toFixed(2)} em`)}
            hint="字與字之間的距離（疏排），中文提詞常用 0.05–0.1。行距管行與行，這裡管字與字。"
            onChange={(v) => patchPreview({ letterSpacing: Math.round(v * 100) / 100 })}
          />
          <Slider
            label="定時捲動（目標時長）"
            value={o.timedScrollMin}
            min={0}
            max={30}
            step={1}
            format={(v) => (v <= 0 ? '關閉' : `${Math.round(v)} 分鐘`)}
            hint="給了目標時長，連續捲動的速度就以「可捲動距離 ÷ 時長」反推（蓋過字/分與語速倍率）；十分鐘報告就是十分鐘。中途改稿會自動重算。0 = 關閉。"
            onChange={(v) => patchO({ timedScrollMin: Math.round(v) })}
          />
          <Slider
            label="欄寬（每行最多幾個字）"
            value={o.columnChars || COLUMN_CHARS_MAX + 1}
            min={COLUMN_CHARS_MIN}
            max={COLUMN_CHARS_MAX + 1}
            step={1}
            format={(v) => (v > COLUMN_CHARS_MAX ? '跟著浮層寬度' : `${Math.round(v)} 字`)}
            onChange={(v) => patchO({ columnChars: v > COLUMN_CHARS_MAX ? 0 : clampColumnChars(v) })}
          />
          <div className="text-[11px] text-ink-400" data-settings="chars-per-line">
            目前連續捲動每行約 {scrollLayout({ width: o.width, fontSize: o.fontSize, lineHeight: o.lineHeight, columnChars: o.columnChars }).charsPerLine} 字（估計，依浮層寬度與字級換算）。欄寬只作用在「連續捲動」；窄一點可以減少視線左右掃動，英文資料常建議每行 5–8 個詞，中文沒有現成的標準，請自己試。
          </div>
        </div>
        {/* 說明文字來自 lib/clickThroughCopy(與浮層底欄、狀態點 title 同一份)——
            它在這裡必須回答「按下之後怎麼回來」,而按鍵是從當下真的註冊成功的那幾顆算出來的。 */}
        <Switch
          label="滑鼠穿透"
          hint={clickThroughSwitchHint(clickThroughKeys)}
          checked={o.clickThrough}
          onChange={(v) => void window.api.overlaySetClickThrough(v).catch((e) => toast.error(`穿透設定失敗：${describeError(e)}`))}
        />
        {noEscapeHotkey && (
          // 一句「開關按了會跳回來」的說明還不夠:這裡必須說出**下一步**。
          // 紅色沿用同頁「熱鍵完全沒有作用」那段 —— 同一種危險、同一種顏色。
          <div
            data-click-through-no-escape="1"
            role="alert"
            className="rounded-lg border border-bad-500/40 bg-bad-100 px-3 py-2 text-xs text-bad-600"
          >
            <span className="font-semibold">現在開穿透就只剩主視窗這條路。</span>
            「顯示 / 隱藏浮層」與「隱藏浮層」兩顆熱鍵都被其他程式佔走（見下面的「快速鍵」區塊），而浮層一旦穿透就收不到任何點擊 ——要取回滑鼠得回到主視窗：總覽頁的「提詞」按鈕，或這一頁的那顆開關。請先把其中一顆熱鍵改成沒有被佔用的組合。
          </div>
        )}
        <Switch label="永遠置頂" checked={o.alwaysOnTop} onChange={(v) => patchO({ alwaysOnTop: v })} />        </AdvancedGroup>
      </Section>

      <Section id="stt" title="語音辨識" desc="本地 Whisper 完全離線免費；雲端更快更準">
        <div>
          <div className="label">引擎</div>
          <div className="flex gap-2">
            {(
              [
                { id: 'local', label: '本地 Whisper（離線）' },
                { id: 'cloud', label: '雲端 API' }
              ] as const
            ).map((e) => (
              <button
                key={e.id}
                data-effect-id="stt-engine"
                onClick={() => update({ stt: { engine: e.id } })}
                className={cn(
                  'flex-1 rounded-lg border px-3 py-2.5 text-sm transition-colors cursor-pointer',
                  settings.stt.engine === e.id
                    ? 'border-ink-100 bg-ink-100 text-ink-950'
                    : 'border-rule text-ink-300 hover:border-ink-600 hover:text-ink-100'
                )}
              >
                {e.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="label">本地模型</div>
            <select
              aria-label="本地模型"
              className="input"
              value={settings.stt.localModel}
              onChange={(e) => update({ stt: { localModel: e.target.value as AppSettings['stt']['localModel'] } })}
            >
              <option value="tiny">tiny — 最快（~75MB）</option>
              <option value="base">base — 均衡（~145MB）</option>
              <option value="small">small — 最準（~500MB）</option>
            </select>
          </div>
          <div>
            <div className="label">語言</div>
            <select
              aria-label="語言"
              className="input"
              value={settings.stt.language}
              onChange={(e) => update({ stt: { language: e.target.value } })}
            >
              <option value="zh">繁體中文</option>
              <option value="en">English</option>
              <option value="auto">自動偵測</option>
            </select>
          </div>
        </div>
        {settings.stt.engine === 'cloud' && (
          <div className="space-y-3 rounded-lg border border-rule bg-ink-950 p-4">
            <div className="text-[11px] text-ink-400">
              相容 OpenAI /v1/audio/transcriptions 介面的服務皆可（例如 Groq 免費額度：https://api.groq.com/openai/v1 + whisper-large-v3）
            </div>
            <div>
              <div className="label">API Base URL</div>
              {/*
                data-effect-id:這一頁的欄位可及名稱與其他頁重複(例如「模型」),
                用名稱當身分的話,探針只會拿到第一個命中 ——
                實際發生過:填進辨識的金鑰、斷言別人的金鑰,於是量到「打完
                金鑰資料層還是 null」,一顆好的控制項被記成壞的。id 是穩定的身分。
              */}
              <input
                data-effect-id="stt-base-url"
                aria-label="API Base URL" className="input"
                value={settings.stt.cloud.baseUrl}
                onChange={(e) => update({ stt: { cloud: { baseUrl: e.target.value } } })}
                placeholder="https://api.groq.com/openai/v1"
              />
            </div>
            <div>
              <div className="label">API Key</div>
              <input
                data-effect-id="stt-api-key"
                aria-label="API Key" className="input"
                type="password"
                value={sttApiKey}
                disabled={!secureKeysLoaded}
                onChange={(e) => {
                  setSttApiKey(e.target.value)
                  saveSecureKey('sttApiKey', e.target.value)
                }}
                onBlur={(e) => flushSecureKey('sttApiKey', e.target.value)}
                placeholder="gsk_..."
              />
              <KeyStatus loading={!secureKeysLoaded} note={secureKeysNote} />
            </div>
            <div>
              <div className="label">模型</div>
              <input
                data-effect-id="stt-model"
                aria-label="模型" className="input"
                value={settings.stt.cloud.model}
                onChange={(e) => update({ stt: { cloud: { model: e.target.value } } })}
                placeholder="whisper-large-v3"
              />
            </div>
          </div>
        )}
      </Section>

      <Section id="hotkeys" title="快速鍵" desc="開關浮層的兩顆隨時有效；播放、語速、章節只在浮層顯示時佔用按鍵，浮層收起後就還給其他程式。變更後立即生效。">
        <div className="flex gap-6 text-sm">
          <div className="flex-1">
            <div className="label">顯示 / 隱藏浮層</div>
            <select
              className="input"
              value={settings.hotkeys.toggleOverlay}
              aria-label="顯示 / 隱藏浮層"
              onChange={(e) => update({ hotkeys: { toggleOverlay: e.target.value } })}
            >
              {['Control+Alt+T', 'Control+Alt+P', 'Control+Shift+Space', 'Control+Alt+0'].map(
                (k) => (
                  <option key={k} value={k}>
                    {displayAccelerator(k, rendererPlatform())}
                  </option>
                )
              )}
            </select>
          </div>
          <div className="flex-1">
            <div className="label">隱藏浮層</div>
            <select
              className="input"
              value={settings.hotkeys.hideOverlay}
              aria-label="隱藏浮層"
              onChange={(e) => update({ hotkeys: { hideOverlay: e.target.value } })}
            >
              {['Control+Alt+H', 'Control+Shift+H', 'Control+Alt+9'].map((k) => (
                <option key={k} value={k}>
                  {displayAccelerator(k, rendererPlatform())}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex gap-6 text-sm">
          <div className="flex-1">
            <div className="label">播放 / 暫停</div>
            <select
              className="input"
              value={settings.hotkeys.playPause}
              aria-label="播放 / 暫停"
              onChange={(e) => update({ hotkeys: { playPause: e.target.value } })}
            >
              {hotkeyChoices(['Alt+K', 'Alt+Space', 'Control+Alt+S', 'Control+Alt+K'], settings.hotkeys.playPause).map((k) => (
                <option key={k} value={k}>
                  {displayAccelerator(k, rendererPlatform())}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <div className="label">語速 +/−</div>
            <div className="flex items-center gap-2">
              <select
                className="input"
                value={settings.hotkeys.speedUp}
                aria-label="加快語速"
                onChange={(e) => update({ hotkeys: { speedUp: e.target.value } })}
              >
                {hotkeyChoices(['Alt+Up', 'Control+Alt+Up'], settings.hotkeys.speedUp).map((k) => (
                  <option key={k} value={k}>
                    {displayAccelerator(k, rendererPlatform())}
                  </option>
                ))}
              </select>
              <select
                className="input"
                value={settings.hotkeys.speedDown}
                aria-label="減慢語速"
                onChange={(e) => update({ hotkeys: { speedDown: e.target.value } })}
              >
                {hotkeyChoices(['Alt+Down', 'Control+Alt+Down'], settings.hotkeys.speedDown).map((k) => (
                  <option key={k} value={k}>
                    {displayAccelerator(k, rendererPlatform())}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <div className="flex gap-6 text-sm">
          <div className="flex-1">
            <div className="label">章節跳轉 上一章 / 下一章</div>
            <div className="flex items-center gap-2">
              <select
                className="input"
                value={settings.hotkeys.prevChapter}
                aria-label="上一章"
                onChange={(e) => update({ hotkeys: { prevChapter: e.target.value } })}
              >
                {hotkeyChoices(['Alt+,', 'Alt+PageUp', 'Alt+Left'], settings.hotkeys.prevChapter).map((k) => (
                  <option key={k} value={k}>
                    {displayAccelerator(k, rendererPlatform())}
                  </option>
                ))}
              </select>
              <select
                className="input"
                value={settings.hotkeys.nextChapter}
                aria-label="下一章"
                onChange={(e) => update({ hotkeys: { nextChapter: e.target.value } })}
              >
                {hotkeyChoices(['Alt+.', 'Alt+PageDown', 'Alt+Right'], settings.hotkeys.nextChapter).map((k) => (
                  <option key={k} value={k}>
                    {displayAccelerator(k, rendererPlatform())}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex-1" />
        </div>
        {(() => {
          // 衝突偵測:兩顆熱鍵設同一組合時,全域註冊會互相覆蓋(後註冊的贏)。
          // 在這裡指出來,勝過使用者發現「按了沒反應」。空字串 = 未設定,不參與。
          const entries = Object.entries(settings.hotkeys).filter(([, v]) => v !== '')
          const seen = new Map<string, string>()
          const dupes: string[] = []
          for (const [name, key] of entries) {
            const prev = seen.get(key)
            if (prev) dupes.push(`${prev} 與 ${HOTKEY_LABELS[name] ?? name}（${key}）`)
            else seen.set(key, HOTKEY_LABELS[name] ?? name)
          }
          if (dupes.length === 0) return null
          return (
            <div className="mt-2 rounded-lg border border-warn-500/40 bg-warn-100 px-3 py-2 text-xs text-warn-600">
              熱鍵衝突：{dupes.join('、')}。衝突時只有一顆會生效，請把其中一顆改成其他組合。
            </div>
          )
        })()}
        {hotkeyConflicts.length > 0 && (
          // 紅色而不是琥珀色：這不是「兩顆熱鍵打架、只有一顆生效」，
          // 是「這顆熱鍵完全沒有作用」。使用者的實際體驗是按了沒反應，
          // 而上面那段重複偵測看不到這種情況(它只比對自己跟自己)。
          <div
            role="alert"
            className="mt-2 rounded-lg border border-bad-500/40 bg-bad-100 px-3 py-2 text-xs text-bad-600"
          >
            <div className="font-semibold">有 {hotkeyConflicts.length} 顆熱鍵沒有註冊成功，按了不會有反應。</div>
            <ul className="mt-1 space-y-0.5">
              {hotkeyConflicts.map((k) => {
                // 反查是哪個功能 —— 只寫「Alt+P」使用者還要自己猜是哪一顆。
                const owner = Object.entries(settings.hotkeys).find(([, v]) => v === k)
                return (
                  <li key={k}>
                    <span className="font-medium tabular-nums">{displayAccelerator(k, rendererPlatform())}</span>
                    {owner && <> — {HOTKEY_LABELS[owner[0]] ?? owner[0]}</>}
                  </li>
                )
              })}
            </ul>
            <div className="mt-1 text-bad-600">
              這些組合已被其他程式佔用（常見於常駐軟體或視窗管理器）。請把對應的下拉改成**其他**組合——上面列的這幾顆已經按了不會有反應，選它們沒有用。
            </div>
          </div>
        )}
        {/* 這段文案必須與程式的事實一致 —— 上一版有兩句是假的(2026-10-07 修正):
            1.「語速步進每次 ±0.1×」只對逐句/卡拉成立:連續捲動是 ±20 字/分(舊文案曾誤寫 px/s),
              重點要點是翻頁(映射表見 lib/speedStep.ts,主體是「熱鍵做畫面上那顆 ± 鈕的事」)。
            2.「熱鍵在浮層隱藏時也有效」只對前三顆成立——ipc.ts 的
              playPause / speedUp / speedDown 都寫著「未顯示時忽略」。
            使用者照著這一句去按,得到的是「按了沒反應」,而選項就在他眼前。 */}
        <div className="mt-1.5 space-y-0.5 text-[11px] text-ink-400">
          <div>
            語速 +/− 跟著浮層目前的模式走：連續捲動是 ±{PACE_STEP_CPM} 字/分（{MIN_PACE_CPM}–{MAX_PACE_CPM}）、逐句短語與逐詞高亮是 ±0.1×（0.5–3×）、重點要點是上一個 / 下一個重點；貼鏡模式下連續捲動改成逐句推進，按 ±0.1×。
          </div>
          <div>
            浮層隱藏時只有「顯示 / 隱藏浮層」「隱藏浮層」仍有效；播放 / 暫停、語速 +/− 與章節跳轉要浮層正在顯示才有作用（收起時按鍵會還給其他程式）。滑鼠穿透不影響任何一顆。
          </div>
        </div>
      </Section>

      {/* 放在備份**之前**:信任問題先於資料操作。
          使用者要先把「這份備份裡會有什麼、會送到哪裡」看清楚,才會按下匯出;
          順序相反時,匯出那顆鈕在畫面上比「資料去了哪裡」更搶眼。 */}
      <Section
        id="data-trust"
        title="你的資料去了哪裡"
        desc="下面每一列都根據目前的設定算出來。改設定之後它會跟著變。"
      >
        <DataTrustPanel variant="full" />
      </Section>

      <Section
        id="backup"
        title="資料備份"
        desc="把講稿整份帶走。換電腦或重灌前先匯出一次。"
      >
        <BackupSection />
      </Section>

      <Section id="troubleshoot" title="疑難排解" desc="遇到問題時，日誌是回報與自查的第一手資料">
        <AboutLine />
        <div className="flex flex-wrap items-center gap-2">
          <button
            data-effect-id="replay-tour"
            className="btn-outline text-xs"
            onClick={() => {
              replayTour()
              toast.info('新手引導已重新開始（右下角）。')
            }}
          >
            重播新手引導
          </button>
          <button
            className="btn-outline text-xs"
            title="把「這次之後不再顯示」類的勾選全部還原：錄影前倒數、浮層入口提示（新手引導用右邊的「重播新手引導」）"
            onClick={() => {
              // 三個一次性提示的 localStorage 鍵(出處:oneTimeHints.ts、overlayHint.ts、tour.ts)。
              // 之十八 B 曾做過這顆按鈕,後來的整理把它弄丟了 — 勾選「不再顯示」
              // 從此沒有回頭路,與產品其他地方消滅單向門的原則矛盾。
              try {
                localStorage.removeItem(REC_COUNTDOWN_OFF_KEY)
                localStorage.removeItem(OVERLAY_HINT_OFF_KEY)
                localStorage.removeItem(TOUR_KEY)
              } catch {
                /* localStorage 不可用時,「不再顯示」本來就存不進去,沒有東西可重設 */
              }
              toast.info('已重設：錄影前倒數與浮層入口提示會在下一次出現。')
            }}
          >
            重設一次性提示
          </button>
          <button className="btn-outline text-xs" onClick={() => void window.api.openLogDir()}>
            開啟記錄資料夾
          </button>
          <button
            data-effect-id="copy-diagnostics"
            className="btn-outline text-xs"
            onClick={() => void copyDiagnostics()}
            title="把版本、平台、設定摘要與最近的錯誤碼複製成一段文字，貼到回報問題的地方"
          >
            複製診斷報告
          </button>
          <button
            data-effect-id="export-diagnostics-bundle"
            className="btn-outline text-xs"
            onClick={() => void exportDiagnosticsBundle()}
            disabled={exportingBundle}
            title="把診斷報告、系統與顯示器資訊、程式日誌打成一個 zip，方便寄給開發者。不含講稿內容與 API 金鑰。"
          >
            匯出診斷包
          </button>
          <button
            data-effect-id="report-issue"
            className="btn-outline text-xs"
            onClick={() => void reportIssue()}
            title="開啟一個預填好的問題回報頁面（版本、平台、錯誤碼），完整診斷報告會一起複製到剪貼簿"
          >
            回報問題
          </button>
        </div>
        <div className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
          main.log 記錄啟動、未捕捉例外、結構化錯誤碼與前端錯誤（輪替保留 3 檔）。
          要把問題寄給開發者，按「匯出診斷包」：會存成一個 zip（報告、系統與顯示器資訊、日誌），使用者資料夾路徑與金鑰樣式的字串已遮蔽，不含講稿內容。
          <span className="mt-0.5 block text-ink-500">
            診斷報告只含版本、平台、設定旗標與錯誤碼——<strong className="text-ink-400">不含講稿內容與 API 金鑰</strong>。這是刻意的：報告唯一的傳遞方式是貼到公開的問題回報裡，寫進去的東西必須假設它會離開這台電腦。
          </span>
        </div>
        {/*
         * ── 刪除所有本機資料(P1-5)──
         *
         * 放在疑難排解區的**最後**,並用一條分隔線隔開:上面兩顆(複製診斷報告、
         * 回報問題)是「把問題帶出去」,這一顆是不可逆的全毀 —— 不該長在
         * 順手會按到的位置,也不該與那兩顆長得一樣。
         *
         * 文案的三件事(與 BackupSection 同一套標準):
         *   1. 講清楚**會刪什麼** —— 而且清單來自 shared/localData,與程式
         *      真的刪的東西是同一份資料(不是抄一份文案:那兩份遲早會漂移,
         *      而漂移的方向永遠是「說的比做的少」)。
         *   2. 講清楚**不會刪什麼**(已匯出的備份、錄影檔)。不說的話,使用者
         *      會以為連備份都會被刪 —— 那他就不敢用這個功能,而資料反而留下來。
         *   3. 講清楚**做完會發生什麼**(自動重新啟動)。不提的話,視窗消失
         *      在他眼裡就是當掉了。
         */}
        <div className="border-t border-rule pt-3.5">
          <div className="text-xs font-semibold text-ink-300">刪除所有本機資料</div>
          <div className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
            把這台電腦上的講稿、校準結果、設定與 API 金鑰全部刪除。資料只存在這台電腦上，所以刪掉之後沒有地方可以救回來——需要留的話，請先用上面的「匯出備份」存一份。
            <span className="mt-0.5 block text-ink-500">
              刪完 App 會自動重新啟動。已經匯出的備份檔、你存到硬碟的錄影檔不受影響。
            </span>
          </div>
          <div className="mt-2">
            <button
              data-effect-id="delete-all-data"
              className="btn-danger text-xs"
              onClick={() => void deleteAllData()}
              disabled={wiping}
              title="永久刪除這台電腦上的全部資料後重新啟動 App。無法復原。"
            >
              {wiping ? (
                <Loader2 size={13} className="mr-1.5 animate-spin" />
              ) : (
                <Trash2 size={13} className="mr-1.5" />
              )}
              {wiping ? '正在刪除…' : '刪除所有本機資料'}
            </button>
          </div>
        </div>
      </Section>
    </div>
  )
}
