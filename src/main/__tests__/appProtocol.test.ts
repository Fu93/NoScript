/**
 * appProtocol.test.ts — app:// handler 的**安全邊界**。
 *
 * 為什麼這些斷言先前不存在:handler 的每一道判斷都在一個閉包裡,而那個閉包
 * 只有 Electron ready 之後才會被呼叫;更糟的是,匯入這個模組本身會碰到模組層的
 * `__dirname`(單元測試環境沒有),所以連「載入它」都做不到。也就是說
 * 「app://bundle/mediapipe/ 之外一律 404」這句寫在檔頭的話,在此之前
 * **沒有任何東西驗過一次**。
 *
 * 這條路徑只在打包版會被走到(file:// 頁面),所以這裡是唯一能便宜地驗它的地方。
 *
 * 驅動方式:handler 的簽名是 (request, rendererDir),只需要 request.url ——
 * 所以測試自己組 Request 形狀的物件,並用假的 net.fetch 觀察它實際去讀哪個檔案。
 * 不啟動 Electron、不碰磁碟。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * 可換的 net.fetch 實作與呼叫紀錄。
 *
 * 用 vi.hoisted 是必要的:vi.mock 的 factory 會被提升到 import 之前執行,
 * 普通模組層變數那時還是 undefined(實際踩過:fetchImpl is not a function)。
 */
const h = vi.hoisted(() => ({
  calls: [] as string[],
  impl: (() => Promise.resolve({ ok: true, body: null, status: 200 })) as (
    url: string
  ) => Promise<{ ok: boolean; body: unknown; status: number }>
}))

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'temp' ? '/tp-temp' : '/tp-videos') },
  net: {
    fetch: (url: string) => {
      h.calls.push(url)
      return h.impl(url)
    }
  },
  protocol: { handle: () => undefined, registerSchemesAsPrivileged: () => undefined }
}))

import { handleAppRequest } from '../appProtocol'
import { APP_ASSET_MEDIAPIPE_BASE, APP_ASSET_ORIGIN, APP_RECORD_ORIGIN, appRecordUrl } from '@shared/appOrigin'

const RENDERER_DIR = '/R'
/** handler 只讀 request.url,所以不必造一個真的 Request。 */
const req = (url: string): Request => ({ url }) as Request
/** 呼叫 handler 並回傳 [狀態碼, Content-Type, ACAO]。 */
const call = async (url: string): Promise<{ status: number; type: string | null; acao: string | null }> => {
  const res = await handleAppRequest(req(url), RENDERER_DIR)
  return { status: res.status, type: res.headers.get('Content-Type'), acao: res.headers.get('Access-Control-Allow-Origin') }
}
/** 把 handler 實際讀的路徑換算成可比較的形狀(Windows 的反斜線 → 斜線)。 */
const normalize = (s: string): string => decodeURIComponent(s).replace(/\\/g, '/')

beforeEach(() => {
  h.calls.length = 0
  h.impl = () => Promise.resolve({ ok: true, body: null, status: 200 })
})

