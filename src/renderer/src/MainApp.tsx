import type { JSX } from "react"
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { LayoutDashboard, Ruler, ScrollText, Settings as SettingsIcon } from 'lucide-react'
import appIcon from './assets/brand/app-icon.svg'
import { cn } from './lib/utils'
import { useSettings } from './lib/store'
import Dashboard from './pages/Dashboard'
// 第十二輪:三個重頁面改成延後載入。它們(連同 MediaPipe、備份、匯入解析器)原本全在
// 啟動時一次解析 —— 而且浮層視窗載的是同一包,等於每次開 App 都替一個只顯示稿子的
// 小視窗多解析一次整個設定頁與校準頁。Dashboard 是第一屏,維持同步。
const Scripts = lazy(() => import('./pages/Scripts'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const Calibration = lazy(() => import('./pages/Calibration'))
/** 第一屏畫完後在閒置時間把其他頁面的程式碼先抓進來,第一次切頁就不會看到空白 */
function prefetchPages(): void {
  void import('./pages/Scripts')
  void import('./pages/SettingsPage')
  void import('./pages/Calibration')
}
import { ToastHost } from './components/ToastHost'
import { toast } from './lib/toast'
import { OverlayDiscoveryHint } from './components/OverlayDiscoveryHint'
import { OnboardingTour } from './components/OnboardingTour'
import { DebugRoot } from './components/DebugPanel'
import { ConfirmHost } from './components/ConfirmDialog'
import { useDebug } from './lib/debug'
import { registerAuditControl } from './lib/auditBridge'
import { confirmDialog } from './lib/confirm'
import { runCloseFlush } from './lib/closeGuard'
import { registerNavigator } from './lib/nav'
import { hydrateUpdate, installUpdateBridge, updateEntryVisible, useUpdate, watchUpdate } from './lib/update'
import {
  installHotkeyConflictBridge,
  useHotkeyConflicts,
  watchHotkeyConflicts
} from './lib/hotkeys'

type PageId = 'dashboard' | 'scripts' | 'calibration' | 'settings'

const NAV: Array<{ id: PageId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: '總覽', icon: LayoutDashboard },
  { id: 'scripts', label: '提詞講稿', icon: ScrollText },
  { id: 'calibration', label: '個人化校準', icon: Ruler },
  { id: 'settings', label: '設定', icon: SettingsIcon }
]

/** 側欄熱鍵提示:跟隨設定動態顯示(自訂熱鍵後文案不再過期) */
/**
 * 導航時要順便跳到設定頁的哪一區(SETTINGS_SECTIONS 的 id)。
 *
 * `at` 是每次導航都不同的時間戳 —— 同一個區塊連按兩次也要能再次捲過去,
 * 而只傳 id 的話第二次的值沒變、effect 不會重跑。
 * 為什麼不是網址 hash:hash 已經被 App 拿去記頁面(#/settings),見 SettingsPage。
 */
type SettingsFocus = { id: string; at: number } | null

function SidebarHotkeyHint({
  onNavigate
}: {
  onNavigate: (page: PageId, section?: string) => void
}): JSX.Element {
  const toggleKey = useSettings((s) => s.settings?.hotkeys.toggleOverlay)
  /** 播放/暫停的全域鍵:浮層工具列會指名它,這裡讓它在主視窗也找得到 */
  const playKey = useSettings((s) => s.settings?.hotkeys.playPause)
  const load = useSettings((s) => s.load)
  const loaded = useSettings((s) => s.loaded)
  /**
   * 註冊失敗的熱鍵。沒有這一行時,側欄在一台 Ctrl+Alt+T 被別的軟體佔走的
   * 電腦上會白紙黑字寫著「Ctrl+Alt+T 顯示 / 隱藏浮層」,而它按下去什麼都不發生
   * —— 提示長在設定頁,但一個「按了沒反應」的人不見得會繞到那裡去。
   */
  const conflicts = useHotkeyConflicts()
  const toggleBroken = !!toggleKey && conflicts.includes(toggleKey)
  /**
   * 「稍後」之後的復原入口(單一狀態源 useUpdate)。
   *
   * 為什麼需要:橫幅按「稍後」之後,整個 App 沒有任何地方能再看到
   * 「已下載更新」—— 實測(探針)含設定頁在內的所有頁面都沒有這個字樣。
   * 而橫幅是唯一一個提醒「autoInstallOnAppQuit 會在下次關閉時換版本」的地方,
   * dismiss 它的使用者並沒有說「永遠不要再告訴我」,只說了「現在別擋路」。
   * 下一個自然觸發點是 App 重啟 —— 那時更新已經裝完了,提示永遠不會再出現。
   *
   * 入口放在側欄(每頁都在)而不是設定頁:dismiss 的人不會為了找一個
   * 他不知道存不存在的東西去開設定頁。只在 dismissed 時渲染 ——
   * 橫幅在場時它就是重複,會變成兩個「重新啟動」互相搶焦点。
   */
  const updateInfo = useUpdate((s) => s.info)
  const updateDismissed = useUpdate((s) => s.dismissed)
  // 除錯層由其 root 向 main 問 appInfo().debug 後設起來,這裡只讀結果
  const debugReady = useDebug((s) => s.enabled)
  // settings 尚未載入時補一次 load(防外部清除 store);正常啟動流程已載
  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])
  return (
    <div className="space-y-2 border-t border-rule px-5 py-3 text-[11px] text-ink-400">
      <div data-tour="overlay-hotkey" className={toggleBroken ? 'text-bad-600' : undefined} data-hotkey-conflict={toggleBroken ? '1' : undefined}>
        {toggleKey
          ? toggleBroken
            ? `${toggleKey.replaceAll('Control', 'Ctrl')} 註冊失敗——按了沒反應`
            : `${toggleKey.replaceAll('Control', 'Ctrl')} 顯示 / 隱藏浮層`
          : '熱鍵未設定：到設定頁設定'}
      </div>
      {playKey && (
        <div className="text-ink-500">
          {playKey.replaceAll('Control', 'Ctrl')} 播放 / 暫停
        </div>
      )}
      {conflicts.length > 0 && (
        <button
          data-effect-id="hotkey-conflict"
          // 同上:側欄在每一頁都存在,但這顆鈕只有一顆
          data-effect-scope="hotkeys"
          className="w-full cursor-pointer rounded-md border border-bad-500/40 bg-bad-100 px-2 py-1 text-left text-[10px] text-bad-600 transition-colors hover:bg-bad-500/15"
          // 帶上區塊 id:這顆鈕寫著「到設定頁修改」,而快速鍵是九個區塊的第六個。
          // 只把人送到設定頁頂端,等於把「找」的工作丟回給一個已經在受苦的使用者。
          onClick={() => onNavigate('settings', 'hotkeys')}
        >
          {conflicts.length} 顆熱鍵沒有註冊成功——到設定頁修改
        </button>
      )}
      {/* 「稍後」之後的復原入口:見上方 updateDismissed 的註解。
          點按不重開橫幅(dismissed 維持 true——使用者已說過現在別擋路),
          而是直接走與橫幅同一條安裝路徑(relaunchApp)。
          updateInfo 先存進區域常數:函式守衛幫不了 JSX 內的窄化。 */}
      {updateEntryVisible({ info: updateInfo, dismissed: updateDismissed }) &&
        (() => {
          const info = updateInfo!
          return (
        <button
          data-effect-id="update-reentry"
          // 與橫幅兩顆鈕同一個 scope:它們是「同一件事的同一組控制項」
          data-effect-scope="update"
          className="w-full cursor-pointer rounded-md border border-ok-500/40 bg-ok-100 px-2 py-1 text-left text-[10px] text-ok-600 transition-colors hover:bg-ok-500/15"
          onClick={() => void window.api.relaunchApp()}
          title={`已下載更新 v${info.version}，重新啟動後安裝（你在橫幅上按過「稍後」）`}
        >
          已下載更新 v{info.version}——重新啟動以安裝
        </button>
          )
        })()}
      {/* 除錯面板的入口:快捷鍵是 Ctrl+Shift+D,但沒必要讓人先記住它 */}
      {debugReady && (
        <button
          onClick={() => useDebug.getState().togglePanel()}
          className="w-full cursor-pointer rounded-md border border-rule bg-ink-850 px-2 py-1 text-[10px] text-ink-400 transition-colors hover:border-ink-600 hover:text-ink-100"
        >
          除錯面板 · Ctrl+Shift+D
        </button>
      )}
    </div>
  )
}

