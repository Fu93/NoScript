import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, IPC } from '@shared/types'
import type { AppSettings } from '@shared/types'
import { state } from '../state'
import { registerIpc } from '../ipc'
import { mergeLoadedSettings, mergeSettingsPatch, validateSettingsPatch } from '../settings'

/**
 * settingsPatchShape.test.ts — 「子區塊被換成 null」的寫入契約。
 *
 * ## 這裡守的是哪個缺陷(真實可觸發,不是推論)
 *
 * `SettingsSet` 的 handler 只擋了**頂層**不是物件的 patch,然後把整包交給
 * `deepMerge`。而 `deepMerge` 對「base 是物件、patch 是 null/陣列/字串」的處理是
 * **原樣取代** —— 於是 `{ overlay: null }` 會讓 `state.settings.overlay` 變成 null。
 * 下一行(語速吸附)`state.settings.overlay.paceCpm = snapPace(...)` 因此丟
 * TypeError:IPC 以 reject 結束,而 `state.settings` 已經被換成半毀的那一份。
 * 在修法之前,更早的版本沒有那行吸附,壞值還會被 `saveSettingsThrottled`
 * 直接落盤 —— 下一次啟動只剩預設值。
 *
 * ## 為什麼要測 handler 而不是只測 validator
 *
 * validator 寫得再對,只要 handler 在驗證之前就賦值,缺陷照樣存在。這條測試量的是
 * **使用者介面的那條路**:同一個 `settings:set` 頻道、同一個 handler。
 * 它要求三件事同時成立:
 *   1. 壞 patch 不拋(main 不因 renderer 打錯一個字而炸),
 *   2. `state.settings` 的參照與 JSON 都與呼叫前**完全相同**(沒有先套一半才失敗),
 *   3. 壞 patch 之後,好 patch 仍然照常生效(拒絕路徑沒有留下副作用)。
 */
const m = vi.hoisted(() => ({
  sent: [] as Array<{ channel: string; payload: unknown }>,
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  fakeWin: {
    // broadcastSettings 會查 isDestroyed(防「已銷毀視窗」競態,見 state.ts)
    isDestroyed: (): boolean => false,
    webContents: {
      send: (channel: string, payload: unknown): void => {
        m.sent.push({ channel, payload })
      }
    }
  }
}))

vi.mock('electron', () => ({
  globalShortcut: { register: vi.fn(() => true), unregister: vi.fn(), isRegistered: vi.fn(() => false), unregisterAll: vi.fn() },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      m.ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  },
  app: { getPath: vi.fn(() => ''), getVersion: () => '0.2.0-test', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [m.fakeWin] },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  dialog: {},
  screen: { getAllDisplays: () => [] },
  session: { defaultSession: {} },
  shell: {}
}))

vi.mock('../windows', () => ({
  setOverlayVisibilityHook: vi.fn(),
  applyOverlayWindowSettings: vi.fn(),
  setOverlayVisible: vi.fn(),
  ensureOverlayOnScreen: vi.fn()
}))

function callSettingsSet(patch: unknown): unknown {
  const h = m.ipcHandlers.get(IPC.SettingsSet)
  expect(h, 'settings:set handler 必須已註冊').toBeTypeOf('function')
  return h?.({}, patch)
}

