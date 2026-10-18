import { describe, expect, it } from 'vitest'
import { isAppUrl, type AppUrlContext } from '../appUrl'

/**
 * appUrl.test.ts — 「這個 URL 是不是本 app 自己的頁面」的規則。
 *
 * 這條規則同時守著兩件事:不讓視窗被導去別的地方(`will-navigate`),
 * 以及只讓自己的頁面要求麥克風/螢幕擷取(`permissions.ts`)。也就是說它錯在
 * 「太寬」的方向 = 別人的頁面可以要求媒體權限;錯在「太窄」的方向 = 浮層
 * 載入 `index.html#overlay` 時會被自己的白名單擋掉。兩個方向都在這裡釘住。
 */
const PROD: AppUrlContext = {
  isDev: false,
  devBase: undefined,
  prodIndexUrl: 'file:///C:/app/out/renderer/index.html'
}

const DEV: AppUrlContext = {
  isDev: true,
  devBase: 'http://localhost:5173',
  prodIndexUrl: 'file:///C:/app/out/renderer/index.html'
}

describe('isAppUrl — 打包版(file://)', () => {
  it('本 app 的 index.html 本體', () => {
    expect(isAppUrl('file:///C:/app/out/renderer/index.html', PROD)).toBe(true)
  })

  it('錨點變體是允許的 —— 浮層載入的是 index.html#overlay', () => {
    // 少了這一條,浮層會被導航白名單擋掉(實測過:這是 dev 與 prod 都走的路)。
    expect(isAppUrl('file:///C:/app/out/renderer/index.html#overlay', PROD)).toBe(true)
  })

  it('查詢字串變體是允許的', () => {
    expect(isAppUrl('file:///C:/app/out/renderer/index.html?x=1', PROD)).toBe(true)
  })

  it('尾綴垃圾不允許(index.html.evil 不是我們的頁面)', () => {
    // 這是 startsWith(index.html) 會漏掉的方向。
    expect(isAppUrl('file:///C:/app/out/renderer/index.html.evil', PROD)).toBe(false)
  })

  it('任意的本機 HTML 不允許(帶著 preload API 的視窗不能載入它)', () => {
    expect(isAppUrl('file:///C:/Users/someone/Downloads/evil.html', PROD)).toBe(false)
  })

  it('目錄與外部來源不允許', () => {
    expect(isAppUrl('file:///C:/app/out/renderer/', PROD)).toBe(false)
    expect(isAppUrl('https://evil.example/', PROD)).toBe(false)
    expect(isAppUrl('about:blank', PROD)).toBe(false)
    expect(isAppUrl('', PROD)).toBe(false)
  })
})

describe('isAppUrl — 開發版(dev server)', () => {
  it('dev server 底下的路徑(含 HMR 資源)是允許的', () => {
    expect(isAppUrl('http://localhost:5173', DEV)).toBe(true)
    expect(isAppUrl('http://localhost:5173/', DEV)).toBe(true)
    expect(isAppUrl('http://localhost:5173/#/overlay', DEV)).toBe(true)
    expect(isAppUrl('http://localhost:5173/@vite/client', DEV)).toBe(true)
  })

  it('同前綴的其他埠**不**允許(埠號的前綴不是邊界)', () => {
    expect(isAppUrl('http://localhost:51730/', DEV)).toBe(false)
  })

  it('別的來源不允許', () => {
    expect(isAppUrl('http://localhost:5174/', DEV)).toBe(false)
    expect(isAppUrl('https://evil.example/localhost:5173', DEV)).toBe(false)
  })

  it('dev 環境下打包版的 file:// 頁面也不算自己的(白名單只有一條路)', () => {
    // 刻意的:開發版跑的是 dev server,file:// 只有在打包版才會出現。
    // 兩條路同時開著等於白名單有兩個入口,而其中一個永遠沒被測到。
    expect(isAppUrl('file:///C:/app/out/renderer/index.html', DEV)).toBe(false)
  })
})
