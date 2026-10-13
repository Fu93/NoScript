/**
 * appUrl.ts — 「這個 URL 是不是本 app 自己的頁面」的唯一出處。
 *
 * ── 為什麼要抽成一支 ──
 *   這個問題在兩個地方被問到:
 *     1. 導航白名單(`windows.ts` 的 `will-navigate`):不讓視窗被導去別的地方
 *     2. 權限白名單(`permissions.ts`):只讓自己的頁面要求麥克風/螢幕擷取
 *   兩者是同一個判斷,而原本它寫在 windows.ts 裡 —— 那個檔案一 import 就拉進
 *   electron 的視窗模組,所以那條規則**沒有任何單元測試**(只能靠 e2e)。
 *   抽出來之後,`isAppUrl` 是純函式:可以窮舉「# 錨點、? 查詢、尾綴垃圾、
 *   外部來源、dev server」這些邊界,不需要真的開一個 Electron 視窗。
 *
 * ── 規則本身 ──
 *   dev:  只要在 dev server 的 base 底下(它會服務多個路徑與 HMR 資源)
 *   prod: **精確**等於本 app 的 index.html,或它的 `#`/`?` 變體。
 *         為什麼不用 startsWith(indexHtml):`.../index.html.evil` 也會過。
 *         為什麼要允許 `#`:浮層載入的是 `index.html#overlay` ——
 *         沒有這一條,浮層自己會被導航白名單擋掉。
 */
export interface AppUrlContext {
  isDev: boolean
  /** dev server 的 base(`ELECTRON_RENDERER_URL`)。打包版是 undefined。 */
  devBase: string | undefined
  /** 打包版 `index.html` 的 `file://` URL */
  prodIndexUrl: string
}

/**
 * `url` 是否落在 `base` 底下,而且**停在一個路徑邊界上**。
 *
 * 為什麼不是單純的 startsWith:`http://localhost:51730/`(別的埠)
 * 也 startsWith(`http://localhost:5173`) —— 埠號的前綴不是邊界。
 * 尾端的 `/` 先去乾淨:ELECTRON_RENDERER_URL 可能帶或不帶它。
 */
function underBase(url: string, base: string): boolean {
  const root = base.replace(/\/+$/, '')
  if (!url.startsWith(root)) return false
  const next = url.charAt(root.length)
  return next === '' || next === '/' || next === '?' || next === '#'
}

export function isAppUrl(url: string, ctx: AppUrlContext): boolean {
  if (ctx.isDev && ctx.devBase) return underBase(url, ctx.devBase)
  return (
    url === ctx.prodIndexUrl ||
    url.startsWith(`${ctx.prodIndexUrl}#`) ||
    url.startsWith(`${ctx.prodIndexUrl}?`)
  )
}
