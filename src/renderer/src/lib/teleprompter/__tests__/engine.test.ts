import { describe, it, expect } from 'vitest'
import { TeleprompterEngine } from '../engine'
import type { ScriptModel } from '../scriptModel'

function makeModel(overrides: Partial<ScriptModel> = {}): ScriptModel {
  return {
    content: '',
    sentences: ['第一句', '第二句'],
    phrases: [
      [
        { text: '短語一', words: ['短', '語', '一'], type: 'normal' },
        { text: '短語二', words: ['短', '語', '二'], type: 'normal' }
      ],
      [{ text: '收尾短語', words: ['收', '尾', '短', '語'], type: 'normal' }]
    ],
    karaokeChunks: ['a b', 'c'],
    karaokeWordChunks: [['a', 'b'], ['c']],
    karaokeTokenSpacing: [[false, true], [false]],
    bullets: [
      { title: '要點一', subPoints: [] },
      { title: '要點二', subPoints: ['細節'] },
      { title: '要點三', subPoints: [] }
    ],
    ...overrides
  }
}

describe('phrase 模式', () => {
  it('依短語時長推進,句末帶停頓係數', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'phrase'
    )
    engine.play()
    const t0 = 1000
    expect(engine.tick(t0)).toBe('none') // 首幀僅初始化時鐘

    // 2026-10-19 起以唸稿單位計(CJK 字 = 1,240 單位/分 = 250ms/字,見 @shared/speechUnits)
    // 短語一:3 字 → 750ms → 下限 800ms,非句末
    expect(engine.tick(t0 + 799)).toBe('continuous')
    expect(engine.getState().phraseIndex).toBe(0)

    // 超過 800ms → 前進到短語二(句末,3 字 → 750 × 1.48 = 1110)
    expect(engine.tick(t0 + 800)).toBe('discrete')
    expect(engine.getState().phraseIndex).toBe(1)
    expect(engine.getState().sentenceIndex).toBe(0)
    expect(engine.getState().stepDurationMs).toBeCloseTo(750 * 1.48, 0)

    // 句末停留後 → 前進到第二句第一短語(4 字 → 1000 × 1.48 = 1480)
    expect(engine.tick(t0 + 800 + 1110)).toBe('discrete')
    expect(engine.getState().sentenceIndex).toBe(1)
    expect(engine.getState().phraseIndex).toBe(0)

    // 第二句只有一個短語(句末)→ 1480ms 後完成
    expect(engine.tick(t0 + 800 + 1110 + 1480)).toBe('discrete')
    expect(engine.getState().status).toBe('completed')
  })

  it('速率倍率影響短語時長(下限 800ms 保護)', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 2, scrollSpeed: 60 }, 'phrase')
    engine.play()
    // 3 字 @rate2 → 375ms → 下限 800ms
    expect(engine.getState().stepDurationMs).toBe(800)
  })

  it('暫停時 tick 不推進,elapsed 不增加', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'phrase'
    )
    engine.play()
    engine.tick(1000)
    engine.pause()
    expect(engine.tick(2000)).toBe('none')
    const st = engine.getState()
    expect(st.elapsedMs).toBe(0)
    engine.play()
    engine.tick(2100) // 恢復播放後首幀重置時鐘
    engine.tick(2200)
    expect(engine.getState().elapsedMs).toBe(100)
  })

  it('預設防跳幀:單次 tick 的 dt 被夾在 250ms', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    engine.tick(1000) // dt 1000ms 被夾成 250ms → 60px/s × 0.25s = 15px
    expect(engine.getState().scrollPos).toBeCloseTo(15, 5)
  })
})

describe('karaoke 模式', () => {
  it('逐詞推進並跨 chunk,完成後標記 completed', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'karaoke'
    )
    engine.play()
    const t0 = 0
    engine.tick(t0)
    // 英文詞 = 1.6 單位 × 250ms = 400ms(150 wpm;舊版固定 280ms/詞 = 214 wpm)
    expect(engine.tick(t0 + 400)).toBe('discrete')
    expect(engine.getState().karaokeWordIndex).toBe(1)
    expect(engine.tick(t0 + 800)).toBe('discrete')
    expect(engine.getState().karaokeChunkIndex).toBe(1)
    expect(engine.getState().karaokeWordIndex).toBe(0)
    expect(engine.tick(t0 + 1200)).toBe('discrete')
    expect(engine.getState().status).toBe('completed')
  })

  it('速率加倍時間減半', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 2, scrollSpeed: 60 }, 'karaoke')
    engine.play()
    engine.tick(0)
    expect(engine.getState().stepDurationMs).toBe(200)
  })
})