describe('mediapipe 資源:servable 前綴底下的才服務', () => {
  it('wasm 請求 → 200、正確的 Content-Type 與 ACAO(file:// 跨源讀得到)', async () => {
    const r = await call(`${APP_ASSET_MEDIAPIPE_BASE}/wasm/vision_wasm_internal.wasm`)
    expect(r.status).toBe(200)
    // net.fetch(file://) 推不出 .wasm 的公認 MIME,所以覆寫是必要的,不是裝飾。
    expect(r.type).toBe('application/wasm')
    // 沒有這一行,file://(null origin)的 fetch 讀不到回應內容 —— 而那是整個
    // scheme 存在的理由。
    expect(r.acao).toBe('*')
    expect(h.calls).toHaveLength(1)
    expect(normalize(h.calls[0])).toBe(normalize(pathToFileURL(join(RENDERER_DIR, 'mediapipe', 'wasm', 'vision_wasm_internal.wasm')).toString()))
  })

  it('.task 模型 → 200 且是 application/octet-stream(沒有公認 MIME 的一種)', async () => {
    const r = await call(`${APP_ASSET_MEDIAPIPE_BASE}/models/face_landmarker.task`)
    expect(r.status).toBe(200)
    expect(r.type).toBe('application/octet-stream')
  })

  it('前綴之外一律 404,而且**根本不去讀檔**', async () => {
    // 「不讀檔」與「讀了才說沒有」是兩種不同的保證:前者才是「這不是通用
    // 檔案伺服器」。assert net.fetch 沒被呼叫,就是驗前者。
    const r = await call(`${APP_ASSET_ORIGIN}/index.html`)
    expect(r.status).toBe(404)
    expect(h.calls).toHaveLength(0)
  })

  it('編碼過的 .. 逃逸不出去(前綴相符,但組合後落在資料夾外)', async () => {
    // rel 通過 startsWith('mediapipe/'),所以這一條釘的是第二道
    // abs.startsWith(base) 的檢查 —— 少了它,任何檔案都讀得到。
    const r = await call(`${APP_ASSET_ORIGIN}/mediapipe/..%2F..%2Fsecrets.txt`)
    expect(r.status).toBe(404)
    expect(h.calls).toHaveLength(0)
  })

  it('別的 host 不服務 404', async () => {
    const r = await call('app://other/mediapipe/wasm/x.wasm')
    expect(r.status).toBe(404)
    expect(h.calls).toHaveLength(0)
  })

  it('讀檔失敗(檔案不存在)→ 404,不是把例外丟出去', async () => {
    h.impl = () => Promise.reject(new Error('ENOENT: no such file'))
    const r = await call(`${APP_ASSET_MEDIAPIPE_BASE}/wasm/missing.wasm`)
    expect(r.status).toBe(404)
  })
})

describe('錄影預覽:只認 basename + .webm/.mp4', () => {
  it('.webm → 200 video/webm;.mp4 → 200 video/mp4', async () => {
    expect(await call(appRecordUrl('clip.webm'))).toMatchObject({ status: 200, type: 'video/webm' })
    expect(await call(appRecordUrl('clip.mp4'))).toMatchObject({ status: 200, type: 'video/mp4' })
  })

  it('副檔名不在白名單 → 404(不是「什麼檔都給」)', async () => {
    const r = await call(appRecordUrl('payload.exe'))
    expect(r.status).toBe(404)
    expect(h.calls).toHaveLength(0)
  })

  it('路徑形狀被拒:只認 basename', async () => {
    // 未編碼的巢狀路徑
    expect((await call(`${APP_RECORD_ORIGIN}/a/b.webm`)).status).toBe(404)
    // 編碼過的斜線(解碼後才出現分隔符)
    expect((await call(`${APP_RECORD_ORIGIN}/..%2F..%2Fsecret.webm`)).status).toBe(404)
    // 反斜線(Windows 的分隔符)
    expect((await call(`${APP_RECORD_ORIGIN}/..%5C..%5Csecret.webm`)).status).toBe(404)
  })

  it('兩個根目錄都會試:暫存沒有、影片輸出有 → 200', async () => {
    // 兩次呼叫的順序就是 recordingRoots() 的順序。只試第一個根的話,
    // 「另存到預設資料夾」的錄影永遠預覽不到。
    h.impl = (url) => Promise.resolve({ ok: /tp-videos/.test(decodeURIComponent(url)), body: null, status: 200 })
    const r = await call(appRecordUrl('saved.webm'))
    expect(r.status).toBe(200)
    expect(h.calls).toHaveLength(2)
    expect(normalize(h.calls[0])).toContain('/tp-temp/')
    expect(normalize(h.calls[1])).toContain('/tp-videos/')
  })

  it('三個根目錄(暫存、新影片資料夾、改名前的舊影片資料夾)都沒有 → 404', async () => {
    h.impl = () => Promise.resolve({ ok: false, body: null, status: 404 })
    const r = await call(appRecordUrl('gone.webm'))
    expect(r.status).toBe(404)
    expect(h.calls).toHaveLength(3)
    expect(decodeURIComponent(h.calls[2])).toContain('AI 提詞機')
  })
})
