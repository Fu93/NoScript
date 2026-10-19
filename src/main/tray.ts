import { Menu, Tray, app, nativeImage } from 'electron'
import { trayIconFileFor } from '@shared/platform'
import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { join } from 'path'
import { state } from './state'
import { logMain } from './logging'
import { releaseClickThrough, setOverlayVisible, showMainWindow } from './windows'

/**
 * tray.ts — 系統匣圖示。它是**穿透的最後一道出口**,也是主視窗的入口。
 *
 * ── 為什麼需要它(2026-10-16 的回報:滑鼠穿透「卡死」)
 *
 * 穿透是單向門:`setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件,所以浮層上
 * 那句話(見 renderer 的 lib/clickThroughCopy)只能是**讀得到**的說明,不是按得到的開關。
 * 目前有四個出口:兩顆熱鍵(hideOverlay / toggleOverlay,經 windows.ts 的
 * setOverlayVisible 一律解除)、主視窗設定頁的開關、主視窗的「提詞」鈕。
 * 這四個有一個共同前提:**主視窗得活得夠近**(最小化還行,關掉就沒了),而且熱鍵
 * 得真的註冊成功(被別的程式佔走時 globalShortcut.register 回 false 而不丟例外)。
 *
 * 系統匣是唯一不依賴那兩件事的出口:它在工作列上,不受浮層穿透影響、不隨主視窗
 * 關閉消失。所以它不是「再加一個入口」,而是把「取回滑鼠」從**只能透過主視窗**
 * 變成**作業系統層級**。
 *
 * ── 為什麼不用 Electron 的 `{ forward: true }` 來做「穿透但保留可點區域」
 *
 * 那條路在 Windows 上有實證缺陷(游標閃爍 electron/electron#35414、hover/enter/leave
 * 不穩 #30808、崩潰重載後穿透卡住 #49982),修正系列的回補進在 Electron **44.7.1**,
 * 而這個 repo 鎖的是 44.7.0 —— 也就是說,現在打開它就是走那條還沒修的路。細節與
 * 理由寫在 windows.ts 的 applyOverlayWindowSettings(不要只改一邊)。
 *
 * 還有一個更根本的理由:forward 會讓浮層在穿透期間繼續收到滑鼠移動,而這個 App 的
 * 契約正是「穿透中浮層對滑鼠完全不存在」。要用它,等於要重寫那句契約。
 *
 * ── 為什麼選單每次開啟時重建
 *
 * 標籤要說出**現在**的狀態(「顯示浮層」/「隱藏浮層」、「取回滑鼠」/「滑鼠穿透:
 * 未開啟」),而 Menu 是快照。用 setContextMenu 掛一份固定的,使用者看到的是上次
 * 建立時的狀態 —— 那正是這個 App 反覆在防的「畫面與事實分歧」。
 */

/** 匣圖示的檔名。單一出處:electron-builder.yml 的 extraResources 用同一個名字。 */
const TRAY_ICON_FILE = 'icon.ico'

/**
 * 「錄音/錄影中」的匣圖示(on-air 紅點)。
 *
 * 由 `npm run make-tray-icons` 產生(scripts/lib/tray-icon.mjs,理由寫在該檔頭)。
 * `@2x` 是 Electron 的 nativeImage 慣例:createFromPath 看到主檔名時會**自己**找
 * 同名的 `@2x` 檔案當第二個 representation,於是 100% 與 200% 縮放都有真正的像素
 * —— 而這一顆比 icon.ico 更需要它(來源只有一個 256 的 frame,縮到 16 是糊的)。
 */
const TRAY_RECORDING_ICON_FILE = 'tray-recording.png'

/** 匣圖示的預設 tooltip(沒有進行中的錄音/錄影時)。 */
const TRAY_IDLE_TOOLTIP = '真詞 ScriptZen'

export interface TrayIconPathInput {
  /** app.isPackaged —— 決定要找「repo 裡的 resources/」還是「安裝目錄的 resources/」 */
  isPackaged: boolean
  /** main 的 __dirname(out/main) */
  dirname: string
  /** process.resourcesPath */
  resourcesPath: string
}

/**
 * 匣圖示的路徑。
 *
 * 為什麼要分兩種:dev 跑的是 out/main(專案裡的 resources/ 就在上兩層),打包版跑在
 * app.asar 裡 —— 那時 `../../resources` 指的是 asar 內不存在的路徑,而圖示載不到時
 * 的症狀是**匣裡什麼都沒有**(沒有例外、沒有訊息),使用者發現不了、我們也查不到。
 * 所以打包版讀 process.resourcesPath,而那個檔案由 electron-builder.yml 的
 * extraResources 放進去(檔名與這裡是同一個常數的字面值)。
 */