describe('scroll 模式', () => {
  it('連續捲動直到邊界完成', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    expect(engine.tick(1000)).toBe('continuous')
    expect(engine.getState().scrollPos).toBeCloseTo(60, 5)

    // 60px/s;max = 1000 - 200 = 800(不再外加尾部緩衝,見 engine.maxScroll)→ 完成
    expect(engine.tick(15000)).toBe('discrete')
    expect(engine.getState().status).toBe('completed')
    expect(engine.getState().scrollPos).toBe(800)
  })

  it('超出邊界的 scrollPos 被夾在最大值', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 600, totalH: 1000, wrapH: 200, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    engine.tick(5000) // 3000px 遠超 800
    expect(engine.getState().scrollPos).toBe(800)
    expect(engine.getState().status).toBe('completed')
  })

  it('尚未量測捲動容器時不完成也不推進(藥丸形態換稿的實測症狀)', () => {
    // 藥丸(收合)沒有捲動容器 → opts 缺 totalH/wrapH。舊行為:maxScroll 退化成
    // 40px(舊版的尾部緩衝),播放約 600ms 就被標成 completed,展開後也永遠回不來。
    // 現在退化值是 0,同樣會一幀內 completed —— 防線本身仍然必要。
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    expect(engine.tick(30_000)).toBe('continuous')
    expect(engine.getState().status).toBe('playing')
    expect(engine.getState().scrollPos).toBe(0)
    // 時鐘照常累計:不是整段靜止,只是捲到哪無從得知
    expect(engine.getState().elapsedMs).toBeGreaterThan(0)
  })

  it('內容一頁放得下時不完成也不推進(短稿「秒播畢」的實測症狀)', () => {
    // 預設浮層 720×260 扣掉工具列約 4 行,約 96 字以內的稿開箱即中。
    // 舊行為:尾部緩衝讓 maxScroll > 0(40px 全是緩衝),
    // 按「開始提詞」(自動播放)後一幀之內 playing → completed,畫面寫「已播畢」。
    // 現在 maxScroll = max(0, 180 - 200) = 0,但 hasScrollableOverflow 的行高門檻
    // 仍必要(只溢出幾 px 的稿同樣不該宣告完成)。
    // 與上一條是**同一個症狀的兩個成因**:那條是「沒量到」,這條是「量到了但本來就短」。
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 180, wrapH: 200, lineHeightPx: 45, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    // 給 60 秒:舊行為在這裡早就 completed 了
    expect(engine.tick(60_000)).toBe('continuous')
    expect(engine.getState().status).toBe('playing')
    expect(engine.getState().scrollPos).toBe(0)
    // 時鐘照常累計(與「沒量到」一致):不是整段靜止
    expect(engine.getState().elapsedMs).toBeGreaterThan(0)
    // 沒有剩餘時間可估 → 浮層時間列不會印出必然歸零的倒數而變成「已播畢」
    expect(engine.getRemainingMs()).toBeNull()
    // 進度不跳動
    expect(engine.progress).toBe(0)
    expect(engine.scrollable).toBe(false)
  })

  it('只多溢出不到一行時也算放得下(門檻是一行,不是 > 0)', () => {
    // 溢出 5px:捲動這 5px 等於沒動,同樣不該在一秒內宣告結束
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 205, wrapH: 200, lineHeightPx: 45, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    expect(engine.tick(60_000)).toBe('continuous')
    expect(engine.getState().status).toBe('playing')
    expect(engine.scrollable).toBe(false)
  })

  it('至少溢出滿一行才捲動並正常完成(短稿的修法不影響長稿)', () => {
    // 剛好一行(45px)→ 視為需要捲動,與舊有長稿行為一致
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 245, wrapH: 200, lineHeightPx: 45, maxTickDtMs: 60_000 },
      'scroll'
    )
    expect(engine.scrollable).toBe(true)
    engine.play()
    engine.tick(0)
    // maxScroll = 245 - 200 = 45;60px/s → 45/60 s 後完成
    expect(engine.tick(2000)).toBe('discrete')
    expect(engine.getState().status).toBe('completed')
    expect(engine.getState().scrollPos).toBe(45)
  })

  it('定時捲動:速度 = maxScroll ÷ 目標時長,蓋過語速推導', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, paceCpm: 240, totalH: 1000, wrapH: 200, timedScrollSec: 10, maxTickDtMs: 60_000 },
      'scroll'
    )
    expect(engine.scrollable).toBe(true)
    engine.play()
    engine.tick(0)
    // maxScroll = 800(可捲動距離,不含尾端 spacer);10 秒 → 80 px/s,不是 paceCpm 推導值
    expect(engine.tick(1000)).toBe('continuous')
    expect(engine.getState().scrollPos).toBeCloseTo(80, 5)
  })

  it('定時捲動:0 或未量測時退回一般速度', () => {
    const off = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200, timedScrollSec: 0, maxTickDtMs: 60_000 },
      'scroll'
    )
    off.play()
    off.tick(0)
    expect(off.tick(1000)).toBe('continuous')
    expect(off.getState().scrollPos).toBeCloseTo(60, 5)
  })

  it('量測到容器後,播放中的捲動立刻接上', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    engine.tick(1000)
    expect(engine.getState().scrollPos).toBe(0)
    engine.setOptions({ totalH: 1000, wrapH: 200 })
    engine.tick(2000)
    expect(engine.getState().scrollPos).toBeCloseTo(60, 5)
    expect(engine.getState().status).toBe('playing')
  })
})

