import { app, dialog } from 'electron'
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'fs'
import { join } from 'path'
import { BUILD_ID } from './buildId'

/**
 * logging.ts — 產品化基礎:崩潰與未捕捉例外的落盤日誌
 *
 * 公開發佈後使用者遇到的問題看不見,唯一回饋來源是本機日誌。
 * 寫在 userData/logs/main.log,輪替保留 3 檔(依大小切,不是依天——
 * 崩潰可能一分鐘內塞爆,切檔看大小才可靠)。
 */

const LOG_DIR = (): string => join(app.getPath('userData'), 'logs')
const MAX_BYTES = 1_000_000 // 1MB
const KEEP = 3

/**
 * 輪替檢查,匯出給 events.ts 共用。
 *
 * 為什麼要共用:輪替的邏輯(檔名、大小門檻、保留幾檔)只該有一份。
 * 兩處各寫一份的話,調整保留檔數時很容易只改一邊 —— 而症狀是「第 3 個檔案
 * 忽然不見了」,那種問題通常在半年後才會有人注意到,而且很難回溯。
 */
export function rotateIfLarge(): void {
  try {
    const p = logFile()
    if (!existsSync(p) || statSync(p).size < MAX_BYTES) return
    // 輪替:main.log → main.1.log → main.2.log(最舊的 main.2 內容刪除),寫入從
    // 乾淨的 main.log 重新開始。
    //
    // 原實作的兩個 bug(虛擬 fs 逐步模擬證實,PRODUCTIZATION_GAPS O-4 記過「這段
    // 沒有測試」—— 這正是它活到現在的原因,這次連測試一起補):
    //   1. 迴圈只位移 .1/.2,最後 `unlinkSync(main.log)` 把**當前這份直接刪掉**,
    //      而不是 rename 成 main.1 —— 「保留 3 檔」不存在:main.1 槽永遠空,
    //      每次輪替剛好毀掉最新的 1MB,而那正是崩潰當下的現場。
    //   2. 位移從 main.2 → main.3 開始,造出 KEEP 之外的「第 4 檔」。
    const slot = (n: number): string => join(LOG_DIR(), `main.${n}.log`)
    // 從最舊的槽位開始讓位;Node 的 renameSync 在 Windows 走 MOVEFILE_REPLACE_EXISTING,
    // 直接覆蓋目的地 —— **不要**先 unlink 同名檔再 rename(同 tick 的刪+建是
    // Windows 上著名的 FS 競態,會留下開不進去的檔)。
    for (let i = KEEP - 2; i >= 1; i--) {
      if (!existsSync(slot(i))) continue
      try {
        renameSync(slot(i), slot(i + 1))
      } catch {
        /* 忽略:輪替失敗不影響本體 */
      }
    }
    // 最後一環(原實作缺的):當前檔讓位給 main.1,寫入從乾淨的 main.log 重新開始
    try {
      renameSync(p, slot(1))
    } catch {
      /* 忽略:輪替失敗不影響本體 */
    }
  } catch {
    /* 忽略 */
  }
}

export function logFile(): string {
  return join(LOG_DIR(), 'main.log')
}

export function initLogging(): void {
  try {
    mkdirSync(LOG_DIR(), { recursive: true })
  } catch {
    return // 磁碟不可寫:靜默放棄日誌,不擋啟動
  }

  const write = (level: string, msg: string): void => {
    try {
      rotateIfLarge()
      appendFileSync(logFile(), `[${new Date().toISOString()}] [${level}] ${msg}\n`, 'utf-8')
    } catch {
      /* 忽略 */
    }
  }

  process.on('uncaughtException', (err) => {
    write('FATAL', `uncaughtException: ${err.stack ?? String(err)}`)
    // 只落盤的話 main 會在半損壞狀態繼續跑,使用者看到的是「怪但沒死」,
    // 而且沒有任何紀錄指向該看哪份日誌。跳出對話框說明後結束:
    // 設定載入與 IndexedDB 都有容錯,重啟是安全的;app.quit() 會跑完
    // before-quit 的收尾(存設定、關守衛),比 process.exit 穩。
    try {
      dialog.showErrorBox(
        '真詞 ScriptZen 發生無法復原的錯誤',
        `應用程式需要關閉。重新開啟即可繼續使用，存在本機的講稿不受影響。\n\n若同樣的問題反覆出現，請把這份日誌提供給開發者：\n${logFile()}\n\n錯誤：${err.message}`
      )
    } catch {
      /* 對話框本身失敗就直接退 */
    }
    app.quit()
  })
  process.on('unhandledRejection', (reason) => {
    write('ERROR', `unhandledRejection: ${reason instanceof Error ? reason.stack : String(reason)}`)
  })

  write('INFO', `--- app start v${app.getVersion()} build ${BUILD_ID} (${process.platform} ${process.arch}, Electron ${process.versions.electron ?? '?'}) ---`)
}

/** main 進程的一般訊息(啟動宣告、模式切換)——renderer 前綴留給 logFromRenderer */
export function logMain(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  try {
    rotateIfLarge()
    appendFileSync(logFile(), `[${new Date().toISOString()}] [${level}] ${message}\n`, 'utf-8')
  } catch {
    /* 忽略 */
  }
}

/** renderer 經 IPC 落同一份檔案(前端錯誤也要能看到) */
export function logFromRenderer(level: 'ERROR' | 'WARN' | 'INFO', message: string): void {
  try {
    rotateIfLarge()
    appendFileSync(logFile(), `[${new Date().toISOString()}] [renderer:${level}] ${message}\n`, 'utf-8')
  } catch {
    /* 忽略 */
  }
}

/** 設定頁「開啟記錄資料夾」用 */
export function logDir(): string {
  return LOG_DIR()
}