export function trayIconPath(i: TrayIconPathInput, file: string = TRAY_ICON_FILE): string {
  return i.isPackaged
    ? join(i.resourcesPath, file)
    : join(i.dirname, '..', '..', 'resources', file)
}

export interface TrayMenuState {
  clickThrough: boolean
  overlayVisible: boolean
}

export interface TrayActions {
  showOverlay: () => void
  hideOverlay: () => void
  /** 只把穿透旗標關掉(浮層留在原地、恢復可點),不是隱藏浮層 */
  releaseClickThrough: () => void
  showMainWindow: () => void
  quit: () => void
}

/**
 * 匣選單的內容(純函式:標籤與啟用狀態只由傳入的狀態決定)。
 *
 * 為什麼抽成純函式而不是直接在 createTray 裡 buildFromTemplate:這個選單是
 * **卡住時唯一的出口**,而它的正確性有一半是「標籤有沒有說出真正的狀態」——
 * 那種東西只有在能餵狀態進來檢查的情況下驗得到(見 __tests__/tray.test.ts)。
 */
export function trayMenuItems(s: TrayMenuState, a: TrayActions): MenuItemConstructorOptions[] {
  const overlayItem: MenuItemConstructorOptions = {
    label: s.overlayVisible ? '隱藏浮層' : '顯示浮層',
    click: s.overlayVisible ? a.hideOverlay : a.showOverlay
  }
  /**
   * 穿透中時,這一項是**按得到的出口**(浮層上那句話按不到)。
   *
   * 沒開穿透時它仍然留在選單裡,但變成一句狀態:把它藏起來的話,使用者打開選單
   * 會找不到「滑鼠穿透」這件事(而「找不到」在卡住的時候等於沒有),留著並寫出
   * 「未開啟」則同時回答了「現在是什麼狀態」與「要按的話在哪裡」。
   */
  const clickThroughItem: MenuItemConstructorOptions = s.clickThrough
    ? { label: '取回滑鼠(關閉滑鼠穿透)', click: a.releaseClickThrough }
    : { label: '滑鼠穿透:未開啟', enabled: false }

  /**
   * 順序不是排好看的:**穿透中時出口排第一**。
   *
   * 打開這個選單的兩種人有兩種急迫程度 —— 被穿透卡住的人打開選單時,眼睛只會掃
   * 第一項(「取回滑鼠」),而平常只是想開關浮層的人往下看一行沒有任何成本。
   * 反過來把「顯示/隱藏浮層」放第一,卡住的人必須先讀過一項不相關的動作才找得到
   * 出口,而這個專案已經吃過一次「出口存在但沒被看見」的虧(見檔頭)。
   */
  return [
    ...(s.clickThrough ? [clickThroughItem, overlayItem] : [overlayItem, clickThroughItem]),
    { label: '叫回主視窗', click: a.showMainWindow },
    { type: 'separator' },
    { label: '結束 真詞 ScriptZen', click: a.quit }
  ]
}

/**
 * 匣圖示的兩個圖與「上一次真的套用到匣上的指示狀態」。
 *
 * 為什麼是模組層而不是 state:它們是**匣自己的資源**,而 state 放的是多個模組
 * 都會讀的事實(state.tray 才是那一個)。圖只有在 createTray 裡載入、只在這個檔案裡用。
 *
 * `applied` 用來分辨「狀態真的變了」與「renderer 又報了一次同樣的值」:前者要換圖與
 * 留一行日誌,後者什麼都不該做 —— 錄影中 renderer 的指示是持續性的,不記這一層的話
 * 日誌會被同一個狀態洗掉。
 */
let idleImage: NativeImage | null = null
let recordingImage: NativeImage | null = null
let indicator: { active: boolean; label?: string } = { active: false }
let applied: { active: boolean; label?: string } | null = null

