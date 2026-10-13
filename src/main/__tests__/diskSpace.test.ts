import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { readFreeBytes, type StatfsLike } from '../diskSpace'

/**
 * readFreeBytes —— 「這台電腦還剩多少空間」。
 *
 * 這一支的價值全在**兩個數字的差別**與**「問不到」不等於 0**:
 *   - 用 `bavail`(非特權使用者可用)而不是 `bfree`(全部可用)—— 拿後者算出來的
 *     數字會比使用者真的能寫入的多,而下載正是「他能不能寫入」這件事;
 *   - statfs 失敗時回 `null`,不是 0 —— 0 會被畫面上說成「你的磁碟滿了」,
 *     而那是對一台正常機器的假診斷。
 */
describe('readFreeBytes', () => {
  const stat = (s: Partial<StatfsLike>): (() => Promise<StatfsLike>) => async () => ({
    bsize: 4096,
    bavail: 1_000,
    ...s
  })

  it('回傳 bsize × bavail', async () => {
    expect(await readFreeBytes('/x', stat({ bsize: 512, bavail: 200 }))).toBe(102_400)
  })

  it('用 bavail 而不是 bfree(保留給 root 的那一份拿不到)', async () => {
    // 這條是這支模組唯一「算錯會讓使用者被擋下來」的地方:bfree 比較大,
    // 用它算出「還有空間」而下載實際上寫不進去。
    const s: StatfsLike & { bfree: number } = { bsize: 1000, bavail: 3, bfree: 99 }
    expect(await readFreeBytes('/x', async () => s)).toBe(3_000)
  })

  it('statfs 丟錯時回 null,不是 0', async () => {
    const boom = async (): Promise<StatfsLike> => {
      throw new Error('ENOTSUP')
    }
    expect(await readFreeBytes('/x', boom)).toBeNull()
  })

  it('荒謬/不可信的數字一律當成「問不到」', async () => {
    expect(await readFreeBytes('/x', stat({ bsize: 0 }))).toBeNull()
    expect(await readFreeBytes('/x', stat({ bavail: -1 }))).toBeNull()
    expect(await readFreeBytes('/x', stat({ bsize: Number.NaN }))).toBeNull()
    expect(await readFreeBytes('/x', stat({ bsize: Number.POSITIVE_INFINITY }))).toBeNull()
    // 溢位成不安全整數時也不是一個可以顯示的數字(會變成 -1.2 GB 那種假訊息)
    expect(await readFreeBytes('/x', stat({ bsize: 2 ** 40, bavail: 2 ** 40 }))).toBeNull()
  })

  it('真的 statfs 在這一版 Node/Windows 上拿得到一個可信的數字(不是 null)', async () => {
    // 這一條量的是**依賴本身**:打包版的 main 是 Electron 的 Node,而 statfs 是
    // Node 18.15+ 才有的 API。少了這條,升級 Electron 之後這裡會靜默變成「問不到」
    // —— 畫面上不會壞,只是磁碟診斷永遠不說真話。
    const free = await readFreeBytes(tmpdir())
    expect(free, 'statfs 在執行測試的環境上拿不到可用空間').not.toBeNull()
    expect(free!, '可用空間應該是個正數').toBeGreaterThan(0)
    // 大到不合理的值(例如把所有區塊數當成位元組)也擋掉
    expect(free!).toBeLessThan(2 ** 60)
  })
})
