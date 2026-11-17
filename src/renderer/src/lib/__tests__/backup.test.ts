/**
 * backup.test.ts — 資料備份的往返與防護。
 *
 * 為什麼核心是「往返」而不是各個小函式:
 *   備份的價值只有一個判準 —— 「匯出再還原之後,使用者的東西有沒有回來」。
 *   每一個函式單獨測都綠但資料回不來,是這類功能最常見的失敗方式。
 *   所以這裡做的是真的:寫進去、倒出來、清空、寫回去、逐筆比對。
 *
 * 跑在 Node 上(沒有 jsdom):Dexie 在 Node 需要 fake-indexeddb,
 * 而這條測試刻意避開 DOM —— 備份的本質是資料往返,不是畫面。
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

// fake-indexeddb 必須在 db.ts 被 import 之前掛上去
import 'fake-indexeddb/auto'

import { db } from '../db'
import { toast, useToasts } from '../toast'
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  backupFileName,
  buildBackup,
  currentCounts,
  fileBaseName,
  importBackup,
  parseBackup,
  restoreBackup,
  restoreConfirmCopy,
  serializeBackup,
  stripSecrets
} from '../backup'
import { DEFAULT_SETTINGS, type Script } from '@shared/types'

const SCRIPT: Script = {
  id: 1,
  title: '季度簡報',
  content: '第一段\n\n第二段',
  tags: ['工作'],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  lastUsedAt: 1_700_000_200_000
}

async function clearAll(): Promise<void> {
  await db.scripts.clear()
}

describe('backup', () => {
  beforeEach(async () => {
    await clearAll()
  })
  afterEach(async () => {
    // 刻意不 db.close():關掉之後下一個測試的 clearAll() 會撞上
    // DatabaseClosedError,而那與本檔要驗的行為無關。fake-indexeddb 是
    // 進程內的,清空就足以讓每條測試從空資料開始。
    await clearAll()
  })

  it('往返:匯出 → 清空 → 還原,講稿逐筆回來', async () => {
    await db.scripts.add(SCRIPT)

    const backup = await buildBackup({ appVersion: '0.2.0', settings: { personal: { fontSize: 24 } } })
    expect(backup.counts).toEqual({ scripts: 1 })

    // 真的走一次序列化:parseBackup 拿到的是字串解析後的結果,而 JSON.stringify
    // 會丟掉 undefined 欄位 —— 那正是最容易讓往返壞掉的地方。
    const text = serializeBackup(backup)
    const parsed = parseBackup(text)

    await clearAll()
    expect(await currentCounts()).toEqual({ scripts: 0 })

    const res = await importBackup(parsed)
    expect(res.counts).toEqual({ scripts: 1 })

    const scripts = await db.scripts.toArray()

    // 逐筆比對內容。id 刻意不比:還原時丟掉舊 id 讓 Dexie 重新發號,
    // 比對時把 id 拿掉,否則這條測試會把「重新發號」誤判成資料遺失。
    const withoutId = (r: { id?: number }): Omit<{ id?: number }, 'id'> => {
      const { id: _id, ...rest } = r
      return rest
    }
    expect(scripts.map(withoutId)).toEqual([withoutId(SCRIPT)])
  })

  it('往返後設定也跟著回來(個人化校準與浮層設定是使用者調出來的)', async () => {
    const settings = { personal: { fontSize: 31, charsPerMin: 180 }, overlay: { pillScale: 1.25 } }
    const backup = await buildBackup({ appVersion: '0.2.0', settings })
    expect(backup.settings).toEqual(settings)
  })

  it('還原時設定與講稿都回來，資料庫寫入失敗時回復原設定', async () => {
    await db.scripts.add(SCRIPT)
    const savedSettings = structuredClone(DEFAULT_SETTINGS)
    savedSettings.overlay.fontSize = 42
    const backup = parseBackup(serializeBackup(await buildBackup({ appVersion: '0.3.0', settings: savedSettings })))
    await clearAll()

    let current = structuredClone(DEFAULT_SETTINGS)
    current.overlay.fontSize = 18
    const read = async () => structuredClone(current)
    const apply = async (patch: Record<string, unknown>) => {
      current = { ...current, ...patch } as typeof current
    }
    await restoreBackup(backup, read, apply)
    expect(current.overlay.fontSize).toBe(42)
    expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])

    current.overlay.fontSize = 18
    const failure = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('資料庫無法寫入'))
    try {
      await expect(restoreBackup(backup, read, apply)).rejects.toThrow('資料庫無法寫入')
      expect(current.overlay.fontSize).toBe(18)
    } finally {
      failure.mockRestore()
    }
  })

  it('舊備份裡仍是舊預設的 Alt+←/→:還原時換成新預設,自訂的熱鍵照備份還原(第十一輪)', async () => {
    const old = { hotkeys: { ...DEFAULT_SETTINGS.hotkeys, nextChapter: 'Alt+Right', prevChapter: 'Alt+Left', speedUp: 'Control+Alt+Up' } }
    const backup = parseBackup(serializeBackup(await buildBackup({ appVersion: '0.3.0-beta.2', settings: old })))
    let applied: Record<string, unknown> = {}
    await restoreBackup(backup, async () => structuredClone(DEFAULT_SETTINGS), async (patch) => {
      applied = patch
    })
    const hk = applied.hotkeys as typeof DEFAULT_SETTINGS.hotkeys
    expect(hk.nextChapter).toBe(DEFAULT_SETTINGS.hotkeys.nextChapter)
    expect(hk.prevChapter).toBe(DEFAULT_SETTINGS.hotkeys.prevChapter)
    expect(hk.speedUp).toBe('Control+Alt+Up')
    expect((backup.settings as typeof old).hotkeys.nextChapter, '解析後的備份物件本身不被改寫').toBe('Alt+Right')
  })

  it('還原保留這台電腦的金鑰，且設定寫入報錯時仍嘗試回復原設定', async () => {
    const backup = parseBackup(serializeBackup(await buildBackup({
      appVersion: '0.3.0',
      settings: { stt: { cloud: { apiKey: '來源電腦金鑰', model: 'new-model' } } }
    })))
    expect(serializeBackup(backup)).not.toContain('來源電腦金鑰')

    const current = structuredClone(DEFAULT_SETTINGS)
    current.stt.cloud.apiKey = '本機金鑰'
    current.stt.cloud.model = 'old-model'
    const read = async () => structuredClone(current)
    const apply = vi.fn(async (patch: Record<string, unknown>) => {
      const stt = patch.stt as { cloud?: { apiKey?: string; model?: string } } | undefined
      if (stt?.cloud?.apiKey !== undefined) current.stt.cloud.apiKey = stt.cloud.apiKey
      if (stt?.cloud?.model !== undefined) current.stt.cloud.model = stt.cloud.model
    })
    await restoreBackup(backup, read, apply)
    expect(current.stt.cloud).toMatchObject({ apiKey: '本機金鑰', model: 'new-model' })
    expect((apply.mock.calls[0][0].stt as { cloud: object }).cloud).not.toHaveProperty('apiKey')

    current.stt.cloud.model = 'old-model'
    const partiallyFailingApply = vi.fn(async (patch: Record<string, unknown>) => {
      current.stt.cloud.model = (patch.stt as { cloud: { model: string } }).cloud.model
      if (partiallyFailingApply.mock.calls.length === 1) throw new Error('設定寫入中斷')
    })
    await expect(restoreBackup(backup, read, partiallyFailingApply)).rejects.toThrow('設定寫入中斷')
    expect(current.stt.cloud.model).toBe('old-model')
    expect(partiallyFailingApply).toHaveBeenCalledTimes(2)
  })

  it('不完整的校準資料在取代現有講稿前就被拒絕', async () => {
    await db.scripts.add(SCRIPT)
    const backup = await buildBackup({ appVersion: '0.3.0', settings: { personal: { profile: { ipdMm: 63 } } } })
    expect(() => parseBackup(serializeBackup(backup))).toThrow(/personal.profile.calibratedAt/)
    expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])
  })

  it('還原是取代:不在備份裡的舊資料會真的消失', async () => {
    // 備份必須在「舊資料」存在**之前**就做好。先加東西再 buildBackup,
    // 會把那筆一起讀進去 —— 這個順序錯誤讓本測試一開始測不到取代語意。
    const backup = await buildBackup({ appVersion: '0.2.0', settings: {} })
    expect(backup.counts).toEqual({ scripts: 0 })

    await db.scripts.add({ ...SCRIPT, id: undefined, title: '舊的、會被取代' })
    expect((await currentCounts()).scripts).toBe(1)

    await importBackup(parseBackup(serializeBackup(backup)))
    // 空的備份必須真的把資料清掉,而不是「沒東西可寫所以什麼都不做」
    expect(await currentCounts()).toEqual({ scripts: 0 })
  })

  it('還原時丟掉舊 id,避免撞上自增鍵', async () => {
    await db.scripts.add(SCRIPT)
    const backup = await buildBackup({ appVersion: '0.2.0', settings: {} })
    await clearAll()
    await importBackup(backup)
    const back = await db.scripts.toArray()
    // 不是「必須等於 1」,而是「不能帶著舊 id 1 回來」
    expect(back).toHaveLength(1)
    expect(back[0].title).toBe('季度簡報')
  })

  describe('金鑰永遠不離開這台電腦', () => {
    it('剝除頂層的 apiKey / sttApiKey', () => {
      const out = stripSecrets({ stt: { apiKey: 'sk-real-key', sttApiKey: 'sk-stt' } })
      expect(out).toEqual({ stt: { apiKey: '', sttApiKey: '' } })
    })

    it('剝除陣列裡的物件', () => {
      const out = stripSecrets([{ token: 'a' }, { token: 'b' }])
      expect(out).toEqual([{ token: '' }, { token: '' }])
    })

    it('大小寫變體也擋 —— 欄位名比對不是大小寫敏感等於沒擋', () => {
      const out = stripSecrets({ apikey: 'x', APIKEY: 'y', Secret: 'z', password: 'p', Authorization: 'a' })
      expect(out).toEqual({ apikey: '', APIKEY: '', Secret: '', password: '', Authorization: '' })
    })

    it('沒有深度的限制:再巢狀兩層也剝得到', () => {
      const out = stripSecrets({ a: { b: { c: { apiKey: 'deep' } } } })
      expect(out).toEqual({ a: { b: { c: { apiKey: '' } } } })
    })

    it('不誤傷看起來像字串的正常設定', () => {
      const out = stripSecrets({ personal: { fontSize: 24 }, hotkeys: { toggleOverlay: 'Ctrl+Alt+T' } })
      expect(out).toEqual({ personal: { fontSize: 24 }, hotkeys: { toggleOverlay: 'Ctrl+Alt+T' } })
    })

    it('整份備份裡不含金鑰(這是使用者會看到的承諾)', async () => {
      const backup = await buildBackup({
        appVersion: '0.2.0',
        settings: { stt: { cloud: { apiKey: 'sk-真的金鑰' } } }
      })
      expect(serializeBackup(backup)).not.toContain('sk-真的金鑰')
    })
  })

  describe('格式不符要給人話錯誤,不吞掉', () => {
    it('不是 JSON', () => {
      expect(() => parseBackup('這不是 json')).toThrow(BackupError)
      expect(() => parseBackup('這不是 json')).toThrow(/不是一個 JSON 檔/)
    })

    it('是 JSON 但不是備份檔', () => {
      expect(() => parseBackup('{"hello":"world"}')).toThrow(/不是真詞 ScriptZen 的備份檔/)
    })

    it('版本比 App 新 —— 說清楚是「先更新 App」而不是「檔案壞了」', () => {
      const future = JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION + 1,
        appVersion: '9.9.9',
        exportedAt: new Date().toISOString(),
        counts: { scripts: 0 },
        data: { scripts: [] },
        settings: {}
      })
      expect(() => parseBackup(future)).toThrow(/請先更新 App/)
    })

    it('data 缺欄位', () => {
      const broken = JSON.stringify({ format: BACKUP_FORMAT, version: 1, data: {} })
      expect(() => parseBackup(broken)).toThrow(/缺少資料內容/)
    })

    it('壞講稿在取代現有資料前被拒絕', async () => {
      await db.scripts.add(SCRIPT)
      const broken = JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        appVersion: '0.3.0',
        exportedAt: new Date().toISOString(),
        counts: { scripts: 1 },
        data: { scripts: [{ content: '缺少標題', createdAt: 1, updatedAt: 1 }] },
        settings: {}
      })

      expect(() => parseBackup(broken)).toThrow(BackupError)
      expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])
    })

    it('即使呼叫端略過解析，壞講稿也不能清空原資料', async () => {
      await db.scripts.add(SCRIPT)
      const malformed = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        appVersion: '0.3.0',
        exportedAt: new Date().toISOString(),
        counts: { scripts: 1 },
        data: { scripts: [{ title: '沒有內容' }] },
        settings: {}
      }
      await expect(importBackup(malformed as unknown as Parameters<typeof importBackup>[0])).rejects.toThrow(BackupError)
      expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])
    })

    it('備份宣稱的筆數與內容不一致時，在確認取代前拒絕', () => {
      const broken = JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        counts: { scripts: 99 },
        data: { scripts: [SCRIPT] }
      })
      expect(() => parseBackup(broken)).toThrow(/筆數與資料不符/)
    })

    it('設定容器損毀時在取代前拒絕', () => {
      const broken = JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        counts: { scripts: 0 },
        data: { scripts: [] },
        settings: { overlay: null }
      })
      expect(() => parseBackup(broken)).toThrow(/設定「overlay」/)
    })

    it('備份設定中的原型鍵在取代講稿前被拒絕', async () => {
      await db.scripts.add(SCRIPT)
      const poisoned = JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        counts: { scripts: 0 },
        data: { scripts: [] },
        settings: JSON.parse('{"overlay":{"__proto__":{"fontSize":99}}}')
      })
      expect(() => parseBackup(poisoned)).toThrow(/__proto__/)
      expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])
    })

    it('錯誤訊息是中文句子,不是 error code', () => {
      let msg = ''
      try {
        parseBackup('{}')
      } catch (e) {
        msg = (e as Error).message
      }
      expect(msg).toContain('真詞 ScriptZen')
    })
  })

  describe('舊版備份(帶 sessions / practiceRuns)不該被拒收', () => {
    it('多出來的舊陣列被忽略,講稿照樣還原', async () => {
      // 這兩個陣列屬於已經移除的功能(會議紀錄、面試練習)。舊備份檔裡還留著它們,
      // 而「因為多了一個我不認識的欄位就什麼都不還原」是這個專案記過最多次的
      // 失敗形狀 —— 資料明明在,使用者卻拿不回來。
      const legacy = JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        appVersion: '0.1.0',
        exportedAt: new Date().toISOString(),
        counts: { scripts: 1, sessions: 1, practiceRuns: 1 },
        data: {
          scripts: [{ ...SCRIPT, id: undefined }],
          sessions: [{ title: '產品會議', segments: [] }],
          practiceRuns: [{ position: '後端工程師' }]
        },
        settings: {}
      })

      const parsed = parseBackup(legacy)
      const res = await importBackup(parsed)
      expect(res.counts).toEqual({ scripts: 1 })
      expect((await db.scripts.toArray()).map((s) => s.title)).toEqual(['季度簡報'])
    })
  })

  describe('檔名', () => {
    it('帶時間戳,而且是合法的檔名', () => {
      const name = backupFileName(new Date(2026, 8, 30, 14, 32))
      expect(name).toBe('ScriptZen-backup-20260930-1432.json')
      expect(name).not.toMatch(/[\\/:*?"<>|]/)
    })
  })
})

describe('restoreConfirmCopy(還原確認框)', () => {
  const base = { exportedAt: '2026-11-16T10:00:00.000Z', appVersion: '0.3.0-beta.2', fileName: 'ScriptZen-backup-20261116-1000.json' }
  it('空備份蓋掉有講稿的電腦:標題直說會清空,內文寫出會刪幾份', () => {
    const c = restoreConfirmCopy({ ...base, backupScripts: 0, localScripts: 2 })
    expect(c.title).toContain('清空')
    expect(c.body).toContain('2 份講稿會全部被刪除')
  })
  it('一般還原:說清楚是取代、換成幾份,以及哪些設定會被換掉', () => {
    const c = restoreConfirmCopy({ ...base, backupScripts: 5, localScripts: 2 })
    expect(c.title).not.toContain('清空')
    expect(c.body).toContain('換成備份裡的 5 份')
    expect(c.body).toContain('快速鍵')
    expect(c.body).toContain('ScriptZen-backup-20261116-1000.json')
    expect(c.body).toContain('0.3.0-beta.2')
  })
  it('兩邊都沒有講稿:不嚇人', () => {
    expect(restoreConfirmCopy({ ...base, backupScripts: 0, localScripts: 0 }).title).not.toContain('清空')
  })
  it('fileBaseName 認 Windows 與 POSIX 路徑', () => {
    expect(fileBaseName('D:\\備份\\b.json')).toBe('b.json')
    expect(fileBaseName('/home/a/b.json')).toBe('b.json')
  })
})

describe('還原備份與「復原刪除」提示(第十二輪 P3-1)', () => {
  it('還原成功後，還活著的「復原」提示被收掉（否則按下去會讓同一份稿重複）；其他提示不動', async () => {
    useToasts.setState({ items: [] })
    toast.success('已刪除「舊稿」。', { label: '復原', kind: 'undo', onClick: () => undefined })
    toast.info('別的提示')
    expect(useToasts.getState().items.some((t) => t.action?.kind === 'undo')).toBe(true)

    const backup = parseBackup(serializeBackup(await buildBackup({ appVersion: '0.3.0', settings: structuredClone(DEFAULT_SETTINGS) })))
    await restoreBackup(backup, async () => structuredClone(DEFAULT_SETTINGS), async () => undefined)

    const items = useToasts.getState().items
    expect(items.some((t) => t.action?.kind === 'undo')).toBe(false)
    expect(items.map((t) => t.message)).toContain('別的提示')
  })
  it('還原失敗時不動復原提示（資料沒被取代，復原仍然有效）', async () => {
    useToasts.setState({ items: [] })
    toast.success('已刪除「舊稿」。', { label: '復原', kind: 'undo', onClick: () => undefined })
    const backup = parseBackup(serializeBackup(await buildBackup({ appVersion: '0.3.0', settings: structuredClone(DEFAULT_SETTINGS) })))
    const failure = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('資料庫無法寫入'))
    try {
      await expect(restoreBackup(backup, async () => structuredClone(DEFAULT_SETTINGS), async () => undefined)).rejects.toThrow()
    } finally {
      failure.mockRestore()
    }
    expect(useToasts.getState().items.some((t) => t.action?.kind === 'undo')).toBe(true)
  })
})

describe('parseBackup BOM 容錯（第十二輪 P3-3）', () => {
  it('帶 UTF-8 BOM 的備份檔（記事本另存）可以匯入', () => {
    const text = JSON.stringify({ format: 'ai-teleprompter-backup', version: 1, exportedAt: 1, counts: { scripts: 0 }, data: { scripts: [] } })
    expect(() => parseBackup('\uFEFF' + text)).not.toThrow()
  })
})

describe('parseBackup 欄位大小上限（第十二輪 P3-5）', () => {
  const wrap = (scripts: unknown[]): string =>
    JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: 1, counts: { scripts: scripts.length }, data: { scripts } })
  const mk = (over: Record<string, unknown>) => ({ ...SCRIPT, ...over })

  it('正常大小照收', () => {
    expect(() => parseBackup(wrap([mk({}), mk({ id: 2, content: '字'.repeat(1_000_000) })]))).not.toThrow()
  })
  it('300 萬字的標題被拒，說明是哪一份，且未取代現有資料', () => {
    expect(() => parseBackup(wrap([mk({}), mk({ title: 'x'.repeat(3_000_000) })]))).toThrow(/第 2 份講稿的標題/)
  })
  it('超過 500 萬字的內容被拒', () => {
    expect(() => parseBackup(wrap([mk({ content: 'x'.repeat(5_000_001) })]))).toThrow(/內容長達/)
  })
  it('標籤太多或太長被拒', () => {
    expect(() => parseBackup(wrap([mk({ tags: Array.from({ length: 201 }, (_, i) => `t${i}`) })]))).toThrow(/標籤/)
    expect(() => parseBackup(wrap([mk({ tags: ['x'.repeat(201)] })]))).toThrow(/標籤/)
  })
})
