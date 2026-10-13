/**
 * reap-e2e-tmp.test.mjs — 回收器的負向驗證。
 *
 * 這支工具的特性是**刪東西**,而它唯一的失敗模式有兩種,兩個都不會自己浮出來:
 *   1. 刪太多:把不該刪的目錄刪掉(使用者真正想救回的未完成錄影、別人正在跑的那一份)。
 *   2. 刪太少(= 不刪):前綴漂移、門檻算錯、`existsSync` 之類的寫錯 —— 症狀是
 *      「一切正常,只是垃圾一直長」,而那正是這支工具存在的理由。
 *
 * 所以下面每一條都對著其中一種。第 2 種最陰險的一條是**跨檔前綴漂移**:
 * 目錄是 src/main/e2eIsolation.ts 建的、由這支刪,兩邊各有一份常數。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_AGE_MS,
  E2E_ROOT_PREFIX,
  dirSizeBytes,
  freshestMtimeMs,
  reapE2ETempDirs,
  selectStaleE2EDirs
} from '../reap-e2e-tmp.mjs'
// 跨檔守衛:前綴的來源(見檔頭)。這個 import 只為了比對常數,不呼叫任何 Electron。
import { E2E_ROOT_PREFIX as APP_PREFIX } from '../../../src/main/e2eIsolation.ts'

const HOUR = 60 * 60 * 1000

describe('selectStaleE2EDirs', () => {
  // 用真的現在時間:小的假 now 會讓「freshestMs 是負的」這條規則先把它濾掉,
  // 於是測到的不是前綴規則而是另一條(實際踩過)
  const now = Date.now()

  it('只挑前綴相符**且**夠舊的', () => {
    const got = selectStaleE2EDirs(
      [
        { name: `${E2E_ROOT_PREFIX}1`, freshestMs: now - 5 * HOUR }, // 舊 → 刪
        { name: `${E2E_ROOT_PREFIX}2`, freshestMs: now - 1 * HOUR } // 新 → 留
      ],
      { now, maxAgeMs: 2 * HOUR }
    )
    expect(got).toEqual([`${E2E_ROOT_PREFIX}1`])
  })

  it('名字**長得像**但不是隔離目錄的一律不碰', () => {
    // 這兩個是實際存在的鄰居,而且都不能刪:
    //   ai-teleprompter-recordings —— 未完成錄影,可能是使用者唯一救得回的檔案
    //   ai-tp-*  —— 測試自己釘住的目錄,要跨啟動讀它
    const got = selectStaleE2EDirs(
      [
        { name: 'ai-teleprompter-recordings', freshestMs: 0 },
        { name: 'ai-tp-recquit-123', freshestMs: now - 100 * HOUR },
        { name: 'ai-teleprompter-e2e-old', freshestMs: now - 100 * HOUR }
      ],
      { now, maxAgeMs: 2 * HOUR }
    )
    expect(got).toEqual(['ai-teleprompter-e2e-old'])
  })

  it('freshestMs 量不到(0 / NaN)時不刪 —— 不知道多舊就不要動它', () => {
    const got = selectStaleE2EDirs(
      [
        { name: `${E2E_ROOT_PREFIX}a`, freshestMs: 0 },
        { name: `${E2E_ROOT_PREFIX}b`, freshestMs: NaN },
        { name: `${E2E_ROOT_PREFIX}c` }
      ],
      { now, maxAgeMs: 2 * HOUR }
    )
    expect(got).toEqual([])
  })

  it('門檻是「大於等於」:剛好等於門檻的那一個會被回收(否則邊界永遠刪不掉)', () => {
    const got = selectStaleE2EDirs([{ name: `${E2E_ROOT_PREFIX}x`, freshestMs: now - 2 * HOUR }], {
      now,
      maxAgeMs: 2 * HOUR
    })
    expect(got).toEqual([`${E2E_ROOT_PREFIX}x`])
  })
})

describe('freshestMtimeMs / dirSizeBytes', () => {
  it('直屬子項比目錄本身新時,以子項為準(還在寫的實例不能被當成舊的)', () => {
    const root = mkdtempSync(join(tmpdir(), 'reap-test-'))
    try {
      const dir = join(root, `${E2E_ROOT_PREFIX}live`)
      mkdirSync(join(dir, 'logs'), { recursive: true })
      const soon = new Date(Date.now() + 3600_000)
      utimesSync(join(dir, 'logs'), soon, soon) // 只有子目錄剛剛被寫
      const old = new Date(Date.now() - 5 * HOUR)
      utimesSync(dir, old, old)
      expect(freshestMtimeMs(dir)).toBeGreaterThan(Date.now())
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('大小是遞迴的(回收幾 MB 要報得出來)', () => {
    const root = mkdtempSync(join(tmpdir(), 'reap-test-'))
    try {
      const dir = join(root, 'x')
      mkdirSync(join(dir, 'nested'), { recursive: true })
      writeFileSync(join(dir, 'a.bin'), Buffer.alloc(1024))
      writeFileSync(join(dir, 'nested', 'b.bin'), Buffer.alloc(2048))
      expect(dirSizeBytes(dir)).toBe(3072)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('reapE2ETempDirs', () => {
  /** 造一個假的 temp:一個舊的隔離目錄、一個新的、一個名字很像的鄰居。 */
  const setup = () => {
    const temp = mkdtempSync(join(tmpdir(), 'reap-root-'))
    const stale = join(temp, `${E2E_ROOT_PREFIX}old`)
    const fresh = join(temp, `${E2E_ROOT_PREFIX}new`)
    const neighbor = join(temp, 'ai-teleprompter-recordings')
    for (const d of [stale, fresh, neighbor]) {
      mkdirSync(d, { recursive: true })
      writeFileSync(join(d, 'rec-1.webm'), Buffer.alloc(4096))
    }
    // mtime 一律寫成明確的過去值:靠檔案系統當下的時間會讓「新增」的那一個
    // 可能比函式裡的 now 晚幾毫秒(age 變負的),maxAgeMs=0 那條就會偶爾紅
    const old = new Date(Date.now() - 5 * HOUR)
    const recent = new Date(Date.now() - 1000)
    utimesSync(stale, old, old)
    utimesSync(join(stale, 'rec-1.webm'), old, old)
    utimesSync(fresh, recent, recent)
    utimesSync(join(fresh, 'rec-1.webm'), recent, recent)
    return { temp, stale, fresh, neighbor }
  }

  it('只刪舊的隔離目錄,新目錄與名字相近的鄰居都留著,而且報得出回收量', () => {
    const { temp, stale, fresh, neighbor } = setup()
    try {
      const r = reapE2ETempDirs({ tempDir: temp })
      expect(r.removed).toEqual([`${E2E_ROOT_PREFIX}old`])
      expect(existsSync(stale)).toBe(false)
      expect(existsSync(fresh)).toBe(true)
      expect(existsSync(neighbor)).toBe(true)
      // 4096 的檔 + 目錄項本身;只斷「有量到」,不斷精確值(目錄大小隨檔案系統而異)
      expect(r.bytes).toBeGreaterThanOrEqual(4096)
      expect(r.keptFresh).toEqual([`${E2E_ROOT_PREFIX}new`])
      expect(r.failed).toEqual([])
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it('dry-run 一個都不刪,但盤點結果與真刪時相同', () => {
    const { temp, stale } = setup()
    try {
      const r = reapE2ETempDirs({ tempDir: temp, dryRun: true })
      expect(r.removed).toEqual([`${E2E_ROOT_PREFIX}old`])
      expect(existsSync(stale)).toBe(true)
      expect(r.bytes).toBeGreaterThanOrEqual(4096)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it('temp 目錄不存在時回一份空結果而不是拋錯(呼叫端在 run-e2e 的開頭)', () => {
    const r = reapE2ETempDirs({ tempDir: join(tmpdir(), 'reap-does-not-exist-xyz') })
    expect(r.removed).toEqual([])
    expect(r.failed).toEqual([])
  })

  it('門檻可調:--older-than-min 0 會把剛剛建的那個也收掉', () => {
    const { temp, fresh } = setup()
    try {
      const r = reapE2ETempDirs({ tempDir: temp, maxAgeMs: 0 })
      expect(r.removed.sort()).toEqual([`${E2E_ROOT_PREFIX}new`, `${E2E_ROOT_PREFIX}old`].sort())
      expect(existsSync(fresh)).toBe(false)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })
})

describe('前綴漂移守衛', () => {
  it('回收器認的前綴與 App 建目錄用的前綴是同一個字串', () => {
    // 漂移的症狀是「回收器一個都沒刪,而沒有任何東西會紅」—— 垃圾繼續長大。
    // 兩邊各有一份常數(TS 那邊要進 main bundle、這邊是 Node 腳本),所以釘住。
    expect(E2E_ROOT_PREFIX).toBe(APP_PREFIX)
  })

  it('預設門檻是 2 小時(不能是 0:那會刪掉正在跑的執行)', () => {
    expect(DEFAULT_MAX_AGE_MS).toBe(2 * 60 * 60 * 1000)
  })
})
