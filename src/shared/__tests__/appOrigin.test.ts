/**
 * appOrigin.test.ts — `app://` 來源是**跨進程契約**,不是實作細節。
 *
 * 為什麼這條值得一個檔案:
 *   這個來源的兩端活在 main 與 renderer 兩個進程,而它們只有在「頁面以
 *   file:// 載入」時才會真的對上 —— 也就是打包版。dev 走 http,main 的
 *   handler 根本不會被用到,所以三份拷貝(handler 寫死 'bundle'、
 *   faceLandmarker 寫死 'app://bundle/mediapipe'、Scripts.tsx 寫死
 *   'app://rec/')各自改壞都不會有任何東西變紅,而安裝版的個人化校準與
 *   錄影預覽會直接 404。
 *
 * 這裡的斷言分兩類,兩類都必要:
 *   1. **值**:origin 是契約,值本身要被釘住。改它是一個必須被看見的決定。
 *   2. **關係**:renderer 請求的路徑必須落在 main 願意服務的前綴底下,
 *      而那個前綴必須是**磁碟上真的存在的資料夾名**(build 把
 *      src/renderer/public/<前綴> 複製到 out/renderer/<前綴>)。
 *      沒有第 2 類,把前綴改成 'mp/' 會讓所有斷言照樣全綠,而 app 壞掉。
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  APP_ASSET_HOST,
  APP_ASSET_MEDIAPIPE_BASE,
  APP_ASSET_ORIGIN,
  APP_ASSET_SERVABLE_PREFIX,
  APP_RECORD_HOST,
  APP_RECORD_ORIGIN,
  APP_SCHEME,
  appRecordUrl
} from '../appOrigin'

/**
 * 專案根目錄。刻意沿用 readmeCounts.test.ts 的向上搜尋,理由相同:
 * 這個 repo 的目錄名是中文(「對標提詞機」),寫死層數必須知道名字裡有幾層,
 * 而寫錯時的症狀是 ENOENT 指向一個看起來很合理的上層目錄。
 */
function findRoot(): string {
  let dir = process.cwd()
  for (;;) {
    try {
      statSync(join(dir, 'package.json'))
      return dir
    } catch {
      const up = dirname(dir)
      if (up === dir) throw new Error('找不到專案根目錄(往上沒有 package.json)')
      dir = up
    }
  }
}

/** URL 的 path(去掉開頭斜線)—— 與 main 的 handler 算 rel 的方式一致。 */
const pathOf = (url: string): string => new URL(url).pathname.replace(/^\/+/, '')

describe('app:// origin 的值(改了就是改契約)', () => {
  it('mediapipe 來源是 app://bundle', () => {
    // 寫死比對而不是「由 APP_SCHEME 與 APP_ASSET_HOST 組出來」:
    // 後者是恆真的,改掉任何一個部分都不會紅 —— 而這個字串的兩端在不同進程,
    // 它必須是一個被刻意改動的值,不是一個被推導出來的關係。
    expect(APP_ASSET_ORIGIN).toBe('app://bundle')
    expect(APP_SCHEME).toBe('app')
    expect(APP_ASSET_HOST).toBe('bundle')
  })

  it('錄影預覽來源是 app://rec,而且與 mediapipe 的 host 不同', () => {
    expect(APP_RECORD_ORIGIN).toBe('app://rec')
    // 同一個 host 的話,handler 的第一個分支會吃掉 mediapipe 的請求
    // (或反過來),而兩個功能都不會如預期運作。
    expect(APP_RECORD_HOST).not.toBe(APP_ASSET_HOST)
  })

  it('renderer 的實際來源由 origin 與前綴推導,不是另一份字面量', () => {
    // 這條是「renderer 請求的位置 ⊆ main 服務的前綴」的保證:
    // APP_ASSET_MEDIAPIPE_BASE 是用 APP_ASSET_SERVABLE_PREFIX 組出來的。
    expect(APP_ASSET_MEDIAPIPE_BASE).toBe(`${APP_ASSET_ORIGIN}/mediapipe`)
    expect(`${pathOf(APP_ASSET_MEDIAPIPE_BASE)}/`.startsWith(APP_ASSET_SERVABLE_PREFIX)).toBe(true)
  })

  it('前綴的形狀就是 handler 判斷的形狀(結尾斜線、開頭無斜線)', () => {
    // handler 做的是 rel.startsWith(前綴) 與 join(rendererDir, 前綴) 二次檢查。
    // 少了結尾斜線,mediapipe-evil/ 這種前綴相符的目錄會一起被放行。
    expect(APP_ASSET_SERVABLE_PREFIX.endsWith('/')).toBe(true)
    expect(APP_ASSET_SERVABLE_PREFIX.startsWith('/')).toBe(false)
  })
})

describe('前綴必須是磁碟上真的存在的資料夾(build 把 public/<前綴> 複製到 out/renderer/<前綴>)', () => {
  const root = findRoot()
  const publicDir = join(root, 'src', 'renderer', 'public', APP_ASSET_SERVABLE_PREFIX)

  it('src/renderer/public/<前綴> 存在', () => {
    // 這一條是整組裡唯一「把字串釘在現實上」的斷言:前綴與公開資料夾的名字
    // 必須一模一樣。改了前綴而沒有同時改資料夾 → 這裡紅,而不是安裝版 404。
    expect(existsSync(publicDir), `找不到 ${publicDir} —— 前綴與 public/ 下的資料夾名對不上`).toBe(true)
  })

  it('模型與 wasm 真的在那個資料夾裡(不是一個空目錄)', () => {
    // 空目錄也能讓上一條過。真正要保證的是 renderer 會去 fetch 的兩個檔案。
    expect(existsSync(join(publicDir, 'models', 'face_landmarker.task'))).toBe(true)
    expect(existsSync(join(publicDir, 'wasm', 'vision_wasm_internal.wasm'))).toBe(true)
  })
})

