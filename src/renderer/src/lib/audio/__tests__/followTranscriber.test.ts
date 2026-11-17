import { describe, expect, it } from 'vitest'
import { cloudFollowConfigError, createCloudTranscriber } from '../followTranscriber'
import { DEFAULT_SETTINGS } from '@shared/types'
import type { AppSettings } from '@shared/types'

const cloudStt = (over: Partial<AppSettings['stt']['cloud']> = {}): AppSettings['stt'] => ({
  ...DEFAULT_SETTINGS.stt,
  engine: 'cloud',
  cloud: { baseUrl: 'https://api.example.com/openai/v1', apiKey: '', model: 'whisper-large-v3', ...over }
})

describe('跟讀的雲端設定檢查(選了雲端卻沒填齊 → 一開始就說去哪補)', () => {
  it('本地引擎永遠沒問題', () => {
    expect(cloudFollowConfigError({ ...DEFAULT_SETTINGS.stt, engine: 'local' })).toBeNull()
  })
  it('雲端且 Base URL、模型都有 → 可以開始(金鑰在主程序安全儲存,這裡看不到也不擋)', () => {
    expect(cloudFollowConfigError(cloudStt())).toBeNull()
  })
  it('缺 Base URL 或模型 → 指向「設定 → 語音辨識」,也給改回本地的退路', () => {
    for (const stt of [cloudStt({ baseUrl: '  ' }), cloudStt({ model: '' })]) {
      const msg = cloudFollowConfigError(stt)
      expect(msg).toContain('設定 → 語音辨識')
      expect(msg).toContain('本地 Whisper')
    }
  })
})

describe('雲端跟讀轉錄器', () => {
  it('不需要本地模型;每段編成 16 kHz WAV 連同設定送出', async () => {
    const calls: { baseUrl: string; model: string; language?: string; audio: Uint8Array }[] = []
    const t = createCloudTranscriber(cloudStt(), async (a) => {
      calls.push(a)
      return { ok: true, text: '大家好' }
    })
    expect(t.needsModel).toBe(false)
    expect(await t.transcribe(new Float32Array(1600), 'zh')).toBe('大家好')
    expect(calls).toHaveLength(1)
    expect(calls[0].model).toBe('whisper-large-v3')
    expect(calls[0].language).toBe('zh')
    const head = String.fromCharCode(...calls[0].audio.subarray(0, 4))
    expect(head).toBe('RIFF')
    expect(new DataView(calls[0].audio.buffer, calls[0].audio.byteOffset).getUint32(24, true)).toBe(16000)
  })

  it('依序送出、依序交回:前一段慢,後一段也不會先回來(跟讀對位只往前走)', async () => {
    const order: string[] = []
    let n = 0
    const t = createCloudTranscriber(cloudStt(), async () => {
      const id = ++n
      order.push(`start${id}`)
      await new Promise((r) => setTimeout(r, id === 1 ? 30 : 1))
      order.push(`end${id}`)
      return { ok: true, text: `段${id}` }
    })
    const done: string[] = []
    await Promise.all([
      t.transcribe(new Float32Array(10), 'zh').then((s) => done.push(s)),
      t.transcribe(new Float32Array(10), 'zh').then((s) => done.push(s))
    ])
    expect(done).toEqual(['段1', '段2'])
    expect(order).toEqual(['start1', 'end1', 'start2', 'end2'])
  })

  it('一段失敗只讓那一段 reject,退避期過後照常', async () => {
    let n = 0
    let clock = 1000
    const t = createCloudTranscriber(cloudStt(), async () => (++n === 1 ? { ok: false, error: '500 oops' } : { ok: true, text: '第二段' }), () => clock)
    await expect(t.transcribe(new Float32Array(10), 'zh')).rejects.toThrow('500')
    clock += 2_001
    await expect(t.transcribe(new Float32Array(10), 'zh')).resolves.toBe('第二段')
  })

  it('第十二輪 P3-4：失敗後退避——期間不再把聲音送出去，而且間隔倍增、成功即歸零', async () => {
    let calls = 0
    let ok = false
    let clock = 0
    const t = createCloudTranscriber(cloudStt(), async () => {
      calls++
      return ok ? { ok: true, text: '好了' } : { ok: false, error: '雲端語音 API 暫時出問題（500）' }
    }, () => clock)
    const seg = (): Promise<string> => t.transcribe(new Float32Array(10), 'zh')
    await expect(seg()).rejects.toThrow('500')
    expect(calls).toBe(1)
    // 退避中（2 秒內）：連送 5 段都不會打到服務，錯誤原因照舊回報
    for (let i = 0; i < 5; i++) {
      clock += 300
      await expect(seg()).rejects.toThrow('500')
    }
    expect(calls).toBe(1)
    // 過了 2 秒：再試一次，仍失敗 → 這次要等 4 秒
    clock = 2_100
    await expect(seg()).rejects.toThrow('500')
    expect(calls).toBe(2)
    clock += 3_900
    await expect(seg()).rejects.toThrow('500')
    expect(calls).toBe(2)
    clock += 200
    ok = true
    await expect(seg()).resolves.toBe('好了')
    expect(calls).toBe(3)
    // 成功後不再退避
    await expect(seg()).resolves.toBe('好了')
    expect(calls).toBe(4)
  })

  it('第十二輪 P3-4：設定錯誤（fatal，如 401）直接退避 60 秒；34 秒內只送一次', async () => {
    let calls = 0
    let clock = 0
    const t = createCloudTranscriber(cloudStt(), async () => {
      calls++
      return { ok: false, error: '雲端語音 API 拒絕了金鑰（401）', fatal: true }
    }, () => clock)
    for (let s = 0; s < 34; s += 2) {
      clock = s * 1000
      await t.transcribe(new Float32Array(10), 'zh').catch(() => undefined)
    }
    expect(calls).toBe(1)
    clock = 61_000
    await t.transcribe(new Float32Array(10), 'zh').catch(() => undefined)
    expect(calls).toBe(2)
  })
})
