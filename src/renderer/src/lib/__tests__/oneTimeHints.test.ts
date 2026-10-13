/**
 * oneTimeHints.test.ts — 「重設一次性提示」的判定。
 *
 * 這支模組的價值全部在**誠實的邊界**上,所以測試也集中在邊界,而不是 happy path:
 *   1. 「沒有東西可以重設」與「重設成功」必須分得開(回傳值驅動 toast 的措辭)。
 *   2. `[]`(合法的空清單)不算「有東西被關掉」—— 它是預設值,不是使用者的決定。
 *   3. 壞掉的值(不是 JSON、不是陣列)不能讓重設整個停擺:它應該被視為
 *      「有東西但讀不懂」並清掉,而不是讓後面每一項都重設不了。
 *   4. localStorage 不可得時不拋錯(隱私模式),而且**不謊報成功**。
 *
 * 為什麼第 3 點要花一條測試:真實世界裡 `ai-tp.preflight.dismissed` 是舊版本、
 * 使用者自己或其他工具都寫得進去的鍵(PreflightCard 的 readDismissed 檔頭記過
 * 同一件事)。一個 `JSON.parse` 拋出去就會讓整顆重設鈕變成「按了沒反應」。
 *
 * 環境是 node(見 vitest.config.ts),所以 localStorage / window 一律用 stub ——
 * 這也讓「不可得」那條測得出來(真的瀏覽器裡很難製造)。
 */
import { describe, expect, it, afterEach, vi } from 'vitest'
import {
  PREFLIGHT_DISMISSED_KEY,
  REC_COUNTDOWN_OFF_KEY,
  ONE_TIME_HINTS_CHANGED_EVENT,
  activeOneTimeHints,
  describeOneTimeHintReset,
  resetOneTimeHints
} from '../oneTimeHints'

function stubLocalStorage(seed: Record<string, string> = {}): Map<string, string> {
  const map = new Map(Object.entries(seed))
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k)
  })
  return map
}

/** window 只需要 dispatchEvent(模組會用它廣播「紀錄變了」) */
function stubWindow(): Event[] {
  const seen: Event[] = []
  vi.stubGlobal('window', { dispatchEvent: (e: Event) => void seen.push(e) })
  return seen
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resetOneTimeHints', () => {
  it('乾淨的環境:什麼都不清,而且回傳空陣列(不能謊報成功)', () => {
    const map = stubLocalStorage()
    const events = stubWindow()
    expect(activeOneTimeHints()).toEqual([])
    expect(resetOneTimeHints()).toEqual([])
    expect(map.size).toBe(0)
    // 沒有變更就不該廣播:每按一次都廣播會讓畫面上的元件白白重讀一遍
    expect(events).toHaveLength(0)
  })

  it('兩個鍵都有值時兩個都清,並回傳被清掉的項目', () => {
    const map = stubLocalStorage({
      [REC_COUNTDOWN_OFF_KEY]: '1',
      [PREFLIGHT_DISMISSED_KEY]: JSON.stringify(['stt-local-download'])
    })
    const events = stubWindow()
    expect(activeOneTimeHints().map((h) => h.id)).toEqual(['rec-countdown', 'preflight-dismissed'])

    const cleared = resetOneTimeHints()
    expect(cleared.map((h) => h.id)).toEqual(['rec-countdown', 'preflight-dismissed'])
    expect(map.has(REC_COUNTDOWN_OFF_KEY)).toBe(false)
    expect(map.has(PREFLIGHT_DISMISSED_KEY)).toBe(false)
    // 廣播:同一個畫面上的檢查卡與狀態那一行要當場更新(見模組檔頭)
    expect(events.map((e) => e.type)).toEqual([ONE_TIME_HINTS_CHANGED_EVENT])
  })

  it('空的忽略清單(`[]`)不算「被關掉」—— 它是預設值,不是使用者的決定', () => {
    const map = stubLocalStorage({ [PREFLIGHT_DISMISSED_KEY]: '[]' })
    stubWindow()
    expect(activeOneTimeHints()).toEqual([])
    expect(resetOneTimeHints()).toEqual([])
    // 刻意**不**動它:回傳「已重設」會讓使用者以為自己修好了某件事
    expect(map.get(PREFLIGHT_DISMISSED_KEY)).toBe('[]')
  })

  it('壞掉的值不讓重設整個停擺,而且「有幾項」與「清得掉幾項」必須一致', () => {
    const map = stubLocalStorage({
      [REC_COUNTDOWN_OFF_KEY]: '1',
      [PREFLIGHT_DISMISSED_KEY]: '{"id":1}'
    })
    stubWindow()
    // 壞掉的那一項不算「被關掉」—— 讀取端(檢查卡的 readDismissed)對它也是
    // 「沒忽略任何一項」。兩者不一致的症狀是一顆按了看起來沒用的鈕。
    expect(activeOneTimeHints().map((h) => h.id)).toEqual(['rec-countdown'])
    const cleared = resetOneTimeHints()
    expect(cleared.map((h) => h.id)).toEqual(['rec-countdown'])
    // 好的那一項真的被清掉;壞掉的那個鍵留著(不是我們寫的格式就不是我們的紀錄)
    expect(map.has(REC_COUNTDOWN_OFF_KEY)).toBe(false)
    expect(map.get(PREFLIGHT_DISMISSED_KEY)).toBe('{"id":1}')
  })

  it('倒數偏好的判斷與 Scripts 的讀取逐字一致:只有 `1` 算是關掉了', () => {
    const map = stubLocalStorage({ [REC_COUNTDOWN_OFF_KEY]: 'true' })
    stubWindow()
    // Scripts.tsx 讀的是 `=== '1'`,所以 `'true'` 對它等於「沒關掉」;
    // 若這裡說「有」,重設鈕就會宣稱清掉了一個實際上還在運作的提示。
    expect(activeOneTimeHints()).toEqual([])
    expect(resetOneTimeHints()).toEqual([])
    expect(map.has(REC_COUNTDOWN_OFF_KEY)).toBe(true)
  })

  it('localStorage 不可得時不拋錯,而且不列入 cleared', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {
        throw new Error('denied')
      }
    })
    stubWindow()
    expect(activeOneTimeHints()).toEqual([])
    expect(() => resetOneTimeHints()).not.toThrow()
    expect(resetOneTimeHints()).toEqual([])
  })

  it('沒有 window 時(單元/無 UI 環境)不拋錯', () => {
    stubLocalStorage({ [REC_COUNTDOWN_OFF_KEY]: '1' })
    vi.stubGlobal('window', undefined)
    expect(() => resetOneTimeHints()).not.toThrow()
  })
})

describe('describeOneTimeHintReset', () => {
  it('兩種結果給不同的句子 —— 使用者才分得出「修好了」與「本來就沒事」', () => {
    const nothing = describeOneTimeHintReset([])
    const something = describeOneTimeHintReset([
      { id: 'rec-countdown', key: REC_COUNTDOWN_OFF_KEY, label: '錄影前的倒數', where: '' }
    ])
    expect(nothing).toContain('沒有東西需要重設')
    expect(something).toContain('錄影前的倒數')
    expect(something).not.toBe(nothing)
  })
})
