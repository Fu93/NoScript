import { app, BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { APP_UPDATE_DOWNLOADED } from '@shared/types'
import { state } from './state'
import { logMain } from './logging'

/**
 * updater.ts — 公開發佈基礎:自動更新(electron-updater + GitHub Releases)
 *
 * 有 app-update.yml 更新來源的安裝包會在啟動 30 秒後檢查，下載完成後提示重啟。
 * 目前私有草稿的 publish:null 不會帶這個檔案，因此不啟動無效的更新請求。
 * dev 環境(isPackaged=false)自動跳過——electron-updater 在未打包環境會拋錯。
 *
 * electron-updater 以動態 import + try/catch 載入:若打包配置出錯(asar 內缺
 * node_modules),載入失敗只損失自動更新,不能讓 main 在 import 階段整顆炸死
 * (實際踩過:靜態 import 缺模組時,main 連 initState/initLogging 都執行不到,
 *  打包版零視窗、零日誌、零 userData 寫入,完全無法診斷)。
 */
const CHECK_DELAY_MS = 30_000

/** electron-builder 有設定 publish provider 時才會把此檔放進 resources。 */
function hasUpdateSource(resourcesPath: string): boolean {
  return existsSync(join(resourcesPath, 'app-update.yml'))
}

/** typeof import 的型別;實際 interop 形狀由 Node 對 CJS 包的動態 import 決定 */
type UpdaterModule = typeof import('electron-updater')

/**
 * 日誌一律走 logging.ts 的 logMain(單一出處)。
 *
 * 這裡原本自己 appendFileSync 寫同一份 main.log,而它漏掉了 `rotateIfLarge()` ——
 * 也就是說自動更新的那幾行是唯一不受 1MB/3 檔上限管的日誌。自動更新是長期執行
 * 才會踩到的東西(每次啟動檢查一次),洩漏得很慢正是它不會被發現的原因;
 * 而「同一個檔案、同一種格式、兩種寫法」本來就是這個 repo 記過很多次的漂移模式。
 */
const log = logMain

export function initUpdater(): void {
  if (!app.isPackaged) return
  if (!hasUpdateSource(process.resourcesPath)) {
    log('INFO', '此安裝包未設定更新來源，略過自動更新檢查')
    return
  }

  void import('electron-updater')
    .then((mod) => {
      // electron-updater 是 CJS 包:Node 原生 import() 的命名導出未必被
      // cjs-module-lexer 認出(實測 autoUpdater 為 undefined),實體在
      // default(= module.exports)上;兩種形狀都相容,取不到就報錯落日誌
      const ns = (mod as unknown as { default?: UpdaterModule }).default ?? mod
      const autoUpdater = (ns as Partial<UpdaterModule>).autoUpdater
      if (!autoUpdater) throw new Error('electron-updater 未導出 autoUpdater（ESM interop 失敗）')

      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = true

      autoUpdater.on('update-downloaded', (info) => {
        // 先存起來,再廣播。順序不能反:
        //   廣播是一次性事件,而 renderer 的訂閱是在掛載時才建的。下載完成的
        //   瞬間往往沒有任何一個訂閱者(更新預設在啟動 30 秒後下載完,那時
        //   使用者多半在總覽頁),只廣播的話那個提示永遠不會出現,而
        //   autoInstallOnAppQuit 會在下次退出時默默換版本 —— 正是
        //   設定頁橫幅的註解要避免的那件事。
        state.updateInfo = {
          version: info.version,
          releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes.slice(0, 2000) : ''
        }
        const payload = state.updateInfo
        for (const win of BrowserWindow.getAllWindows()) {
          // 下載完成與視窗關閉交錯時避免 "Object has been destroyed"(同 broadcastSettings)
          if (!win.isDestroyed()) win.webContents.send(APP_UPDATE_DOWNLOADED, payload)
        }
      })

      autoUpdater.on('error', (err) => {
        // 更新失敗(斷網/404)對使用者無意義,靜默;下次啟動再試
        log('WARN', `checkForUpdates 失敗： ${err instanceof Error ? err.message : String(err)}`)
      })

      setTimeout(() => {
        void autoUpdater.checkForUpdatesAndNotify().catch(() => undefined)
      }, CHECK_DELAY_MS)
    })
    .catch((err) => {
      // 載入/初始化失敗:只損失自動更新,不擋啟動;落日誌供診斷
      log('ERROR', `electron-updater 初始化失敗： ${err instanceof Error ? err.stack : String(err)}`)
    })
}
