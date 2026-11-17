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

interface Sample { t: number; top: number; off: number; raw: number }

async function sample(ov: Page, ms: number): Promise<Sample[]> {
  return ov.evaluate(
    (dur) =>
      new Promise<Sample[]>((resolve) => {
        const el = document.querySelector('[data-scroll-surface]') as HTMLElement
        const out: Sample[] = []
        const t0 = performance.now()
        const f = (t: number): void => {
          const inner = el.firstElementChild as HTMLElement
          const off = parseFloat(inner.dataset.subpixelOffset ?? '0') || 0
          // 「畫面上的位置」= 合成器對齊到裝置像素後的 scrollTop + 次像素 transform。
          // DPR 1 時捲動位移以整數像素呈現(Chromium 行為,這裡以 Math.round 模擬)
          const dpr = devicePixelRatio || 1
          out.push({ t, raw: el.scrollTop, top: Math.round(el.scrollTop * dpr) / dpr + off, off })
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
  test(`連續捲動(${lang})：位置隨時間線性推進、不倒退，幀間隔穩定`, async () => {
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
      // 抖動:每幀實際位移 vs 理想位移(v × dt)的最大差;只寫 scrollTop 時慢速會是「0、0、0、1px」
      const stepErr = Math.max(...s.slice(1).map((x, i) => Math.abs(x.top - s[i]!.top - v * (x.t - s[i]!.t))))
      const usedSubpixel = s.some((x) => x.off > 0)
      const stats = { lang, stepErrPx: +stepErr.toFixed(3), usedSubpixel, actualRate: `${actualRate} ${lang === 'en' ? 'wpm' : '字/分'}`, frames: s.length, p50: +pct(dts, 50).toFixed(1), p95: +pct(dts, 95).toFixed(1), max: +Math.max(...dts).toFixed(1), layoutEstimatePxPerSec: expected, measuredPxPerSec: +measured.toFixed(2), maxDevPx: +maxDev.toFixed(2), backwards }
      console.log('[stability]', JSON.stringify(stats))
      test.info().annotations.push({ type: 'stability', description: JSON.stringify(stats) })
      expect(backwards).toBe(0)
      expect(usedSubpixel, '播放中應以 transform 補次像素').toBe(true)
      expect(stepErr, '每幀位移誤差(次像素後應 < 0.25px)').toBeLessThan(0.25)
      // 設定 240 字/分 = 150 wpm(1 詞 ≈ 1.6 字,估計換算)。捲速由內容高度推得,
      // 實際唸稿速度應落在 ±10%(誤差來源:容器上下 padding、尾端緩衝)
      const target = lang === 'en' ? 150 : 240
      expect(Math.abs(actualRate - target) / target, `實際 ${actualRate} vs 設定 ${target}`).toBeLessThan(0.1)
      expect(maxDev, '偏離直線的最大距離').toBeLessThan(1.5)
      expect(pct(dts, 95), 'RAF p95 幀間隔(xvfb 寬鬆門檻)').toBeLessThan(60)
    } finally {
      await app.close()
    }
  })
}

test('暫停後 transform 清除，畫面位置 = scrollTop（手動捲動/跳章以 DOM 為準）', async () => {
  test.setTimeout(60_000)
  const { app, main, overlay, diagnose } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    await main.evaluate(async (c) => {
      await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll', width: 720, height: 260, fontSize: 30, paceCpm: 240, playCountdown: 0 } })
      await window.api.overlayShow({ title: 'stability-pause', content: c })
    }, ZH)
    const surf = ov.locator('[data-scroll-surface]')
    // 與同檔另兩條一致：先等浮層真的畫好（表面可見、語速讀數出現）再等它開始捲。
    // 第十四輪 master CI 上這條偶發「10 秒內 scrollTop 一直是 0」（Windows 執行器；本機 Linux 15/15、
    // 實機 Windows 30/30 都重現不了）。放寬到 25 秒吸收執行器的卡頓，並且**失敗時把現場印出來**
    // （播放鈕狀態、視窗可見性、rAF 是否在跑），下次再發生就有根因證據而不是猜。
    await expect(surf).toBeVisible({ timeout: 15_000 })
    await expect(ov.locator('[data-overlay-pace]')).toBeVisible({ timeout: 15_000 })
    try {
      await expect.poll(() => surf.evaluate((el) => el.scrollTop), { timeout: 25_000 }).toBeGreaterThan(2)
    } catch (err) {
      const scene = await ov
        .evaluate(
          () =>
            new Promise((resolve) => {
              let frames = 0
              const t0 = performance.now()
              const f = (): void => {
                frames++
                if (performance.now() - t0 < 500) requestAnimationFrame(f)
                else
                  resolve({
                    visibility: document.visibilityState,
                    hasFocus: document.hasFocus(),
                    rafFramesIn500ms: frames,
                    playButtons: [...document.querySelectorAll('[data-toolbar-shell] button')].map((b) => (b as HTMLElement).title).slice(0, 8),
                    scrollTop: (document.querySelector('[data-scroll-surface]') as HTMLElement | null)?.scrollTop
                  })
              }
              requestAnimationFrame(f)
              setTimeout(() => resolve({ note: 'rAF 500ms 內沒有任何一幀（視窗被節流／隱藏）' }), 3000)
            })
        )
        .catch((e: unknown) => ({ evalFailed: String(e) }))
      throw new Error(`浮層一直沒開始捲動。現場：${JSON.stringify(scene)}\n${await diagnose().catch(() => '')}\n原始錯誤：${String(err)}`)
    }
    await ov.locator('[data-toolbar-shell] button[title^="暫停"]').first().click()
    await expect.poll(() => surf.evaluate((el) => (el.firstElementChild as HTMLElement).style.transform)).toBe('')
    // 暫停中手動捲動 → 再播放從新位置接續(不被拉回)
    await surf.evaluate((el) => { el.scrollTop = 300 })
    await ov.waitForTimeout(150)
    await ov.locator('[data-toolbar-shell] button[title^="播放"]').first().click()
    await ov.waitForTimeout(500)
    const top = await surf.evaluate((el) => el.scrollTop)
    expect(top).toBeGreaterThanOrEqual(299)
    expect(top).toBeLessThan(320)
  } finally {
    await app.close()
  }
})

test('長網址/長英文詞：四個模式都不撐破欄寬；字型 fallback 拉丁在前', async () => {
  test.setTimeout(60_000)
  const LONG = 'Visit https://example.com/a/very/long/path/that/never/ends/and/keeps/going/until/it/overflows?query=supercalifragilisticexpialidocious&x=1 now.\n這是 Pneumonoultramicroscopicsilicovolcanoconiosis 的測試。'
  const { app, main, overlay } = await launchApp(e2eEnv({ audit: true }))
  try {
    const ov = overlay!
    for (const mode of ['scroll', 'phrase', 'karaoke', 'bullet'] as const) {
      await main.evaluate(async ([c, m]) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m as 'scroll', width: 520, height: 260, fontSize: 30, playCountdown: 0 } })
        await window.api.overlayShow({ title: 'overflow', content: c })
      }, [LONG + `\n(${mode})`, mode] as const)
      await ov.waitForTimeout(900)
      const over = await ov.evaluate(() =>
        [...document.querySelectorAll('.tp-text, .tp-text *')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 })
          .map((el) => (el.textContent ?? '').slice(0, 30))
      )
      expect(over, `${mode}：溢出的元素`).toEqual([])
    }
    const ff = await ov.evaluate(() => getComputedStyle(document.body).fontFamily)
    expect(ff.indexOf('Segoe UI')).toBeLessThan(ff.indexOf('Noto Sans TC'))
  } finally {
    await app.close()
  }
})
