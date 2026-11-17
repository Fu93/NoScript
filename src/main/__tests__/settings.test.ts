import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, HOTKEY_REV, type AppSettings } from '@shared/types'
import {
  consumeSettingsLoadFallback,
  consumeStartupNotice,
  HOTKEY_MIGRATION_NOTICE,
  createSettingsThrottle,
  SETTINGS_RETRY_DELAYS_MS,
  deepMerge,
  flushSettingsSave,
  loadSettings,
  loadSettingsFrom,
  mergeLoadedSettings,
  mergeSettingsPatch,
  saveSettings,
  saveSettingsThrottled,
  writeSettingsFileAtomic
} from '../settings'

// 第十輪的測試要走真的 saveSettings/loadSettings —— 它們經 electron 的
// app.getPath('userData') 定位。vi.hoisted:factory 會被提升到 const 之前,
// 共用的目錄必須在提升階段就存在(closePromptRace.test 是同一個解法)。
const e = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => e.dir },
  dialog: {}
}))

/**
 * 這一組測試的存在理由:載入設定時曾經有一個 stripVolatileOverlay(),
 * 會把 `compact` / `lensMode` 從落盤內容裡刪掉(理由是「那只是上次關閉前的
 * 暫態 UI 狀態」)。實際後果是使用者每天都要重按一次「收合成精簡列」。
 *
 * 形態是使用者刻意選的顯示方式。測試在這裡把「它必須存活」變成契約,
 * 避免下一個人又覺得那兩個旗標「髒髒的」而「清理」掉。
 */
describe('mergeLoadedSettings', () => {
  it('compact / lensMode 必須跨啟動保留', () => {
    const saved = JSON.stringify({ overlay: { compact: true, lensMode: false } })
    const loaded = mergeLoadedSettings(saved)
    expect(loaded.overlay.compact).toBe(true)
    expect(loaded.overlay.lensMode).toBe(false)
  })

  it('貼鏡模式同樣保留(它不是「先還原成展開」再進去的過渡狀態)', () => {
    const loaded = mergeLoadedSettings(JSON.stringify({ overlay: { lensMode: true } }))
    expect(loaded.overlay.lensMode).toBe(true)
  })

  it('展開尺寸仍隨設定落盤 —— 藥丸不會把它覆蓋掉', () => {
    // 藥丸的視窗尺寸 (460x56) 不寫回 width/height:
    // 那兩個值代表「退出藥丸時要還原到多大」,被覆蓋就會展開成一顆藥丸。
    const loaded = mergeLoadedSettings(JSON.stringify({ overlay: { compact: true, width: 720, height: 260 } }))
    expect(loaded.overlay.width).toBe(720)
    expect(loaded.overlay.height).toBe(260)
  })

  it('缺少的欄位回退到預設值(舊版 settings.json 不會讓新欄位變 undefined)', () => {
    const loaded = mergeLoadedSettings('{}')
    expect(loaded.overlay.width).toBe(DEFAULT_SETTINGS.overlay.width)
    expect(loaded.overlay.compact).toBe(DEFAULT_SETTINGS.overlay.compact)
  })

  it('壞掉的 JSON 由呼叫端處理(mergeLoadedSettings 本身拋錯,loadSettings 會 catch)', () => {
    expect(() => mergeLoadedSettings('{ not json')).toThrow()
  })

  /**
   * 語速的格線不變式在**載入**時修一次。
   *
   * 舊版把校準量到的任意整數(例如 470)直接寫進 overlay.paceCpm,而設定頁
   * 那支滑桿是 min=60 / step=20 —— Chromium 會把非格點的 DOM value 吸附成
   * 480,讀數卻仍是 470(實測:按「←」讀數還變大)。落盤值讀回來時修掉,
   * 之後所有寫入端都只產生格點值(見 shared/scrollPace.ts 的 snapPace)。
   */
  it('非格點的語速在載入時吸附到滑桿格線(舊版落盤值)', () => {
    expect(mergeLoadedSettings(JSON.stringify({ overlay: { paceCpm: 470 } })).overlay.paceCpm).toBe(480)
    expect(mergeLoadedSettings(JSON.stringify({ overlay: { paceCpm: 469 } })).overlay.paceCpm).toBe(460)
    // 已經是格點的值不動(開箱預設、以及使用者自己拖出來的值)
    expect(mergeLoadedSettings(JSON.stringify({ overlay: { paceCpm: 240 } })).overlay.paceCpm).toBe(240)
    expect(mergeLoadedSettings('{}').overlay.paceCpm).toBe(DEFAULT_SETTINGS.overlay.paceCpm)
  })

  it('深層欄位(main 用 deepMerge)不會整顆被覆蓋', () => {
    const loaded = mergeLoadedSettings(JSON.stringify({ hotkeys: { speedUp: 'F9' } }))
    expect(loaded.hotkeys.speedUp).toBe('F9')
    // 同一層的其他熱鍵要保留預設值,不能因為 patch 只帶一個欄位就整層換掉
    expect(loaded.hotkeys.toggleOverlay).toBe(DEFAULT_SETTINGS.hotkeys.toggleOverlay)
  })
})

