/**
 * permissions.ts — 權限請求的白名單。
 *
 * ── 為什麼需要這一支 ──
 *   Electron **沒有**自訂 handler 時,`session.setPermissionRequestHandler` 的
 *   預設行為是**核准所有權限請求**(Electron 文件與多份安全分析都如此記載)。
 *   這個 App 只載入自己的內容(`windows.ts` 的導航白名單 + 嚴格的 CSP),所以
 *   觸發者必須先打進 renderer(供應鏈或 XSS)—— 殘餘風險因此是「低但非零」。
 *   而關掉它的成本是一小段白名單,換掉的是「萬一有人打進來,他還可以開麥克風
 *   與攝影機」這個加成效果。這種「加了不會痛的縱深」就是該加的那一種。
 *
 * ── 為什麼是「兩個 handler」而不是一個 ──
 *   `setPermissionRequestHandler` 管的是「頁面**要求**一個權限」(getUserMedia 走這條);
 *   `setPermissionCheckHandler` 管的是「同步查詢現在**有沒有**這個權限」
 *   (`navigator.permissions.query` 與 Chromium 內部的檢查走這條)。
 *   只設前者時,後者仍然是預設的「有」。兩個都設才是完整的門。
 *
 * ── 白名單為什麼只有這兩項 ──
 *   產品真的會用到的只有:
 *     media —— 麥克風(語音跟讀、錄影提詞)與相機(眼距校準)
 *     clipboard-sanitized-write —— 「複製診斷報告 / 複製錯誤詳細資料 / 回報問題」
 *       的寫入(寫入專用;clipboard-read 永遠不在名單上,理由見 ALLOWED_PERMISSIONS)
 *   沒有通知、沒有全螢幕、沒有地理位置、沒有 MIDI。
 *
 *   `display-capture`(螢幕與系統音訊擷取)原本在名單上,服務的是「錄音轉錄」
 *   那條雙軌轉錄。那條功能與它的 main 端 handler 一起移除之後,產品裡沒有
 *   任何地方呼叫 getDisplayMedia —— 名單上留著它等於留著一個沒有使用者的能力,
 *   而這一支存在的全部理由就是「只開真的會用到的那幾項」。
 *   分享前模擬測試不需要它:那一支是 main 自己用 desktopCapturer 抓縮圖。
 */
import { session, systemPreferences } from 'electron'
import { macMediaKinds } from '@shared/platform'
import { logMain } from './logging'

/**
 * 這個 App 真的需要的權限。不在這裡的一律拒絕。
 *
 * ── 為什麼有 `clipboard-sanitized-write`(2026-10-17,實測的缺陷)──
 *   Chromium 把 `navigator.clipboard.writeText` 掛在**權限** `clipboard-sanitized-write`
 *   底下,而這兩個 handler 共用同一份白名單 —— 名單只有 `media` 時,App 裡
 *   每一顆「複製」都被我們自己拒絕。在真實 App 上量到的原文:
 *
 *     navigator.permissions.query({name:'clipboard-write'}) → "denied"
 *     navigator.clipboard.writeText(...) → NotAllowedError: Write permission denied.
 *     main.log → [WARN] 權限請求被拒絕(clipboard-sanitized-write):不在白名單:…
 *
 *   受害的是三顆使用者看得到的控制項:設定頁的「複製診斷報告」、崩潰畫面的
 *   「複製錯誤詳細資料」,以及「回報問題」的剪貼簿那一半。三者都誠實地接住了
 *   錯誤(幾乎等於沒有回報),而 e2e/ 底下當時**沒有任何人讀過剪貼簿**,所以
 *   阻塞套件全綠 —— 這個洞因此存在了兩週。修好之後由
 *   `e2e/clipboard-copy.spec.ts` 把「真的有一個字被複製」變成可執行的契約。
 *
 * ── 為什麼**只**開寫入 ──
 *   `clipboard-read` 仍然不在名單上,也必須一直不在:讀取討論的是
 *   「這個 App 能不能偷看使用者的剪貼簿」(密碼、驗証碼、別人的訊息),
 *   而產品沒有任何地方需要讀 —— 寫入是使用者按下一顆寫著「複製」的鈕才發生,
 *   範圍就是他當下看得到的那段文字。兩個權限不是同一件事的兩面,
 *   所以它們在白名單上必須是兩個獨立的決定。
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  // 麥克風(語音跟讀、錄影提詞)與相機(眼距校準)
  'media',
  // 「複製」鈕寫入剪貼簿(寫入專用;讀取仍被拒,見上面)
  'clipboard-sanitized-write',
  // 持久儲存(第十四輪):bootstrap.ts 啟動時 navigator.storage.persist() 向使用者代理申請,
  // 目的是讓只存在 IndexedDB 的講稿不被磁碟壓力下的 LRU 靜默撤除。以前這項不在名單上 ——
  // 申請永遠被我們自己拒絕(而且每次啟動在主日誌留一行 WARN),那道保護從來沒生效過。
  // 仍受來源檢查約束:只有本 app 自己的頁面能拿到。
  'persistent-storage'
])

/**
 * 純函式:一次權限請求該不該准。
 *
 * 為什麼是純函式:`permissions.ts` 的其餘部分是 Electron session 的副作用,
 * 沒辦法在單元測試裡跑。決策本身(這也是唯一有「判斷」的部分)抽出來之後,
 * 白名單與來源檢查都可以被窮舉測試 —— 而這正是這個 repo 對遮蔽與錯誤碼
 * 用過的同一招:把「會做決定的那一段」變成可以餵輸入的東西。
 */
