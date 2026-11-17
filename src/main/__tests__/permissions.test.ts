import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * permissions.test.ts — 權限白名單(P2-10)。
 *
 * 為什麼這組測試重要:Electron **沒有**自訂 handler 時的預設是**核准所有權限請求**。
 * 也就是說「我們沒有寫 handler」與「我們寫了 handler 而且它全部拒絕」在行為上
 * 一模一樣,只有在「有人要求一個不該給的權限」時才分得出來 —— 而那正是這裡
 * 要窮舉的方向:每一種不該給的權限都必須被拒,而且拒絕要有痕跡。
 *
 * vi.hoisted 是必要的:vi.mock 的 factory 會被提升到 import 之前執行,
 * 直接引用下面的 const 會踩到 TDZ(同 appProtocol.test.ts 的說明)。
 */
const h = vi.hoisted(() => ({
  request: vi.fn(),
  check: vi.fn(),
  log: vi.fn()
}))

vi.mock('electron', () => ({
  session: {
    defaultSession: {
      setPermissionRequestHandler: h.request,
      setPermissionCheckHandler: h.check
    }
  }
}))
// 拒絕要落進主日誌 —— 不 mock 的話它會真的去碰 app.getPath('userData')。
vi.mock('../logging', () => ({ logMain: h.log }))

import {
  ALLOWED_PERMISSIONS,
  __resetPermissionDenialLog,
  decidePermission,
  installPermissionHandlers
} from '../permissions'

/** 測試用的「自己的頁面」判斷:不用真的 electron,規則由 appUrl.test.ts 守。 */
const isAppUrl = (url: string): boolean => url.startsWith('file:///C:/app/out/renderer/index.html')
const appPage = 'file:///C:/app/out/renderer/index.html#overlay'
const foreignPage = 'https://evil.example/'

describe('decidePermission —— 白名單是唯一的入口', () => {
  it('產品真的用到的兩項,來自自己的頁面時准(media / 剪貼簿寫入)', () => {
    // `display-capture` 服務的是已移除的雙軌轉錄(getDisplayMedia),
    // 而白名單存在的全部意義就是「只留真的會有請求進來的那幾項」。
    //
    // clipboard-sanitized-write 是 2026-10-17 補上的:Chromium 把
    // `navigator.clipboard.writeText` 掛在它底下,而名單只有 media 時,
    // 設定頁的「複製診斷報告」、崩潰畫面的「複製錯誤詳細資料」與「回報問題」
    // 的寫入全部被自己的 handler 拒掉(實測 NotAllowedError + main.log 的拒絕行)。
    // 這一條測的就是「寫入要在名單上」。
    for (const p of ['media', 'clipboard-sanitized-write']) {
      expect(decidePermission({ permission: p, pageUrl: appPage, isAppUrl }).grant, p).toBe(true)
    }
  })

  /**
   * 寫入可以、讀取永遠不行 —— 這兩個不是同一件事的兩面。
   *
   * 讀取討論的是「這個 App 能不能偷看使用者的剪貼簿」(密碼、驗証碼、別人的訊息),
   * 而產品沒有任何地方需要讀;寫入只發生在使用者按下寫著「複製」的那顆鈕。
   * 把兩者綁在一起是最容易犯的錯:以後有人要修複製功能時,很可能順手把 read
   * 也加進白名單,而那種擴權在功能上完全看不出來。
   */
  it('寫入與讀取不對稱:clipboard-read 仍然被拒', () => {
    expect(decidePermission({ permission: 'clipboard-sanitized-write', pageUrl: appPage, isAppUrl }).grant).toBe(true)
    expect(decidePermission({ permission: 'clipboard-read', pageUrl: appPage, isAppUrl }).grant).toBe(false)
  })

  it('已經沒有呼叫端的 display-capture 被拒(螢幕擷取走 main 的 desktopCapturer)', () => {
    const d = decidePermission({ permission: 'display-capture', pageUrl: appPage, isAppUrl })
    expect(d.grant).toBe(false)
    expect(d.reason).toContain('display-capture')
  })

  it('不該給的權限一律拒絕 —— 即使請求來自我們自己的頁面', () => {
    // 這一條就是「關掉 Electron 的預設全准」的全部意義:清單外的答案永遠是 no。
    for (const p of [
      'notifications',
      'geolocation',
      'fullscreen',
      'openExternal',
      'pointerLock',
      'midi',
      'midiSysex',
      'idle-detection',
      'unknown',
      'clipboard-read',
      'window-management',
      'hid',
      'serial',
      'usb'
    ]) {
      const d = decidePermission({ permission: p, pageUrl: appPage, isAppUrl })
      expect(d.grant, `${p} 不該被核准`).toBe(false)
      // 理由要說出是「哪一項」—— 否則日誌只有一句「被拒絕」,
      // 而白名單漏了一項時分不出是哪一項。
      expect(d.reason).toContain(p)
    }
  })

  it('媒體權限來自別人的頁面時拒絕(這是白名單的第二半)', () => {
    const d = decidePermission({ permission: 'media', pageUrl: foreignPage, isAppUrl })
    expect(d.grant).toBe(false)
    expect(d.reason).toContain(foreignPage)
  })

  it('不知道來源時拒絕,不是預設放行', () => {
    // webContents 已死或不存在時 pageUrl 是空字串。空字串比對任何前綴都會是
    // false,所以這裡的拒絕其實是「來源檢查」順手做到的 —— 但那一層依賴
    // 不太明顯,所以明寫成一條理由。
    const d = decidePermission({ permission: 'media', pageUrl: '', isAppUrl })
    expect(d.grant).toBe(false)
    expect(d.reason).toContain('不知道')
  })

  it('白名單本身要小:多一項就是多一條要維護與測試的路', () => {
    // 目前是三項(第十四輪加入 persistent-storage:bootstrap 的 storage.persist() 申請)。多加一項就必須在這裡改數字 —— 這個變更是刻意的摩擦,
    // 因為白名單的整個意義就是「每一項都有人看著」。
    // 注意 `clipboard-read` **不**在裡面,那不是遺漏(見上一條測試)。
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual(['clipboard-sanitized-write', 'media', 'persistent-storage'])
  })
})

