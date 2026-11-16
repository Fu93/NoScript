/**
 * videoRecording.ts — 錄影提詞的分片落盤。
 *
 * 為什麼需要這個模組(而不是沿用 `util:save-recording` 一次把整段丟過來):
 *
 *   舊路徑是 renderer 把所有 chunk 攢在 `recChunksRef`,停止時 `blob.arrayBuffer()`
 *   一次性複製、整包過 IPC、main 再 `Buffer.from` 寫入。一段 720p 的長錄影是
 *   幾百 MB 的單點複製 —— 任何一環失敗(記憶體不足、IPC 序列化失敗、使用者
 *   在那瞬間關掉視窗)就是**整段沒了**,而失敗只換到一句 toast。
 *
 *   更關鍵的是「視窗被銷毀」那條路:renderer 一死,`recorder.onstop` 根本不會跑,
 *   連存檔對話框都不會出現。守衛(useCloseGuard)擋得住「使用者按 X」,擋不住
 *   OS 關機、自動更新退出、renderer crash —— 那三種情況下分片**已經在磁碟上**
 *   才是唯一的保險。
 *
 * 所以錄影從 `start(500)` 的第一片開始就往這裡寫,renderer 手上不留副本。
 * 暫存檔是**可以播放的 WebM**(第一片帶 header、後續片接在後面),所以任何時候
 * 進程死掉,留下來的都是一個能播的檔案 —— 啟動時由 listOrphanRecordings() 找回來。
 *
 * 只會有一段錄影是 active(元件層保證),所以這裡用模組層的單一 current,
 * 不讓呼叫端傳 token:token 要防的是「兩段並存」,而那在產品上不存在。
 */
import { app, dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import { constants, createWriteStream, type WriteStream } from 'fs'
import { mkdir, readdir, rename, copyFile, link, unlink, stat } from 'fs/promises'
import { basename, dirname, join, relative } from 'path'
import { state } from './state'
import { logMain } from './logging'
import { recordingRoots } from './appProtocol'

/** 暫存目錄:與 userData 分開 —— 它不是使用者資料,清掉不該被讀成刪資料 */
function tempDir(): string {
  return join(app.getPath('temp'), 'ai-teleprompter-recordings')
}

/** 「保留」時的目的地:與錄影正常存檔的預設資料夾同一個地方 */
function videosDir(): string {
  return join(app.getPath('videos'), 'ScriptZen')
}

interface Active {
  path: string
  stream: WriteStream
  bytes: number
  /** 寫入失敗(磁碟滿/唯讀)後設起來。之後的 chunk 直接拒絕 —— 繼續收下去
   *  等於假裝還在錄,而畫面上的計時器照樣在走。 */
  failed: string | null
}

let current: Active | null = null
/** 最近一次 finish 收掉的暫存檔。save 只認它 —— 從目錄裡「挑一個」會在
 *  上一次的檔沒清乾淨時存錯東西。 */
let lastFinished: string | null = null
/** 保留與清除是互斥決定；兩個 IPC 請求不能同時搬動同一批暫存檔。 */
let resolvingOrphans = false

function liveWindow(): BrowserWindow | null {
  const win = state.mainWindow
  return win && !win.isDestroyed() ? win : null
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
}

/** rename 跨裝置(EXDEV)時退回 copy+unlink。temp 與使用者資料夾常在不同磁碟。 */
async function moveFile(src: string, dst: string): Promise<void> {
  try {
    await rename(src, dst)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EXDEV' && code !== 'EPERM') throw err
    await copyFile(src, dst)
    await unlink(src)
  }
}

/** 自動命名的目的地只准新建，避免檔名檢查後被另一個程序搶先建立時覆寫影片。 */
async function moveFileExclusive(src: string, dst: string): Promise<void> {
  try {
    // 同卷用硬連結，避免複製長錄影；link 遇到既存目的地會原子地回 EEXIST。
    await link(src, dst)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(code ?? '')) throw err
    // 跨卷或不支援硬連結時仍用獨占複製，不退回會覆寫的 rename/copyFile。
    await copyFile(src, dst, constants.COPYFILE_EXCL)
  }
  await unlink(src)
}

/** 目的地已存在就補 -1 / -2…:覆寫使用者的影片比多一個檔糟得多 */
async function uniquePath(dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let candidate = join(dir, name)
  for (let i = 1; ; i++) {
    try {
      await stat(candidate)
      candidate = join(dir, `${base}-${i}${ext}`)
    } catch {
      return candidate
    }
  }
}

