import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { E2E_ROOT_PREFIX, defaultE2ERoot, resolveE2EIsolation } from '../e2eIsolation'

/**
 * e2eIsolation.test.ts — 「隔離的邊界」本身要有探針。
 *
 * 這一組測試存在的理由不是「函式算得對」,而是**這條界線原本只寫在註解裡**:
 * index.ts 的 `if (process.env['AI_TP_E2E'] === '1')` 上面寫著「打包後的使用者
 * 永遠走不到」,而隔壁 debug.ts 的三個旗標全部都有 `!app.isPackaged`。
 * 註解說謊不會有任何東西變紅,所以把它變成斷言 —— 見檔頭 1 的實際後果
 * (安裝版的 userData/日誌被搬走 = 使用者看到「資料全不見了」)。
 *
 * 每一條都有對應的負向驗證:
 *   拿掉 `if (input.isPackaged) return null` → 「打包版」那兩條當場紅;
 *   把 temp/videos 改回 `app.getPath(...)`(即不隔離)→ 「三個路徑都在根之下」
 *   那一條紅,而它正是「回收 = 刪一個目錄」成立的前提。
 */
const base = {
  isPackaged: false,
  e2e: '1',
  pinned: undefined as string | undefined,
  // 路徑用 os.tmpdir() + path.join 組出來:測試要在 Windows / macOS / Linux 都成立,
  // 不能寫死 'C:\\Temp'(那在 POSIX 上不是分隔符號,前綴比對會誤判)
  systemTemp: join(tmpdir(), 'noscript-test-systemp'),
  now: 1_700_000_000_000
}

describe('resolveE2EIsolation', () => {
  it('打包版永遠不隔離 —— 這是這個函式存在的理由,不是整潔偏好', () => {
    expect(resolveE2EIsolation({ ...base, isPackaged: true })).toBeNull()
  })

  it('打包版就算被 AI_TP_E2E_USERDATA 指到別的路徑,也一個 setPath 都不做', () => {
    // 這一條比上一條更壞的情境:使用者(或某個啟動腳本)不只知道旗標,
    // 還指定了目錄。修好之前,那一行會照著搬到任意路徑。
    expect(
      resolveE2EIsolation({ ...base, isPackaged: true, pinned: 'D:\\somewhere\\else' })
    ).toBeNull()
  })

  it('沒有 AI_TP_E2E=1 就不隔離(開發時的 userData 必須是真的那份)', () => {
    expect(resolveE2EIsolation({ ...base, e2e: undefined })).toBeNull()
    expect(resolveE2EIsolation({ ...base, e2e: '' })).toBeNull()
    // 只認 '1':'true' / '0' 這些寫法在這裡是「沒有要求」,不是「大概有」
    expect(resolveE2EIsolation({ ...base, e2e: 'true' })).toBeNull()
    expect(resolveE2EIsolation({ ...base, e2e: '0' })).toBeNull()
  })

  it('未釘住時:隔離根是系統 temp 底下帶時間戳的目錄,pinned=false', () => {
    const got = resolveE2EIsolation(base)
    expect(got).not.toBeNull()
    expect(got!.root).toBe(join(base.systemTemp, `${E2E_ROOT_PREFIX}${base.now}`))
    expect(got!.userData).toBe(got!.root)
    expect(got!.pinned).toBe(false)
  })

  it('釘住時:根就是釘住的那個路徑,而且標記 pinned=true', () => {
    const pinned = join(tmpdir(), 'ai-tp-recquit-123')
    const got = resolveE2EIsolation({ ...base, pinned })
    expect(got!.root).toBe(pinned)
    expect(got!.userData).toBe(pinned)
    expect(got!.pinned).toBe(true)
  })

  it('只有空白的用戶端輸入視同沒釘住(不能產生一個叫「 」的目錄)', () => {
    const got = resolveE2EIsolation({ ...base, pinned: '   ' })
    expect(got!.root).toBe(join(base.systemTemp, `${E2E_ROOT_PREFIX}${base.now}`))
    expect(got!.pinned).toBe(false)
  })

  it('userData / temp / videos 三個路徑必須都在同一個根之下', () => {
    // 這是「回收 = 刪一個目錄」與「錄影不會落在機器共用目錄」兩件事的**共同前提**。
    // 少搬任何一個,temp 就回到 %TEMP% 的共用狀態:第十二輪的跨閘門汙染
    // (audit:effects 被別人的錄影殘檔弄紅)就是那個狀態下的產物。
    for (const pinned of [undefined, join(tmpdir(), 'ai-tp-pinned')]) {
      const got = resolveE2EIsolation({ ...base, pinned })!
      const root = got.root.endsWith(sep) ? got.root : `${got.root}${sep}`
      for (const p of [got.userData, got.temp, got.videos]) {
        // userData 就是根本身;temp / videos 在它之下。兩者都算「在根之下」
        // (前綴比對必須帶分隔符,否則 ...-1234 會被 ...-123 這個根誤收)
        expect(p === got.root || p.startsWith(root), `${p} 不在隔離根 ${root} 之下`).toBe(true)
      }
      // temp / videos 必須是根之下的**不同**子目錄:同一個的話,錄影檔會跟
      // IndexedDB 混在一起,而「保留」就是把檔案搬進自己的資料庫目錄。
      expect(got.temp).not.toBe(got.videos)
    }
  })
})

describe('defaultE2ERoot', () => {
  it('目錄名以回收器認得的前綴開頭(刪錯目錄比不刪更糟)', () => {
    const p = defaultE2ERoot(join(tmpdir(), 'x'), 42)
    expect(p.endsWith(`${E2E_ROOT_PREFIX}42`)).toBe(true)
    expect(E2E_ROOT_PREFIX).toBe('ai-teleprompter-e2e-')
  })
})
