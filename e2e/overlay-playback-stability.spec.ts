/**
 * 播放穩定性(真實 Electron + RAF,2026-10-19):中英文稿在連續捲動/逐詞高亮下
 *   - 幀間隔(RAF dt)的分布:p50 / p95 / max
 *   - 位置漂移:捲動距離 vs 「px/s × 實際經過時間」(time-based 推進的直接驗證)
 *   - 單調:播放中捲動位置不倒退
 *   - 語速讀數:英文稿顯示 wpm,中文稿顯示 字/分
 * xvfb 下沒有真實 vsync,所以幀時只做寬鬆門檻(退化警報);量測值寫進 test annotation 與 console。
 */
import { test, expect, type Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { scrollLayout, speedFromPace } from '../src/shared/scrollPace'
import { countUnits, emPerUnit } from '../src/shared/speechUnits'

const EN = Array.from({ length: 60 }, (_, i) => `Sentence ${i + 1}: today we discuss how a teleprompter stays smooth and stable during long sessions.`).join('\n')
const ZH = Array.from({ length: 60 }, (_, i) => `第${i + 1}句,我們今天要談的是如何讓提詞機在長時間播放時保持穩定,不漂移也不卡頓。`).join('\n')

interface Sample { t: number; top: number }

async function sample(ov: Page, ms: number): Promise<Sample[]> {
  return ov.evaluate(
    (dur) =>
      new Promise<Sample[]>((resolve) => {
        const el = document.querySelector('[data-scroll-surface]') as HTMLElement
        const out: Sample[] = []
        const t0 = performance.now()
        const f = (t: number): void => {
          out.push({ t, top: el.scrollTop })
          if (t - t0 < dur) requestAnimationFrame(f)
          else resolve(out)
        }
        requestAnimationFrame(f)
      }),
    ms
  )
}

function pct(a: number[], p: number): number {
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0
}

for (const [lang, content] of [['en', EN], ['zh', ZH]] as const) {
  test(`連續捲動(${lang}):位置隨時間線性推進、不倒退,幀間隔穩定`, async () => {
    test.setTimeout(60_000)
    const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
    try {
      const ov = overlay!
      await main.evaluate(async (c) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, lineHeight: 1.7, columnChars: 0, paceCpm: 240, playCountdown: 0 } })
        await window.api.overlayShow({ title: 'stability', content: c })
      }, content)
      await expect(ov.locator('[data-scroll-surface]')).toBeVisible({ timeout: 10_000 })
      // 語速讀數的單位
      await expect(ov.locator('[data-overlay-pace]')).toContainText(lang === 'en' ? '150wpm' : '240字/分', { timeout: 10_000 })
      // 等它開始捲(overlayShow 會自動播放)
      await expect.poll(() => ov.evaluate(() => (document.querySelector('[data-scroll-surface]') as HTMLElement).scrollTop), { timeout: 10_000 }).toBeGreaterThan(2)
      const s = await sample(ov, 4000)
      const dts = s.slice(1).map((x, i) => x.t - s[i]!.t)
      const backwards = s.slice(1).filter((x, i) => x.top < s[i]!.top - 0.5).length
      const elapsed = s[s.length - 1]!.t - s[0]!.t
      const moved = s[s.length - 1]!.top - s[0]!.top
      const expected = speedFromPace(240, scrollLayout({ width: 720, fontSize: 30, lineHeight: 1.7, emPerUnit: emPerUnit(countUnits(content)) }))
      const measured = moved / (elapsed / 1000)
      // 最大偏離直線(px):量「抖」——整數 scrollTop 本身就有 ±1px 的量化
      const v = moved / elapsed
      const maxDev = Math.max(...s.map((x) => Math.abs(x.top - s[0]!.top - v * (x.t - s[0]!.t))))
      // 用真實 DOM 換算「實際唸稿速度」:每行內容量 = 總量 ÷ 正文行數
      const lines = await ov.evaluate(() => {
        const inner = (document.querySelector('[data-scroll-surface]') as HTMLElement).firstElementChild as HTMLElement
        return inner.getBoundingClientRect().height / parseFloat(getComputedStyle(inner).lineHeight)
      })
      const c = countUnits(content)
      const perLine = (lang === 'en' ? c.latinWords : c.cjk) / lines
      const actualRate = +((measured / 51) * 60 * perLine).toFixed(0)
      const stats = { lang, actualRate: `${actualRate} ${lang === 'en' ? 'wpm' : '字/分'}`, frames: s.length, p50: +pct(dts, 50).toFixed(1), p95: +pct(dts, 95).toFixed(1), max: +Math.max(...dts).toFixed(1), layoutEstimatePxPerSec: expected, measuredPxPerSec: +measured.toFixed(2), maxDevPx: +maxDev.toFixed(2), backwards }
      console.log('[stability]', JSON.stringify(stats))
      test.info().annotations.push({ type: 'stability', description: JSON.stringify(stats) })
      expect(backwards).toBe(0)
      // 設定 240 字/分 = 150 wpm(1 詞 ≈ 1.6 字,估計換算)。捲速由內容高度推得,
      // 實際唸稿速度應落在 ±10%(誤差來源:容器上下 padding、尾端緩衝)
      const target = lang === 'en' ? 150 : 240
      expect(Math.abs(actualRate - target) / target, `實際 ${actualRate} vs 設定 ${target}`).toBeLessThan(0.1)
      expect(maxDev, '偏離直線的最大距離').toBeLessThan(6)
      expect(pct(dts, 95), 'RAF p95 幀間隔(xvfb 寬鬆門檻)').toBeLessThan(60)
    } finally {
      await app.close()
    }
  })
}