/** 現在該用哪一份選單(讀當下的 state)。 */
function currentMenu(): MenuItemConstructorOptions[] {
  return trayMenuItems(
    {
      clickThrough: state.settings.overlay.clickThrough,
      overlayVisible: state.overlayWindow?.isVisible() ?? false
    },
    {
      showOverlay: () => setOverlayVisible(true),
      hideOverlay: () => setOverlayVisible(false),
      // 直接呼叫 windows.ts 的那一個:它會落盤 + 廣播設定,所以設定頁那顆開關
      // 也會跟著彈回去(不廣播就會留下「畫面說開、實際是關」的分歧)。
      releaseClickThrough,
      showMainWindow,
      quit: () => app.quit()
    }
  )
}

/**
 * 建立匣圖示。失敗時回 null 並留一行 WARN —— **絕不讓它拖倒啟動**。
 *
 * 為什麼要容忍失敗:createTray 是啟動路徑上的一步,而它依賴一個檔案(resources/
 * icon.ico)與平台的匣支援。一個載不到圖示的安裝版如果因此在 whenReady 裡丟例外,
 * 使用者看到的是「App 打不開」—— 而它其實只是少了一個圖示,其餘出口(熱鍵、設定頁)
 * 都還在。所以這裡的失敗是**降級**,不是崩潰;但降級必須留痕(不然「我沒有匣圖示」
 * 與「我沒注意到」在日誌上長得一樣)。
 */