/**
 * 更新待安裝的橫幅(全域)。
 *
 * 為什麼放在 App 而不是設定頁:原本只有設定頁有,而使用者幾乎不會為了
 * 「看看有沒有更新」去開設定頁 —— 於是提示長在一個他不會去的地方,
 * 而 electron-updater 會在他下次關閉 App 時默默裝掉它。
 * 狀態與補問邏輯在 lib/update.ts。
 */
function UpdateBanner(): JSX.Element | null {
  const info = useUpdate((s) => s.info)
  const dismissed = useUpdate((s) => s.dismissed)
  useEffect(() => {
    // 先訂閱再補問:順序反了的話,中間那段時間到達的事件會被補問蓋掉
    const off = watchUpdate()
    void hydrateUpdate()
    return off
  }, [])
  // 稽核橋:讓「沒有更新下載下來」的機器也量得到這顆橫幅(它否則永遠不被列舉)
  useEffect(() => installUpdateBridge(), [])
  if (!info || dismissed) return null
  return (
    <div
      data-update-banner="1"
      // 跨頁面的同一個元件:沒有它,這兩顆鈕會在六個頁面上各被算成一顆
      // (見 effect-inventory 的 scopeOf —— 與側欄 nav 同一個理由)
      data-effect-scope="update"
      className="flex items-center gap-3 border-b border-ok-500/30 bg-ok-100 px-5 py-2.5 text-sm text-ok-600"
    >
      <span className="flex-1">已下載更新 v{info.version}，重新啟動後安裝。</span>
      <button
        data-effect-id="update-banner"
        className="btn-primary text-xs"
        onClick={() => void window.api.relaunchApp()}
      >
        重新啟動以更新
      </button>
      <button data-effect-id="update-dismiss" className="btn-ghost text-xs" onClick={() => useUpdate.getState().dismiss()}>
        稍後
      </button>
    </div>
  )
}

