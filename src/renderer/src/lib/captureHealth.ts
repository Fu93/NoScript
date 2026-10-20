/**
 * captureHealth.ts — 擷取中斷的偵測與告知(接線層;訊息本身在 captureNotice.ts)。
 *
 * ── 為什麼是接線層,而且只有一處 ──
 *   產品裡有三個地方會拿到麥克風/畫面(Calibration 的相機與語速量測、Scripts 的
 *   錄影提詞、浮層的跟讀),而它們全部走 `getUserMedia`。要通知使用者「你現在錄的
 *   東西其實沒進來」,在三個地方各接一次就是三份會漂移的規則 —— 而且每一處都得
 *   自己回答「這是中斷還是正常停止」。
 *
 *   所以改成在**來源**攔一次:`getUserMedia` 是唯一的入口(螢幕擷取那一條
 *   `getDisplayMedia` 隨雙軌轉錄一起移除,它已經沒有呼叫端 —— 見 permissions.ts),
 *   攔在入口就自動涵蓋所有呼叫端(含未來新增的),而且頁面完全不用改一行。
 *   這與 `permissions.ts` 把權限判斷放在 session 層、`quitGuard.ts` 把退出沖刷
 *   放在 before-quit 是同一個形狀:同一個判斷只准有一份實作。
 *
 * ── 為什麼一定要攔,不能只聽事件 ──
 *   沒有這一段之前,**全專案沒有任何一個 `mute` / `ended` 監聽**(實測:整棵
 *   src/renderer 零命中)。所以拔耳機、Windows 靜音、闔蓋睡醒,三件事的結果都一樣:
 *   指示燈亮著、畫面寫著「跟讀中」、一個字都不會再進來。
 *
 * ── 第四種中斷:裝置清單變了(2026-10-08 補上) ──
 *   前三種都是「有事件告訴我們」(`mute` / `ended` / 主進程的 `powerMonitor` resume);
 *   第四種**一個事件都不會有**:藍牙耳麥斷線、USB 音效裝置被停用之後,Windows 把
 *   那個端點收掉,而軌可以活著、也沒被靜音。唯一的線索是
 *   `navigator.mediaDevices` 的 `devicechange`(實測:補上之前,全專案對它零命中)。
 *   接線在下面的 `onDeviceChange`;「這樣算不算裝置不見了」的四條保守規則抽在
 *   `captureNotice.ts` 的 `isTrackDeviceGone`(純函式、可以窮舉,而那裡才是容易
 *   判斷錯的地方 —— 誤報一次,使用者下次就不相信這些提示了)。
 *
 * ── 正常停止不能被誤報(這是這個模組最容易做錯的地方) ──
 *   頁面停止擷取的方式一律是 `stream.getTracks().forEach((t) => t.stop())`,
 *   而 `stop()` **也會**讓 track 發出 `ended`。直接對 `ended` 示警的話,
 *   每一次正常按下「停止」都會跳一張「麥克風已中斷」—— 比沒有提示更糟。
 *
 *   所以我們另外記住「這一條軌是 App 自己關的」(`track.stop()` 被觀察到),
 *   只有**不是我們關的** `ended` 才示警。另外 `mute` 是作業系統層的訊號
 *   (裝置被拔掉/被系統靜音),`stop()` 不會產生它 —— 兩條路互補。
 *
 * ── 浮層刻意不安裝 ──
 *   兩個視窗共用同一份 `index.html`,所以這裡必須自己判斷身分(見 windowRole.ts)。
 *   浮層只有 280×40 ~ 720×260,一張錯誤卡片會把藥丸撐開;而且浮層的跟讀中斷
 *   該走它自己的 HUD,不是主視窗的 toast。這一條列在檔尾的「已知限制」。
 */
import {
  captureNotice,
  CAPTURE_EVENT_NAME,
  isTrackDeviceGone,
  type CaptureEvent,
  type CaptureInterruptionCause,
  type CaptureKind,
  type CapturingTrack
} from './captureNotice'
import { isOverlayWindow } from './windowRole'
import { toast } from './toast'
import { reportEvent } from './reportError'

interface Entry {
  kind: CaptureKind
  /** 已經為這一條軌示警過(裝置靜音可能反覆觸發,不要每次都跳)。 */
  warned: boolean
}

/** 目前由本模組觀察中的軌。 */
const live = new Map<MediaStreamTrack, Entry>()

/**
 * App 自己關掉的軌。用 WeakSet 而不是 Map:它是**輔助判別**,不參與生命週期,
 * 而且不會阻止軌被回收(長時間開著擷取會產生很多條)。
 */
const stoppedByUs = new WeakSet<MediaStreamTrack>()

let installed = false