describe('deepMerge', () => {
  it('undefined 不覆蓋既有值(IPC patch 只帶部分欄位時的行為)', () => {
    const merged = deepMerge({ a: 1, b: 2 }, { a: undefined })
    expect(merged).toEqual({ a: 1, b: 2 })
  })

  it('非物件值直接取代', () => {
    expect(deepMerge({ a: 1 }, { a: 5 })).toEqual({ a: 5 })
  })
})


/**
 * 第十輪(資料/生命週期視角):settings.json 的「寫入 → 退出 → 重啟」三條路。
 *
 * 對應 e2e 探針 P1/P2/P3 的單元側:探針驗整條路徑(有 500ms 計時性質),
 * 這裡驗狀態機本身(fake timer,確定性)。每個缺陷各有一條會在「修法被拿掉時」
 * 轉紅的斷言:
 *   - 原子寫入被改回直寫 → 「舊檔完好」紅;
 *   - flush 只清 timer 不落盤 → 「立刻落盤」紅;
 *   - 回退不再產生說明 → 「settings.json 讀取失敗」紅。
 */
describe('第十輪:settings.json 的寫入/退出/載入三條路', () => {
  const dirs: string[] = []
  const freshDir = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'settings-t9-'))
    dirs.push(d)
    e.dir = d
    mkdirSync(join(d, 'logs'), { recursive: true })
    return d
  }
  // 模組層節流是共享的:每個測試前先排乾,不讓上一筆 pending 滲進下一個目錄
  beforeEach(() => {
    flushSettingsSave()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  describe('writeSettingsFileAtomic —— 寫入失敗時舊檔必須完好', () => {
    it('成功:內容正確、沒有 .tmp 殘留', () => {
      const dir = freshDir()
      const file = join(dir, 'settings.json')
      writeSettingsFileAtomic(file, '{"a":1}')
      expect(readFileSync(file, 'utf-8')).toBe('{"a":1}')
      expect(existsSync(`${file}.tmp`)).toBe(false)
    })

    it('寫入失敗(tmp 路徑被佔)時拋錯,舊檔一個位元組都不能變', () => {
      const dir = freshDir()
      const file = join(dir, 'settings.json')
      writeSettingsFileAtomic(file, '{"old":true}')
      mkdirSync(`${file}.tmp`) // 把 tmp 位置變成目錄 → writeFileSync 必然失敗
      expect(() => writeSettingsFileAtomic(file, '{"new":true}')).toThrow()
      expect(readFileSync(file, 'utf-8')).toBe('{"old":true}')
      rmSync(`${file}.tmp`, { recursive: true, force: true })
    })
  })

  describe('createSettingsThrottle —— flush 決定「退出前最後一筆」的生死', () => {
    it('flush:立刻落盤、取消 timer,之後不再重複寫', () => {
      vi.useFakeTimers()
      const writes: unknown[] = []
      const th = createSettingsThrottle((s) => {
        writes.push(s)
      })
      const a = structuredClone(DEFAULT_SETTINGS)
      th.schedule(a)
      expect(th.pending()).toBe(true)
      th.flush()
      expect(writes).toEqual([a])
      expect(th.pending()).toBe(false)
      vi.advanceTimersByTime(1_000)
      expect(writes, 'flush 之後 timer 必須已取消,不能寫第二次').toHaveLength(1)
    })

    it('trailing:連續排程只寫一次,且是最新的一份', () => {
      vi.useFakeTimers()
      const writes: unknown[] = []
      const th = createSettingsThrottle((s) => {
        writes.push(s)
      })
      const first = structuredClone(DEFAULT_SETTINGS)
      const second = structuredClone(DEFAULT_SETTINGS)
      second.stt.language = 'ja'
      th.schedule(first)
      vi.advanceTimersByTime(400)
      th.schedule(second) // 重設 timer:400ms 那次不該先寫
      vi.advanceTimersByTime(500)
      expect(writes).toEqual([second])
    })

    it('沒有 pending 的 flush 是 no-op(不寫、不拋)', () => {
      const writes: unknown[] = []
      const th = createSettingsThrottle((s) => {
        writes.push(s)
      })
      expect(() => th.flush()).not.toThrow()
      expect(writes).toHaveLength(0)
    })

    it('暫時性失敗以退避重試，成功後不再寫，且一直使用最新設定', () => {
      vi.useFakeTimers()
      const first = structuredClone(DEFAULT_SETTINGS)
      const latest = structuredClone(DEFAULT_SETTINGS)
      latest.stt.language = 'ja'
      const writes: AppSettings[] = []
      const th = createSettingsThrottle((s) => {
        writes.push(s)
        return writes.length >= 3
      })
      th.schedule(first)
      vi.advanceTimersByTime(500)
      expect(writes).toEqual([first])
      expect(th.pending()).toBe(true)

      th.schedule(latest) // 更新中途的舊重試被取消；500ms trailing 後只寫最新值
      vi.advanceTimersByTime(500)
      expect(writes).toEqual([first, latest])
      vi.advanceTimersByTime(SETTINGS_RETRY_DELAYS_MS[0])
      expect(writes).toEqual([first, latest, latest])
      expect(th.pending()).toBe(false)
      vi.advanceTimersByTime(10_000)
      expect(writes).toHaveLength(3)
    })

    it('重試有上限；退出 flush 對仍未落盤的最後設定再試一次但不拋', () => {
      vi.useFakeTimers()
      const writes: AppSettings[] = []
      const th = createSettingsThrottle((s) => {
        writes.push(s)
        return false
      })
      const s = structuredClone(DEFAULT_SETTINGS)
      th.schedule(s)
      vi.advanceTimersByTime(500 + SETTINGS_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0))
      expect(writes).toHaveLength(1 + SETTINGS_RETRY_DELAYS_MS.length)
      expect(th.pending()).toBe(true)
      vi.advanceTimersByTime(30_000)
      expect(writes).toHaveLength(4)
      expect(() => th.flush()).not.toThrow()
      expect(writes).toHaveLength(5)
      expect(th.pending()).toBe(true)
      vi.advanceTimersByTime(30_000)
      expect(writes).toHaveLength(5)
    })
  })

  describe('will-quit 的沖刷(走真的 saveSettings)', () => {
    it('flushSettingsSave 把 pending 立刻寫進磁碟', () => {
      const dir = freshDir()
      const s = structuredClone(DEFAULT_SETTINGS)
      s.stt.language = 'ja'
      saveSettingsThrottled(s)
      expect(existsSync(join(dir, 'settings.json')), '節流視窗內還沒落盤').toBe(false)
      flushSettingsSave()
      const onDisk = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8')) as {
        stt: { language: string }
      }
      expect(onDisk.stt.language, '退出沖刷後最後一筆必須在磁碟上').toBe('ja')
    })

    it('落盤失敗(tmp 被佔):flush 不拋出、舊檔完好、WARN 進主日誌', () => {
      const dir = freshDir()
      const file = join(dir, 'settings.json')
      writeFileSync(file, '{"old":true}', 'utf-8')
      mkdirSync(`${file}.tmp`) // 磁碟滿的替身:寫入必然失敗
      saveSettingsThrottled(structuredClone(DEFAULT_SETTINGS))
      expect(() => flushSettingsSave(), '失敗不能同步 throw(uncaughtException = 退出)').not.toThrow()
      expect(readFileSync(file, 'utf-8'), '舊檔必須完好').toBe('{"old":true}')
      const log = readFileSync(join(dir, 'logs', 'main.log'), 'utf-8')
      expect(log, '落盤失敗必須留痕(原本 console.error 進不了 main.log)').toContain('設定落盤失敗')
      rmSync(`${file}.tmp`, { recursive: true, force: true })
    })
  })

  describe('loadSettingsFrom 與回退留痕', () => {
    it('壞 JSON → 預設值 + fallback 說明', () => {
      const r = loadSettingsFrom(() => '{ not json')
      expect(r.settings.stt.language).toBe(DEFAULT_SETTINGS.stt.language)
      expect(r.fallback).toBeTruthy()
    })

    it('讀取拋錯(檔案不見) → 預設值 + fallback 說明', () => {
      const r = loadSettingsFrom(() => {
        throw new Error('ENOENT')
      })
      expect(r.settings).toEqual(DEFAULT_SETTINGS)
      expect(r.fallback).toContain('ENOENT')
    })

    it('好檔 → 預設值疊上內容、fallback 為 null', () => {
      const r = loadSettingsFrom(() => JSON.stringify({ stt: { language: 'ja' } }))
      expect(r.settings.stt.language).toBe('ja')
      expect(r.fallback).toBeNull()
    })

    it('真實路徑:壞檔 → 說明帶「settings.json 讀取失敗」,consume 單次取出', () => {
      const dir = freshDir()
      writeFileSync(join(dir, 'settings.json'), '{ not json', 'utf-8')
      const loaded = loadSettings()
      expect(loaded.stt.language, '回退到預設值(這一半原本就對)').toBe(DEFAULT_SETTINGS.stt.language)
      const msg = consumeSettingsLoadFallback()
      expect(msg, '這句話是 e2e 探針 P2 在 main.log 裡找的同一句').toContain('settings.json 讀取失敗')
      expect(consumeSettingsLoadFallback(), '單次取出:同一筆不能重複報導').toBeNull()
    })

    it('壞檔/非 UTF-8 → 回退前先備份原檔,之後存設定也不會蓋掉備份(2026-10-20)', () => {
      for (const bad of [Buffer.from('{ "overlay": { "fontSize": 3', 'utf-8'), Buffer.from([0xff, 0xfe, 0x00, 0x7b, 0x80, 0x81])]) {
        const dir = freshDir()
        writeFileSync(join(dir, 'settings.json'), bad)
        const loaded = loadSettings()
        const msg = consumeSettingsLoadFallback() ?? ''
        expect(msg).toContain('原檔已備份')
        const backups = readdirSync(dir).filter((f) => f.startsWith('settings.corrupt-'))
        expect(backups).toHaveLength(1)
        saveSettings(loaded)
        expect(readFileSync(join(dir, backups[0]!)).equals(bad), '備份內容與原壞檔一字不差').toBe(true)
      }
    })

    it('舊版設定檔仍是 Alt+←/→ → 換成新預設、立刻落盤、只提示一次(第十一輪)', () => {
      const dir = freshDir()
      const old = structuredClone(DEFAULT_SETTINGS) as Partial<AppSettings>
      delete old.hotkeyRev
      old.hotkeys = { ...DEFAULT_SETTINGS.hotkeys, nextChapter: 'Alt+Right', prevChapter: 'Alt+Left', playPause: 'Control+Alt+S' }
      writeFileSync(join(dir, 'settings.json'), JSON.stringify(old), 'utf-8')
      consumeStartupNotice()
      const loaded = loadSettings()
      expect(loaded.hotkeys.nextChapter).toBe(DEFAULT_SETTINGS.hotkeys.nextChapter)
      expect(loaded.hotkeys.prevChapter).toBe(DEFAULT_SETTINGS.hotkeys.prevChapter)
      expect(loaded.hotkeys.playPause, '使用者自己改過的其他熱鍵不動').toBe('Control+Alt+S')
      const onDisk = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8')) as AppSettings
      expect(onDisk.hotkeys.nextChapter, '遷移結果已落盤').toBe(DEFAULT_SETTINGS.hotkeys.nextChapter)
      expect(onDisk.hotkeyRev).toBe(HOTKEY_REV)
      expect(consumeStartupNotice()).toEqual({ level: 'info', message: HOTKEY_MIGRATION_NOTICE })
      // 第二次啟動:不再遷移、不再提示
      loadSettings()
      expect(consumeStartupNotice()).toBeNull()
    })

    it('自訂的章節熱鍵不動;已遷移過的檔案即使選回 Alt+← 也尊重', () => {
      const dir = freshDir()
      const custom = structuredClone(DEFAULT_SETTINGS) as Partial<AppSettings>
      delete custom.hotkeyRev
      custom.hotkeys = { ...DEFAULT_SETTINGS.hotkeys, nextChapter: 'Control+Alt+Right', prevChapter: 'Alt+PageUp' }
      writeFileSync(join(dir, 'settings.json'), JSON.stringify(custom), 'utf-8')
      consumeStartupNotice()
      let loaded = loadSettings()
      expect(loaded.hotkeys.nextChapter).toBe('Control+Alt+Right')
      expect(loaded.hotkeys.prevChapter).toBe('Alt+PageUp')
      expect(consumeStartupNotice()).toBeNull()

      const chosen = { ...structuredClone(DEFAULT_SETTINGS), hotkeys: { ...DEFAULT_SETTINGS.hotkeys, prevChapter: 'Alt+Left' } }
      writeFileSync(join(dir, 'settings.json'), JSON.stringify(chosen), 'utf-8')
      loaded = loadSettings()
      expect(loaded.hotkeys.prevChapter, 'hotkeyRev 已是目前版本 → 使用者的選擇').toBe('Alt+Left')
    })

    it('首次啟動(沒有 settings.json)不產生備份', () => {
      const dir = freshDir()
      loadSettings()
      expect(consumeSettingsLoadFallback(), '第十四輪:首次啟動不是「讀取失敗」,不該留 WARN').toBeNull()
      expect(readdirSync(dir).filter((f) => f.startsWith('settings.corrupt-'))).toHaveLength(0)
    })

    it('檔案存在但壞了:仍然記錄回退原因並備份原檔', () => {
      const dir = freshDir()
      writeFileSync(join(dir, 'settings.json'), '{ 半截', 'utf-8')
      loadSettings()
      expect(consumeSettingsLoadFallback()).toContain('settings.json 讀取失敗')
      expect(readdirSync(dir).filter((f) => f.startsWith('settings.corrupt-'))).toHaveLength(1)
    })
  })
})

