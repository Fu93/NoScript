import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Page } from '@playwright/test'

/**
 * 失敗時留下**真實證據**(截圖 + 版面數據 + 可見文字),寫到 test-results/diag/,
 * CI 會把 test-results/ 當 artifact 上傳。只在測試失敗時呼叫,不影響通過路徑。
 * 為什麼要有:CI 失敗時 Playwright 對 Electron 視窗不會自動截圖,錯誤訊息只說
 * 「某個元素擋住點擊」卻看不到是誰、在哪、視窗多大。
 */
export async function dumpFailure(page: Page, label: string, probeSelector?: string): Promise<void> {
  try {
    const dir = join('test-results', 'diag')
    mkdirSync(dir, { recursive: true })
    await page.screenshot({ path: join(dir, `${label}.png`) }).catch(() => undefined)
    const info = await page.evaluate((sel) => {
      const out: Record<string, unknown> = {
        inner: `${window.innerWidth}x${window.innerHeight}`,
        dpr: window.devicePixelRatio,
        screen: `${screen.width}x${screen.height}`,
        text: document.body.innerText.slice(0, 3000)
      }
      if (sel) {
        const el = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(sel))
        if (el) {
          const r = el.getBoundingClientRect()
          out.target = { x: r.x, y: r.y, w: r.width, h: r.height }
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          out.topElement = top ? `${top.tagName}.${(top as HTMLElement).className}`.slice(0, 200) : null
          out.topText = top ? (top as HTMLElement).innerText?.slice(0, 300) : null
        } else out.target = 'not found'
      }
      return out
    }, probeSelector)
    writeFileSync(join(dir, `${label}.json`), JSON.stringify(info, null, 2))
  } catch {
    /* 診斷本身不能讓測試失敗原因變得更難讀 */
  }
}