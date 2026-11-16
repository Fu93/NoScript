/**
 * loggingRotation.test.ts — 日誌輪替的**檔案級**契約。
 *
 * 為什麼這些斷言先前不存在:PRODUCTIZATION_GAPS O-4 明載「輪替邏輯沒有測試」,
 * 而原實作的缺陷正是那種「沒有測試就活到今天」的形狀:只位移 .1/.2、最後把
 * 當前的 main.log **直接刪掉**而不是讓位成 main.1 —— 「保留 3 檔」不存在,
 * 每次輪替剛好毀掉最新的 1MB(崩潰當下的現場)。用虛擬 Electron(app.getPath
 * 指到真實暫存目錄)+ 真實 fs 逐步驗證三輪輪替。
 */
import { mkdirSync, mkdtempSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tempRoot = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({
  app: { getPath: (_: string): string => tempRoot.dir },
  dialog: {}
}))

import { logFile, rotateIfLarge } from '../logging'

const LOGS = (): string => join(tempRoot.dir, 'logs')
const p = (name: string): string => join(LOGS(), name)

/** 寫入帶可辨識標記的檔案(內容 = marker × count),讓「誰讓位到誰」可以從內容驗證 */
const seed = (name: string, marker: string, size: number): void => {
  writeFileSync(p(name), marker.repeat(size))
}
const content = (name: string): string => {
  const path = p(name)
  if (!existsSync(path)) return ''
  // Windows 對剛 rename 完的檔案立即開啟偶發 UNKNOWN(掃描器的短暫鎖):小重試
  for (let i = 0; i < 20; i++) {
    try {
      return readFileSync(path, 'utf-8')
    } catch {
      /* retry */
    }
  }
  return readFileSync(path, 'utf-8')
}

beforeEach(() => {
  tempRoot.dir = mkdtempSync(join(tmpdir(), 'logging-rotation-'))
  mkdirSync(LOGS(), { recursive: true })
})

describe('rotateIfLarge — 輪替保留 3 檔', () => {
  it('寫滿的 main.log 讓位成 main.1;舊 main.1 → main.2;main.2 原內容刪除', () => {
    seed('main.log', 'NEW', 1_000_001)
    seed('main.1.log', 'ONE', 100)
    seed('main.2.log', 'TWO', 100)

    rotateIfLarge()

    // 目前槽位空出來(下一筆寫入從乾淨的 main.log 開始),三檔契約成立
    expect(existsSync(logFile())).toBe(false)
    expect(content('main.1.log')).toBe('NEW'.repeat(1_000_001))
    expect(content('main.2.log')).toBe('ONE'.repeat(100))
    expect(existsSync(p('main.3.log'))).toBe(false)
  })

  it('main.log 未達門檻時整鏈不動', () => {
    seed('main.log', 'SMALL', 100)
    seed('main.1.log', 'ONE', 100)
    seed('main.2.log', 'TWO', 100)

    rotateIfLarge()

    expect(content('main.log')).toBe('SMALL'.repeat(100))
    expect(content('main.1.log')).toBe('ONE'.repeat(100))
    expect(content('main.2.log')).toBe('TWO'.repeat(100))
  })

  it('連續三輪:三個槽位都在、內容依序讓位(原缺陷:main.1 永遠空、每輪刪掉最新 1MB)', () => {
    // 三輪用不同大小(而不是不同字串)判別:Windows 的掃描器對剛 rename 的檔案
    // 有秒級的 open 鎖(本機實測 statSync 通過、readFileSync 撞 UNKNOWN),
    // 大小是 statSync 層就能驗的等價訊號,不與環境競速。
    const round = (n: number): number => 1_000_000 + n * 2
    // 第一輪
    seed('main.log', 'R', round(1))
    rotateIfLarge()
    // 第二輪(main.log 是輪替後新寫入的)
    seed('main.log', 'R', round(2))
    rotateIfLarge()
    // 第三輪
    seed('main.log', 'R', round(3))
    rotateIfLarge()

    // 三輪下來三個槽位全部有內容,且順序正確:最新在最前
    expect(existsSync(p('main.1.log')) && statSync(p('main.1.log')).size).toBe(round(3))
    expect(existsSync(p('main.2.log')) && statSync(p('main.2.log')).size).toBe(round(2))
    expect(existsSync(p('main.3.log'))).toBe(false)
    expect(existsSync(logFile())).toBe(false)
  })
})