describe('第十二輪 P2-1:有限但荒謬的浮層數值在載入與寫入時被夾回', () => {
  it('已被汙染的 settings.json（width=1e9）載入後回到合理範圍，而不是原樣帶進視窗建立', () => {
    const loaded = mergeLoadedSettings(JSON.stringify({ overlay: { width: 1e9, height: 1e9, x: 1e9, y: 1e9, fontSize: 0 } }))
    expect(loaded.overlay.width).toBe(7680)
    expect(loaded.overlay.height).toBe(4320)
    expect(loaded.overlay.fontSize).toBe(12)
    expect([loaded.overlay.x, loaded.overlay.y]).toEqual([null, null])
  })
  it('寫入路徑（備份還原／setSettings）同一張桌子', () => {
    const r = mergeSettingsPatch(structuredClone(DEFAULT_SETTINGS), { overlay: { width: 1e9, height: -9, opacity: 7 } })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.settings.overlay.width).toBe(7680)
      expect(r.settings.overlay.height).toBe(40)
      expect(r.settings.overlay.opacity).toBe(1)
    }
  })
})

describe('BOM 容錯（第十二輪 P3-3）', () => {
  it('帶 UTF-8 BOM 的 settings.json 照常載入（不是壞檔）', () => {
    const raw = '\uFEFF' + JSON.stringify({ overlay: { fontSize: 41 } })
    expect(mergeLoadedSettings(raw).overlay.fontSize).toBe(41)
    const r = loadSettingsFrom(() => raw)
    expect(r.fallback).toBeNull()
    expect(r.settings.overlay.fontSize).toBe(41)
  })
})

