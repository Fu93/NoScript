/**
 * 平台差異的單一來源(純函式,可在任何平台單測)。
 *
 * 盤點結論(階段4):app 本體的原生呼叫幾乎都是 Electron 的跨平台 API ——
 * 真正的平台差異只有:快捷鍵的鍵名/預設、系統匣圖示格式、擷取隱形的保證強度、
 * macOS 的麥克風/攝影機/螢幕錄製授權。這些集中在這裡。
 */
import type { HotkeySettings } from './types'

export type PlatformId = 'win32' | 'darwin' | 'linux' | string

export function isMacPlatform(p: PlatformId): boolean {
  return p === 'darwin'
}

/** 快捷鍵顯示用的鍵名。儲存格式(Electron accelerator)不變,只換顯示。 */
export function displayAccelerator(accel: string, platform: PlatformId): string {
  if (!accel) return accel
  const mac = isMacPlatform(platform)
  return accel
    .split('+')
    .map((p) => {
      if (p === 'CommandOrControl' || p === 'CmdOrCtrl') return mac ? 'Cmd' : 'Ctrl'
      if (p === 'Control') return mac ? 'Control' : 'Ctrl'
      if (p === 'Alt') return mac ? 'Option' : 'Alt'
      if (p === 'Command' || p === 'Super') return mac ? 'Cmd' : p
      return p
    })
    .join('+')
}

/**
 * macOS 首次啟動的預設熱鍵。Windows 的 `Alt+K / Alt+方向` 在 macOS 是 Option+…:
 * 全域註冊會吃掉 Option+字母(打出 ˚ ∆ 等字元)與 Option+左右(游標以詞跳),
 * 所以 Mac 一律改成 Control+Option 組合。**未實機驗證**。
 */
export const MAC_HOTKEY_DEFAULTS: Partial<HotkeySettings> = {
  playPause: 'Control+Alt+K',
  speedUp: 'Control+Alt+Up',
  speedDown: 'Control+Alt+Down',
  nextChapter: 'Control+Alt+Right',
  prevChapter: 'Control+Alt+Left'
}

export interface CaptureNote {
  level: 'ok' | 'limited' | 'unsupported'
  text: string
}

/**
 * setContentProtection 的真實行為(寫進 UI 與文件的文案來源)。
 * - Windows:SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE),系統層把視窗排除在
 *   多數擷取之外(Win10 2004+)。
 * - macOS:設 NSWindowSharingNone。舊式擷取(CGWindowList)會看不到;但 macOS 15+
 *   的 ScreenCaptureKit 擷取可能仍然抓得到視窗,Apple 並不保證。本專案**未在 Mac
 *   實機驗證**,因此只能說「盡力而為」。
 */
export function captureProtectionNote(platform: PlatformId): CaptureNote {
  if (platform === 'win32') {
    return {
      level: 'ok',
      text: 'Windows 以系統層「排除擷取」隱藏浮層,多數螢幕分享與錄影軟體看不到它;正式分享前仍建議用「分享前測試」實測一次。'
    }
  }
  if (platform === 'darwin') {
    return {
      level: 'limited',
      text: 'macOS 只能盡力隱藏(NSWindowSharingNone):新版 macOS 的 ScreenCaptureKit 擷取可能仍會錄到浮層,Apple 不保證。此行為尚未實機驗證——重要場合請務必先用「分享前測試」確認,或改用第二螢幕放提詞。'
    }
  }
  return { level: 'unsupported', text: '此平台不支援擷取隱形;浮層可能出現在螢幕分享與錄影中。' }
}

/** 系統匣圖示檔:nativeImage 只在 Windows 讀得了 .ico。 */
export function trayIconFileFor(platform: PlatformId): string {
  return platform === 'win32' ? 'icon.ico' : 'tray-icon.png'
}
/**
 * getUserMedia 要的 mediaTypes → macOS TCC 的授權類別。
 * macOS 要求先 systemPreferences.askForMediaAccess,否則沒有系統授權對話框、
 * 麥克風/相機只會靜默拿到空訊號。未指定 mediaTypes 時保守地兩者都問。
 */
export function macMediaKinds(mediaTypes: readonly string[] | undefined): Array<'microphone' | 'camera'> {
  const t = mediaTypes && mediaTypes.length > 0 ? mediaTypes : ['audio', 'video']
  const out: Array<'microphone' | 'camera'> = []
  if (t.includes('audio')) out.push('microphone')
  if (t.includes('video')) out.push('camera')
  return out
}