/**
 * `devicechange` 監聽只在**有軌在擷取時**掛著。
 *
 * 為什麼不在安裝時就掛(原本的做法):Chromium 一收到 `devicechange` 監聽就開始監看裝置,
 * 當場起一個 Video Capture 與一個 Audio Service 工具行程(Windows 實測合計約 49 MB private,
 * 2026-10-20 stress-resources)—— 從來不開相機/麥克風的使用者也一直付這筆。而 onDeviceChange
 * 在 live 為空時本來就什麼都不做,所以只在需要的時候掛,行為不變。
 */
let deviceListenerOn = false
function syncDeviceListener(): void {
  const want = live.size > 0
  if (want === deviceListenerOn) return
  try {
    const md = navigator.mediaDevices
    if (want) md?.addEventListener?.('devicechange', onDeviceChange)
    else md?.removeEventListener?.('devicechange', onDeviceChange)
    deviceListenerOn = want
  } catch {
    // 沒有 mediaDevices(非瀏覽器環境):不會有任何軌被觀察到。
  }
}

/** 測試用:目前觀察中的軌數與 devicechange 監聽是否掛著。 */
export function __captureHealthState(): { live: number; deviceListener: boolean } {
  return { live: live.size, deviceListener: deviceListenerOn }
}

function kindOf(track: MediaStreamTrack): CaptureKind {
  return track.kind === 'video' ? 'video' : 'audio'
}

function emit(event: CaptureEvent, capture: CaptureKind, cause?: CaptureInterruptionCause): void {
  const notice = captureNotice(event, capture, cause)
  if (notice.toastKind === 'error') toast.error(notice.message)
  else if (notice.toastKind === 'success') toast.success(notice.message)
  else toast.info(notice.message)
  if (!notice.log) return
  const name = event === 'recovered' ? CAPTURE_EVENT_NAME.recovered : CAPTURE_EVENT_NAME.interrupted
  reportEvent(name, { message: notice.message, fields: notice.fields })
}

function watch(track: MediaStreamTrack): void {
  if (live.has(track)) return
  const entry: Entry = { kind: kindOf(track), warned: false }
  live.set(track, entry)
  syncDeviceListener()
  try {
    track.addEventListener('mute', () => {
      if (entry.warned) return
      entry.warned = true
      emit('interrupted', entry.kind, 'device-mute')
    })
    track.addEventListener('unmute', () => {
      if (!entry.warned) return
      entry.warned = false
      emit('recovered', entry.kind)
    })
    track.addEventListener('ended', () => {
      live.delete(track)
      syncDeviceListener()
      // 已經為這條軌示警過(例如先 mute、再被系統收掉)就不再跳第二張。
      if (entry.warned || stoppedByUs.has(track)) return
      emit('interrupted', entry.kind, 'source-ended')
    })
  } catch {
    // 沒有 addEventListener 的環境:放棄觀察這一條軌。**不影響擷取本身** ——
    // 這個模組的職責是「說出來」,不是「讓它動」。
  }
}

function observe(stream: MediaStream | null | undefined): void {
  if (!stream || typeof stream.getTracks !== 'function') return
  try {
    for (const track of stream.getTracks()) watch(track)
  } catch {
    /* 同上 */
  }
}

/**
 * 系統剛從睡眠/待機回來。
 *
 * 主進程的 powerMonitor 是唯一的來源:renderer 沒有辦法可靠地知道「這是 resume
 * 而不是一次普通的 focus」。沒有擷取在跑時**什麼都不做** —— 筆電闔蓋與這個 App
 * 無關的時候不該跳任何提示。
 */
function onSystemResumed(): void {
  if (live.size === 0) return
  for (const [track, entry] of live) {
    if (track.muted || track.readyState === 'ended') {
      entry.warned = true
      emit('interrupted', entry.kind, 'system-resume')
      return
    }
  }
  // 看起來沒事。刻意**不**說「沒問題」——我們無法確定(軌活著卻不送音是可能的),
  // 所以給的是條件句,而且不記事件(見 captureNotice 的 log 欄位)。
  const first = live.values().next().value as Entry | undefined
  emit('resume-unverified', first?.kind ?? 'audio')
}

/** 記住「這一條軌是 App 自己關的」,讓它後續的 ended 不被誤報成中斷。 */
function wrapTrackStop(): void {
  try {
    const proto = MediaStreamTrack.prototype as unknown as { stop: () => void }
    const original = proto.stop
    if (typeof original !== 'function') return
    proto.stop = function (this: MediaStreamTrack): void {
      stoppedByUs.add(this)
      original.call(this)
      // stop() **不會**觸發 'ended'(規格如此),所以 App 自己關掉的軌要在這裡移出 live。
      // 原本沒有:每開一次相機/麥克風就留下一條死軌,而 onSystemResumed 看到
      // readyState === 'ended' 會在**早就結束的**錄影/校準之後,睡眠喚醒時跳「擷取中斷」。
      if (live.delete(this)) syncDeviceListener()
    }
  } catch {
    // 沒有 MediaStreamTrack(非瀏覽器環境):下面就不會有任何軌被觀察到。
  }
}

