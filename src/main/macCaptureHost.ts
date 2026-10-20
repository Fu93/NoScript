/**
 * macCaptureHost.ts — 把 macCapture 控制器接上真實的 Electron 浮層視窗。
 *
 * 雙重保險(MAS):runtime 的 process.mas,加上編譯期旗標 __PRIVATE_CAPTURE_API__。
 * MAS 建置(AI_TP_DISTRIBUTION=mas)時旗標為 false,下面的動態 import 會被整段死碼刪除,
 * 私有符號字串不會進入產物;scripts/check-mas-build.mjs 會在建置後 grep 驗證。
 *
 * 未實機驗證:視窗 id 取自 getMediaSourceId()("window:<id>:0"),在 Mac 上是否等於
 * CGWindowID 尚未證實;解析失敗會回報 failed/no-window-id 而不是亂猜。
 */
import type { BrowserWindow } from 'electron'
import type { MacCaptureStatus } from '../shared/macCapture'
import { logMain } from './logging'
import { createMacCaptureController, parseWindowId, type MacCaptureController, type PrivateCaptureFfi } from './macCapture'

declare const __PRIVATE_CAPTURE_API__: boolean | undefined

const buildEnabled = typeof __PRIVATE_CAPTURE_API__ !== 'undefined' ? __PRIVATE_CAPTURE_API__ === true : false

const loadFfi: () => Promise<PrivateCaptureFfi> = typeof __PRIVATE_CAPTURE_API__ !== 'undefined' && __PRIVATE_CAPTURE_API__
  ? async () => (await import('./macCaptureKoffi')).createKoffiFfi()
  : async () => {
      throw new Error('private capture api not built in')
    }

let controller: MacCaptureController | null = null
function ctl(): MacCaptureController {
  if (!controller) {
    controller = createMacCaptureController({
      platform: process.platform,
      isMas: (process as NodeJS.Process & { mas?: boolean }).mas === true,
      buildEnabled,
      loadFfi,
      log: (m) => logMain('WARN', m)
    })
  }
  return controller
}

const attached = new WeakSet<BrowserWindow>()
let wanted = false

function targetOf(win: BrowserWindow): { windowId: number | null; width: number; height: number } {
  let windowId: number | null = null
  try {
    windowId = parseWindowId(win.getMediaSourceId())
  } catch {
    windowId = null
  }
  const [width, height] = win.getSize()
  return { windowId, width, height }
}

/** 依目前設定套用/清除;永不拋出。尺寸變動時 Chromium 也會重套,這裡同樣監聽 resize。 */
export async function applyMacPrivateCapture(win: BrowserWindow | null, enabled: boolean): Promise<MacCaptureStatus> {
  wanted = enabled
  try {
    if (!win || win.isDestroyed()) return ctl().status()
    if (process.platform === 'darwin' && !attached.has(win)) {
      attached.add(win)
      win.on('resize', () => {
        if (wanted && !win.isDestroyed()) void ctl().apply(targetOf(win), true)
      })
    }
    return await ctl().apply(targetOf(win), enabled)
  } catch (e) {
    logMain('WARN', `[macCapture] host 例外：${e instanceof Error ? e.message : String(e)}`)
    return { state: 'failed', reason: 'exception', detail: e instanceof Error ? e.message : String(e) }
  }
}

export function macPrivateCaptureStatus(): MacCaptureStatus {
  return ctl().status()
}