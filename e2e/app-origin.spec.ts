/**
 * app-origin.spec.ts — 打包版的 `app://` 資源路徑:main 服務得到、CSP 擋不住。
 *
 * ── 為什麼需要這一支(它抓到了一個真的在使用者身上發生的缺陷)──
 *   mediapipe 的 wasm 與模型在打包版是從 `app://bundle/mediapipe/` 取的,
 *   而頁面以 file:// 載入。這一條路徑在 e2e 之前**完全沒有覆蓋**,原因很具體:
 *   - 單元測試用假的 net.fetch,驗得到 main 的過濾邏輯,驗不到「頁面打不打得通」;
 *   - 稽核與多數 e2e 對頁面做 DOM 操作,不會去碰這個 scheme;
 *   - calibration-escape.spec.ts 的相機段在模型載不起來時**跳過**(它刻意留的
 *     餘裕),而不是紅 —— 於是「模型一直載不起來」長得跟「這台機器沒有 GPU」一樣。
 *
 *   實測到的真相是 CSP:index.html 的 script-src / connect-src 都沒有列 `app:`,
 *   而 `*` 只涵蓋網路 scheme(http/https/ws/wss)。症狀分兩層:
 *     1. FilesetResolver 用 <script> 載 wasm glue → 被 script-src 擋 →
 *        UI 說「攝影機不可用（error）」,把政策問題講成硬體問題;
 *     2. wasm 二進位與 .task 模型是 fetch → 被 connect-src 擋 →
 *        renderer 拿到 `TypeError: Failed to fetch`,而 main 那一邊記到 200、
 *        main.log 一行錯都沒有。
 *   dev 看不到:那裡是 http,全部被 `*` 與同源涵蓋。
 *
 * ── 為什麼這支是 blocking ──
 *   它量的是**建置產物**(file://,與安裝版同一個分支)、不依賴 GPU、不依賴網路,
 *   而且失敗的形狀是「使用者的個人化校準壞掉」—— 這正是必須擋 merge 的一類。
 *   刻意不要求 FaceLandmarker 真的建起來(delegate:'GPU' 在部分環境會退回 CPU
 *   或失敗,那是環境屬性),只要求**政策層**放行 —— 政策是決定性的。
 *
 * 執行需先 `npm run build`;AI_TP_E2E 由 playwright.config 注入(userData 隔離)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

const ASSET_ORIGIN = 'app://bundle'
const MEDIAPIPE_BASE = `${ASSET_ORIGIN}/mediapipe`
const WASM_GLUE = `${MEDIAPIPE_BASE}/wasm/vision_wasm_internal.js`

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], timeout: 60_000 })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

test('建置版 renderer(file://)取得到 app:// 資源、前綴外 404,且沒有 CSP 擋住', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launch()
  try {
    // 前提斷言:這一支只在 file://(打包分支)下有意義。若這裡是 http,
    // 底下的斷言會全部變成「dev 也過」的假證據 —— 而那正是這個缺陷躲了
    // 這麼久的原因。先把它釘住。
    const protocol = await page.evaluate(() => location.protocol)
    expect(protocol, 'e2e 必須載入建置產物(file://),否則量到的不是安裝版的行為').toBe('file:')

    const result = await page.evaluate(
      async ({ origin, base, glue }) => {
        const violations: string[] = []
        document.addEventListener('securitypolicyviolation', (e) => {
          violations.push(`${e.violatedDirective} ← ${e.blockedURI}`)
        })

        // ── connect-src:wasm 二進位與模型是 fetch 來的 ──
        let wasm: { ok: boolean; status: number; type: string | null } | { threw: string } = { threw: 'unset' }
        try {
          const r = await fetch(glue)
          wasm = { ok: r.ok, status: r.status, type: r.headers.get('content-type') }
        } catch (e) {
          wasm = { threw: String(e) }
        }
        let model: { ok: boolean; bytes: number } | { threw: string } = { threw: 'unset' }
        try {
          const r = await fetch(`${base}/models/face_landmarker.task`)
          model = { ok: r.ok, bytes: (await r.arrayBuffer()).byteLength }
        } catch (e) {
          model = { threw: String(e) }
        }

        // ── script-src:FilesetResolver 是用 <script> 載 glue 的,不是 fetch ──
        // 這一個是「攝影機不可用（error）」的真正來源。
        const scriptLoaded = await new Promise<boolean>((resolve) => {
          const s = document.createElement('script')
          s.src = glue
          s.onload = () => resolve(true)
          s.onerror = () => resolve(false)
          document.head.appendChild(s)
        })

        // ── media-src:錄影預覽 <video src="app://rec/…">,以及舊路徑的 blob: ──
        // 這裡不斷言「播得出來」(檔案不存在、也不該存在),只斷言**政策放行**:
        // 被擋的話會發 securitypolicyviolation,而不是一個普通的 error 事件。
        const mediaProbe = async (src: string): Promise<void> => {
          const v = document.createElement('video')
          v.src = src
          document.body.appendChild(v)
          v.load()
          await new Promise((r) => setTimeout(r, 400))
          v.remove()
        }
        await mediaProbe('app://rec/probe.webm')
        const blobUrl = URL.createObjectURL(new Blob([], { type: 'video/webm' }))
        await mediaProbe(blobUrl)
        URL.revokeObjectURL(blobUrl)

        // ── 前綴之外:建置產物裡真的有 index.html,所以 404 證明的是規則生效 ──
        let outside = -1
        try {
          outside = (await fetch(`${origin}/index.html`)).status
        } catch {
          outside = -1
        }

        return { wasm, model, scriptLoaded, outside, violations }
      },
      { origin: ASSET_ORIGIN, base: MEDIAPIPE_BASE, glue: WASM_GLUE }
    )

    expect(result.wasm, 'wasm glue 必須 fetch 得到(connect-src 有沒有 app:)').toMatchObject({ ok: true, status: 200 })
    expect((result.wasm as { type: string }).type).toBe('text/javascript')
    expect(result.model, '.task 模型必須 fetch 得到').toMatchObject({ ok: true })
    expect((result.model as { bytes: number }).bytes).toBeGreaterThan(100_000)
    expect(result.scriptLoaded, 'wasm glue 必須能用 <script> 載入(script-src 有沒有 app:)').toBe(true)
    expect(result.outside, 'app://bundle/mediapipe 之外必須 404(不是通用檔案伺服器)').toBe(404)
    // 最後才斷言「一個違規都沒有」:前三條是症狀,這一條是根因。
    expect(result.violations, 'CSP 擋住了 app://(見 src/renderer/index.html 的三個 app:)').toEqual([])
  } finally {
    await app.close().catch(() => undefined)
  }
})