describe('SettingsSet:壞掉的子區塊必須在賦值之前被拒絕', () => {
  beforeEach(() => {
    m.sent.length = 0
    m.ipcHandlers.clear()
    state.settings = structuredClone(DEFAULT_SETTINGS)
    registerIpc()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /**
   * 每一種形狀都走同一個斷言:拒絕、不拋、狀態一個位元組都沒變。
   *
   * `overlay: null` 是回報的那一個;其餘是同一個洞的其他入口 —— 它們在修正前
   * 也會把整個子區塊換成 null/陣列/字串,只是炸點不同(有的在吸附那一行,
   * 有的在下一次讀取才炸)。
   */
  const malformed: Array<[string, unknown]> = [
    ['overlay 被換成 null', { overlay: null }],
    ['overlay 被換成陣列', { overlay: [] }],
    ['overlay 被換成字串', { overlay: 'compact' }],
    ['stt.cloud 被換成 null', { stt: { cloud: null } }],
    ['personal.profile 被換成字串', { personal: { profile: 'oops' } }],
    ['overlay.gazeAnchor 被換成字串', { overlay: { gazeAnchor: 'x' } }],
    ['overlay.paceCpm 被換成非數字', { overlay: { paceCpm: '很快' } }],
    ['overlay.x 被換成非數字', { overlay: { x: '左邊' } }],
    ['personal.profile 裡有非數字樣本', { personal: { profile: { rateSamples: [{ chars: '多', secs: 5 }] } } }],
    ['personal.profile 缺少必要數值', { personal: { profile: { ipdMm: 63 } } }],
    ['overlay.gazeAnchor 缺少座標', { overlay: { gazeAnchor: { cameraLabel: 'cam' } } }],
  ]

  for (const [label, patch] of malformed) {
    it(`${label}:不拋、不改狀態、不廣播`, () => {
      const before = state.settings
      const beforeJson = JSON.stringify(before)
      m.sent.length = 0

      // 修正前:這裡會拋 TypeError(Cannot set properties of null),或把子區塊
      // 換成陣列/字串。兩者都是「呼叫端打錯一個字 = 使用者的設定毀了」。
      expect(() => callSettingsSet(patch), `${label} 不該讓 handler 拋出`).not.toThrow()

      expect(state.settings, '被拒絕的 patch 不能替換掉 state.settings 的參照').toBe(before)
      expect(JSON.stringify(state.settings), '被拒絕的 patch 不能改動任何一個位元組').toBe(beforeJson)
      expect(m.sent, '沒有任何變更就不該 broadcast(renderer 會以為寫成功了)').toHaveLength(0)
    })
  }

  // ── prototype pollution(2026-11-08 行為變更:sanitize 剝除惡意鍵後放行剩餘部分)──
  // 舊行為:整包退回(狀態參照不變)。新行為:sanitizeSettingsPatch 剝除 __proto__
  // 等不在 model 裡的鍵,剩餘合法鍵照常走 mergeSettingsPatch — 對 __proto__ 專攻
  // 而言剝掉之後是空 patch,所以內容不變、但參照會換(deepMerge 的 spread)。
  it('原型污染鍵被 sanitize 剝除:fontSize 不會被改到 99', () => {
    const before = JSON.stringify(state.settings)
    expect(() => callSettingsSet(JSON.parse('{"overlay":{"__proto__":{"fontSize":99}}}'))).not.toThrow()
    // 惡意值沒有進來
    expect(state.settings.overlay.fontSize).not.toBe(99)
    // 內容實質不變(剝掉後是空 patch)
    expect(JSON.stringify(state.settings)).toBe(before)
  })

  it('頂層原型鍵被 sanitize 剝除:overlay 不會被換成 null', () => {
    expect(() => callSettingsSet(JSON.parse('{"__proto__":{"overlay":null}}'))).not.toThrow()
    expect(state.settings.overlay).not.toBeNull()
  })

  it('拒絕之後仍然可用:下一個合法的 patch 照常套用並廣播', () => {
    callSettingsSet({ overlay: null })
    expect(state.settings.overlay).not.toBeNull()

    const returned = callSettingsSet({ stt: { language: 'ja' } }) as AppSettings
    expect(returned.stt.language).toBe('ja')
    expect(state.settings.stt.language).toBe('ja')
    expect(m.sent.at(-1)?.channel).toBe(IPC.OverlaySettingsChanged)
  })

  /**
   * 合法語意不能被「一律不准 null」誤傷:`profile` 與 `gazeAnchor` 的型別本來
   * 就允許 null(重設校準、清除凝視錨點走的就是這條路)。
   */
  it('合法欄位仍可設成 null(profile / gazeAnchor)', () => {
    const withProfile = callSettingsSet({
      personal: {
        profile: {
          calibratedAt: 1,
          ipdMm: 63,
          viewingDistanceCm: 60,
          hfovDeg: 65,
          charsPerMin: 240,
          sampleSeconds: 10,
          sampleChars: 40,
          derivedFontSize: 30,
          derivedSpeed: 9
        }
      },
      overlay: { gazeAnchor: { x: 10, y: 20, displayId: 1, cameraLabel: 'cam' } }
    }) as AppSettings
    expect(withProfile.personal.profile?.charsPerMin).toBe(240)
    expect(withProfile.overlay.gazeAnchor).not.toBeNull()

    const cleared = callSettingsSet({
      personal: { profile: null },
      overlay: { gazeAnchor: null }
    }) as AppSettings
    expect(cleared.personal.profile).toBeNull()
    expect(cleared.overlay.gazeAnchor).toBeNull()
  })
})

describe('validateSettingsPatch:載入與寫入共用同一個形狀判斷', () => {
  it('合法的部分 patch 回 null(沒有理由)', () => {
    expect(validateSettingsPatch({ overlay: { paceCpm: 240 } })).toBeNull()
    expect(validateSettingsPatch({ personal: { profile: null } })).toBeNull()
    expect(validateSettingsPatch({ stt: { cloud: { model: 'm' } } })).toBeNull()
    expect(validateSettingsPatch({})).toBeNull()
  })

  it('非物件的子區塊回一句說得出「哪裡」的理由', () => {
    expect(validateSettingsPatch({ overlay: null })).toContain('overlay')
    expect(validateSettingsPatch({ stt: { cloud: null } })).toContain('cloud')
    expect(validateSettingsPatch({ personal: { profile: [] } })).toContain('profile')
  })

  it('拒絕循環參照，但允許可序列化的共用物件', () => {
    const shared = { note: '可寫入 JSON' }
    expect(validateSettingsPatch({ first: shared, second: shared })).toBeNull()
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(validateSettingsPatch({ extra: circular })).toContain('循環參照')
  })

  /**
   * 載入走同一條判斷:壞掉的子區塊要變成「預設值 + 可讀的回退說明」,而不是
   * 一個 `state.settings.overlay = null` 的啟動狀態(TypeError 在別的模組才炸,
   * 而且訊息完全指不到設定檔)。
   */
  it('載入時遇到壞子區塊:拋出可讀的理由(呼叫端回退預設值)', () => {
    expect(() => mergeLoadedSettings('{"overlay":null}')).toThrow(/overlay/)
  })
})

/**
 * 合併的唯一入口。IPC 與載入都不再各自「先合併、後檢查」——寫入端的順序被鎖在
 * 這個函式裡,所以下面三件事是同一個契約,而不是三個碰巧一起做的步驟。
 */
describe('mergeSettingsPatch:驗證、合併、吸附的唯一步驟', () => {
  it('壞 patch:回傳失敗理由,base 一個字都沒變(沒有被就地修改)', () => {
    const base = structuredClone(DEFAULT_SETTINGS)
    const beforeJson = JSON.stringify(base)
    const r = mergeSettingsPatch(base, { overlay: null })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('overlay')
    expect(JSON.stringify(base), 'base 不能被就地修改').toBe(beforeJson)
  })

  it('好 patch:回傳新物件、語速在合併時就吸附(470 → 480)', () => {
    const base = structuredClone(DEFAULT_SETTINGS)
    const r = mergeSettingsPatch(base, { overlay: { paceCpm: 470, fontSize: 24 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.settings).not.toBe(base)
    expect(r.settings.overlay.paceCpm, '非格點值不能活過寫入端').toBe(480)
    expect(r.settings.overlay.fontSize).toBe(24)
    expect(base.overlay.paceCpm, '合併不能修改 base').toBe(DEFAULT_SETTINGS.overlay.paceCpm)
  })
})