export function decidePermission(opts: {
  permission: string
  /** 發起請求的頁面 URL。空字串 = 還不知道(webContents 已死/不存在)→ 拒絕 */
  pageUrl: string
  /** 「這個 URL 是不是本 app 自己的頁面」——由呼叫端注入(見 windows.ts 的 isAppOwnedUrl) */
  isAppUrl: (url: string) => boolean
}): { grant: boolean; reason: string } {
  if (!ALLOWED_PERMISSIONS.has(opts.permission)) {
    return { grant: false, reason: `不在白名單：${opts.permission}` }
  }
  if (!opts.pageUrl) {
    return { grant: false, reason: '不知道請求來自哪個頁面' }
  }
  if (!opts.isAppUrl(opts.pageUrl)) {
    return { grant: false, reason: `不是本 app 的頁面：${opts.pageUrl}` }
  }
  return { grant: true, reason: '白名單內且來自本 app 頁面' }
}

/**
 * 已經記過的拒絕(去重,避免刷日誌)。
 *
 * 為什麼要去重:被拒絕的權限是**靜態的設定事實**,不是每次請求都不同的偶發事件 ——
 * 而校準與跟讀會反覆呼叫 getUserMedia(重試迴圈)。不去重的話,一次「白名單忘了
 * 加 media」會在主日誌裡寫出幾百行相同的拒絕,把真正的線索沖掉。
 * 集合本身有界(鍵是權限名,數量是常數級),不會成長。
 */
const loggedDenials = new Set<string>()

function noteDenial(permission: string, reason: string): void {
  if (loggedDenials.has(permission)) return
  loggedDenials.add(permission)
  // 拒絕一定要有痕跡:這是縱深防線,但防線本身出錯(白名單漏了一項)時,
  // 症狀會是「麥克風打不開」而畫面上只有一句瀏覽器錯誤 —— 那時唯一的線索
  // 就是這裡。沒有這一行的話,「我們自己把功能關掉了」與「使用者權限被拒」
  // 在日誌裡長得一模一樣。
  logMain('WARN', `權限請求被拒絕（${permission}）：${reason}`)
}

/** 供測試用:清空去重狀態。 */
export function __resetPermissionDenialLog(): void {
  loggedDenials.clear()
}

function pageUrlOf(wc: Electron.WebContents | null): string {
  if (!wc || wc.isDestroyed()) return ''
  return wc.getURL()
}

/**
 * 裝上兩個 handler。必須在 app ready 之後呼叫(`session` 需要 ready)。
 *
 * @param isAppUrl 「這個 URL 是不是本 app 自己的頁面」。由 index.ts 傳入
 *   windows.ts 的 isAppOwnedUrl —— 導航白名單與權限白名單共用**同一條**規則:
 *   兩者回答的是同一個問題(「這是不是我們的頁面」),分開寫就會有一天只改了
 *   一邊,而那種不一致在測試裡看不出來。
 */
export function installPermissionHandlers(isAppUrl: (url: string) => boolean): void {
  const ses = session.defaultSession

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const pageUrl = pageUrlOf(wc)
    const d = decidePermission({ permission, pageUrl, isAppUrl })
    if (!d.grant) noteDenial(permission, d.reason)
    if (d.grant && permission === 'media' && process.platform === 'darwin') {
      // macOS:先跟系統要麥克風/相機授權(TCC)。未實機驗證。
      const types = (details as { mediaTypes?: string[] }).mediaTypes
      void requestMacMediaAccess(types).then(callback, () => callback(false))
      return
    }
    callback(d.grant)
  })

  ses.setPermissionCheckHandler((wc, permission) => {
    const pageUrl = pageUrlOf(wc)
    const d = decidePermission({ permission, pageUrl, isAppUrl })
    if (!d.grant) noteDenial(permission, d.reason)
    return d.grant
  })
}

/** macOS:逐項 askForMediaAccess;任一項被拒就整體拒絕,並留日誌。 */
async function requestMacMediaAccess(mediaTypes: readonly string[] | undefined): Promise<boolean> {
  for (const kind of macMediaKinds(mediaTypes)) {
    const status = systemPreferences.getMediaAccessStatus(kind)
    if (status === 'granted') continue
    const ok = status === 'not-determined' ? await systemPreferences.askForMediaAccess(kind) : false
    if (!ok) {
      logMain('WARN', `macOS 未授權${kind}（狀態 ${status}）—— 請到「系統設定 → 隱私權與安全性」開啟`)
      return false
    }
  }
  return true
}
