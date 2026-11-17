/**
 * overlay-size-clamp.spec.ts — 浮層尺寸的上下限（第十二輪 P2-1）。
 *
 * 實測過的傷害：
 *   1. IPC overlaySetSize(1e9, 1e9)／overlaySetSizeLive(-5, -5) 讓整個 App 結束；
 *   2. width=1e9 會被存進 settings.json，之後每次啟動都 "no main window"，只能手動刪設定檔。
 * 這裡驗：
 *   A. 荒謬的 IPC 呼叫之後 App 還活著、落盤與視窗尺寸都在合理範圍。
 *   B. 已經被汙染的 settings.json（1e9 的寬高、位置、字級、不透明度）啟動時被夾回合理範圍，
 *      主視窗與浮層都正常出現，而且浮層在某一台螢幕內。
 */
import { test, expect } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchApp } from './helpers/launch'
import { bootWithUserData, makeUserDataDir } from './helpers/fixedUserData'

const MAX_W = 7680
const MAX_H = 4320

async function overlayBounds(app: import('@playwright/test').ElectronApplication) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay'))
    if (!w) return null
    const b = w.getBounds()
    const covered = screen.getAllDisplays().some((d) => {
      const ix = Math.max(0, Math.min(b.x + b.width, d.bounds.x + d.bounds.width) - Math.max(b.x, d.bounds.x))
      const iy = Math.max(0, Math.min(b.y + b.height, d.bounds.y + d.bounds.height) - Math.max(b.y, d.bounds.y))
      return ix * iy > 0
    })
    return { ...b, covered }
  })
}

test('A. 荒謬的 overlaySetSize／overlaySetSizeLive 不會讓 App 掛掉，也不會落盤', async () => {
  test.setTimeout(90_000)
  const { app, main } = await launchApp()
  try {
    const bad: Array<[number, number]> = [[1e9, 1e9], [-5, -5], [0, 0], [1e308, 3], [Number.MAX_SAFE_INTEGER, 100]]
    for (const [w, h] of bad) {
      await main.evaluate(([a, b]) => window.api.overlaySetSizeLive(a, b), [w, h])
      await main.evaluate(([a, b]) => window.api.overlaySetSize(a, b), [w, h])
    }
    // 還活著（能再呼叫 IPC）
    const s = await main.evaluate(() => window.api.getSettings())
    expect(s.overlay.width).toBeGreaterThanOrEqual(280)
    expect(s.overlay.width).toBeLessThanOrEqual(MAX_W)
    expect(s.overlay.height).toBeGreaterThanOrEqual(40)
    expect(s.overlay.height).toBeLessThanOrEqual(MAX_H)
    const b = await overlayBounds(app)
    if (b) {
      expect(b.width).toBeLessThanOrEqual(MAX_W)
      expect(b.height).toBeLessThanOrEqual(MAX_H)
      expect(b.width).toBeGreaterThanOrEqual(100)
    }
    // 再回正常尺寸仍然可用
    await main.evaluate(() => window.api.overlaySetSize(800, 300))
    const s2 = await main.evaluate(() => window.api.getSettings())
    expect([s2.overlay.width, s2.overlay.height]).toEqual([800, 300])
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('B. 已被汙染的 settings.json 啟動時被夾回合理範圍（原本是每次啟動都 no main window）', async () => {
  test.setTimeout(120_000)
  const ud = makeUserDataDir('poison')
  mkdirSync(ud, { recursive: true })
  writeFileSync(
    join(ud, 'settings.json'),
    JSON.stringify({
      overlay: { width: 1e9, height: 1e9, x: 1e9, y: -1e9, fontSize: 0, opacity: 0, lineHeight: -3, pillScale: 99, columnChars: 1e6, playCountdown: -4 }
    })
  )
  const { app, main } = await bootWithUserData(ud)
  try {
    const o = (await main.evaluate(() => window.api.getSettings())).overlay
    expect(o.width).toBeLessThanOrEqual(MAX_W)
    expect(o.height).toBeLessThanOrEqual(MAX_H)
    expect(o.width).toBeGreaterThanOrEqual(280)
    expect(o.fontSize).toBeGreaterThanOrEqual(12)
    expect(o.opacity).toBeGreaterThanOrEqual(0.1)
    expect(o.lineHeight).toBeGreaterThanOrEqual(1)
    expect(o.pillScale).toBeLessThanOrEqual(1.3)
    expect(o.columnChars).toBeLessThanOrEqual(200)
    expect(o.playCountdown).toBeGreaterThanOrEqual(0)
    expect(o.x).toBeNull()
    expect(o.y).toBeNull()
    await expect.poll(() => overlayBounds(app), { timeout: 15_000 }).not.toBeNull()
    const b = (await overlayBounds(app))!
    expect(b.width).toBeLessThanOrEqual(MAX_W)
    expect(b.covered, '浮層必須落在某一台螢幕上').toBe(true)
  } finally {
    await app.close().catch(() => undefined)
  }
})