/**
 * 這一組是**原始碼層**的斷言,不是行為斷言 —— 理由要說清楚。
 *
 * 要防的失敗模式是「字串又在某處被寫死一次」。那是文字層的事實:
 * 三份拷貝各自都長得像正確的程式碼,執行起來也對(在 dev),只有打包版壞。
 * 行為層的測試看不到「同一個字串被寫了幾次」,所以這一條必須掃原始碼。
 * 這在本 repo 不是新招:readmeCounts / encoding-guard / release-checks
 * 都是同一類「文件與程式碼必須一致」的閘門。
 */
describe('消費者讀的是這份契約,不是各自寫死的字面量', () => {
  const root = findRoot()
  const read = (rel: string): string => readFileSync(join(root, ...rel.split('/')), 'utf-8')
  /**
   * 去掉註解再掃。
   *
   * 契約是「**程式碼**裡不要有第二份來源」;註解裡提到 app://bundle 是在說明
   * 「這個字串的兩端在哪」,那是文件,不是拷貝。不去掉的話,一條正確的
   * 「先前這裡寫死 'bundle'」的註解反而會讓這條測試紅 —— 那會逼下一個人
   * 把說明刪掉,而不是把拷貝修掉。
   */
  const code = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const faceLandmarker = code(read('src/renderer/src/lib/faceLandmarker.ts'))
  const scripts = code(read('src/renderer/src/pages/Scripts.tsx'))

  it('faceLandmarker 用 APP_ASSET_MEDIAPIPE_BASE,不再寫死 app://bundle', () => {
    expect(faceLandmarker).toContain('APP_ASSET_MEDIAPIPE_BASE')
    // 負向驗證:把 return 改回 'app://bundle/mediapipe' → 這條紅。
    expect(faceLandmarker, '打包分支的來源又變成字面量了').not.toContain("'app://bundle")
  })

  it('Scripts.tsx 用 appRecordUrl,不再寫死 app://rec/', () => {
    expect(scripts).toContain('appRecordUrl')
    // 負向驗證:把 url 改回 `app://rec/${...}` → 這條紅。
    expect(scripts, '錄影預覽的來源又變成字面量了').not.toContain('`app://rec/')
  })

  it('main 的 handler 也不寫死 host(它讀同一組常數)', () => {
    const appProtocol = code(read('src/main/appProtocol.ts'))
    expect(appProtocol).toContain('@shared/appOrigin')
    expect(appProtocol).not.toContain("'bundle'")
  })
})

/**
 * 這一組與 e2e/app-origin.spec.ts 量同一件事,保留兩份是刻意的:
 * e2e 那一支是**真的行為**(建置產物、真的被 Chromium 擋),而它需要
 * `npm run build` 才跑得動;這一支是**政策文字**,改完 index.html 立刻就有紅燈,
 * 不必等一次 8 秒的建置。兩者的失敗訊息都指明是哪一個 directive。
 */
describe('CSP 必須讓頁面連得到 app://(三個 directive,少一個只有安裝版會壞)', () => {
  const html = readFileSync(join(findRoot(), 'src', 'renderer', 'index.html'), 'utf-8')
  const content = /http-equiv="Content-Security-Policy"\s*\n?\s*content="([^"]+)"/.exec(html)?.[1]
  const directives = new Map<string, string[]>()
  for (const part of (content ?? '').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/)
    if (name) directives.set(name, sources)
  }

  it('index.html 真的有一條 CSP(解析得到)', () => {
    expect(content, '找不到 meta Content-Security-Policy').toBeTruthy()
    expect(directives.has('default-src')).toBe(true)
  })

  it('script-src / connect-src / media-src 都列了 app:', () => {
    // script-src:FilesetResolver 用 <script> 載 wasm glue(實測被擋時 UI 說
    // 「攝影機不可用（error）」);connect-src:wasm 與 .task 是 fetch;
    // media-src:錄影預覽 <video src="app://rec/…">。
    // `*` 不涵蓋自訂 scheme,所以三個都必須明列。
    for (const name of ['script-src', 'connect-src', 'media-src']) {
      expect(directives.get(name), `${name} 這條 directive 不存在`).toBeTruthy()
      expect(directives.get(name), `${name} 少了 app: —— 安裝版的這條路徑會被 CSP 擋住`).toContain('app:')
    }
  })

  it('media-src 也保留 blob:(舊的預覽路徑,而且 default-src 接管時它本來是被擋的)', () => {
    // media-src 原本不存在 → 由 default-src 'self' 接管 → 實測連 blob: 都被擋。
    expect(directives.get('media-src')).toContain('blob:')
  })
})

describe('appRecordUrl', () => {
  it('把 basename 接在錄影來源後面', () => {
    expect(appRecordUrl('clip-2026.webm')).toBe('app://rec/clip-2026.webm')
    expect(appRecordUrl('')).toBe('app://rec/')
  })

  it('產出的 URL 認得出是錄影 host(handler 靠它分流)', () => {
    expect(new URL(appRecordUrl('a.mp4')).host).toBe(APP_RECORD_HOST)
  })
})
