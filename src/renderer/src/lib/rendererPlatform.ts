import type { PlatformId } from '@shared/platform'

/** renderer 端判斷平台(顯示用):不需 IPC,userAgent 即可分辨 macOS。 */
export function rendererPlatform(): PlatformId {
  if (typeof navigator === 'undefined') return 'win32'
  const ua = navigator.userAgent
  if (/Macintosh|Mac OS X/i.test(ua)) return 'darwin'
  if (/Linux/i.test(ua) && !/Android/i.test(ua)) return 'linux'
  return 'win32'
}