export default function MainApp(): JSX.Element {
  const [page, setPage] = useState<PageId>(() => {
    const h = window.location.hash.replace('#/', '')
    const valid: PageId[] = ['dashboard', 'scripts', 'calibration', 'settings']
    return (valid.includes(h as PageId) ? h : 'dashboard') as PageId
  })
  // 講稿編輯中有未存變更:側欄切頁前要攔下來確認
  const [scriptsDirty, setScriptsDirty] = useState(false)
  // 錄影進行中:頁面主動上報的離開守衛訊息(與 scriptsDirty 同一模式,
  // 但訊息由頁面給 —— 「正在錄影」要講的話與「有未存變更」不同)。
  // 沒有它,錄影中點側欄會讓 unmount 直接停掉錄影:使用者只是想切個頁面,
  // 卻丟掉整段影片。
  const [leaveGuard, setLeaveGuard] = useState<string | null>(null)
  /** 到設定頁時要順便捲到哪一區(見 SettingsFocus)—— 沒有它就只是進設定頁 */
  const [settingsFocus, setSettingsFocus] = useState<SettingsFocus>(null)
  const settings = useSettings((s) => s.settings)

  // 設定只有主視窗載(浮層的設定走 main 廣播)
  useEffect(() => {
    useSettings.getState().load()
  }, [])

  // 資料安全提示(2026-10-20 錯誤恢復審計):設定落盤失敗、啟動時設定檔損毀已回退。
  // 只在主視窗顯示(浮層在台上,不能跳錯誤卡擋講稿)。
  useEffect(() => {
    void window.api
      .startupNotice()
      .then((n) => n && (n.level === 'info' ? toast.info(n.message) : toast.error(n.message)))
      .catch(() => undefined)
    return window.api.onPersistFailed((m) => toast.error(m))
  }, [])

  // 第一屏之後的閒置時間預載其他頁面
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void }
    if (w.requestIdleCallback) {
      const h = w.requestIdleCallback(prefetchPages, { timeout: 4000 })
      return () => w.cancelIdleCallback?.(h)
    }
    const t = setTimeout(prefetchPages, 1500)
    return () => clearTimeout(t)
  }, [])

  /**
   * 熱鍵註冊失敗的名單:掛一次,依賴 hotkeys 物件參考(只在真的動到熱鍵時
   * 才重跑)。為什麼在 App 而不是設定頁:側欄與總覽頁也要讀同一份名單,
   * 而它們在使用者從未開過設定頁時就已經在做出承諾了。
   */
  useEffect(() => watchHotkeyConflicts(), [settings?.hotkeys])
  /** 稽核橋:讓「沒衝突的機器」也能驗「有衝突時側欄會不會告知」 */
  useEffect(() => installHotkeyConflictBridge(), [])

  const navigate = async (target: PageId, section?: string): Promise<boolean> => {
    // 同頁點擊(使用者常反射性點側欄當前項)必須直接返回:下面的確認與
    // setScriptsDirty(false) 都是「離開」的語意,對當前頁執行會把 dirty 旗標
    // 靜默解除 —— 之後真正切頁時守衛已不在,未存變更就會無聲消失。
    // 回 true:人已經在目的地,呼叫端(可行動錯誤的 toast)可以照常收尾。
    //
    // 例外:帶著區塊的同頁導航**不是** no-op。設定頁上的卡片寫著「去設定頁」
    // (PreflightCard 的 goto 項),而快速鍵與語音辨識各在七個區塊的不同位置
    // —— 直接 return 就是一個按了完全沒反應的鈕,而使用者看到的是「這顆
    // 按鈕壞了」。這裡只補上焦點,不碰 dirty 旗標(守衛語意不变)。
    if (target === page) {
      if (target === 'settings' && section) setSettingsFocus({ id: section, at: Date.now() })
      return true
    }
    // 先沖刷再問(第十一輪):講稿的未存變更多半是一筆 pending 自動存檔
    // (停手 1.5 秒),它落在**那一列自己身上** —— 存下去就沒有東西會遺失,
    // 此時的確認框問的是一個假問題,而「確認放棄」會把 pending 寫入取消掉。
    // 沖刷失敗(磁碟滿等)才回到原本的確認 —— 這時「會遺失」是真的。
    // runCloseFlush 與關窗/退出共用同一份登記表:判斷「要不要問」只准有一份。
    if (
      scriptsDirty &&
      !(await runCloseFlush('scripts-dirty')) &&
      !(await confirmDialog({
        title: '講稿有未儲存的修改',
        body: '離開「提詞講稿」會遺失這些變更。',
        confirmLabel: '放棄變更並離開'
      }))
    ) {
      // 守衛攔下 = 導航沒有發生。呼叫端要知道這件事(見 nav.ts 的 NavResult):
      // toast 的「前往設定」不該在使用者選擇「留在此頁」時把自己收掉。
      return false
    }
    if (
      leaveGuard &&
      !(await confirmDialog({
        title: '離開會遺失進行中的內容',
        body: leaveGuard,
        confirmLabel: '放棄並離開'
      }))
    ) {
      return false
    }
    setScriptsDirty(false)
    // 指定區塊的導航要在**通了守衛之後**才記下來 —— 失敗的導航(使用者選「留在此頁」)
    // 不該留下一個待套用的焦點,下一次普通地點進設定頁就突然被拉去快速鍵。
    setSettingsFocus(target === 'settings' && section ? { id: section, at: Date.now() } : null)
    setPage(target)
    return true
  }

  useEffect(() => {
    window.history.replaceState(null, '', `#/${page}`)
  }, [page])

  /**
   * 把 navigate 登錄給全域 toast(可行動錯誤的「前往設定」按鈕)。
   *
   * 為什麼需要這個橋而不是讓 toast 直接改 hash:hash 會**繞過下面那兩道
   * 守衛**。講稿有未存變更時按「前往設定」就會靜默丟掉內容 —— 而「導航到
   * 設定」正是錯誤提示最常建議的下一步,那會讓它變成一個常見的資料遺失觸發器。
   * 登錄的是 App 自己的 navigate,守衛與訊息都在同一處。
   *
   * ⚠️ 這裡**不能**直接把 navigate 放進依賴列,也不能只依賴 [page]。
   * navigate 每次 render 都是新的函式,會讀到當下的 scriptsDirty / leaveGuard。
   * 若只登錄一次(或只在 page 改變時重新登錄),登錄進去的是某一次 render 的
   * 快照 —— 使用者在講稿頁打了字(page 沒變)之後從 toast 按「前往設定」,
   * 拿到的是 scriptsDirty=false 的舊閉包,守衛直接失效,未存內容就這樣消失。
   * 這正是本檔存在的理由,不能由它自己引入。
   *
   * 正確做法是「永遠指向最新」的 ref:註冊一次,ref 每次 render 更新。
   */
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  useEffect(
    // 區塊要一起傳下去:錯誤 toast 的「前往設定」在訊息裡寫著哪一區
    // (「檢查設定 → 語音辨識的 Base URL」),只送到頁首就會把「找」的工作
    // 原封不動還給一個已經在受苦的使用者(同側欄熱鍵衝突鈕那一條)。
    () => registerNavigator((p, section) => void navigateRef.current(p, section)),
    []
  )

  /**
   * 稽核用:依頁面 id 導航。
   *
   * 離線稽核原本是在側欄上比對按鈕文字再 click,而「找不到元素」與
   * 「這一頁沒問題」在截圖與報告上無法區分。改成明確的 id 之後,
   * 找不到就回 false,呼叫端可以當場報 state-unreached。
   */
  useEffect(
    () =>
      registerAuditControl('app.navigate', (arg) => {
        const id = String(arg) as PageId
        const valid: PageId[] = ['dashboard', 'scripts', 'calibration', 'settings']
        if (!valid.includes(id)) return false
        // 稽核的導航不指定區塊,而且要把上一次的待套用焦點清掉 ——
        // 留著的話,下次稽核 (或使用者) 一進設定頁就會被拉到某一區,
        // 而那個頁面狀態與「使用者按了側欄的設定」不同。
        setSettingsFocus(null)
        setPage(id)
        return true
      }),
    []
  )

  const render = (): JSX.Element => {
    switch (page) {
      case 'scripts':
        // 錄影中也有離頁守衛(訊息由頁面上報):沒有它,錄影中點側欄會讓
        // unmount 直接停掉錄影並丟出存檔對話框 —— 使用者只是想切個頁面
        return <Scripts onDirtyChange={setScriptsDirty} onGuardChange={setLeaveGuard} onNavigate={(p) => void navigate(p)} />
      case 'calibration':
        // 完成後回總覽:那裡有「試跑一次提詞」的下一步;設定頁之後隨時可以去
        return <Calibration onDone={() => setPage('dashboard')} />
      case 'settings':
        return <SettingsPage onNavigate={(p, section) => void navigate(p, section)} focusSection={settingsFocus} />
      default:
        // 區塊要一路傳到 Dashboard:總覽頁有幾顆把使用者送去設定頁某一區的入口
        // (例如「前往校準」與熱鍵衝突提示),按下去就該落到那一區 —— 設定頁是
        // 七個區塊疊成的長捲動頁,只到頁首等於把「找」的工作又丟回給使用者。
        // 少了這一段,下面三層的區塊全都是死碼,而畫面上只表現為
        // 「按了到設定頁,但停在頁首」。
        return <Dashboard onNavigate={(p, section) => void navigate(p, section)} />
    }
  }

  return (
    <div className="flex h-full flex-col">
      <UpdateBanner />
      <div className="flex min-h-0 flex-1">
      <aside className="flex w-60 shrink-0 flex-col border-r border-rule bg-ink-900">
        <div className="flex items-center gap-3 px-5 py-6">
          {/* 品牌圖示(筆刷 Z,與安裝檔/工作列同一份;48px 調校稿,36px 顯示在 2× 螢幕仍清楚) */}
          <img data-brand="app-icon" src={appIcon} alt="" aria-hidden="true" width={36} height={36} className="h-9 w-9 shrink-0" />
          <div>
            <div className="text-sm font-semibold tracking-tight">真詞 ScriptZen</div>
            <div className="text-[11px] text-ink-500">提詞、跟讀與錄影</div>
          </div>
        </div>
        {/* data-effect-scope="nav":側欄是跨頁面的同一個元件(效果稽核覆蓋率) */}
        <nav data-effect-scope="nav" className="mt-2 flex-1 space-y-1 px-3">
          {NAV.map((item) => (
            <button
              key={item.id}
              data-tour={`nav-${item.id}`}
              onClick={() => void navigate(item.id)}
              className={cn(
                'group relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer',
                page === item.id
                  ? 'bg-ink-800 font-medium text-ink-100'
                  : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100'
              )}
            >
              <span
                className={cn(
                  'absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-ink-100 transition-opacity',
                  page === item.id ? 'opacity-100' : 'opacity-0'
                )}
              />
              <item.icon size={17} className={cn(page === item.id ? 'text-ink-100' : 'text-ink-500 group-hover:text-ink-200')} />
              {item.label}
            </button>
          ))}
        </nav>
        <SidebarHotkeyHint onNavigate={(p, section) => void navigate(p, section)} />
      </aside>
      {/*
        * 浮層入口提示放在**右欄**頂端，不在整個版面之上：它要等一次資料庫查詢才決定顯不顯示，
        * 晚到的那一刻若把整個版面（含側欄按鈕）往下推，使用者剛瞄準的導覽鈕就會滑走、點空。
        * 放在右欄，側欄的位置從第一個畫面起就不會動。
        */}
      <div className="flex min-w-0 flex-1 flex-col">
        <OverlayDiscoveryHint />
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Suspense fallback={null}>{render()}</Suspense>
        </main>
      </div>
      </div>
      <OnboardingTour goto={(p) => void navigate(p)} />
      <ToastHost />
      <ConfirmHost />
      <DebugRoot />
    </div>
  )
}
