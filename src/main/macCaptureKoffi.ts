/**
 * macCaptureKoffi.ts — 以 koffi(MIT,預編譯、免編譯)動態載入 CoreGraphics / CoreFoundation 的真實 ffi。
 *
 * 未實機驗證:宣告簽章取自 Chromium native_widget_ns_window_bridge.mm 的 extern 宣告,
 * 從未在 Mac 上執行。此檔只能被 macCaptureHost 在「darwin + 非 MAS + 建置旗標開」時動態 import;
 * MAS 建置由編譯期旗標把那個 import 整段刪除,所以這個檔與符號字串都不會出現在 MAS 產物裡。
 */
import koffi from 'koffi'
import type { PrivateCaptureFfi } from './macCapture'

const CG = '/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics'
const CF = '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation'

/** 宣告函式;找不到符號 → 以 symbol-missing:<name> 丟出,由控制器降級為「不可用」 */
function declare<T>(lib: ReturnType<typeof koffi.load>, name: string, proto: string): T {
  try {
    return lib.func(proto) as unknown as T
  } catch (e) {
    throw new Error(`symbol-missing:${name}(${e instanceof Error ? e.message : String(e)})`)
  }
}

export function createKoffiFfi(): PrivateCaptureFfi {
  const cg = koffi.load(CG)
  const cf = koffi.load(CF)
  koffi.struct('NSCGRect', { x: 'double', y: 'double', w: 'double', h: 'double' })
  const mainConn = declare<() => number>(cg, 'CGSMainConnectionID', 'uint32_t CGSMainConnectionID()')
  const createRect = declare<(r: { x: number; y: number; w: number; h: number }) => unknown>(
    cg,
    'CGRegionCreateWithRect',
    'void *CGRegionCreateWithRect(NSCGRect rect)'
  )
  const setShape = declare<(cid: number, wid: number, region: unknown) => number>(
    cg,
    'CGSSetWindowCaptureExcludeShape',
    'int CGSSetWindowCaptureExcludeShape(uint32_t cid, int64_t wid, void *region)'
  )
  const release = declare<(p: unknown) => void>(cf, 'CFRelease', 'void CFRelease(void *cf)')
  return {
    mainConnectionId: () => mainConn(),
    createRegion: (w, h) => createRect({ x: 0, y: 0, w, h }),
    releaseRegion: (r) => release(r),
    setExcludeShape: (cid, wid, region) => setShape(cid, wid, region)
  }
}