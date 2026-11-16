import type { JSX } from 'react'
import { lazy, Suspense } from 'react'
import { isOverlayWindow } from './lib/windowRole'

/**
 * 兩個視窗載同一份 HTML,但各自只需要自己那一半的程式碼(第十二輪分包):
 *   - 浮層 = 只顯示稿子的小視窗,不需要設定頁、校準頁、講稿編輯器、MediaPipe、備份、匯入解析器。
 *   - 主視窗 = 不需要浮層的引擎與各個顯示模式(它開浮層是透過 IPC,不是自己畫)。
 * 以前兩邊都靜態 import,每個視窗都解析、保留另一半。
 *
 * dev 用 '#/overlay'、打包 loadFile hash 產生 '#overlay' — 兩種都要認;判斷本身住在
 * lib/windowRole.ts(第二個呼叫端 captureHealth 也需要它)。
 */
const OverlayApp = lazy(() => import('./overlay/OverlayApp'))
const MainApp = lazy(() => import('./MainApp'))

const isOverlay = isOverlayWindow()

export default function App(): JSX.Element {
  return <Suspense fallback={null}>{isOverlay ? <OverlayApp /> : <MainApp />}</Suspense>
}