/**
 * 把一條軌的事實拍成一張快照(判斷用,形狀見 captureNotice 的 CapturingTrack)。
 * 拿不到 `getSettings` 時當成「沒有裝置」—— 那就是規則 1 的「不判斷」,而它
 * 是對的方向:寧可不說,也不要靠一個猜出來的 id 去說裝置不見了。
 */
function trackSnapshot(track: MediaStreamTrack): CapturingTrack {
  let deviceId = ''
  try {
    deviceId = track.getSettings?.()?.deviceId ?? ''
  } catch {
    deviceId = ''
  }
  return {
    kind: kindOf(track),
    deviceId,
    readyState: track.readyState === 'ended' ? 'ended' : 'live',
    muted: track.muted === true
  }
}

/**
 * 裝置清單變了(`navigator.mediaDevices` 的 `devicechange`)。
 *
 * 沒有任何擷取在跑時**什麼都不做**:使用者插一支麥克風與這個 App 無關,
 * 不該跳任何提示(與 `onSystemResumed` 同一條規矩)。
 *
 * 查詢是非同步的,等待期間裝置清單可能又變一次 —— 這不是問題:每一次
 * `devicechange` 都會再跑一次這一支,而已經示警過的軌不會再示警。
 */
function onDeviceChange(): void {
  if (live.size === 0) return
  const md = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
  if (!md || typeof md.enumerateDevices !== 'function') return
  md.enumerateDevices().then(
    (devices) => {
      const inputs = devices.filter((d) => d.kind === 'audioinput').map((d) => d.deviceId)
      for (const [track, entry] of live) {
        if (entry.warned) continue
        if (!isTrackDeviceGone(trackSnapshot(track), inputs)) continue
        entry.warned = true
        emit('interrupted', entry.kind, 'device-removed')
      }
    },
    // 問不到裝置清單就是「不知道」,不是「裝置不見了」(見 isTrackDeviceGone 規則 2)。
    () => undefined
  )
}

function wrapGetMedia(): void {
  const md = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
  if (!md) return
  // 只包 getUserMedia:那是產品唯一會用的擷取入口。曾經也包過 getDisplayMedia
  // (螢幕與系統音訊),但那一條隨雙軌轉錄整條移除,而**包一個沒有呼叫端的
  // 方法不是防禦、是預留**:它會讓下一個讀到這裡的人以為產品還在擷取螢幕。
  for (const name of ['getUserMedia'] as const) {
    const original = md[name] as ((...args: unknown[]) => Promise<MediaStream>) | undefined
    if (typeof original !== 'function') continue
    const bound = original.bind(md)
    md[name] = function wrapped(this: MediaDevices, ...args: unknown[]): Promise<MediaStream> {
      const p = bound(...args)
      // 只**觀察**回傳的 stream:回傳的 promise 原樣交回呼叫端,
      // 失敗也原樣往上拋(第二個參數只吃掉「觀察」這一支的例外)。
      p.then(observe, () => undefined)
      return p
    } as MediaDevices[typeof name]
  }
}

/**
 * 安裝。必須在**任何擷取發生之前**(`main.tsx` 在 render 之前呼叫,與
 * installCloseGuard 同一個位置)。重複呼叫是 no-op。
 */
export function installCaptureHealth(): void {
  if (installed) return
  installed = true
  // 浮層不裝:見檔頭「浮層刻意不安裝」。
  if (isOverlayWindow()) return
  wrapTrackStop()
  wrapGetMedia()
  // 裝置清單監聽(第四種中斷)掛在 `mediaDevices` 上,但只在有軌擷取時才掛(見 syncDeviceListener)。
  try {
    window.api?.onSystemResumed?.(onSystemResumed)
  } catch {
    // 舊 preload(或瀏覽器直開)沒有這條通道:少了睡眠偵測,其餘照常。
  }
}

/**
 * 已知限制(誠實記下,不是待辦清單):
 *   1. 浮層視窗不裝 —— 跟讀的麥克風中斷只會讓藥丸停止前進,不會有提示。
 *      要修得先設計浮層自己的 HUD 位置(那裡沒有空間放卡片)。
 *   2. 「軌活著但固定送靜音」抓不到:那種情況需要「連續 N 秒沒有語音」的
 *      偵測,而跟讀時長時間不說話是正常的 —— 門檻訂在哪都會誤報。目前只有
 *      睡眠喚醒那一條用條件句提醒。
 *   3. 攔 `getUserMedia` 之後才建立的軌才觀察得到。安裝點在 render 之前,
 *      涵蓋所有 App 自己發起的擷取。
 */
