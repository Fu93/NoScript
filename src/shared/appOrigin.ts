/**
 * appOrigin.ts — `app://` 資源來源的**單一出處**(main 註冊、renderer 取用)。
 *
 * ── 為什麼這一條必須是一個常數,而不是三個字串 ──
 *   `app://bundle` 這個來源的兩端活在**不同的進程**,而且它們只有在
 *   「頁面以 file:// 載入」時才會真的對上 —— 也就是打包版。dev 走 http,
 *   main 的 handler 根本不會被用到。所以在開發機上把其中一份改掉,
 *   看起來一切正常:typecheck 綠、lint 綠、單元測試綠、稽核(全部跑 dev 或
 *   已建置但同樣走相對路徑的頁面)綠。壞掉的是安裝版,而那是這個專案
 *   記錄過最貴的失敗模式(見 src/main/appProtocol.ts 的檔頭)。
 *
 *   實際上它曾經是**三份**:main 的 handler 檢查 host 時寫死 'bundle'、
 *   renderer 的 faceLandmarker 寫死 'app://bundle/mediapipe'、而匯出的
 *   APP_ASSET_ORIGIN 沒有任何一個消費者(連測試都沒有)。錄影預覽的
 *   `app://rec/<檔名>` 一樣是兩份(main 讀常數、Scripts.tsx 寫死字串)。
 *
 * ── 為什麼放 shared 而不是 main ──
 *   renderer 也要組這些 URL,而 src/main/appProtocol.ts 會 import electron
 *   —— renderer 匯入它等於把整個 electron 拖進前端 bundle(同一個理由見
 *   shared/observability.ts 的 formatDiagnosticsReport)。
 *
 * ── 這裡的每一個字串都是跨進程契約,不是實作細節 ──
 *   APP_ASSET_SERVABLE_PREFIX 是 main 願意服務的**唯一**前綴,而
 *   APP_ASSET_MEDIAPIPE_BASE 是 renderer 實際會去 fetch 的位置。兩者必須
 *   指向同一個資料夾,`appOrigin.test.ts` 把這個關係釘住。
 */

/** privileged scheme 的名字。註冊與 handle 都用它,不要在其中一處寫字面量。 */
export const APP_SCHEME = 'app'

/** mediapipe wasm/模型所在的 host(打包版由 main 的 handler 服務) */
export const APP_ASSET_HOST = 'bundle'
export const APP_ASSET_ORIGIN = `${APP_SCHEME}://${APP_ASSET_HOST}`

/**
 * 這個 scheme 只為 mediapipe 存在,不是通用檔案伺服器:前綴之外一律 404。
 * 結尾的斜線是判斷的一部分(`abs.startsWith(join(rendererDir, prefix))`),
 * 不是裝飾。
 */
export const APP_ASSET_SERVABLE_PREFIX = 'mediapipe/'

/**
 * renderer 取 wasm 與模型的實際位置:`app://bundle/mediapipe`。
 *
 * 由 origin 與 servable 前綴推導,而不是另外寫一份 —— 這一行就是
 * 「renderer 請求的路徑一定落在 main 願意服務的前綴底下」的保證。
 */
export const APP_ASSET_MEDIAPIPE_BASE = `${APP_ASSET_ORIGIN}/${APP_ASSET_SERVABLE_PREFIX.replace(/\/$/, '')}`

/** 錄影完成預覽的 host:`app://rec/<basename>`,只認 .webm / .mp4 */
export const APP_RECORD_HOST = 'rec'
export const APP_RECORD_ORIGIN = `${APP_SCHEME}://${APP_RECORD_HOST}`

/**
 * 錄影預覽的 URL。
 *
 * 抽成函式(而不是讓呼叫端自己接字串)的理由與上面相同:renderer 端原本
 * 寫死 `` `app://rec/${name}` ``,於是「來源」有兩份,而其中一份沒有任何
 * 測試會紅。basename 的合法性由 main 的 handler 負責(它只認 basename
 * 形狀與兩個副檔名),這裡不重複驗 —— 兩處都驗會讓人以為其中一處可以拿掉。
 */
export function appRecordUrl(basename: string): string {
  return `${APP_RECORD_ORIGIN}/${encodeURIComponent(basename)}`
}
