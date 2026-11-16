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

  it('一段失敗只讓那一段 reject,後面照常', async () => {
    let n = 0
    const t = createCloudTranscriber(cloudStt(), async () => (++n === 1 ? { ok: false, error: '401 Unauthorized' } : { ok: true, text: '第二段' }))
    await expect(t.transcribe(new Float32Array(10), 'zh')).rejects.toThrow('401')
    await expect(t.transcribe(new Float32Array(10), 'zh')).resolves.toBe('第二段')
  })
})