async function moveIntoUniquePath(src: string, dir: string, name: string): Promise<string> {
  for (;;) {
    const dst = await uniquePath(dir, name)
    try {
      await moveFileExclusive(src, dst)
      return dst
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      // 另一個程序剛好在 stat 與 link/copyFile 之間建立檔案，重新選名。
    }
  }
}

export interface VideoRecordingResult {
  ok: boolean
  filePath?: string
  autoSaved?: boolean
  /**
   * 預覽用的檔名(app://rec/<previewName>)。
   * 只有當檔案落在兩個可服務根目錄之一時才帶,所以 renderer 可以用
   * `previewable === false` 明確降級成「只給路徑 + 開啟資料夾」,
   * 而不是擺一個永遠轉不出畫面的 player。
   */
  previewName?: string
  previewable?: boolean
  error?: string
}

/**
 * 這個路徑待會轉得出畫面嗎(= renderer 拿到的 app://rec/<name> 會被服務)。
 *
 * 根目錄清單直接讀 appProtocol.ts 的 recordingRoots(),不在這裡再寫一份 ——
 * 這條規則之前有兩份實作,而它漂移的後果是「只有安裝版才看得到」的那一種:
 * previewable 說 true、handler 卻 404,player 永遠轉不出畫面。
 */
function isPreviewable(p: string): boolean {
  const name = basename(p)
  if (!/\.(webm|mp4)$/i.test(name)) return false
  // app://rec 只會在根目錄直接尋找 basename，子資料夾和同字首的相鄰目錄都無法服務。
  return recordingRoots().some((root) => relative(root, p) === name)
}

function previewFields(p: string): Pick<VideoRecordingResult, 'previewName' | 'previewable'> {
  const name = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1)
  return { previewName: name, previewable: isPreviewable(p) }
}

export async function beginVideoRecording(): Promise<VideoRecordingResult> {
  // renderer 崩潰或重載後，main 可能仍握著上一段 stream。新錄影不能把它刪掉；
  // 關檔後留在暫存目錄，讓「未完成錄影」救援流程找回已寫入的部分。
  if (current) {
    const abandoned = await closeActive()
    if (abandoned) logMain('WARN', `上一段錄影未收尾，已保留在暫存目錄：${abandoned.path}`)
  }
  const dir = tempDir()
  await ensureDir(dir)
  lastFinished = null
  const path = join(dir, `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webm`)
  const stream = createWriteStream(path, { flags: 'wx' })
  const active: Active = { path, stream, bytes: 0, failed: null }
  /**
   * 這裡掛的是**常駐**的 error 監聽,不是只有開檔那一次。
   *
   * 為什麼不能只留 `once('error')` 判斷開檔成敗:那一個監聽器在 open 之後就
   * 被消費掉了,而 WriteStream 的錯誤幾乎都是**寫入時**才發生(磁盤滿、外接碟
   * 被拔掉、唯讀)。Node 對「沒有監聽器的 'error' 事件」的處置是把例外丟到
   * process 層 —— 在 main 就是 logging.ts 的 uncaughtException →
   * `dialog.showErrorBox` + `app.quit()`。使用者正在講話、正在錄影,整個 App
   * 直接關掉,而且沒有一句話告訴他「磁碟寫不進去」。
   *
   * 有了常駐監聽,`Active.failed` 才真的會被設起來。在那之前它宣告了卻從來
   * 沒有被指派過,於是 `appendVideoChunk` 的 `active.failed` 判斷恆為 false:
   * 寫入失敗照樣回 `{ ok: true }`,而 renderer 那條「錄影無法寫入磁碟，已停止」
   * 的 toast(Scripts.tsx)是永遠到不了的死碼 —— 一段被截斷的 WebM 會被當成
   * 完整錄影存下來。
   */
  stream.on('error', (err: Error) => {
    if (active.failed === null) active.failed = err.message
  })
  // 開檔當下的失敗(目錄不存在、權限、路徑太長)要立刻回報,不能等到第一片寫入
  const opened = await new Promise<boolean>((resolve) => {
    stream.once('open', () => resolve(true))
    stream.once('error', () => resolve(false))
  })
  if (!opened) {
    stream.destroy()
    await unlink(path).catch(() => undefined)
    return { ok: false, error: active.failed ?? '無法建立錄影暫存檔' }
  }
  current = active
  return { ok: true }
}

