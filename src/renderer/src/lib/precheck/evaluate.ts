/**
 * evaluate.ts — 錄影前自檢:把「環境快照」變成逐項結果(純函式,所有狀態都能窮舉測)。
 * 收集快照在 collect.ts(碰 DOM / IPC),這裡不碰任何外部世界。
 */
import { visualAngleDeg } from '../calibration'
import { describeMacCapture, type MacCaptureStatus } from '@shared/macCapture'

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skipped'
export type FixId =
  | 'goto-scripts'
  | 'enable-capture-protection'
  | 'disable-click-through'
  | 'show-overlay'
  | 'hide-overlay'
  | 'recenter-overlay'
  | 'apply-font'
  | 'goto-calibration'
  | 'recheck'

export interface CheckResult {
  id: CheckId
  title: string
  status: CheckStatus
  /** 一句話現況 */
  detail: string
  /** 給人的下一步指引(沒有一鍵修復時也要有) */
  guidance?: string
  fix?: { id: FixId; label: string; arg?: number }
}

export type CheckId =
  | 'script'
  | 'capture'
  | 'mic'
  | 'camera'
  | 'font'
  | 'overlay-pos'
  | 'model'
  | 'click-through'
  | 'disk'

export type MediaState = 'ok' | 'denied' | 'not-found' | 'busy' | 'unknown'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PrecheckInputs {
  platform: string
  captureProtected: boolean
  /** Mac Beta「進階擷取排除」狀態;非 Mac 或查不到為 null/省略 */
  macBeta?: MacCaptureStatus | null
  scriptChars: number
  mic: MediaState
  camera: MediaState
  fontSize: number
  /** 已校準的觀看距離;null = 沒校準過 */
  viewingDistanceCm: number | null
  overlay: { exists: boolean; visible: boolean; bounds: Rect | null }
  /** 各螢幕工作區;primary 標出主螢幕 */
  displays: Array<{ workArea: Rect; primary: boolean }>
  clickThrough: boolean
  sttEngine: 'local' | 'cloud'
  /** 雲端引擎的端點(Base URL 與模型)是否已填齊;Calibration 對同一組設定 fail-fast */
  cloudConfigured: boolean
  /** null = 查不到;modelBytes 給文案用 */
  modelCached: boolean | null
  modelLabel: string
  disk: { ok: boolean; freeBytes?: number } | null
}

export const DEFAULT_ASSUMED_DISTANCE_CM = 50
/** 視角(度)合理範圍:低於 0.45 或高於 2.0 是真的看不清/太吵;0.6–1.4 為舒適區 */
export const ANGLE_OK: [number, number] = [0.6, 1.4]
export const ANGLE_WARN: [number, number] = [0.45, 2.0]
export const GB = 1024 ** 3

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

export function fontAdvice(distanceCm: number): number {
  // 與 calibration.fontSizeFromDistance 同一個反推:舒適視角中點 1.0° 對應的字級
  const heightMm = 2 * distanceCm * 10 * Math.tan((1.0 * Math.PI) / 180 / 2)
  return Math.round((heightMm / 25.4) * 96)
}

