/**
 * videoRecording.test.ts — 「錄影寫不進磁碟」這條路上,主進程不能死,而且必須回報失敗。
 *
 * ── 這條測試為什麼存在 ──
 *   `Active.failed` 宣告成「寫入失敗(磁盤滿/唯讀)後設起來」,但在這條測試之前
 *   它**從來沒有被指派過一次**:begin 裡唯一的 error 監聽是判斷開檔成敗的
 *   `once('error')`,open 之後就被消費掉了。於是:
 *
 *     1. `appendVideoChunk` 的 `active.failed` 判斷恆為 false → 寫入失敗照樣回
 *        `{ ok: true }`。renderer 那條「錄影無法寫入磁碟，已停止」(Scripts.tsx)
 *        是永遠到不了的死碼,而一段被截斷的 WebM 會被當成完整錄影存下來。
 *     2. 更貴的是第二個後果:WriteStream 在**沒有 'error' 監聽器**時發出 'error',
 *        Node 會把它當成未捕捉例外丟到 process —— main 的 uncaughtException
 *        (logging.ts)會跳 showErrorBox 然後 `app.quit()`。使用者正在講話,
 *        整個 App 就關掉了。
 *
 * ── 為什麼用假 stream 而不是真的把磁碟寫滿 ──
 *   「磁盤滿」在測試裡不是可移植的條件(CI 的檔案系統、權限、剩餘空間都不同),
 *   而一條只在某台機器上才會紅的測試等於沒有測試。這個模組對 fs 的用法很窄
 *   (一個 createWriteStream + write/end/destroy),所以把那個窄面換成可控的假
 *   stream:什麼時候失敗、失敗在第幾片,全部是我們指定的。
 *
 *   這也讓負向驗證成立:把常駐監聽拿掉,`emit('error')` 會直接從測試裡拋出去
 *   (沒有監聽器的 'error' 事件) —— 上面第 2 點就是這樣死的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 假 stream 在測試端看得到的形狀(真正被建立的物件在 fs 的 mock 工廠裡) */
interface FakeStream {
  chunks: Buffer[]
  ended: boolean
  destroyed: boolean
  emit(event: string, ...args: unknown[]): boolean
}

const h = vi.hoisted(() => ({
  tempDir: '',
  streams: [] as unknown[],
  behavior: {
    /** 開檔即失敗(權限/目錄不存在) */
    failOpen: false,
    /** 每一次 write 的回傳值(背壓語意);不足時沿用最後一個 */
    writeReturns: [] as boolean[],
    /** 第幾片(1 起算)的 write 之內同步送出錯誤 —— 模擬平台同步回報的 ENOSPC */
    syncErrorOn: [] as number[],
    /** 存檔對話框要回哪個路徑;null = 使用者按取消 */
    saveTo: null as string | null,
    /** 取消之後那個「要保留嗎」對話框要按哪一顆(0 = 存到預設資料夾、1 = 放棄) */
    keepResponse: 1
  }
}))

vi.mock('electron', () => ({
  app: { getPath: (n: string) => (n === 'temp' ? h.tempDir : `${h.tempDir}-userData`) },
  dialog: {
    showSaveDialog: () =>
      Promise.resolve(h.behavior.saveTo ? { canceled: false, filePath: h.behavior.saveTo } : { canceled: true }),
    showMessageBox: () => Promise.resolve({ response: h.behavior.keepResponse })
  }
}))

vi.mock('fs', async (importOriginal) => {
  const { EventEmitter } = await import('node:events')
  const real = await importOriginal<typeof import('fs')>()
  class FakeWriteStream extends EventEmitter {
    chunks: Buffer[] = []
    ended = false
    destroyed = false
    /** createWriteStream 的第一個參數:測試要自己在那個位置真的寫一個檔 */
    filePath: string
    constructor(filePath: string) {
      super()
      this.filePath = filePath
    }
    write(buf: Buffer): boolean {
      this.chunks.push(buf)
      const n = this.chunks.length
      if (h.behavior.syncErrorOn.includes(n)) {
        this.emit('error', new Error('ENOSPC: no space left on device'))
      }
      const arr = h.behavior.writeReturns
      return arr[n - 1] ?? arr[arr.length - 1] ?? true
    }
    end(cb?: () => void): void {
      this.ended = true
      cb?.()
    }
    destroy(): void {
      this.destroyed = true
    }
  }
  return {
    ...real,
    createWriteStream: (filePath: string) => {
      const s = new FakeWriteStream(filePath)
      h.streams.push(s)
      // 真的 createWriteStream 是非同步開檔的:open/error 都在之後才送達。
      // 同步回報會讓 begin 的兩個監聽器還沒掛上就先收到事件 —— 測到的順序是假的。
      setImmediate(() => {
        if (h.behavior.failOpen) s.emit('error', new Error('EACCES: permission denied'))
        else s.emit('open', 1)
      })
      return s
    }
  }
})

