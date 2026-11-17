import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { LOCAL_DATA_ITEMS, localDataIdsFor } from '@shared/localData'
import {
  localDataFileTargets,
  mainLocalDataIds,
  wipeLocalDataFiles,
  wipeMainLocalData,
  type WipeIo
} from '../localData'

/**
 * localData.test.ts — main 這一側「刪除所有本機資料」的刪除範圍與失敗回報。
 *
 * ── 為什麼這一組測試重要 ──
 *
 * 這是全 repo 唯一的**不可逆全毀**功能。它的錯誤只有兩種,而兩種都不會被
 * 使用者當場發現:
 *   1. **刪了不該刪的**(同一個目錄裡的別的東西)→ 他失去的是無法重來的東西;
 *   2. **以為刪了、其實還在** → 他會以為自己已經處理完,不會再檢查第二次。
 *
 * 所以這裡測的不是「有沒有刪」,而是「**範圍剛好等於它宣稱的範圍**」:
 * 每一項該刪的都被刪、每一項不該碰的都還在。
 *
 * 用真的暫存目錄 + 真的 fs(nodeWipeIo 的預設值):這支的價值就在於
 * 「檔案真的不見了」,mock 掉 fs 之後它就只在驗 mock 的行為。
 */
let root = ''
let userData = ''
let logDir = ''

