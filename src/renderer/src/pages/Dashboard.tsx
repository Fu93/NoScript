import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { Loader2, Check, Eye, Play, Ruler, Sparkles } from 'lucide-react'
import { db } from '../lib/db'
import type { Script } from '@shared/types'
import { formatDateTime } from '../lib/utils'
import { useSettings } from '../lib/store'
import { toast } from '../lib/toast'
import { reportError } from '../lib/reportError'
import { describeError } from '../lib/describeError'
import { DEMO_SCRIPT_CONTENT, DEMO_SCRIPT_TITLE } from '../lib/demoScript'
import { useHotkeyConflicts } from '../lib/hotkeys'
import { PrecheckCard } from '../components/PrecheckCard'

type HomePage = 'dashboard' | 'scripts' | 'calibration' | 'settings'

interface Props {
  onNavigate: (page: HomePage, section?: string) => void
}

/** 總覽頁顯示的講稿上限;完整清單在「提詞講稿」頁。 */
const RECENT_LIMIT = 10

export default function Dashboard({ onNavigate }: Props): JSX.Element {
  const [scripts, setScripts] = useState<Script[]>([])
  const [loaded, setLoaded] = useState(false)
  /** 講稿庫讀不出來:不能裝成「還沒有講稿」(第十三輪 P2-3) */
  const [loadError, setLoadError] = useState<string | null>(null)
  /** 範例稿建立中:擋連點(建立講稿 + 開浮層是兩次 IPC,連點會建出兩份) */
  const [demoBusy, setDemoBusy] = useState(false)
  // 欄位選擇器而不是整包解構:store 任何欄位變化(含 overlayVisible 開/關)
  // 都會讓整頁重渲染,而這一頁有熱鍵列表與多張卡片。
  const settings = useSettings((s) => s.settings)
  const overlayVisible = useSettings((s) => s.overlayVisible)
  /** 註冊失敗的全域熱鍵(見 lib/hotkeys.ts 檔頭) */
  const conflicts = useHotkeyConflicts()
  const hasProfile = !!settings?.personal?.profile

  useEffect(() => {
    void (async () => {
      try {
        const recent = await db.scripts.orderBy('updatedAt').reverse().limit(RECENT_LIMIT).toArray()
        setScripts(recent)
      } catch (err) {
        // 載入失敗不能裝成「沒有講稿」:那會讓有資料的人以為稿子被清掉了。
        reportError('總覽頁資料載入失敗', err, { event: 'storage_read_failed', store: 'read' })
        setLoadError(describeError(err, { store: 'read' }))
      } finally {
        setLoaded(true)
      }
    })()
  }, [])

  /**
   * 開浮層的唯一入口:總覽頁的「開始提詞」與清單每列的「提詞」行為必須一致。
   * 空稿不開空浮層,引導回講稿頁先寫內容。
   */
  const launchScript = async (s: Script): Promise<boolean> => {
    if (!s.content.trim()) {
      toast.info('這份講稿還是空的——先到「提詞講稿」寫點內容再開始提詞。')
      onNavigate('scripts')
      return false
    }
    try {
      await db.scripts.update(s.id!, { lastUsedAt: Date.now() })
      // 即時收勾:快速上手第三步按了就要讓清單知道 — 不重查 DB,只更新 state
      setScripts((prev) => prev.map((x) => (x.id === s.id ? { ...x, lastUsedAt: Date.now() } : x)))
    } catch (err) {
      // 最近使用時間只是排序資訊；寫入失敗不能阻止已存在的講稿開啟浮層。
      reportError('最近使用時間無法更新', err, { event: 'storage_write_failed', quiet: true })
    }
    try {
      await window.api.overlayShow({ scriptId: s.id, title: s.title, content: s.content })
      return true
    } catch (err) {
      reportError('無法開啟提詞浮層', err, { event: 'overlay_show_failed' })
      return false
    }
  }

  /** 首用入口:用內建範例稿開一次浮層,讓人在沒有講稿時也看得到浮層長什麼樣。 */
  const loadDemoScript = async (): Promise<void> => {
    if (demoBusy) return
    setDemoBusy(true)
    try {
      const now = Date.now()
      const id = await db.scripts.add({
        title: DEMO_SCRIPT_TITLE,
        content: DEMO_SCRIPT_CONTENT,
        createdAt: now,
        updatedAt: now
      })
      const opened = await launchScript({
        id,
        title: DEMO_SCRIPT_TITLE,
        content: DEMO_SCRIPT_CONTENT,
        createdAt: now,
        updatedAt: now
      })
      onNavigate('scripts')
      if (opened) toast.info('已建立範例講稿——可以直接改成你自己的內容。')
    } catch (err) {
      reportError('無法建立範例講稿', err, { event: 'storage_write_failed' })
    } finally {
      setDemoBusy(false)
    }
  }

  const hasContentScript = scripts.some((s) => !!s.content.trim())
  /** 試跑過提詞(至少有一份稿被真的送上浮層) */
  const hasPrompted = scripts.some((s) => !!s.lastUsedAt)
  /** 三步全完成 = 已「上手」,checklist 收起 */
  const arrived = hasContentScript && hasProfile && hasPrompted
  const latest = scripts[0]

  return (
    <div className="mx-auto max-w-4xl px-8 py-8">
      <header className="flex items-end justify-between gap-6">
        <div>
          {/* 這裡原本有一個 eyebrow 寫著「Workspace」—— 它重複了下面那行標題、
              不承載任何資訊,是生成頁面最常見的裝飾之一(.eyebrow 現在只留給
              真正的區塊標籤)。 */}
          <h1 className="text-2xl font-semibold tracking-tight">總覽</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-400">
            {latest ? '最近編輯 ' + formatDateTime(latest.updatedAt) : loadError ? '講稿庫暫時讀不出來。' : '還沒有講稿。'}
          </p>
        </div>
        {/* 浮層真的顯示著 = 這一刻有一個 on-air 的狀態,所以它用全系統唯一的彩色
            標記(.chip-live)。隱藏時就是一個普通的紙上小牌。 */}
        <span className={overlayVisible ? 'chip chip-live shrink-0' : 'chip shrink-0'}>
          <Eye size={13} />
          {overlayVisible ? '浮層顯示中' : '浮層隱藏中'}
        </span>
      </header>

      <div className="mt-10 space-y-8">
        {/* 這一塊是離散的物件(最近一份稿 + 它的主要動作),所以它是一張紙卡。 */}
        <section className="card p-6">
          <div className="flex items-center gap-2.5 text-sm font-medium text-ink-200">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-100">
              <Play size={14} className="text-ink-950" />
            </span>
            提詞浮層
          </div>
          {!loaded ? null : loadError && !latest ? (
            <div role="alert" data-load-error="dashboard" className="mt-4 max-w-lg space-y-2">
              <p className="text-sm font-medium text-ink-100">講稿庫暫時讀不出來</p>
              <p className="text-sm leading-relaxed text-ink-400">{loadError}</p>
            </div>
          ) : latest ? (
            <div className="mt-5 flex items-center justify-between gap-6">
              <div className="min-w-0">
                <div className="truncate text-lg font-medium tracking-tight" title={latest.title}>
                  {latest.title}
                </div>
                <div className="mt-1 text-xs text-ink-400">最近編輯 {formatDateTime(latest.updatedAt)}</div>
              </div>
              <button className="btn-primary shrink-0" onClick={() => void launchScript(latest)}>
                <Play size={15} /> 開始提詞
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="max-w-lg text-sm leading-relaxed text-ink-400">
                還沒有講稿。浮層需要一份有內容的講稿才會出現——先載入範例稿看看效果。
              </p>
              <button
                data-effect-id="demo-script"
                className="btn-primary text-xs"
                disabled={demoBusy}
                onClick={() => void loadDemoScript()}
              >
                {demoBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {demoBusy ? '建立中…' : '用範例稿試提詞'}
              </button>
            </div>
          )}
          {settings && (
            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule pt-4 text-[11px] text-ink-400">
              <span>浮層熱鍵 {settings.hotkeys.toggleOverlay.replaceAll('Control', 'Ctrl')}</span>
              <span>隱藏 {settings.hotkeys.hideOverlay.replaceAll('Control', 'Ctrl')}</span>
              <span>螢幕擷取隱形 {settings.overlay.captureProtected ? '開' : '關'}</span>
              {conflicts.length > 0 && (
                <span className="text-bad-600" data-hotkey-conflict="1">
                  {conflicts.length} 顆熱鍵註冊失敗
                </span>
              )}
            </div>
          )}
        </section>

        <PrecheckCard onNavigate={(p) => onNavigate(p)} />

        {loaded &&
          !arrived &&
          (() => {
            const steps = [
              { label: '建立或載入一份講稿', done: hasContentScript, cta: '到講稿頁', go: () => onNavigate('scripts') },
              {
                label: '校準視距與語速',
                hint: '量語速需要麥克風與一次性模型下載；沒有也能只校準距離（之後可跳過語速）。',
                done: hasProfile,
                cta: '前往校準',
                go: () => onNavigate('calibration')
              },
              {
                label: '試跑一次提詞',
                done: hasPrompted,
                cta: '試跑提詞',
                disabled: !hasContentScript,
                go: () => { if (latest) void launchScript(latest) }
              }
            ]
            const doneCount = steps.filter((s) => s.done).length
            return (
        <section className="border-t border-rule pt-6">
                <div className="mb-3 flex items-center gap-2 text-sm font-medium text-ink-200">
                  <Ruler size={14} className="text-ink-400" />
                  快速上手
                  <span className="ml-auto text-[11px] font-normal text-ink-400">{doneCount} / 3</span>
                </div>
                <div className="space-y-2">
                  {steps.map((s, i) => (
                    <div key={s.label} className="flex items-center gap-3">
                      {s.done ? (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ok-100 text-ok-600">
                          <Check size={12} />
                        </span>
                      ) : (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full border border-ink-600 text-[10px] text-ink-400">
                          {i + 1}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className={`block text-xs ${s.done ? 'text-ink-400' : 'text-ink-200'}`}>{s.label}</span>
                        {'hint' in s && s.hint && !s.done && (
                          <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-500">{s.hint}</span>
                        )}
                      </span>
                      {!s.done && (
                        <button className="btn-ghost shrink-0 text-xs" disabled={s.disabled} onClick={s.go}>
                          {s.cta}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )
          })()}

        {scripts.length > 1 && (
          <section className="border-t border-rule pt-6">
            <div className="mb-1 flex items-center justify-between">
              <div className="text-sm font-medium text-ink-200">最近的講稿</div>
              {/* 尾巴的「→」拿掉了:那是上一個識別的一部分(連結尾巴加箭頭),而且它
                  對「查看全部」沒有增加任何資訊。 */}
              <button
                data-effect-id="scripts-see-all"
                className="flex min-h-[28px] cursor-pointer items-center rounded-md px-2 text-xs text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
                onClick={() => onNavigate('scripts')}
              >
                查看全部
              </button>
            </div>
            <div className="divide-y divide-rule">
              {scripts.slice(1).map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm" title={s.title}>
                      {s.title}
                    </div>
                    <div className="text-[11px] text-ink-400">{formatDateTime(s.updatedAt)}</div>
                  </div>
                  <button className="btn-ghost shrink-0 text-xs" onClick={() => void launchScript(s)}>
                    <Play size={13} /> 提詞
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
