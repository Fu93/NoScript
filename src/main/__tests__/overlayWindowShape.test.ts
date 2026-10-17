import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 浮層「視窗層」契約(原始碼層的釘子;真正的桌面像素斷言在
 * scripts/audit-window-shape.ps1 / `npm run audit:window`)。
 *
 * 為什麼存在:2026-10-17 使用者實機仍看到長方形,而頁面截圖稽核全綠。根因是實機跑的是
 * 9/28 的舊安裝版 —— 它在 applyOverlayWindowSettings 裡 setBackgroundMaterial('acrylic'),
 * 並且沒有設透明底色:DWM 材質/白底畫在**視窗矩形**上,圓角外就露出一個灰/白矩形
 * (實測圓角外像素 198,198,198 ≠ 桌面)。頁面層(CSS)完全看不到這一層。
 */
const src = readFileSync(join(__dirname, '../windows.ts'), 'utf8')
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const overlayCtor = code.slice(code.indexOf('state.overlayWindow = new BrowserWindow('))

describe('overlay window shape (source contract)', () => {
  it('建立時就是透明無框、無陰影、無 thickFrame', () => {
    expect(overlayCtor).toMatch(/transparent:\s*true/)
    expect(overlayCtor).toMatch(/frame:\s*false/)
    expect(overlayCtor).toMatch(/hasShadow:\s*false/)
    expect(overlayCtor).toMatch(/thickFrame:\s*false/)
    expect(overlayCtor).toMatch(/backgroundColor:\s*'#00000000'/)
  })
  it('建立後顯式把底色設成透明(建立選項在 Windows 不生效)', () => {
    expect(code).toMatch(/overlayWindow\.setBackgroundColor\('#00000000'\)/)
  })
  it('任何程式碼路徑都不得對浮層呼叫 setBackgroundMaterial(畫在視窗矩形上、且會把底色重設為白)', () => {
    expect(code).not.toMatch(/setBackgroundMaterial\s*\(/)
  })
})