describe('列舉型設定值驗證（第十二輪 P3-5）', () => {
  it('載入：engine／language／localModel 不是選項之一 → 預設值，其餘欄位照舊', () => {
    const raw = JSON.stringify({ stt: { engine: 'banana', language: 'klingon', localModel: 'huge-xl' }, overlay: { fontSize: 44, displayMode: 'nope' } })
    const s = mergeLoadedSettings(raw)
    expect(s.stt.engine).toBe(DEFAULT_SETTINGS.stt.engine)
    expect(s.stt.language).toBe(DEFAULT_SETTINGS.stt.language)
    expect(s.stt.localModel).toBe(DEFAULT_SETTINGS.stt.localModel)
    expect(s.overlay.displayMode).toBe(DEFAULT_SETTINGS.overlay.displayMode)
    expect(s.overlay.fontSize).toBe(44)
  })
  it('合法值不動', () => {
    const s = mergeLoadedSettings(JSON.stringify({ stt: { engine: 'cloud', language: 'auto', localModel: 'small' }, overlay: { displayMode: 'karaoke' } }))
    expect([s.stt.engine, s.stt.language, s.stt.localModel, s.overlay.displayMode]).toEqual(['cloud', 'auto', 'small', 'karaoke'])
  })
  it('寫入（IPC／備份還原）：非法值退回「寫入前的值」而不是預設值', () => {
    const base = { ...DEFAULT_SETTINGS, stt: { ...DEFAULT_SETTINGS.stt, engine: 'cloud' as const, language: 'en' } }
    const r = mergeSettingsPatch(base, { stt: { engine: 'banana', language: 'klingon', localModel: 'huge-xl' } })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.settings.stt.engine).toBe('cloud')
      expect(r.settings.stt.language).toBe('en')
      expect(r.settings.stt.localModel).toBe(DEFAULT_SETTINGS.stt.localModel)
    }
  })
})