export function createTray(): Tray | null {
  if (state.tray && !state.tray.isDestroyed()) return state.tray

  /**
   * **整段都在 try 裡**,連「算出路徑、讀圖示」也算 —— 它們同樣跑在啟動路徑上,
   * 而 nativeImage.createFromPath 對路徑的容忍度不是我們保證的事(上面的說明承諾
   * 的是「匣圖示失敗不拖倒啟動」,不是「只有 new Tray 失敗才不拖倒啟動」)。
   */
  try {
    const iconPath = trayIconPath(
      {
        isPackaged: app.isPackaged,
        dirname: __dirname,
        resourcesPath: process.resourcesPath
      },
      trayIconFileFor(process.platform)
    )
    const image = nativeImage.createFromPath(iconPath)
    // 「檔案不在」不是例外而是空圖:這一條比 catch 更常見(安裝版漏了 extraResources),
    // 所以它的訊息要能直接指出**是哪個路徑**。
    if (image.isEmpty()) {
      logMain('WARN', `系統匣圖示載不到(${iconPath})—— 沒有匣出口,取回滑鼠只能靠熱鍵或主視窗`)
      return null
    }
    // 縮到 16×16:來源的 .ico 只有一個 256×256 的 frame(實測),交給 Windows
    // 縮放的話在 100% DPI 下會是模糊的一團;明確給它一個 16px 的點陣圖,至少
    // 在標準 DPI 是清楚的。
    // 常態圖的來源是 .ico(單一 256 frame),所以這裡縮一份 16px 出來。
    // **存起來的是縮好的那一份**:idleImage 會在錄音結束時被 setImage 回去,
    // 存原圖的話「還原」會把一顆 256 的圖塞回 16 的匣位(而那是另一種模糊)。
    // 只有 Windows 需要從 .ico 縮一份;macOS/Linux 的 PNG 本來就是 16/32px,
    // resize 會丟掉 @2x 表示法而變糊。macOS 的 Template 圖必須標記為 template(先標再用)。
    const idle = process.platform === 'win32' ? image.resize({ width: 16, height: 16 }) : image
    if (process.platform === 'darwin') idle.setTemplateImage(true)
    const tray = new Tray(idle)
    idleImage = idle
    // 錄音指示的圖。載不到不算失敗:tooltip 還是能說出「在錄」,只是圖示不變 ——
    // 一個少了紅色圓點的指示仍然比「完全沒有跡象」好(而且它會留一行 WARN)。
    const recordingPath = trayIconPath(
      { isPackaged: app.isPackaged, dirname: __dirname, resourcesPath: process.resourcesPath },
      TRAY_RECORDING_ICON_FILE
    )
    recordingImage = nativeImage.createFromPath(recordingPath)
    if (recordingImage.isEmpty()) {
      logMain('WARN', `匣圖示的錄音樣式載不到(${recordingPath})—— 錄音期間圖示不會變,只剩 tooltip`)
      recordingImage = null
    }
    tray.setToolTip(TRAY_IDLE_TOOLTIP)
    // 左鍵與右鍵都開同一份選單:Windows 使用者對匣圖示的兩種直覺都有,而這裡
    // 沒有任何「左鍵做別的事」的需求(匣不是這個 App 的主介面)。
    const open = (): void => {
      tray.popUpContextMenu(Menu.buildFromTemplate(currentMenu()))
    }
    tray.on('click', open)
    tray.on('right-click', open)
    state.tray = tray
    // 建立時就套用「最後一次收到的指示」而不是硬寫 idle:匣比啟動晚建立時(例如建立
    // 失敗後重試)才不會停在錯的圖示上。
    applied = null
    applyIndicator(tray)
    logMain('INFO', '系統匣圖示已建立(取回滑鼠 / 顯示浮層 / 叫回主視窗)')
    return tray
  } catch (err) {
    logMain('WARN', `系統匣圖示建立失敗:${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * 把「現在這個指示狀態」畫到匣上(圖示 + tooltip),並在**真的變了**時留一行。
 *
 * 為什麼在這裡吞掉例外:這是 renderer 驅動的路徑(錄音開始/結束),而它會經過
 * ipcMain.handle —— 在那裡丟出去會讓 renderer 的 `windowCaptureIndicator()` 變成
 * 一個 rejected promise,而 renderer 那邊是 `void` 呼叫(見 lib/captureIndicator.ts)。
 * 也就是說:**例外不會有人看到,只會靜默地讓指示沒發生**。所以寧可現在就留一行 WARN。
 */
function applyIndicator(tray: Tray): void {
  if (applied && applied.active === indicator.active && applied.label === indicator.label) return
  /** 第一次套用(剛建立):沒有「上一次」可比較,所以不能說「還原」。 */
  const first = applied === null
  try {
    const image = indicator.active ? (recordingImage ?? idleImage) : idleImage
    if (image) tray.setImage(image)
    const tooltip = indicator.active ? indicator.label?.trim() || '錄音中 — 真詞 ScriptZen' : TRAY_IDLE_TOOLTIP
    tray.setToolTip(tooltip)
    applied = { ...indicator }
    // 第一次套用且本來就是 idle 時不記:那一行會被讀成「匣圖示自己還原了一次」,
    // 而事實是什麼都沒發生(建立它的那一行就在上面)。
    if (first) {
      if (indicator.active) logMain('INFO', `系統匣圖示:匣建立時已在錄 —— ${tooltip}`)
    } else {
      logMain('INFO', indicator.active ? `系統匣圖示:${tooltip}` : '系統匣圖示:還原(錄音/錄影結束)')
    }
  } catch (err) {
    logMain('WARN', `系統匣圖示套用失敗:${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * 錄音/錄影開始或結束時更新匣圖示(由 IPC.WindowCaptureIndicator 呼叫)。
 *
 * 為什麼跟主視窗的標題用**同一個訊號**:那個訊號已經帶著正確的文案
 * (「● 錄影中 — 真詞 ScriptZen」,見 lib/captureIndicator.ts 的 owner 制合成),而它已經是
 * 「這台機器現在是不是在收音/錄影」的單一出處。另外開一條路徑只會多一個會漂移的狀態源。
 *
 * 為什麼沒有匣時也要記下來:匣有可能建立失敗或還沒建立(見 createTray),而**狀態本身
 * 不該因此消失** —— 記住最後一次收到的值,匣一建立就會套用(createTray 的 applyIndicator)。
 */
export function setTrayCaptureIndicator(active: boolean, label?: string): void {
  indicator = { active, label }
  const tray = state.tray
  if (!tray || tray.isDestroyed()) return
  applyIndicator(tray)
}

/**
 * 銷毀匣圖示(退出路徑)。
 *
 * 為什麼要顯式銷毀:匣圖示不像視窗那樣隨進程結束立刻消失 —— 少了這一步,使用者
 * 關掉 App 之後工作列上會留一個**幽靈圖示**,點它沒有任何反應(因為進程已經走了)。
 * 那是「使用者以為程式還開著」的形狀,而它只在退出時發生,最容易被漏掉。
 */
export function destroyTray(): void {
  const tray = state.tray
  state.tray = null
  // 圖與「已套用」的快取一起清掉:匣收掉之後它們就沒有主人了,而 applied 留著會讓
  // 下一個匣的第一個指示被誤判成「沒變」。
  idleImage = null
  recordingImage = null
  applied = null
  if (!tray) return
  try {
    if (!tray.isDestroyed()) tray.destroy()
  } catch (err) {
    // 退出路徑不因為圖示收不掉而中斷,但也不靜默吞掉
    logMain('WARN', `系統匣圖示收不掉:${err instanceof Error ? err.message : String(err)}`)
  }
}
