import { pipeline, env, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import { probeWebGpu } from './webgpuProbe'

// 模型一律從 HuggingFace Hub 下載並快取在瀏覽器 Cache API（同 origin 共享）
env.allowLocalModels = false

let transcriber: AutomaticSpeechRecognitionPipeline | null = null
let currentKey = ''
/**
 * 最新一次 load 的世代序號(由 client 端帶進來)。
 *
 * 為什麼需要:message handler 是 async,而 load() 裡有真正的 await
 * (pipeline 下載 + dispose)。兩個 load 訊息進來時會**交錯** —— 實測:
 * small 先載完、base 後到,結果 worker 裡留下的是 base。
 *
 * 症狀是這個專案最難察覺的那一類:使用者設了 small、UI 也顯示切換成功,
 * 實際轉錄仍用 base,而且沒有任何錯誤訊息。所以這裡在落地的每一個點都檢查世代。
 */
let currentGeneration = 0

type Device = 'webgpu' | 'wasm'

interface LoadMsg {
  type: 'load'
  modelId: string
  /** 由 WhisperClient 指派;用來丟棄晚到的舊請求 */
  generation: number
  device?: Device
}
interface TranscribeMsg {
  type: 'transcribe'
  id: number
  audio: Float32Array
  language?: string
  /** true = 連同分段時間戳一起回(逐字稿/SRT 匯出用);false 只回純文字(跟讀) */
  timestamps?: boolean
}
type InMsg = LoadMsg | TranscribeMsg

/** WebGPU 已經嘗試過而失敗:這個 worker 的 onnxruntime 已被汙染,不能在原地改用 CPU(見 webgpuProbe.ts) */
class WebGpuInitError extends Error {}

async function load(modelId: string, wantGpu: boolean, generation: number): Promise<Device | null> {
  // 沒有 GPU 轉接器就根本不碰 webgpu 後端 —— 一旦碰過而失敗,同一個 worker 之後連 wasm 都起不來
  let preferGpu = wantGpu
  if (wantGpu && !(await probeWebGpu(navigator as unknown as Parameters<typeof probeWebGpu>[0]))) {
    preferGpu = false
    self.postMessage({ type: 'status', message: '這台電腦沒有可用的 GPU 加速，改用 CPU' })
  }
  const key = `${modelId}::${preferGpu ? 'webgpu' : 'wasm'}`
  if (transcriber && currentKey === key) return preferGpu ? 'webgpu' : 'wasm'

  if (transcriber) {
    await transcriber.dispose()
    transcriber = null
    currentKey = ''
  }

  // 在每個 await 之後都要重新確認自己仍是最新的一輪:dispose 與 pipeline()
  // 都是真的非同步點,交錯就發生在這裡。
  const stale = (): boolean => generation !== currentGeneration

  const tryDevice = async (device: Device): Promise<AutomaticSpeechRecognitionPipeline> =>
    pipeline('automatic-speech-recognition', modelId, {
      device,
      dtype:
        device === 'webgpu'
          ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
          : 'q8',
      progress_callback: (p: unknown) => self.postMessage({ type: 'progress', payload: p })
    })

  if (preferGpu) {
    try {
      const next = await tryDevice('webgpu')
      // 晚到的舊輪:丟棄剛載好的 pipeline(它會佔幾百 MB),並且**不碰**
      // transcriber / currentKey —— 那些屬於更新的一輪。
      if (stale()) {
        void next.dispose()
        return null
      }
      transcriber = next
      currentKey = key
      return 'webgpu'
    } catch (err) {
      // 這一輪已經過期,fallback 下去只會與新一輪爭 transcriber
      if (stale()) return null
      self.postMessage({
        type: 'status',
        message: `WebGPU 初始化失敗，改用 CPU（${err instanceof Error ? err.message.slice(0, 80) : 'unknown'}）`
      })
      // 不在原地重試:交給 client 換一個乾淨的 worker 以 CPU 重載
      throw new WebGpuInitError(err instanceof Error ? err.message : String(err))
    }
  }
  const next = await tryDevice('wasm')
  if (stale()) {
    void next.dispose()
    return null
  }
  transcriber = next
  currentKey = `${modelId}::wasm`
  return 'wasm'
}

/**
 * 訊息序列化閘。
 *
 * message handler 是 async,兩則訊息會**交錯**執行。client 端雖以 chain 逐段排隊,
 * 但辨識逾時只 reject client 端的那筆 —— chain 隨即前進、下一段的 postMessage
 * 立刻送達,而 worker 還在跑上一段,同一個 pipeline 被重入(它不可重入)。
 * 載入同理:連續切兩次模型,兩三份 pipeline 會**並行下載**(small ≈ 500MB)。
 * 這裡把所有訊息排成單一隊列逐則執行,是這兩個洞的共同收口;client 端的 chain
 * 因此從「正確性的最後一道」降級為「減少排隊延遲的第一道」,逾時跳隊也安全。
 */
let draining = false
const queue: InMsg[] = []

self.addEventListener('message', (e: MessageEvent<InMsg>) => {
  // 世代在**收到**時就推進,不是輪到它執行時:佇列裡還排著較新的 load 時,
  // 正在跑的舊 load 必須已經被判為過期 —— 否則它會發出未標記的 ready,
  // 讓 client 端等待新模型的 load() 提早 resolve(實際載好的是舊模型)。
  if (e.data.type === 'load' && e.data.generation > currentGeneration) currentGeneration = e.data.generation
  queue.push(e.data)
  if (!draining) void drainQueue()
})

async function drainQueue(): Promise<void> {
  draining = true
  try {
    while (queue.length > 0) {
      const msg = queue.shift() as InMsg
      await handleMessage(msg)
    }
  } finally {
    draining = false
  }
}

async function handleMessage(msg: InMsg): Promise<void> {
  try {
    if (msg.type === 'load') {
      // 排隊期間已被更新的 load 取代:直接跳過(不下載、不回覆;client 已 reject 舊輪)
      if (msg.generation !== currentGeneration) return
      const device = await load(msg.modelId, msg.device !== 'wasm', msg.generation)
      // null = 這一輪已被更新的一輪取代。它**不該**發 ready:
      // client 端已經把舊輪 reject 掉了,發 ready 只會讓已終結的 promise 再動一次。
      if (device !== null) self.postMessage({ type: 'ready', device, generation: msg.generation })
      return
    }
    if (msg.type === 'transcribe') {
      if (!transcriber) throw new Error('模型尚未載入')
      const out = await transcriber(msg.audio, {
        language: !msg.language || msg.language === 'auto' ? undefined : msg.language,
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        // 逐字稿匯出需要分段時間戳(SRT cue);跟讀不需要(多了反而慢一點)
        return_timestamps: msg.timestamps === true
      })
      const text = Array.isArray(out) ? out[0]?.text ?? '' : (out as { text: string }).text
      const stamped = msg.timestamps === true
      const raw = stamped ? (out as { chunks?: Array<{ text: string; timestamp: [number | null, number | null] }> }).chunks : undefined
      self.postMessage({
        type: 'result',
        id: msg.id,
        text: text.trim(),
        // timestamp 可能是 [start, null](最後一段結束點未知)—— 交給 SRT 產生器夾
        chunks: raw?.map((c) => ({ text: c.text, start: c.timestamp[0] ?? 0, end: c.timestamp[1] }))
      })
      return
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    /**
     * 載入失敗 = **模型下載/初始化**失敗,而訊息本身看不出這件事:
     * 它通常只是一句 `Failed to fetch`。
     *
     * 加上一個穩定標記的理由是這個 repo 記過最多次的那一種:使用者會看到的是
     * **第一次使用的那一面牆**,而「網路連線失敗」與「我們的模型下載失敗」在
     * 使用者眼中的下一步完全不同(後者要說下載多大、下載完就能離線、可以換小模型)。
     * 分類看的就是這個標記(見 shared/errorCodes.ts 的 E_MODEL_DOWNLOAD_FAILED
     * 與 renderer/src/lib/describeError.ts 的規則表)。
     *
     * 只加在 `load` 上:轉錄失敗的訊息由呼叫端自己組(它們有段落與重試的語意),
     * 加上這個前綴會把「這一段沒聽清楚」說成「模型下載失敗」。
     */
    const message = msg.type === 'load' ? `模型下載失敗：${detail}` : detail
    // 載入失敗也標上世代:舊輪的失敗不能讓新一輪的 load() 被 reject
    if (msg.type === 'load' && msg.generation !== currentGeneration) return
    self.postMessage({
      type: 'error',
      id: 'id' in msg ? msg.id : null,
      ...(msg.type === 'load' ? { generation: msg.generation } : {}),
      ...(err instanceof WebGpuInitError ? { retryCpu: true } : {}),
      message
    })
  }
}
