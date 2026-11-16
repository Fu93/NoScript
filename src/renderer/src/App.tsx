import type { JSX } from 'react'
import { lazy, Suspense } from 'react'
import { isOverlayWindow } from './lib/windowRole'
import MainApp from './MainApp'

/**
 * 兩個視窗載同一份 HTML(第十二輪分包):
 *   - 浮層程式碼(引擎與四種顯示模式)延後載入 —— 主視窗從不畫浮層,它開浮層是透過 IPC。
 *   - 主視窗本體維持同步 import。實測把它也改成延後載入,首屏(FCP)會慢 240 ms、可用慢 470 ms:
 *     每多一層動態 import 就是一次串行的檔案往返,而第一屏正好在這條路徑上。
 *   - 設定、講稿、校準三個重頁面在 MainApp 裡延後載入,第一屏畫完後閒置時預載。
 * 量測:冷啟動 FCP 400 → 364 ms;浮層視窗不再解析設定頁、校準頁、MediaPipe。
 *
 * dev 用 '#/overlay'、打包 loadFile hash 產生 '#overlay' — 兩種都要認;判斷本身住在
 * lib/windowRole.ts(第二個呼叫端 captureHealth 也需要它)。
 */
const OverlayApp = lazy(() => import('./overlay/OverlayApp'))

const isOverlay = isOverlayWindow()

export default function App(): JSX.Element {
  return <Suspense fallback={null}>{isOverlay ? <OverlayApp /> : <MainApp />}</Suspense>
}