describe('bullet 模式(手動)', () => {
  it('play() 不啟動自動播放,tick 恆為 none', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 1, scrollSpeed: 60 }, 'bullet')
    engine.play()
    expect(engine.getState().status).toBe('idle')
    expect(engine.tick(1000)).toBe('none')
  })

  it('manualNext / manualPrev 邊界正確', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 1, scrollSpeed: 60 }, 'bullet')
    engine.manualNext()
    expect(engine.getState().bulletIndex).toBe(1)
    engine.manualNext()
    engine.manualNext() // 已在最後
    expect(engine.getState().bulletIndex).toBe(2)
    expect(engine.getState().status).toBe('completed')
    engine.manualPrev()
    expect(engine.getState().bulletIndex).toBe(1)
    expect(engine.getState().status).toBe('paused')
  })
})

describe('模式切換與重置', () => {
  it('切換模式重置游標、保留 elapsed;切到 bullet 時暫停', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, maxTickDtMs: 60_000 },
      'phrase'
    )
    engine.play()
    engine.tick(0)
    engine.tick(1600) // 已推進到短語二
    expect(engine.getState().phraseIndex).toBe(1)

    engine.setDisplayMode('karaoke')
    const st = engine.getState()
    expect(st.karaokeChunkIndex).toBe(0)
    expect(st.karaokeWordIndex).toBe(0)
    expect(st.elapsedMs).toBeGreaterThan(0)
    // 播放中切換模式:繼續播放(與 v3 行為一致)
    expect(st.status).toBe('playing')

    engine.setDisplayMode('bullet')
    // bullet 為手動模式,一律暫停自動播放
    expect(engine.getState().status).toBe('paused')
  })

  it('restart 重置所有游標並回到播放', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    engine.tick(2000)
    engine.restart()
    const st = engine.getState()
    expect(st.scrollPos).toBe(0)
    expect(st.elapsedMs).toBe(0)
    expect(st.status).toBe('playing')
  })
})

describe('查詢介面', () => {
  it('getRemainingMs:phrase 模式等於剩餘短語時長總和', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 1, scrollSpeed: 60 }, 'phrase')
    // 未播放時:短語一 800(750 → 下限)+ 短語二 750×1.48(句末)+ 句二 1000×1.48(句末)
    expect(engine.getRemainingMs()).toBeCloseTo(800 + 750 * 1.48 + 1000 * 1.48, 6)
  })

  it('getRemainingMs:scroll 模式依速度換算;bullet 為 null', () => {
    const scroll = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200 },
      'scroll'
    )
    expect(scroll.getRemainingMs()).toBe((800 / 60) * 1000)
    expect(scroll.scrollable).toBe(true)

    const bullet = new TeleprompterEngine(makeModel(), { rate: 1, scrollSpeed: 60 }, 'bullet')
    expect(bullet.getRemainingMs()).toBeNull()
  })

  it('progress 介於 0 與 1', () => {
    const engine = new TeleprompterEngine(makeModel(), { rate: 1, scrollSpeed: 60 }, 'phrase')
    expect(engine.progress).toBeGreaterThanOrEqual(0)
    expect(engine.progress).toBeLessThanOrEqual(1)
  })
})

