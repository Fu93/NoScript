import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { APP_DISPLAY_NAME } from '@shared/brand'
import wordmark from '../assets/brand/wordmark-primary.png'
import appIcon from '../assets/brand/app-icon.svg'

const PLATFORM_LABEL: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

/** 「關於」:產品名 + 版本 + 平台。回報問題時使用者第一個被問的就是版本,
 *  之前只有除錯層(DebugPanel)看得到 —— 一般使用者無從得知自己裝的是哪一版。 */
export function AboutLine(): JSX.Element {
  const [info, setInfo] = useState<{ version: string; buildId: string; platform: string } | null>(null)
  useEffect(() => {
    let alive = true
    void window.api
      .appInfo()
      .then((a) => alive && setInfo({ version: a.version, buildId: a.buildId, platform: a.platform }))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="flex items-center gap-3">
      <img data-brand="app-icon" src={appIcon} alt="" aria-hidden="true" width={32} height={32} className="h-8 w-8 shrink-0" />
      {/* 主要字標(淺色底用 primary;深色底請用 wordmark-reverse.png) */}
      <img data-brand="wordmark" src={wordmark} alt={APP_DISPLAY_NAME} width={143} height={60} className="h-[60px] w-auto shrink-0" />
      <div data-testid="about-version" className="text-xs text-ink-400">
        <span className="font-semibold text-ink-200">{APP_DISPLAY_NAME}</span>
        {info ? ` · 版本 ${info.version}（建置 ${info.buildId}） · ${PLATFORM_LABEL[info.platform] ?? info.platform}` : ''}
      </div>
    </div>
  )
}
