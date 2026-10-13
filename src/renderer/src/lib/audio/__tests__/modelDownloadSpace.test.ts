import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkModelDownloadSpace,
  DISK_SPACE_TIMEOUT_MS,
  downloadFailureMessage,
  judgeDownloadSpace,
  SPACE_INSUFFICIENT_FACTOR,
  SPACE_TIGHT_FACTOR
} from '../modelDownloadSpace'
import { WHISPER_MODELS } from '../whisperClient'

const MB = 1024 * 1024
const BASE = WHISPER_MODELS.base

/**
 * modelDownloadSpace —— 下載模型之前的空間判斷,以及下載失敗時的診斷。
 *
 * 這一組測的是「**要不要說話**」與「說話時把哪一個原因放前面」,不是 IPC 的接線。
 * 理由與 captureNotice / permissions 那兩支相同:真正容易做錯的是那個判斷
 * (把「問不到」講成「磁碟滿了」、或把網路問題說成空間問題),而它兩個方向都會
 * 讓使用者去修一個沒有壞的東西。
 */
function stubDiskSpace(impl: () => Promise<{ ok: boolean; freeBytes?: number }>): void {
  vi.stubGlobal('window', { api: { diskSpace: impl } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('judgeDownloadSpace', () => {
  it('問不到空間(null)→ unknown,而且一個字都不多說', () => {
    const v = judgeDownloadSpace({ freeBytes: null, needBytes: BASE.bytes, label: BASE.label })
    expect(v.level).toBe('unknown')
    expect(v.warning).toBeNull()
  })

  it('空間充足 → ok,不吵使用者', () => {
    const v = judgeDownloadSpace({ freeBytes: 10 * 1024 * MB, needBytes: BASE.bytes, label: BASE.label })
    expect(v.level).toBe('ok')
    expect(v.warning).toBeNull()
  })

  it('空間有點緊 → tight,提醒會說「如果失敗」而不是宣布失敗', () => {
    const free = Math.round(BASE.bytes * SPACE_TIGHT_FACTOR) - 1
    const v = judgeDownloadSpace({ freeBytes: free, needBytes: BASE.bytes, label: BASE.label })
    expect(v.level).toBe('tight')
    expect(v.warning).toContain('如果失敗')
    // 不寫出一個精確的需求數字:係數是估算,寫出來會變成一個使用者會拿去減的假等式
    expect(v.warning).not.toMatch(/需要[\d.]+\s*(MB|GB)/)
  })

  it('空間明顯不足 → insufficient,而且給出兩條真的做得到的出路', () => {
    const free = Math.round(BASE.bytes * SPACE_INSUFFICIENT_FACTOR) - 1
    const v = judgeDownloadSpace({ freeBytes: free, needBytes: BASE.bytes, label: BASE.label })
    expect(v.level).toBe('insufficient')
    expect(v.warning).toContain('清出空間')
    // 換小模型與改用雲端辨識是他在同一台機器上真的能做的兩件事
    expect(v.warning).toContain('tiny')
    expect(v.warning).toContain('設定 → 語音辨識')
  })

  it('三個級別的門檻是「剛好等於就算還行」(邊界只有一個方向會示警)', () => {
    const at = (factor: number): string => {
      const v = judgeDownloadSpace({
        freeBytes: Math.round(BASE.bytes * factor),
        needBytes: BASE.bytes,
        label: BASE.label
      })
      return v.level
    }
    expect(at(SPACE_TIGHT_FACTOR)).toBe('ok')
    expect(at(SPACE_INSUFFICIENT_FACTOR)).toBe('tight')
  })

  it('訊息裡出現的大小是給人看的 MB/GB,不是位元組', () => {
    const v = judgeDownloadSpace({ freeBytes: 200 * MB, needBytes: BASE.bytes, label: BASE.label })
    expect(v.warning).toContain('MB')
    expect(v.warning).not.toMatch(/\d{7,}/)
  })
})

describe('checkModelDownloadSpace', () => {
  it('main 回 ok:true → 用那個數字判斷', async () => {
    stubDiskSpace(async () => ({ ok: true, freeBytes: 5 * 1024 * MB }))
    const v = await checkModelDownloadSpace('base')
    expect(v.level).toBe('ok')
  })

  it('main 回 ok:false(問不到)→ unknown,不是「沒有空間」', async () => {
    stubDiskSpace(async () => ({ ok: false }))
    const v = await checkModelDownloadSpace('base')
    expect(v.level).toBe('unknown')
    expect(v.warning).toBeNull()
  })

  it('IPC 直接丟錯 → unknown,而且不往外拋(問空間不該擋下載)', async () => {
    stubDiskSpace(async () => {
      throw new Error('ipc down')
    })
    await expect(checkModelDownloadSpace('base')).resolves.toMatchObject({ level: 'unknown' })
  })

  it('main 一直不回答(卡在同步工作)→ 超時當成問不到,不讓下載停在載入中', async () => {
    // 這一條守的是「無限等下去」這個形狀:ipcRenderer.invoke 的 promise 只有在 main
    // 回答時才會落地,而 main 在同步做事時不會回答。
    vi.useFakeTimers()
    try {
      stubDiskSpace(() => new Promise(() => undefined))
      const pending = checkModelDownloadSpace('base')
      await vi.advanceTimersByTimeAsync(DISK_SPACE_TIMEOUT_MS + 50)
      await expect(pending).resolves.toMatchObject({ level: 'unknown', warning: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it('沒有這條通道(舊版 preload)→ unknown,不拋錯', async () => {
    vi.stubGlobal('window', { api: {} })
    await expect(checkModelDownloadSpace('base')).resolves.toMatchObject({ level: 'unknown' })
  })

  it('模型的估算大小與標籤上寫的數字一致(兩者漂移時使用者會被誤導)', () => {
    // 標籤是給人看的「~145MB」,bytes 是給程式判斷的 —— 它們答的是同一個問題。
    // 漂移的後果是同一句話裡說兩個數字:選單說 145,警告說 400。
    for (const [key, model] of Object.entries(WHISPER_MODELS)) {
      const claimed = Number(model.label.match(/~(\d+)MB/)?.[1])
      expect(claimed, `${key} 的標籤沒有寫出 MB 數`).toBeGreaterThan(0)
      expect(model.bytes, `${key} 的 bytes 與標籤的「~${claimed}MB」不一致`).toBe(claimed * MB)
    }
  })
})

describe('downloadFailureMessage', () => {
  const failure = new Error('模型下載失敗:TypeError: Failed to fetch')

  it('空間充足 → 就是原本那一句,不加上不相關的雜訊', () => {
    const v = judgeDownloadSpace({ freeBytes: 50 * 1024 * MB, needBytes: BASE.bytes, label: BASE.label })
    const msg = downloadFailureMessage(failure, v)
    // 仍然是那條專門的文案(不是泛用的網路錯誤),而且沒有被塞進空間提醒。
    expect(msg).toContain('145MB')
    expect(msg).not.toContain('清出空間')
  })

  it('空間不足 → 把我們自己量到的原因放在**前面**(錯誤字串說的可能是網路)', () => {
    const v = judgeDownloadSpace({ freeBytes: 10 * MB, needBytes: BASE.bytes, label: BASE.label })
    const msg = downloadFailureMessage(failure, v)
    expect(msg.startsWith('這台電腦的剩餘空間只剩')).toBe(true)
    expect(msg.indexOf('剩餘空間')).toBeLessThan(msg.indexOf('huggingface.co'))
  })

  it('空間有點緊 → 原本的診斷仍然在前面(網路還是更可能的原因)', () => {
    const v = judgeDownloadSpace({
      freeBytes: Math.round(BASE.bytes * SPACE_TIGHT_FACTOR) - 1,
      needBytes: BASE.bytes,
      label: BASE.label
    })
    const msg = downloadFailureMessage(failure, v)
    expect(msg.startsWith('無法下載語音辨識模型')).toBe(true)
    // 附註仍然說得出下一步,但不搶走那一句診斷
    expect(msg).toContain('清出空間')
  })

  it('問不到空間 → 完全不提空間(不發明一個我們沒有量到的原因)', () => {
    const v = judgeDownloadSpace({ freeBytes: null, needBytes: BASE.bytes, label: BASE.label })
    const msg = downloadFailureMessage(failure, v)
    expect(msg).not.toContain('剩餘空間')
    expect(msg).toContain('145MB')
  })
})