describe('暫停期間的手動捲動與 bullet 待機前進', () => {
  it('seekScroll 寫入捲動位置,恢復播放時從該處繼續而不是被拉回', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200 },
      'scroll'
    )
    engine.play()
    engine.tick(0)
    engine.tick(1000) // 捲了 60px
    engine.pause()

    // 使用者暫停後手動捲到 500px(scroll 事件反向同步)
    engine.seekScroll(500)
    expect(engine.getState().scrollPos).toBe(500)

    // 恢復播放:從 500 繼續,而不是跳回暫停前的 60
    // (單次 tick 的 dt 被上限截在 250ms,所以 500ms 要兩幀走完)
    engine.play()
    engine.tick(2000) // 首幀初始化時鐘
    engine.tick(2500) // +250ms → 515
    engine.tick(2750) // +250ms → 530
    expect(engine.getState().scrollPos).toBeCloseTo(530, 5)
  })

  it('seekScroll clamp 到 [0, maxScroll]', () => {
    const engine = new TeleprompterEngine(
      makeModel(),
      { rate: 1, scrollSpeed: 60, totalH: 1000, wrapH: 200 },
      'scroll'
    )
    engine.seekScroll(-50)
    expect(engine.getState().scrollPos).toBe(0)
    engine.seekScroll(99_999)
    expect(engine.getState().scrollPos).toBe(800) // 1000 - 200(可表達上限,不再外加緩衝)
  })

  it('bullet 模式待機中按「下一個重點」:重點前進且狀態轉為 paused', () => {
    const engine = new TeleprompterEngine(
      makeModel({
        bullets: [
          { title: '一', subPoints: [] },
          { title: '二', subPoints: [] },
          { title: '三', subPoints: [] },
          { title: '四', subPoints: [] }
        ]
      }),
      { rate: 1, scrollSpeed: 60 },
      'bullet'
    )
    expect(engine.getState().status).toBe('idle')
    engine.manualNext()
    expect(engine.getState().bulletIndex).toBe(1)
    expect(engine.getState().status).toBe('paused') // idle → paused(修正的行為)
    // bullet 是手動模式(play() 對 bullet 不生效),前進只能靠 manualNext;
    // 到最後一點 → completed
    engine.manualNext()
    expect(engine.getState().bulletIndex).toBe(2)
    expect(engine.getState().status).toBe('paused')
    engine.manualNext()
    expect(engine.getState().bulletIndex).toBe(3)
    expect(engine.getState().status).toBe('completed')
  })
})

describe('切換顯示模式保留位置(錄影中途切換不回到開頭)', () => {
  const big = (): ScriptModel =>
    makeModel({
      sentences: ['s0', 's1', 's2', 's3'],
      phrases: [0, 1, 2, 3].map(() => [{ text: 'p', words: ['p'], type: 'normal' as const }]),
      karaokeChunks: ['a', 'b', 'c', 'd'],
      karaokeWordChunks: [['a'], ['b'], ['c'], ['d']],
      karaokeTokenSpacing: [[false], [false], [false], [false]],
      bullets: [1, 2, 3, 4].map((n) => ({ title: `b${n}`, subPoints: [] }))
    })
  it('逐句第 3 句(2/4 處)切到逐詞 → 落在第 3 塊;再切到要點 → 第 3 個', () => {
    const e = new TeleprompterEngine(big(), { rate: 1, scrollSpeed: 60 }, 'phrase')
    e.seekTo({ sentence: 2 })
    e.setDisplayMode('karaoke')
    expect(e.getState().karaokeChunkIndex).toBe(2)
    e.setDisplayMode('bullet')
    expect(e.getState().bulletIndex).toBe(2)
    e.setDisplayMode('phrase')
    expect(e.getState().sentenceIndex).toBe(2)
  })
  it('還沒開始(idle)切模式 → 仍從頭', () => {
    const e = new TeleprompterEngine(big(), { rate: 1, scrollSpeed: 60 }, 'phrase')
    e.setDisplayMode('karaoke')
    expect(e.getState().karaokeChunkIndex).toBe(0)
  })
})