export async function appendVideoChunk(bytes: Uint8Array): Promise<VideoRecordingResult> {
  const active = current
  if (!active) return { ok: false, error: '沒有進行中的錄影' }
  if (active.failed) return { ok: false, error: active.failed }
  const buf = Buffer.from(bytes)
  active.bytes += buf.byteLength
  const flushed = active.stream.write(buf)
  // write() 的同一輪事件迴圈內就可能送出錯誤(見 begin 的常駐監聽)。那時下面的
  // once('drain'/'error') 還沒掛上,等下去就永遠不會醒 —— 所以先讀一次結果,
  // 否則「剛好壞在這一輪」的那一片會變成一條卡死的等待。
  if (active.failed) return { ok: false, error: active.failed }
  if (flushed) return { ok: true }
  // 背壓:WriteStream 自己排隊,這裡等它可寫 —— 不等的話長錄影會把 IPC 變成無限佇列。
  // 也要聽 close:closeActive 在 failed 分支走 destroy()(只發 close、沒有 error),
  // end() 之後是否還發 drain 亦屬未承諾行為 —— 缺 close 的話,abort/finish 與
  // 在途 chunk 的背壓等待交錯時,這個 Promise 永不定案,錄影流程靜默卡死。
  await new Promise<void>((resolve) => {
    active.stream.once('drain', () => resolve())
    active.stream.once('error', () => resolve())
    active.stream.once('close', () => resolve())
  })
  return active.failed ? { ok: false, error: active.failed } : { ok: true }
}

async function closeActive(): Promise<{ path: string; bytes: number; failed: string | null } | null> {
  const active = current
  if (!active) return null
  current = null
  const result = { path: active.path, bytes: active.bytes, failed: active.failed }
  if (active.failed) {
    active.stream.destroy()
    return result
  }
  await new Promise<void>((resolve) => {
    active.stream.once('error', () => resolve())
    active.stream.end(() => resolve())
  })
  // end() 期間仍可能收到最後一次寫入的錯誤；不能沿用關檔前擷取的狀態。
  result.failed = active.failed
  return result
}

/** renderer 進程消失時關閉 main 仍握著的 stream，讓重載後的救援清單能看見檔案。 */
export async function finalizeInterruptedVideoRecording(): Promise<boolean> {
  const closed = await closeActive()
  if (!closed) return false
  logMain('WARN', `renderer 中斷，錄影已保留在暫存目錄：${closed.path}`)
  return true
}

/** 收尾但**不刪檔**:檔案留在暫存區,等 save / abort 決定。 */
export async function finishVideoRecording(): Promise<{ ok: boolean; bytes: number; error?: string }> {
  const closed = await closeActive()
  if (!closed) return { ok: false, bytes: 0, error: '沒有進行中的錄影' }
  if (closed.failed) {
    lastFinished = closed.path
    return { ok: false, bytes: closed.bytes, error: closed.failed }
  }
  if (closed.bytes === 0) {
    await unlink(closed.path).catch(() => undefined)
    lastFinished = null
    return { ok: false, bytes: 0, error: 'empty' }
  }
  lastFinished = closed.path
  return { ok: true, bytes: closed.bytes }
}

/**
 * 彈存檔對話框,把暫存檔移過去。
 *
 * 「取消」不等於「丟掉」:這是舊版最傷的一條 —— 使用者按取消只表示
 * 「不想存到那個路徑」,卻換到整段錄影被刪掉。現在取消會再問一次,
 * 而且**預設選項是保留**(存到預設資料夾)。要真的不要,得明確選「放棄」。
 */
