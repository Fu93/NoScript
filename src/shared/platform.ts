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
      text: 'Windows 10 2004 以上以系統層「排除擷取」隱藏浮層，螢幕分享與錄影軟體通常看不到它；更舊的 Windows 會變成黑色方塊。實體相機拍螢幕、部分遠端桌面與硬體擷取不在保證內。各軟體的已知情況見 docs/CAPTURE_COMPATIBILITY.md。'
    }
  }
  if (platform === 'darwin') {
    return {
      level: 'limited',
      text: 'macOS 只能盡力隱藏：舊式擷取（CoreGraphics）看不到浮層，但 macOS 15 之後使用 ScreenCaptureKit 的軟體可能仍會錄到它（Apple 表示沒有公開 API 能阻止畫面擷取）。此行為未實機驗證（我們還沒在 Mac 上實測過）——重要場合請先用「分享前模擬測試」與你的會議軟體小窗實測，或改把提詞放在第二螢幕。'
    }
  }
  return { level: 'unsupported', text: '此平台不支援擷取隱形；浮層可能出現在螢幕分享與錄影中。' }
}

/** 「分享前模擬測試」的說明與通過後的措辭(與 captureProtectionNote 同一套結論)。 */
export function shareTestNote(platform: PlatformId): { intro: string; pass: string; fail: string } {
  if (platform === 'darwin') {
    return {
      intro:
        '用本機的螢幕擷取抓一張主螢幕縮圖給你看。macOS 上不同軟體走的擷取路徑不同（ScreenCaptureKit 或舊式），這張圖只代表這一條路徑；浮層有出現，代表至少有一條路徑看得到它。',
      pass: '這條擷取路徑沒有看到浮層。不代表 Zoom、Teams、QuickTime 等也看不到，請再用實際要用的軟體小窗確認。',
    fail: '縮圖裡看得到浮層 —— 這條擷取路徑看得到它（保護被關閉，或這條路徑不受 macOS 的視窗擷取排除影響）。把「螢幕擷取隱形」打開後再測一次；仍看得到時，正式錄影前請改把提詞放在第二螢幕。'
    }
  }
  return {
    intro: '用本機的螢幕擷取抓一張主螢幕縮圖給你看。浮層不該出現；有出現代表擷取保護沒有生效。',
    pass: '這條擷取路徑沒有看到浮層。不同軟體的擷取方式可能不同，重要場合請用實際要用的軟體小窗確認一次。',
    fail: '縮圖裡看得到浮層 —— 擷取保護目前沒有生效。把「螢幕擷取隱形」打開後再測一次；仍看得到時，正式錄影或分享前請改把提詞放在第二螢幕。'
  }
}

/**
 * 系統匣圖示檔。
 * - Windows:icon.ico(nativeImage 只在 Windows 讀 .ico)
 * - macOS:黑色+alpha 的 Template 圖(檔名必須以 Template 結尾,@2x 同名,系統才會自動反白/換深淺色)
 * - Linux:彩色 PNG
 * 來源:Electron Tray / NativeImage 文件(見 docs/research/polish-best-practices.md)。
 */
export function trayIconFileFor(platform: PlatformId): string {
  if (platform === 'win32') return 'icon.ico'
  if (platform === 'darwin') return 'trayTemplate.png'
  return 'tray-icon.png'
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