/** 每個測試都要一份乾淨的模組狀態(current / lastFinished 是模組層單例) */
async function loadModule(): Promise<typeof import('../videoRecording')> {
  return await import('../videoRecording')
}

interface FakeStreamWithPath extends FakeStream {
  filePath: string
}

const lastStream = (): FakeStreamWithPath => {
  const s = h.streams[h.streams.length - 1]
  if (!s) throw new Error('沒有任何假 stream 被建立')
  return s as FakeStreamWithPath
}

/**
 * 收一段「已經寫完」的錄影:因為 stream 是假的,暫存檔要自己真的寫出來 ——
 * 後面的存檔是 moveFile,檔案不在就只會得到 ENOENT,那條路徑就測不到。
 */
async function recordOnce(): Promise<void> {
  const { beginVideoRecording, appendVideoChunk, finishVideoRecording } = await loadModule()
  await beginVideoRecording()
  await appendVideoChunk(new Uint8Array([1, 2, 3]))
  await writeFile(lastStream().filePath, Buffer.from([1, 2, 3]))
  const fin = await finishVideoRecording()
  if (!fin.ok) throw new Error(`收尾失敗:${fin.error}`)
}

beforeEach(async () => {
  vi.resetModules()
  h.streams.length = 0
  h.behavior.failOpen = false
  h.behavior.writeReturns = []
  h.behavior.syncErrorOn = []
  h.behavior.saveTo = null
  h.behavior.keepResponse = 1
  h.tempDir = await mkdtemp(join(tmpdir(), 'ai-tp-videorec-'))
})

afterEach(async () => {
  // `${tempDir}-userData` 是假的 videos 根(見 electron 的 mock):「存到預設資料夾」
  // 那條路徑會真的建出目錄,所以兩邊都要清
  await rm(h.tempDir, { recursive: true, force: true })
  await rm(`${h.tempDir}-userData`, { recursive: true, force: true })
})

describe('videoRecording — 正常流程', () => {
  it('begin → 兩片 → finish:位元組數是累計的,而且 stream 有被關檔', async () => {
    const { beginVideoRecording, appendVideoChunk, finishVideoRecording } = await loadModule()

    expect((await beginVideoRecording()).ok).toBe(true)
    expect((await appendVideoChunk(new Uint8Array([1, 2, 3]))).ok).toBe(true)
    expect((await appendVideoChunk(new Uint8Array([4, 5]))).ok).toBe(true)

    const fin = await finishVideoRecording()
    expect(fin.ok).toBe(true)
    expect(fin.bytes).toBe(5)
    expect(lastStream().chunks.length).toBe(2)
    expect(lastStream().ended).toBe(true)
  })

  it('沒有任何一片(0 位元組)時 finish 回 empty,而不是一個 0 位元組的「錄影」', async () => {
    const { beginVideoRecording, finishVideoRecording } = await loadModule()
    await beginVideoRecording()
    const fin = await finishVideoRecording()
    expect(fin.ok).toBe(false)
    expect(fin.error).toBe('empty')
  })
})

describe('videoRecording — 開檔失敗', () => {
  it('begin 回 ok:false 並帶上真正的原因(不是一句籠統的失敗)', async () => {
    h.behavior.failOpen = true
    const { beginVideoRecording } = await loadModule()
    const res = await beginVideoRecording()
    expect(res.ok).toBe(false)
    expect(res.error).toContain('EACCES')
    expect(lastStream().destroyed, '開不起來的 stream 必須被銷毀').toBe(true)
  })

  it('開檔失敗之後,沒有進行中的錄影 —— 後續的分片直接被拒', async () => {
    h.behavior.failOpen = true
    const { beginVideoRecording, appendVideoChunk } = await loadModule()
    await beginVideoRecording()
    const res = await appendVideoChunk(new Uint8Array([1]))
    expect(res.ok).toBe(false)
    expect(res.error).toBe('沒有進行中的錄影')
  })
})