export async function saveVideoRecording(defaultName: string): Promise<VideoRecordingResult> {
  if (!lastFinished) return { ok: false, error: '錄影暫存檔已不存在' }
  const tempPath = lastFinished
  lastFinished = null

  try {
    const opts = {
      // 預設資料夾不可寫時，仍要讓使用者在另存對話框選別的磁碟或資料夾。
      // 只有選擇「存到預設資料夾」時才需要先建立它。
      defaultPath: join(videosDir(), defaultName),
      filters: [{ name: '影片', extensions: ['webm', 'mp4'] }]
    }
    const win = liveWindow()
    const { canceled, filePath } = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)

    if (canceled || !filePath) {
      const box = {
        type: 'warning' as const,
        buttons: ['存到預設資料夾', '放棄這段錄影'],
        defaultId: 0,
        // Esc / 關閉對話框只能走保留；刪檔必須明確點「放棄」。
        cancelId: 0,
        title: '這段錄影要保留嗎？',
        message: '你取消了另存，這段錄影還沒有寫進任何地方。',
        detail: '選「存到預設資料夾」會把它放到「影片/ScriptZen」；選「放棄」才會真的刪掉。'
      }
      const pick = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
      if (pick.response !== 1) {
        const dir = await ensureVideosThenDir()
        const dst = await moveIntoUniquePath(tempPath, dir, defaultName)
        return { ok: true, filePath: dst, autoSaved: true, ...previewFields(dst) }
      }
      // 放棄只有在真的刪掉檔案後才能回報；刪不掉要讓使用者重試。
      await unlink(tempPath)
      return { ok: false, error: 'discarded' }
    }

    await ensureDir(dirname(filePath))
    // 對話框在覆寫前已經問過一次,所以直接寫
    await moveFile(tempPath, filePath)
    return { ok: true, filePath, ...previewFields(filePath) }
  } catch (err) {
    // 建立目的地、原生對話框、搬移或刪檔失敗，暫存檔仍可由使用者重試。
    lastFinished = tempPath
    const error = err instanceof Error ? err.message : String(err)
    logMain('ERROR', `錄影存檔失敗：${error}`)
    return { ok: false, error }
  }
}

async function ensureVideosThenDir(): Promise<string> {
  const dir = videosDir()
  await ensureDir(dir)
  return dir
}

/** 放棄(錄影失敗、元件卸載、使用者明確不要):刪暫存檔。 */
export async function abortVideoRecording(): Promise<void> {
  const closed = await closeActive()
  if (closed) await unlink(closed.path).catch(() => undefined)
  if (lastFinished) {
    await unlink(lastFinished).catch(() => undefined)
    lastFinished = null
  }
}

export interface OrphanRecording {
  path: string
  bytes: number
}

/** 啟動時找回來的未完成錄影(進程在錄影中死掉留下的) */
export async function listOrphanRecordings(): Promise<OrphanRecording[]> {
  const dir = tempDir()
  const files = await readdir(dir).catch(() => [] as string[])
  const out: OrphanRecording[] = []
  for (const f of files) {
    if (!f.startsWith('rec-') || !f.endsWith('.webm')) continue
    const p = join(dir, f)
    // 目前的 stream 還在寫這個檔；它不是 orphan，不能讓「保留/放棄」搬走或刪掉。
    if (p === current?.path) continue
    try {
      const s = await stat(p)
      // 0 位元組 = 開了檔但一片都沒寫進去,那不是「未完成的錄影」
      if (s.size > 0) out.push({ path: p, bytes: s.size })
    } catch {
      /* 檔在列出與 stat 之間被刪:略過 */
    }
  }
  return out
}

export async function resolveOrphanRecordings(
  mode: 'keep' | 'discard'
): Promise<{ ok: boolean; moved?: number; error?: string }> {
  if (resolvingOrphans) return { ok: false, error: '未完成錄影正在處理，請稍候再試。' }
  resolvingOrphans = true
  try {
    return await resolveOrphanRecordingsOnce(mode)
  } finally {
    resolvingOrphans = false
  }
}

async function resolveOrphanRecordingsOnce(
  mode: 'keep' | 'discard'
): Promise<{ ok: boolean; moved?: number; error?: string }> {
  const orphans = await listOrphanRecordings()
  if (mode === 'discard') {
    const failures: string[] = []
    for (const o of orphans) {
      try {
        await unlink(o.path)
      } catch (err) {
        failures.push(`${basename(o.path)}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (failures.length) {
      const error = `${failures.length} 段未完成錄影無法刪除（${failures.join('；')}）`
      logMain('ERROR', error)
      return { ok: false, error }
    }
    return { ok: true, moved: 0 }
  }
  try {
    const dir = await ensureVideosThenDir()
    let moved = 0
    for (const o of orphans) {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
      await moveIntoUniquePath(o.path, dir, `未完成錄影-${stamp}.webm`)
      moved += 1
    }
    return { ok: true, moved }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logMain('ERROR', `未完成錄影存回失敗：${msg}`)
    return { ok: false, error: msg }
  }
}