/** 在暫存目錄裡種一個檔案,回傳它的絕對路徑。 */
function seed(rel: string, content = 'x'): string {
  const p = join(root, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
  return p
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ai-tp-localdata-'))
  userData = join(root, 'userData')
  logDir = join(userData, 'logs')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('localDataFileTargets —— 刪除範圍', () => {
  it('兩份固定檔案 + 日誌目錄裡的每一個 .log(輪替產生的也算)', () => {
    seed('userData/settings.json', '{}')
    seed('userData/keys.enc', 'cipher')
    seed('userData/logs/main.log', 'a')
    seed('userData/logs/main.1.log', 'b')
    seed('userData/logs/main.2.log', 'c')

    const targets = localDataFileTargets({ userData, logDir }, { readdirSync })
    const paths = targets.map((t) => t.path).sort()

    // 寫死檔名是錯的:輪替會生出 main.1.log / main.2.log,而它們活下來就是
    // 「刪了但其實沒刪乾淨」——那正是這個功能唯一不能出的錯。
    expect(paths).toEqual(
      [
        join(userData, 'keys.enc'),
        join(userData, 'settings.json'),
        join(logDir, 'main.1.log'),
        join(logDir, 'main.2.log'),
        join(logDir, 'main.log')
      ].sort()
    )
  })

  it('只認 .log:同一個目錄裡的別的東西不會被這個功能帶走', () => {
    seed('userData/logs/main.log', 'a')
    // 日誌目錄裡理論上只有日誌,但掃到什麼就刪什麼的話,未來任何一個住進來的
    // 檔案都會被這顆不可逆的按鈕帶走,而且沒有任何測試會變紅。
    seed('userData/logs/keep.txt', 'do not delete')
    seed('userData/keep.bin', 'do not delete')

    const targets = localDataFileTargets({ userData, logDir }, { readdirSync })
    expect(targets.some((t) => t.path.endsWith('keep.txt'))).toBe(false)
    expect(targets.some((t) => t.path.endsWith('keep.bin'))).toBe(false)
  })

  it('設定救援副本與原子寫入殘檔也屬於本機資料，不刪其他相似檔名', () => {
    const oldSettings = seed('userData/settings.corrupt-1760000000000.json', '{"stt":{"cloud":{"apiKey":"legacy"}}}')
    const settingsTmp = seed('userData/settings.json.tmp', 'partial settings')
    const keyTmp = seed('userData/keys.enc.tmp-12345678-1234-1234-1234-123456789abc', 'partial cipher')
    const keysCorrupt = seed('userData/keys.corrupt-1760000000000.enc', 'old cipher')
    const unrelated = seed('userData/settings.corrupt-not-ours.json', 'keep')
    const unrelated2 = seed('userData/keys.corrupt-not-ours.enc', 'keep')

    const outcome = wipeMainLocalData({ userData, logDir })
    expect(outcome.ok).toBe(true)
    expect(outcome.removed.sort()).toEqual(['apiKeys', 'settings'])
    for (const file of [oldSettings, settingsTmp, keyTmp, keysCorrupt]) expect(existsSync(file)).toBe(false)
    expect(readFileSync(unrelated, 'utf-8')).toBe('keep')
    expect(readFileSync(unrelated2, 'utf-8')).toBe('keep')
  })

  it('日誌目錄不存在時不拋例外(全新安裝還沒寫過日誌)', () => {
    expect(() => localDataFileTargets({ userData, logDir }, { readdirSync })).not.toThrow()
    expect(localDataFileTargets({ userData, logDir }, { readdirSync })).toHaveLength(2)
  })

  it('每一項的 id 都必須在 shared 清單上 —— 不然訊息會報一個使用者看不到的項目', () => {
    seed('userData/logs/main.log', 'a')
    const targets = localDataFileTargets({ userData, logDir }, { readdirSync })
    const known = new Set<string>(LOCAL_DATA_ITEMS.map((i) => i.id))
    for (const t of targets) expect(known.has(t.id), `未知的 id: ${t.id}`).toBe(true)
  })
})

describe('wipeMainLocalData —— 真的刪掉,而且只刪該刪的', () => {
  it('把兩份檔與全部日誌刪掉,回報剛好那些項目,其他檔案完好', () => {
    seed('userData/settings.json', '{}')
    seed('userData/keys.enc', 'cipher')
    seed('userData/logs/main.log', 'a')
    seed('userData/logs/main.1.log', 'b')
    seed('userData/logs/keep.txt', 'keep me')
    seed('userData/keep.bin', 'keep me too')

    const outcome = wipeMainLocalData({ userData, logDir })

    expect(outcome.ok, `不該有失敗:${JSON.stringify(outcome.failed)}`).toBe(true)
    expect([...outcome.removed].sort()).toEqual(['apiKeys', 'logs', 'settings'])

    // 檔案真的不見了
    expect(existsSync(join(userData, 'settings.json'))).toBe(false)
    expect(existsSync(join(userData, 'keys.enc'))).toBe(false)
    expect(existsSync(join(logDir, 'main.log'))).toBe(false)
    expect(existsSync(join(logDir, 'main.1.log'))).toBe(false)
    // 而它不該碰的東西還在
    expect(readFileSync(join(logDir, 'keep.txt'), 'utf-8')).toBe('keep me')
    expect(readFileSync(join(userData, 'keep.bin'), 'utf-8')).toBe('keep me too')
  })

  it('全新安裝(什麼都不存在)時:沒有失敗,也**不謊報刪掉了東西**', () => {
    // 缺席不是失敗:把它記成失敗會讓一次成功的清理顯示「有 2 項刪不掉」,
    // 使用者於是去找一個不存在的問題;而謊報「已刪除」也同樣糟。
    const outcome = wipeMainLocalData({ userData, logDir })
    expect(outcome.ok).toBe(true)
    expect(outcome.removed).toEqual([])
    expect(outcome.failed).toEqual([])
  })

  it('一項刪不掉時:回報那一項與原因,而且**其他項仍然被刪**', () => {
    // 部分失敗變成整體失敗的話,使用者按第二次也只會得到同一句失敗,
    // 而他已經失去的那一半也不會回來。
    const io: WipeIo = {
      existsSync: () => true,
      readdirSync: () => [],
      unlinkSync: (p) => {
        if (p.endsWith('keys.enc')) {
          throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
        }
      }
    }
    const outcome = wipeLocalDataFiles(
      [
        { id: 'settings', path: join(userData, 'settings.json') },
        { id: 'apiKeys', path: join(userData, 'keys.enc') }
      ],
      io
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.removed).toEqual(['settings'])
    expect(outcome.failed).toHaveLength(1)
    expect(outcome.failed[0].id).toBe('apiKeys')
    // 原因要留著:EBUSY / EPERM 是回報時唯一能與日誌對照的東西。
    expect(outcome.failed[0].detail).toContain('EBUSY')
  })
})

describe('兩側的 id 對帳(與 shared 清單)', () => {
  it('main 認領的 id 剛好是清單上 side=main 的那一組', () => {
    expect([...mainLocalDataIds].sort()).toEqual([...localDataIdsFor('main')].sort())
    expect(localDataIdsFor('main').length).toBeGreaterThan(0)
  })

  it('每一項都只屬於一側 —— 兩邊都不認領或兩邊都認領都是缺陷', () => {
    // 這條是「說明文字說的」與「兩支清除程式做的」之間的仲裁:shared 清單
    // 上的每一項都必須恰好被一側認領,而兩側的單元測試各自斷言自己的那一半。
    const byId = new Map<string, string[]>()
    for (const item of LOCAL_DATA_ITEMS) {
      byId.set(item.id, [...(byId.get(item.id) ?? []), item.side])
    }
    for (const [id, sides] of byId) expect(sides, `${id} 只能屬於一側`).toHaveLength(1)
    // 而且兩側加起來就是全部 —— 沒有「孤兒」項目(沒有任何程式會刪它)。
    const owned = new Set<string>([...localDataIdsFor('main'), ...localDataIdsFor('renderer')])
    expect(owned.size).toBe(LOCAL_DATA_ITEMS.length)
  })
})