describe('videoRecording — 寫入失敗', () => {
  /**
   * 這是最直接的負向對照:修好之前,`write()` 內的同步錯誤會被 Node 往外拋
   * (整個 stream 上一個 error 監聽器都沒有),測試會在 emit 這一行就炸開;
   * 而且就算僥倖沒有拋,回傳值也是 `{ ok: true }`。
   */
  it('write 之內的同步錯誤(ENOSPC):回 ok:false,且不是無聲的 ok:true', async () => {
    const { beginVideoRecording, appendVideoChunk } = await loadModule()
    await beginVideoRecording()
    h.behavior.syncErrorOn = [1]
    // 這一片刻意回 false(背壓)—— 舊碼會在 write 之後掛 drain/error 監聽,
    // 而錯誤早已送達,那個 await 會永遠不醒;新的實作先讀一次 failed 才不會卡死。
    h.behavior.writeReturns = [false]

    const res = await appendVideoChunk(new Uint8Array([9]))
    expect(res.ok).toBe(false)
    expect(res.error).toContain('ENOSPC')
  })

  it('錯誤發生在兩片之間:下一片直接被拒,而且不再往同一個 stream 寫', async () => {
    const { beginVideoRecording, appendVideoChunk } = await loadModule()
    await beginVideoRecording()
    expect((await appendVideoChunk(new Uint8Array([1]))).ok).toBe(true)

    // 磁碟在這一刻滿了。有常駐監聽 → 記下來;沒有 → 這一行本身就會炸。
    lastStream().emit('error', new Error('ENOSPC: no space left on device'))

    const res = await appendVideoChunk(new Uint8Array([2]))
    expect(res.ok).toBe(false)
    expect(res.error).toContain('ENOSPC')
    expect(lastStream().chunks.length, '已經失敗之後不該再往 stream 寫').toBe(1)
  })

  it('背壓等待期間才失敗:仍然回 ok:false(不是等到 drain 就當作成功)', async () => {
    const { beginVideoRecording, appendVideoChunk } = await loadModule()
    await beginVideoRecording()
    h.behavior.writeReturns = [false]
    const stream = lastStream()
    // 這一輪 write 回 false,但錯誤晚一步才到(非同步)—— 正好落在
    // once('drain'/'error') 的等待視窗裡。
    setTimeout(() => stream.emit('error', new Error('EIO: i/o error')), 0)
    const res = await appendVideoChunk(new Uint8Array([7]))
    expect(res.ok).toBe(false)
    expect(res.error).toContain('EIO')
  })

  it('finish 把失敗一路帶回呼叫端,而不是悄悄回一個 ok', async () => {
    const { beginVideoRecording, appendVideoChunk, finishVideoRecording } = await loadModule()
    await beginVideoRecording()
    await appendVideoChunk(new Uint8Array([1, 2]))
    lastStream().emit('error', new Error('ENOSPC: no space left on device'))

    const fin = await finishVideoRecording()
    expect(fin.ok).toBe(false)
    expect(fin.error).toContain('ENOSPC')
    // 已經寫進去的位元組數還是要報出來 —— 那是「留下多少」的依據
    expect(fin.bytes).toBe(2)
  })
})

describe('videoRecording — 存檔與預覽旗標', () => {
  /**
   * `previewable` 決定 renderer 要擺一個真的 player,還是降級成「只給路徑 + 開啟
   * 資料夾」。而那個判斷讀的是 appProtocol 的 recordingRoots() —— 先前這裡自己
   * 又寫了一份同樣的兩個根目錄字串(註解還寫著「改一邊就要改兩邊」)。
   *
   * 這條測試把「同一份規則」罰下來:存進根目錄之下 → previewable,存到別處 →
   * 不 previewable。兩邊都量的話,把 isPreviewable 改成永遠回 true 也會紅。
   */
  it('存進可服務的根目錄 → previewable;存到別的地方 → 降級', async () => {
    const { saveVideoRecording } = await loadModule()

    await recordOnce()
    const insideRoot = join(h.tempDir, 'ai-teleprompter-recordings', 'done.webm')
    h.behavior.saveTo = insideRoot
    const inside = await saveVideoRecording('done.webm')
    expect(inside.ok).toBe(true)
    expect(inside.filePath).toBe(insideRoot)
    expect(inside.previewName).toBe('done.webm')
    expect(inside.previewable, '根目錄之下的檔案必須標成可預覽').toBe(true)

    await recordOnce()
    const outsideRoot = join(h.tempDir, 'somewhere-else', 'done.webm')
    h.behavior.saveTo = outsideRoot
    const outside = await saveVideoRecording('done.webm')
    expect(outside.ok).toBe(true)
    expect(
      outside.previewable,
      '根目錄之外不能標成可預覽 —— 那會擺出一個永遠轉不出畫面的 player'
    ).toBe(false)
  })

  it('使用者取消另存時不丢檔:問一次「要保留嗎」,選保留就進預設資料夾', async () => {
    const { saveVideoRecording } = await loadModule()
    await recordOnce()
    // showSaveDialog 回取消、showMessageBox 回 index 0(存到預設資料夾)
    h.behavior.saveTo = null
    h.behavior.keepResponse = 0
    const res = await saveVideoRecording('kept.webm')
    expect(res.ok).toBe(true)
    expect(res.autoSaved).toBe(true)
    expect(res.filePath).toContain('ScriptZen')
  })
})

describe('videoRecording — 放棄', () => {
  it('abort 之後就不再有進行中的錄影', async () => {
    const { beginVideoRecording, appendVideoChunk, abortVideoRecording } = await loadModule()
    await beginVideoRecording()
    await appendVideoChunk(new Uint8Array([1]))
    await abortVideoRecording()
    expect((await appendVideoChunk(new Uint8Array([2]))).ok).toBe(false)
  })
})
