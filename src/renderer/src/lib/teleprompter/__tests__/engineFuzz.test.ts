/**
 * 狀態機一致性(2026-10-20 審計):隨機操作序列 × 邊界講稿 × 四模式,檢查不變量。
 * 固定種子,可重現;任何違反都印出種子與步驟。
 */
import { describe, it, expect } from 'vitest'
import { buildScriptModel } from '../scriptModel'
import { TeleprompterEngine } from '../engine'
import type { OverlayDisplayMode } from '@shared/types'

const SCRIPTS: Record<string, string> = {
  empty: '',
  oneLine: '大家好。',
  onlyHeading: '# 開場',
  headingsOnly: '# 一\n# 二\n# 三',
  longUrl: 'See https://example.com/' + 'a'.repeat(400) + '?q=1 now.',
  longWord: 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(8),
  emoji: '大家好 👋🏽 今天 🎉🎉 很開心!👨‍👩‍👧‍👦 Let us go 🚀.',
  fullwidth: '「你好」,『世界』!?……——;:()【】',
  en: 'Hello world. This is a test of the teleprompter engine. It should never get stuck.',
  zh: '大家好,歡迎來到今天的分享。我們先談背景,再看數據。最後,謝謝大家。',
  mixed: '今天用 ChatGPT 做 demo,網址 https://ai.tw/x?a=1。Price is $3.50, 約 15% off.'
}
const MODES: OverlayDisplayMode[] = ['scroll', 'phrase', 'karaoke', 'bullet']

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

function check(e: TeleprompterEngine, where: string): void {
  const st = e.getState()
  const m = e.model
  const ctx = `${where} ${JSON.stringify(st)}`
  expect(['idle', 'playing', 'paused', 'completed'], ctx).toContain(st.status)
  if (e.displayMode === 'bullet') expect(st.status, ctx).not.toBe('playing')
  for (const v of [st.scrollPos, st.elapsedMs, st.stepElapsedMs]) expect(Number.isFinite(v) && v >= 0, ctx).toBe(true)
  expect(st.sentenceIndex, ctx).toBeLessThanOrEqual(Math.max(0, m.sentences.length - 1))
  expect(st.karaokeChunkIndex, ctx).toBeLessThanOrEqual(Math.max(0, m.karaokeWordChunks.length - 1))
  expect(st.bulletIndex, ctx).toBeLessThanOrEqual(Math.max(0, m.bullets.length - 1))
  expect(Number.isNaN(st.stepDurationMs), ctx).toBe(false)
  const r = e.getRemainingMs()
  if (r !== null) expect(Number.isFinite(r) && r >= 0, ctx).toBe(true)
  expect(e.progress >= 0 && e.progress <= 1, ctx).toBe(true)
}

describe('引擎狀態機:隨機操作不變量', () => {
  for (const [name, content] of Object.entries(SCRIPTS)) {
    it(`${name}:四模式 × 400 步隨機操作不違反不變量`, () => {
      const model = buildScriptModel(content)
      for (let seed = 1; seed <= 6; seed++) {
        const rand = rng(seed * 7919 + name.length)
        const e = new TeleprompterEngine(model, { rate: 1, scrollSpeed: 60, paceCpm: 240 }, MODES[seed % 4])
        let now = 1000
        for (let step = 0; step < 400; step++) {
          const op = Math.floor(rand() * 14)
          const where = `seed=${seed} step=${step} op=${op}`
          switch (op) {
            case 0: e.play(); break
            case 1: e.pause(); break
            case 2: e.toggle(); break
            case 3: e.restart(); break
            case 4: e.seekTo({ scrollPos: rand() * 5000 - 500, sentence: rand() * 20 - 2, karaokeChunk: rand() * 20 - 2, bullet: rand() * 10 - 2 }); break
            case 5: e.setDisplayMode(MODES[Math.floor(rand() * 4)]); break
            case 6: e.setOptions({ rate: [0, -1, Number.NaN, 0.3, 1, 3, 100][Math.floor(rand() * 7)] }); break
            case 7: e.setOptions({ totalH: Math.floor(rand() * 3000), wrapH: Math.floor(rand() * 400), lineHeightPx: 30 }); break
            case 8: e.manualNext(); break
            case 9: e.manualPrev(); break
            case 10: e.setOptions({ paceCpm: [0, 60, 240, 2000][Math.floor(rand() * 4)] }); break
            default: now += [0, 16.7, 16.7, 33, 250, 5000, -50][Math.floor(rand() * 7)]; e.tick(now)
          }
          check(e, where)
        }
      }
    })
  }

  it('播放中只靠 tick 一定會走到結尾(phrase/karaoke/scroll),不卡死', () => {
    for (const [name, content] of Object.entries(SCRIPTS)) {
      for (const mode of ['phrase', 'karaoke', 'scroll'] as const) {
        const e = new TeleprompterEngine(buildScriptModel(content), { rate: 1, scrollSpeed: 60, paceCpm: 240, totalH: 2000, wrapH: 200, lineHeightPx: 30 }, mode)
        e.play()
        let now = 0
        for (let i = 0; i < 200_000 && e.getState().status === 'playing'; i++) e.tick((now += 50))
        expect(e.getState().status, `${name}/${mode}`).toBe('completed')
      }
    }
  })
})

describe('同稿改版接手(carryFrom)', () => {
  const v1 = Array.from({ length: 30 }, (_, i) => `第${i}句講稿內容。`).join('')
  const v2 = v1.replace('第3句', '第三句')
  it('播放中:索引與狀態保留,elapsed 保留', () => {
    for (const mode of ['phrase', 'karaoke', 'scroll'] as const) {
      const a = new TeleprompterEngine(buildScriptModel(v1), { rate: 1, scrollSpeed: 60, totalH: 3000, wrapH: 200, lineHeightPx: 30 }, mode)
      a.play()
      let now = 0
      for (let i = 0; i < 400; i++) a.tick((now += 50))
      const b = new TeleprompterEngine(buildScriptModel(v2), { rate: 1, scrollSpeed: 60 }, mode)
      b.carryFrom(a)
      const sa = a.getState()
      const sb = b.getState()
      expect(sb.status).toBe('playing')
      expect(sb.sentenceIndex).toBe(sa.sentenceIndex)
      expect(sb.karaokeChunkIndex).toBe(sa.karaokeChunkIndex)
      expect(sb.scrollPos).toBeCloseTo(sa.scrollPos, 5)
      expect(sb.elapsedMs).toBe(sa.elapsedMs)
    }
  })
  it('新稿變短:游標夾到尾端;completed 退回 paused', () => {
    const a = new TeleprompterEngine(buildScriptModel(v1), { rate: 1, scrollSpeed: 60 }, 'phrase')
    a.seekTo({ sentence: 25 })
    const b = new TeleprompterEngine(buildScriptModel('一句。兩句。'), { rate: 1, scrollSpeed: 60 }, 'phrase')
    b.carryFrom(a)
    expect(b.getState().sentenceIndex).toBe(1)
    expect(b.getState().status).toBe('paused')
  })
  it('量測變小時 scrollPos 夾回範圍內(不會一幀判 completed 前就越界)', () => {
    const e = new TeleprompterEngine(buildScriptModel(v1), { rate: 1, scrollSpeed: 60, totalH: 3000, wrapH: 200, lineHeightPx: 30 }, 'scroll')
    e.seekTo({ scrollPos: 2500 })
    e.setOptions({ totalH: 1000 })
    expect(e.getState().scrollPos).toBeLessThanOrEqual(1000 - 200 + 40)
  })
})
