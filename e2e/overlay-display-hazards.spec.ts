/**
 * 第十二輪 P3-8：稿子裡的 RLO（U+202E）會讓浮層把「evil」顯示成「live」、BEL 顯示成方框。
 * 浮層入口（OverlayShow／OverlaySync）剝掉這類控制字元；只影響顯示，不改存檔內容。
 */
import { test, expect } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

const HAZARD = (ch: string): boolean => {
  const c = ch.codePointAt(0)!
  return (c < 0x20 && c !== 9 && c !== 10 && c !== 13) || (c >= 0x7f && c <= 0x9f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)
}

test('浮層顯示的文字沒有雙向／C0 控制字元（OverlayShow 與 OverlaySync 兩條路）', async () => {
  const { app, main, overlay } = await launchApp(e2eEnv())
  try {
    const ov = overlay!
    await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, playCountdown: 0 } }))
    const dirty = '開頭 x\u202Eevil\u202C y \u0007鈴聲\u001b 結尾'
    await main.evaluate((c) => window.api.overlayShow({ title: 'hz', content: c, scriptId: 7 }), dirty)
    const surf = ov.locator('[data-scroll-surface]')
    await expect(surf).toContainText('開頭')
    const text1 = await surf.evaluate((el) => el.textContent ?? '')
    expect(text1).toContain('開頭 xevil y 鈴聲 結尾')
    expect([...text1].some((ch) => HAZARD(ch))).toBe(false)
    // 同稿存檔同步（OverlaySync）
    await main.evaluate((c) => window.api.overlaySync({ content: c, scriptId: 7 }), '第二版 a\u202Db\u202E\u0007c')
    await expect(surf).toContainText('第二版')
    const text2 = await surf.evaluate((el) => el.textContent ?? '')
    expect(text2).toContain('第二版 abc')
    expect([...text2].some((ch) => HAZARD(ch))).toBe(false)
  } finally {
    await app.close()
  }
})
