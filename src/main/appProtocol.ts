import { app, net, protocol } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { logMain } from './logging'
import { isInsideDir } from './pathGuard'
import { APP_ASSET_HOST, APP_ASSET_SERVABLE_PREFIX, APP_RECORD_HOST, APP_SCHEME } from '@shared/appOrigin'

/**
 * appProtocol.ts — 把打包後 renderer 目錄裡的「媒體管線資源」掛成可 fetch 的來源。
 *
 * 為什麼需要:mediapipe 的 wasm 與模型以相對路徑 fetch(faceLandmarker.ts),
 * dev 走 http:// 沒問題;打包版頁面以 file:// 載入,而 Chromium 拒絕 file: scheme
 * 的 fetch —— 個人化校準(虹膜量測)在安裝版直接失敗。dev 走 http 所以測得到,
 * 打包沒人驗過,稽核也全部跑在 dev 模式。
 *
 * 為什麼不把「頁面本身」改成 app:// 載入:IndexedDB(使用者的講稿)綁在
 * file:// origin 上,換載入 origin 會讓現有使用者的資料整批消失。所以這個
 * scheme 只服務 mediapipe/ 前綴的資源,頁面照舊 file:// 載入。
 *
 * privileges 逐項:supportFetchAPI 讓 fetch 能打這個 scheme;standard/secure 讓它
 * 有正常 origin 語意;stream 供 WebAssembly.instantiateStreaming;corsEnabled +
 * 回應上的 ACAO:* 允許 file://(null origin)跨源 fetch 到它。
 *
 * ── host 與前綴不在這裡寫死 ──
 *   它們是 renderer 那一端也要用的跨進程契約,而且只有在打包版才會真的對上
 *   (dev 走 http,這支 handler 根本不會被用到)。單一出處是 @shared/appOrigin
 *   —— 先前 'bundle' 與 'app://bundle/mediapipe' 加起來有三份,改掉任一份
 *   在本機永遠看起來是好的,壞的是安裝版。
 */

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream'
}

/**
 * `app://rec/<basename>` — 錄影完成預覽的來源。
 *
 * 為什麼需要一個新 host:錄影現在是**分片寫到磁碟**的(見 videoRecording.ts),
 * renderer 手上沒有 bytes,做不出 Blob URL。要預覽就只能讓它用一個 URL 去
 * 讀那個檔案,而 `file://` 在 dev(http origin)會被 webSecurity 擋掉 ——
 * 「打包版能播、稽核環境不能播」正是這個專案反覆在防的那種測不到的差異。
 *
 * 安全邊界(逐項):
 *   - 只認兩個根目錄:**暫存目錄**與**錄影輸出目錄**,兩者都是本 App 自己建立的
 *   - 只認副檔名 .webm / .mp4 —— 別的路徑再進來也讀不到
 *   - basename 解析後再與根目錄組合,並二次檢查 `startsWith`,防 `..` 逃逸
 * 其餘一律 404。它不是通用檔案伺服器。
 */
const RECORDABLE_EXT = ['.webm', '.mp4']

/**
 * 錄影檔可被 app://rec 服務的兩個根目錄。
 *
 * **匯出是刻意的**:videoRecording.ts 的 isPreviewable() 要判斷「這個路徑待會轉得
 * 出畫面嗎」,而它先前自己又寫了一份同樣的兩個字串(註解還寫著「改一邊就要改兩邊」
 * —— 那就是一份規則寫兩份的自我承認)。漂移的後果不會是安全洞(這邊仍然會 404),
 * 而是**只有安裝版才看得到**的預覽消失:錄影存完之後 player 永遠轉不出畫面,
 * 而開發模式一切正常。單一出處消掉的是這一種。
 */
export function recordingRoots(): string[] {
  // 延遲到 ready 之後才取:app.getPath 在 ready 前會丟例外
  try {
    return [join(app.getPath('temp'), 'ai-teleprompter-recordings'), join(app.getPath('videos'), 'ScriptZen'), join(app.getPath('videos'), 'AI 提詞機') /* 改名前的錄影資料夾:舊錄影仍可播放 */]
  } catch {
    return []
  }
}

/** 必須在 app ready 之前呼叫(registerSchemesAsPrivileged 的硬性要求) */
export function registerAppAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

/**
 * 在 app ready 之後呼叫。
 *
 * rendererDir 在這裡才算:它是 build 產物的位置,不是這個模組的常數。
 * 寫在模組層的話,任何沒有 `__dirname` 的環境(單元測試)只要**匯入**這個檔
 * 就會在 join() 上爆掉 —— 而那正好是這支的安全邊界「一條都測不到」的原因。
 */
export function registerAppAssetProtocol(): void {
  const rendererDir = join(__dirname, '../renderer')
  protocol.handle(APP_SCHEME, (request) => handleAppRequest(request, rendererDir))
}

/**
 * app:// 請求的處理本體。
 *
 * 抽成具名匯出而不是留在 registerAppAssetProtocol 的閉包裡,唯一理由是
 * **可測性**:下面每一道 if 都是安全邊界,而先前它們沒有任何單元測試 ——
 * 它們藏在一個只有 Electron ready 之後才會執行的回呼裡,而那個回呼呼叫不到。
 *
 * 回 404 而不是丟錯:對一個 fetch 來說「這個路徑不存在」比「主程序丟例外」
 * 好判讀,而這裡的 404 是**唯一**的失敗形狀(呼叫端只需要看 ok)。
 */
export async function handleAppRequest(request: Request, rendererDir: string): Promise<Response> {
  try {
    const url = new URL(request.url)
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')

    // ── 錄影預覽:app://rec/<basename> ──
    if (url.host === APP_RECORD_HOST) {
      const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase()
      // 不允許路徑分隔符:basename 唯一的形狀
      if (!RECORDABLE_EXT.includes(ext) || rel.includes('/') || rel.includes('\\')) {
        return new Response('not found', { status: 404 })
      }
      for (const root of recordingRoots()) {
        const abs = join(root, rel)
        if (!isInsideDir(root, abs)) continue
        try {
          const res = await net.fetch(pathToFileURL(abs).toString(), { bypassCustomProtocolHandlers: true })
          if (res.ok) {
            return new Response(res.body, {
              status: 200,
              headers: { 'Content-Type': ext === '.mp4' ? 'video/mp4' : 'video/webm', 'Access-Control-Allow-Origin': '*' }
            })
          }
        } catch {
          /* 換下一個根繼續 */
        }
      }
      return new Response('not found', { status: 404 })
    }

    const base = join(rendererDir, APP_ASSET_SERVABLE_PREFIX)
    const abs = join(rendererDir, rel)
    // host 與前綴雙重檢查:app://bundle/mediapipe/… 之外的請求一律 404
    if (url.host !== APP_ASSET_HOST || !rel.startsWith(APP_ASSET_SERVABLE_PREFIX) || !isInsideDir(base, abs)) {
      return new Response('not found', { status: 404 })
    }
    const res = await net.fetch(pathToFileURL(abs).toString(), { bypassCustomProtocolHandlers: true })
    const type = MIME[abs.slice(abs.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream'
    // net.fetch(file://) 的 Content-Type 由副檔名推得,不一定可靠(.task 沒有
    // 公認 MIME),在這裡統一覆寫;ACAO:* 讓 file:// 頁面的 fetch 能讀回應。
    return new Response(res.body, {
      status: res.status,
      headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }
    })
  } catch (err) {
    logMain('WARN', `app:// 資源載入失敗:${request.url}(${err instanceof Error ? err.message : String(err)})`)
    return new Response('not found', { status: 404 })
  }
}