export function evaluatePrecheck(i: PrecheckInputs): CheckResult[] {
  const out: CheckResult[] = []

  // 1 講稿
  if (i.scriptChars <= 0) {
    out.push({ id: 'script', title: '講稿已載入', status: 'fail', detail: '還沒有講稿內容。', guidance: '到「提詞講稿」貼上、匯入，或在總覽載入範例稿。', fix: { id: 'goto-scripts', label: '前往講稿' } })
  } else if (i.scriptChars < 30) {
    out.push({ id: 'script', title: '講稿已載入', status: 'warn', detail: `講稿只有 ${i.scriptChars} 字，可能是還沒貼完。`, fix: { id: 'goto-scripts', label: '前往講稿' } })
  } else {
    out.push({ id: 'script', title: '講稿已載入', status: 'pass', detail: `共 ${i.scriptChars.toLocaleString()} 字。` })
  }

  // 2 擷取隱形
  if (!i.captureProtected) {
    out.push({ id: 'capture', title: '擷取隱形', status: 'fail', detail: '「擷取隱形」目前是關閉的 —— 錄影或分享畫面時觀眾會看到浮層。', fix: { id: 'enable-capture-protection', label: '開啟擷取隱形' } })
  } else if (i.platform === 'win32') {
    out.push({ id: 'capture', title: '擷取隱形', status: 'pass', detail: '已啟用（Windows 的視窗擷取排除）。', guidance: 'App 內建「分享前模擬測試」（設定 → 提詞浮層）可以直接看每一個螢幕的擷取縮圖；正式錄影前再用實際要用的軟體小窗確認一次。' })
  } else if (i.platform === 'darwin') {
    const beta = i.macBeta && i.macBeta.state !== 'off' && i.macBeta.state !== 'unsupported' ? ` 進階擷取排除（私有 API・Beta・未實機驗證）：${describeMacCapture(i.macBeta)}` : ''
    out.push({ id: 'capture', title: '擷取隱形', status: 'warn', detail: '已啟用，但 macOS 上的效果有限（未實機驗證）。', guidance: `新版 macOS 的 ScreenCaptureKit 螢幕錄影可能仍會拍到浮層。請務必預錄測試；或改用「錄單一視窗」的方式分享。${beta}` })
  } else {
    out.push({ id: 'capture', title: '擷取隱形', status: 'warn', detail: `${i.platform === 'linux' ? 'Linux' : `此系統（${i.platform}）`}不支援擷取隱形，浮層可能出現在錄影與分享畫面中。`, guidance: '請預錄測試確認，或把提詞放在第二螢幕。' })
  }

  // 3 麥克風
  const micMsg: Record<MediaState, [CheckStatus, string, string | undefined]> = {
    ok: ['pass', '麥克風可用。', undefined],
    denied: ['fail', '麥克風權限被拒絕。', '到系統「設定 → 隱私權與安全性 → 麥克風」允許本 App，然後按「重新檢查」。'],
    'not-found': ['fail', '找不到麥克風。', '接上麥克風或耳麥，或確認系統輸入裝置沒有被停用，再按「重新檢查」。'],
    busy: ['warn', '麥克風正被其他程式使用。', '關掉佔用麥克風的程式（會議軟體、錄音軟體）後再檢查。'],
    unknown: ['warn', '無法判斷麥克風狀態。', '按「重新檢查」再試一次。']
  }
  {
    const [status, detail, guidance] = micMsg[i.mic]
    out.push({ id: 'mic', title: '麥克風', status, detail, guidance, fix: status === 'pass' ? undefined : { id: 'recheck', label: '重新檢查' } })
  }

  // 4 攝影機(只有「個人化校準」會用到,所以最嚴重只到警告)
  const camMsg: Record<MediaState, [CheckStatus, string, string | undefined]> = {
    ok: ['pass', '攝影機可用。', undefined],
    denied: ['warn', '攝影機權限被拒絕（只影響個人化校準）。', '要做校準的話，到系統「隱私權與安全性 → 攝影機」允許本 App。'],
    'not-found': ['warn', '找不到攝影機（只影響個人化校準）。', '沒有校準也能提詞，字級可以手動調。'],
    busy: ['warn', '攝影機正被其他程式使用。', '錄影軟體開著鏡頭時，校準會開不起來。'],
    unknown: ['warn', '無法判斷攝影機狀態。', undefined]
  }
  {
    const [status, detail, guidance] = camMsg[i.camera]
    out.push({ id: 'camera', title: '攝影機', status, detail, guidance })
  }

  // 5 字級與距離
  {
    const calibrated = i.viewingDistanceCm !== null && i.viewingDistanceCm > 0
    const dist = calibrated ? (i.viewingDistanceCm as number) : DEFAULT_ASSUMED_DISTANCE_CM
    const ang = visualAngleDeg(dist, i.fontSize)
    const advice = fontAdvice(dist)
    const angTxt = `${ang.toFixed(2)}°`
    const note = calibrated ? `觀看距離 ${Math.round(dist)} cm` : `尚未校準，以 ${dist} cm 估算`
    if (ang >= ANGLE_OK[0] && ang <= ANGLE_OK[1]) {
      out.push({ id: 'font', title: '字級與距離', status: calibrated ? 'pass' : 'warn', detail: `字級 ${i.fontSize}px、${note}，視角 ${angTxt}（舒適範圍）。`, guidance: calibrated ? undefined : '做一次個人化校準，建議值會更準。', fix: calibrated ? undefined : { id: 'goto-calibration', label: '前往校準' } })
    } else {
      const bad = ang < ANGLE_WARN[0] || ang > ANGLE_WARN[1]
      const dir = ang < ANGLE_OK[0] ? '偏小，可能看不清' : '偏大，一次顯示的字太少'
      out.push({ id: 'font', title: '字級與距離', status: bad ? 'fail' : 'warn', detail: `字級 ${i.fontSize}px、${note}，視角 ${angTxt},${dir}。`, guidance: `建議字級約 ${advice}px。`, fix: { id: 'apply-font', label: `套用 ${advice}px`, arg: advice } })
    }
  }

  // 6 浮層位置 / 多螢幕
  {
    const o = i.overlay
    if (!o.exists || !o.visible || !o.bounds) {
      out.push({ id: 'overlay-pos', title: '浮層位置', status: 'warn', detail: o.exists ? '浮層目前是隱藏的。' : '浮層尚未建立。', guidance: '顯示浮層後才能檢查它是否在螢幕內。', fix: { id: 'show-overlay', label: '顯示浮層' } })
    } else {
      const area = o.bounds.width * o.bounds.height
      let best = 0
      let bestIdx = -1
      i.displays.forEach((d, idx) => {
        const a = overlapArea(o.bounds as Rect, d.workArea)
        if (a > best) {
          best = a
          bestIdx = idx
        }
      })
      const ratio = area > 0 ? best / area : 0
      const onDisplay = bestIdx >= 0 ? i.displays[bestIdx] : null
      const multi = i.displays.length > 1
      if (ratio < 0.5) {
        out.push({ id: 'overlay-pos', title: '浮層位置', status: 'fail', detail: '浮層幾乎不在任何螢幕的可視範圍內（例如外接螢幕被拔掉）。', fix: { id: 'recenter-overlay', label: '移回螢幕上方中央' } })
      } else if (ratio < 0.98) {
        out.push({ id: 'overlay-pos', title: '浮層位置', status: 'warn', detail: `浮層有 ${Math.round((1 - ratio) * 100)}% 超出螢幕（或被工作列蓋住）。`, fix: { id: 'recenter-overlay', label: '移回螢幕上方中央' } })
      } else if (multi && onDisplay && !onDisplay.primary) {
        out.push({ id: 'overlay-pos', title: '浮層位置', status: 'warn', detail: `浮層在副螢幕（共 ${i.displays.length} 個螢幕）。`, guidance: '確認你錄影或分享的是浮層所在的那個螢幕；攝影機通常在主螢幕上，視線會偏。', fix: { id: 'recenter-overlay', label: '移到主螢幕上方中央' } })
      } else {
        out.push({ id: 'overlay-pos', title: '浮層位置', status: 'pass', detail: multi ? `在主螢幕內（共 ${i.displays.length} 個螢幕）。` : '完整在螢幕內。', fix: { id: 'hide-overlay', label: '關閉浮層' } })
      }
    }
  }

  // 7 跟讀模型(跟讀管線**一律**載本機 Whisper —— useFollowMode 沒有 engine 分支;
  // 舊文案「使用雲端辨識,不需要本機模型」是假話,最受害的正是因為下載失敗才改
  // 雲端的人:自檢全 pass,按跟讀才第一次撞上下載)
  if (i.sttEngine === 'cloud' && !i.cloudConfigured) {
    out.push({
      id: 'model',
      title: '跟讀模型',
      status: 'warn',
      detail: '雲端辨識的端點沒有填齊（Base URL 與模型），轉錄會在開始前被擋下。',
      guidance: '到設定頁把 Base URL 與模型填齊，或改回本地引擎。'
    })
  } else if (i.modelCached === true) {
    out.push({ id: 'model', title: '跟讀模型', status: 'pass', detail: `${i.modelLabel} 已下載。` })
  } else if (i.modelCached === false) {
    out.push({ id: 'model', title: '跟讀模型', status: 'warn', detail: `${i.modelLabel} 尚未下載。`, guidance: '第一次按浮層的「語音跟讀」會自動下載（需要網路）。正式錄影前先按一次，等它完成。' })
  } else {
    out.push({ id: 'model', title: '跟讀模型', status: 'warn', detail: '無法判斷模型是否已下載。' })
  }

  // 8 滑鼠穿透
  out.push(
    i.clickThrough
      ? { id: 'click-through', title: '滑鼠穿透', status: 'warn', detail: '滑鼠穿透已開啟 —— 浮層上的按鈕點不到。', guidance: '用熱鍵（播放/暫停、顯示/隱藏）操作，或先關閉穿透。', fix: { id: 'disable-click-through', label: '關閉穿透' } }
      : { id: 'click-through', title: '滑鼠穿透', status: 'pass', detail: '未開啟，浮層可以直接點。' }
  )

  // 9 磁碟
  if (!i.disk || !i.disk.ok || i.disk.freeBytes === undefined) {
    out.push({ id: 'disk', title: '磁碟空間', status: 'skipped', detail: '無法讀取剩餘空間，略過。' })
  } else {
    const gb = i.disk.freeBytes / GB
    const txt = `剩餘 ${gb.toFixed(1)} GB`
    if (i.disk.freeBytes < 0.3 * GB) out.push({ id: 'disk', title: '磁碟空間', status: 'fail', detail: `${txt}，不夠存錄影與模型。`, guidance: '清出至少 2 GB 再錄影。' })
    else if (i.disk.freeBytes < 2 * GB) out.push({ id: 'disk', title: '磁碟空間', status: 'warn', detail: `${txt}，長時間錄影可能不夠。`, guidance: '建議保留 2 GB 以上。' })
    else out.push({ id: 'disk', title: '磁碟空間', status: 'pass', detail: `${txt}。` })
  }
  return out
}

export type Overall = 'pass' | 'warn' | 'fail'
export function overallOf(results: CheckResult[]): Overall {
  if (results.some((r) => r.status === 'fail')) return 'fail'
  if (results.some((r) => r.status === 'warn')) return 'warn'
  return 'pass'
}

const STATUS_TEXT: Record<CheckStatus, string> = { pass: '通過', warn: '警告', fail: '失敗', skipped: '略過' }
export function statusText(s: CheckStatus): string {
  return STATUS_TEXT[s]
}

/** 可貼進回報或訊息的純文字報告 */
export function formatPrecheckReport(results: CheckResult[], at: Date, appVersion?: string): string {
  const o = overallOf(results)
  const head = `錄影前自檢報告 · ${at.toLocaleString('zh-TW', { hour12: false })}${appVersion ? ` · v${appVersion}` : ''}\n結論：${o === 'pass' ? '全部通過' : o === 'warn' ? '有警告' : '有失敗項目'}`
  const lines = results.map((r) => {
    let s = `[${statusText(r.status)}] ${r.title} — ${r.detail}`
    if (r.guidance) s += `\n    → ${r.guidance}`
    return s
  })
  return [head, '', ...lines].join('\n')
}