describe('persistent-storage(第十四輪)', () => {
  it('本 app 頁面的持久儲存申請放行；外部頁面照樣拒絕', () => {
    const isAppUrl = (u: string): boolean => u.startsWith('app://')
    expect(decidePermission({ permission: 'persistent-storage', pageUrl: 'app://index.html', isAppUrl }).grant).toBe(true)
    expect(decidePermission({ permission: 'persistent-storage', pageUrl: 'https://evil.example/', isAppUrl }).grant).toBe(false)
  })
})

describe('installPermissionHandlers —— 兩個 handler 都要裝', () => {
  // 這一組驗的是「通用的 handler 決策」(Windows / Linux 路徑:決策後直接 callback)。
  // macOS 在 media 通過後會改走系統 TCC 詢問(permissions.ts 的 darwin 分支,需要 electron 的
  // systemPreferences),那條路徑不在這裡 mock;所以把平台固定成 win32,讓測試在任何 OS 上
  // 都測同一條路徑,而不是在 macOS runner 上莫名走進 TCC 分支。
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
  })
  beforeEach(() => {
    h.request.mockReset()
    h.check.mockReset()
    h.log.mockReset()
    __resetPermissionDenialLog()
    installPermissionHandlers(isAppUrl)
  })

  const requestHandler = (): ((wc: unknown, permission: string, cb: (ok: boolean) => void) => void) =>
    h.request.mock.calls[0][0] as never
  const checkHandler = (): ((wc: unknown, permission: string) => boolean) => h.check.mock.calls[0][0] as never
  const wcWith = (url: string): unknown => ({ isDestroyed: () => false, getURL: () => url })

  it('請求 handler 對白名單內/外的答案不同', () => {
    const cb = vi.fn()
    requestHandler()(wcWith(appPage), 'media', cb)
    expect(cb).toHaveBeenLastCalledWith(true)
    requestHandler()(wcWith(appPage), 'clipboard-sanitized-write', cb)
    expect(cb, '剪貼簿寫入必須走過同一個判斷').toHaveBeenLastCalledWith(true)
    requestHandler()(wcWith(appPage), 'geolocation', cb)
    expect(cb).toHaveBeenLastCalledWith(false)
  })

  it('檢查 handler 也裝了(只裝請求那一半時,navigator.permissions.query 仍是預設的「有」)', () => {
    // 這是這一條存在的原因:兩個 handler 管的是不同的問題,
    // 而漏掉後者在功能上完全看不出來。
    expect(h.check).toHaveBeenCalledTimes(1)
    expect(checkHandler()(wcWith(appPage), 'media')).toBe(true)
    expect(checkHandler()(wcWith(appPage), 'notifications')).toBe(false)
  })

  it('視窗已死時拒絕,不是丟例外(權限檢查會在任何頁面上被呼叫)', () => {
    const dead = { isDestroyed: () => true, getURL: () => appPage }
    expect(() => checkHandler()(dead, 'media')).not.toThrow()
    expect(checkHandler()(dead, 'media')).toBe(false)
    const cb = vi.fn()
    requestHandler()(null, 'media', cb)
    expect(cb).toHaveBeenCalledWith(false)
  })

  it('拒絕會留下痕跡 —— 而且同一個權限只記一次', () => {
    // 去重的理由:被拒絕的權限是靜態事實,而校準/練習會反覆要麥克風。
    // 不去重時,「白名單漏了 media」會寫出幾百行相同的拒絕,把線索沖掉。
    const cb = vi.fn()
    requestHandler()(wcWith(appPage), 'geolocation', cb)
    requestHandler()(wcWith(appPage), 'geolocation', cb)
    requestHandler()(wcWith(appPage), 'geolocation', cb)
    expect(h.log).toHaveBeenCalledTimes(1)
    expect(String(h.log.mock.calls[0][1])).toContain('geolocation')
  })

  it('核准**不**寫日誌(每次麥克風啟動都寫一行會把日誌洗掉)', () => {
    const cb = vi.fn()
    requestHandler()(wcWith(appPage), 'media', cb)
    checkHandler()(wcWith(appPage), 'media')
    expect(h.log).not.toHaveBeenCalled()
  })

  it('不同權限各自記一次(去重是逐權限,不是整體只記一筆)', () => {
    const cb = vi.fn()
    requestHandler()(wcWith(appPage), 'geolocation', cb)
    requestHandler()(wcWith(appPage), 'notifications', cb)
    expect(h.log).toHaveBeenCalledTimes(2)
  })
})
