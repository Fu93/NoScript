import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { CrashProbe, ErrorBoundary, setCrashProbe } from './components/ErrorBoundary'
import { initAuditBridge, registerAuditControl } from './lib/auditBridge'
import { runBootstrap } from './lib/bootstrap'
import { installCloseGuard } from './lib/closeGuard'
import { installCaptureHealth } from './lib/captureHealth'
// 備份函式走靜態 import:BackupSection 已靜態引入同一模組,這裡再動態引入
// 沒有任何分塊收益,只會讓 vite 每次建置都警告「dynamic import will not move module」。
import {
  BACKUP_VERSION,
  backupFileName,
  buildBackup,
  parseBackup,
  restoreBackup,
  serializeBackup,
  currentCounts
} from './lib/backup'
import { useSettings } from './lib/store'
import { isOverlayWindow } from './lib/windowRole'
import '@fontsource-variable/noto-sans-tc'
import './styles/global.css'

/**
 * 攝影棚 scope。
 *
 * 兩個視窗共用同一份 HTML 與同一份 global.css,而它們在不同的房間裡:主視窗是
 * 書房(紙),浮層是攝影棚(黑)。把「我在哪個房間」標在 <html> 上,樣式的差異
 * 就全部集中在一處(global.css 檔尾的 `html.studio`),元件不必知道自己被掛在
 * 哪裡 —— 否則每一個共用元件都要有兩份會漂移的樣式。
 *
 * 為什麼在模組層級而不是某個 effect 裡:浮層是一個 always-on-top 的透明視窗,
 * 它晚一帧變黑就是看得到的一帧白底。模組層級在 import(含 global.css)之後、
 * 第一次繪製之前執行,剛好是唯一沒有縫隙的位置。
 */
if (isOverlayWindow()) document.documentElement.classList.add('studio')

// 產品化:renderer 全域錯誤落盤到 main 日誌(公開發佈後唯一的問題回饋來源)。
// window.api 在 e2e/瀏覽器直開時可能不存在,全部防護。
function reportError(kind: string, message: string, stack?: string): void {
  try {
    window.api?.logFromRenderer?.('ERROR', `${kind}: ${message}\n${stack ?? ''}`)
  } catch {
    /* 連日誌都不可得時無能為力 */
  }
}

window.addEventListener('error', (e) => reportError('window.error', e.message, e.error?.stack))
window.addEventListener('unhandledrejection', (e) =>
  reportError('unhandledRejection', e.reason instanceof Error ? `${e.reason.message}\n${e.reason.stack}` : String(e.reason))
)

// 稽核模式(AI_TP_AUDIT=1,見 src/main/debug.ts)才掛狀態強制橋。
// 放在這裡而不是某個元件裡:兩個視窗都需要它,而且它與 React 的生命週期無關。
initAuditBridge()

// 崩潰復原畫面的 audit 控制項。掛在這裡(而不是 ErrorBoundary 元件裡)是因為
// ErrorBoundary 是 class 元件,拿不到 hook;而這兩件事與 React 的生命週期無關,
// 與上面 initAuditBridge 是同一個理由。
// 為什麼需要:「renderer 崩潰時畫面長什麼樣」是這個 App 最貴的失敗模式,
// 沒有任何一條 headless 測試碰得到它 —— 它要先真的把樹弄壞。
registerAuditControl('crash.render', () => {
  setCrashProbe(true)
  return true
})
registerAuditControl('crash.clear', () => {
  setCrashProbe(false)
  return true
})

// 備份的 audit 探針。與 crash.* 同一個理由:「備份檔真的寫到磁碟、真的讀得
// 回來、而且不含金鑰」這三件事,沒有任何一條 headless 測試碰得到 —— 它們要
// 真的呼叫 renderer 裡那組函式,而不是在測試裡重寫一份等價的邏輯。
// probe=true 會在設定裡塞一把假的金鑰,用來證明它不會跟著備份離開。
registerAuditControl('backup.probe', async (arg) => {
  const info = await window.api.appInfo()
  const settings = await window.api.getSettings()
  const poisoned =
    arg === true
      ? { ...settings, stt: { ...settings.stt, cloud: { ...settings.stt.cloud, apiKey: 'sk-e2e-secret-value' } } }
      : settings
  const b = await buildBackup({ appVersion: info.version, settings: poisoned })
  return { ok: true, text: serializeBackup(b), name: backupFileName(), counts: b.counts, version: BACKUP_VERSION }
})

registerAuditControl('backup.restore', async (arg) => {
  const text = typeof arg === 'string' ? arg : ''
  // 失敗要**丟出來**,不要回傳 { ok: false } —— `ok` 是 auditBridge 的欄位,
  // 控制項自己帶一個會被外層的 ok 蓋掉(外層看「回傳的不是 false」就當成功)。
  // 丟出去走的是橋既有的失敗路徑,{ ok:false, error } 才會真的成立。
  const b = parseBackup(text)
  const r = await restoreBackup(b, () => window.api.getSettings(), (patch) => useSettings.getState().update(patch))
  return { counts: r.counts, after: await currentCounts() }
})

/**
 * 掛載前必須完成:toast 橋(僅 audit 模式)與 e2e 環境故障注入。
 *
 * **render 必須等這裡 resolve** —— 這不是風格,是這段程式碼存在的理由:
 * `void runBootstrap(...)` 之後緊接著同步 render 的寫法,與舊版的
 * `void appInfo().then(...)` + 同步 render 是**同一個競態**;差別只在
 * 「該做的事」被抽成了 runBootstrap,而順序保證仍然沒有發生。
 * bootstrap.test 驗的是 runBootstrap 本身,驗不到這個檔案的接線 ——
 * 所以「注入先於掛載」只能由這裡的 `.then` 結構保證,不能由測試保證。
 *
 * getUserMedia 是「麥克風可用性」的唯一入口(見 lib/e2eFaults.ts),
 * 而講稿頁(錄影)與浮層(跟讀)掛載後不久就可能呼叫它:注入晚到一步就量不到,
 * 而且量測層不會知道自己量到的是正常路徑。
 *
 * 為什麼這值得多等一次 IPC:這只影響 audit / e2e 模式(正式安裝包走乾淨環境,
 * 只是白等一次本地往返),換來的是「注入先於掛載」從註解變成順序事實。
 */
void runBootstrap(() => window.api?.appInfo?.())
  .catch(() => undefined)
  .then(() => {
    // 關閉視窗守衛:main 擋下 close 之後由此顯示 App 內的確認對話框。
    // 同樣放在這裡而不是元件裡:它與 React 生命週期無關,且必須比任何元件更早存在。
    installCloseGuard()
    // 擷取中斷的偵測(見 lib/captureHealth.ts)。必須在**任何 getUserMedia
    // 之前**安裝:它攔的是 getMedia 這個入口,晚一步就漏掉已經開好的那些軌。
    installCaptureHealth()

    ReactDOM.createRoot(document.getElementById('root')!).render(
      // ErrorBoundary 在 StrictMode **外面**（見元件檔頭）：StrictMode 會在開發時把
      // 子樹重掛一次,邊界在裡面時 componentDidCatch 的時序會走樣;而且邊界本身就是
      // 「出錯時怎麼辦」,不需要被 dev 模式演一次。
      // 它也必須包住 App —— App 一旦崩潰,ToastHost / ConfirmHost 會跟著消失,
      // 所以復原畫面自帶行為,不依賴它們。
      <ErrorBoundary>
        <React.StrictMode>
          <CrashProbe />
          <App />
        </React.StrictMode>
      </ErrorBoundary>
    )
  })
