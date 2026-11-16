import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  bottomBarOwnerOf,
  clampPillScale,
  EXPANDED_MIN,
  LENS_BODY_FONT_PX,
  LENS_SIZE,
  OVERLAY_RADIUS_PX,
  OVERLAY_STACK_BOTTOM,
  OVERLAY_STACK_BOTTOM_LIFTED,
  OVERLAY_STATUS_BAR_MIN_H,
  OVERLAY_TOOLBAR_H,
  PACE_READOUT_H,
  PACE_READOUT_MIN_H,
  PACE_READOUT_MIN_H_LIFTED,
  PACE_READOUT_PER_ITEM_H,
  paceReadoutFits,
  statusBarFits,
  overlayShapeDesignSize,
  overlayShapeMin,
  pillFitOf,
  pillRadiusOf,
  pillMinOf,
  pillSizeOf,
  PILL_BASE,
  PILL_BUDGET,
  PILL_CORE_W,
  PILL_KEYWORD_CHAR_W,
  PILL_KEYWORD_MAX_CHARS,
  PILL_SCALE_MAX,
  PILL_SCALE_MIN,
  PILL_SIZE,
  PILL_ROW_BASE_W,
  PILL_WITH_BARS_W,
  PILL_WITH_KEYWORD_W,
  pillKeywordCharsOf,
  TOOLBAR_COMPACT_MIN_W,
  TOOLBAR_FULL_MIN_W,
  toolbarTierOf
} from '@shared/overlayShapes'

/**
 * 藥丸尺寸契約。這個模組是 renderer 的 morph 目標、main 的 setMinimumSize 與
 * 設定頁滑桿共用的唯一定義 —— 它錯了,症狀會是「藥丸被裁掉」或「下限比內容還小」,
 * 而那種缺陷在畫面上只表現為「最後一顆按鈕不見了」,不容易回推到數字上。
 */
describe('clampPillScale', () => {
  it('預設 1(undefined / NaN / 字串都不能讓版面壞掉)', () => {
    expect(clampPillScale(undefined)).toBe(1)
    expect(clampPillScale(Number.NaN)).toBe(1)
    expect(clampPillScale('1.2' as unknown)).toBe(1)
  })

  it('夾在 0.8–1.3 之間', () => {
    expect(clampPillScale(0.1)).toBe(PILL_SCALE_MIN)
    expect(clampPillScale(9)).toBe(PILL_SCALE_MAX)
    expect(clampPillScale(1.15)).toBe(1.15)
  })

  it('吸附到 0.05 的步進(滑桿與設定檔手改都會經過這裡)', () => {
    expect(clampPillScale(0.83)).toBe(0.85)
    expect(clampPillScale(1.27)).toBe(1.25)
    expect(clampPillScale(0.799)).toBe(0.8)
  })
})

describe('pillSizeOf', () => {
  it('1.00× 就是設計尺寸,且與相容常數一致', () => {
    expect(pillSizeOf(1)).toEqual({ w: 320, h: 48 })
    expect(pillSizeOf(1)).toEqual({ w: PILL_SIZE.w, h: PILL_SIZE.h })
  })

  it('寬高等比(半徑才會永遠是高度的一半 = 真膠囊)', () => {
    for (const scale of [0.8, 0.95, 1, 1.15, 1.3]) {
      const s = pillSizeOf(scale)
      expect(s.h).toBe(Math.round(48 * scale))
      expect(s.w).toBe(Math.round(320 * scale))
    }
  })

  it('兩端:0.8× = 256×38、1.3× = 416×62', () => {
    expect(pillSizeOf(0.8)).toEqual({ w: 256, h: 38 })
    expect(pillSizeOf(1.3)).toEqual({ w: 416, h: 62 })
  })
})

describe('pillMinOf', () => {
  it('1.00× 維持 260×48(與上一版的下限一致)', () => {
    expect(pillMinOf(1)).toEqual({ w: 260, h: 48 })
  })

  it('倍率變小時,寬度不會小於內容需求 232(展開鈕永不被裁掉)', () => {
    // 260×0.8 = 208 —— 那已經裝不下「狀態點 + 標題 + 三顆按鈕」,所以夾到 232
    expect(pillMinOf(0.8).w).toBe(232)
    expect(pillMinOf(0.8).h).toBe(38)
  })

  it('任何倍率下:下限都小於等於設計尺寸(否則視窗一開始就被夾住)', () => {
    for (const scale of [0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.3]) {
      const design = pillSizeOf(scale)
      const min = pillMinOf(scale)
      expect(min.w).toBeLessThanOrEqual(design.w)
      expect(min.h).toBeLessThanOrEqual(design.h)
    }
  })
})

/**
 * 內容預算與降級層級。
 *
 * 這組測試是為了釘住一句話:「任何倍率下都不會有人被裁掉」。
 * 那句話在實作上只等價於一個不等式,所以就直接寫成不等式測試 ——
 * 註解寫「約 221」而 JSX 是 232 這種漂移,只有拿算式去斷才擋得住。
 */
describe('PILL_BUDGET 與降級層級', () => {
  it('預算加總與設計尺寸對得上(28+24+8+8+56+84 = 208)', () => {
    expect(PILL_BUDGET.padding).toBe(28) // px-3.5 兩側
    // 藥丸列實際只渲染兩顆(播放/暫停、展開);3 是上一版救援鈕留下的預算,
    // 方向保守(少算字數,不裁東西),而改它會連動整個寬度計算 —— 見 PILL_BUDGET。
    expect(PILL_BUDGET.buttonCount).toBe(3)
    expect(PILL_BUDGET.button).toBe(28) // h-7 w-7
    expect(PILL_CORE_W).toBe(208)
    expect(PILL_WITH_BARS_W).toBe(229)
  })

  it('列基礎寬度 101 = 狀態點 8 + 標題下限 56 + 音柱 13 + 三個 gap', () => {
    expect(PILL_ROW_BASE_W).toBe(101)
  })

  /**
   * 這組數字全部來自稽核實測,不是估算。
   *
   * 為什麼要特別強調:第一版把關鍵詞記成 66px(六字 @ 11px),而實測是 87px。
   * 差 21px 讓「1.00× 的 320 裝得下完整內容」看起來成立,實際上滿載時溢出 4px ——
   * 也就是**預設倍率就有缺陷**,而當時的稽核完全看不到(它量的是空內容的藥丸)。
   */
  it('完整內容的實測寬度是 324,不是先前估算的 303', () => {
    expect(PILL_KEYWORD_CHAR_W).toBe(14.5) // 87 / 6
    expect(PILL_KEYWORD_MAX_CHARS).toBe(6)
    expect(PILL_BUDGET.keyword).toBe(87) // 六個字實寬(實測值,不隨下面那條改)
    // 兩份數字綁在一起:預算表與「每字實寬 × 字數上限」不能再各改一邊
    expect(PILL_BUDGET.keyword).toBe(PILL_KEYWORD_MAX_CHARS * PILL_KEYWORD_CHAR_W)
    expect(PILL_WITH_KEYWORD_W).toBe(324)
  })

  it('1.00× 的設計寬 320 裝不下滿載內容 —— 這是降級存在的原因', () => {
    expect(pillSizeOf(1).w).toBeLessThan(PILL_WITH_KEYWORD_W)
  })

  it('任何倍率下,視窗下限都裝得下「三顆按鈕 + 標題下限 + 音柱」(展開鈕不可被裁)', () => {
    for (const scale of [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.25, 1.3]) {
      expect(pillMinOf(scale).w).toBeGreaterThanOrEqual(PILL_WITH_BARS_W)
    }
  })

  /**
   * 字數預算:這是這一輪的核心修正。
   *
   * 修掉的是「0.8× 溢出 46px、1.00× 溢出 4px」——而後者是**預設倍率**。
   * 降級方式是縮字數而不是整個隱藏,否則 1.00×(裝得下五字)也會失去這個功能。
   */
  describe('pillKeywordCharsOf', () => {
    it('各倍率的設計寬推出來的字數(稽核實測一致)', () => {
      expect(pillKeywordCharsOf(pillSizeOf(0.8).w)).toBe(1) // 256
      expect(pillKeywordCharsOf(pillSizeOf(1).w)).toBe(5) // 320
      expect(pillKeywordCharsOf(pillSizeOf(1.3).w)).toBe(6) // 416
    })

    it('字數上限是 6,不會因為視窗很寬就變成雜訊', () => {
      expect(pillKeywordCharsOf(2000)).toBe(PILL_KEYWORD_MAX_CHARS)
    })

    it('放不下一個字就回傳 0(呼叫端整段不渲染)', () => {
      expect(pillKeywordCharsOf(0)).toBe(0)
      expect(pillKeywordCharsOf(PILL_WITH_BARS_W)).toBe(0)
    })

    it('單調不減:視窗變寬字數只會不變或變多', () => {
      let prev = -1
      for (let w = 0; w <= 500; w += 5) {
        const n = pillKeywordCharsOf(w)
        expect(n).toBeGreaterThanOrEqual(prev)
        prev = n
      }
    })

    /**
     * 真正的不變量:算出的字數一定放得下。
     * 稽核的 pill-content-overflow 就是在量這件事(內容層 scrollWidth vs clientWidth),
     * 這裡是它的純函式版本 —— 兩邊都對才叫修好。
     */
    it('任何倍率:核心 + 音柱 + 算出的字數,都不超過該倍率的設計寬度', () => {
      for (const scale of [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3]) {
        const design = pillSizeOf(scale).w
        const need = PILL_WITH_BARS_W + PILL_BUDGET.gap + pillKeywordCharsOf(design) * PILL_KEYWORD_CHAR_W
        expect(need).toBeLessThanOrEqual(design)
      }
    })
  })

  it('pillFitOf:0 字等於整段不渲染', () => {
    // 放得下一個字的最小寬度 = 核心+音柱(229) + 與關鍵詞的間距(8) + 一個字(14.5) = 251.5
    const oneCharMin = Math.ceil(PILL_WITH_BARS_W + PILL_BUDGET.gap + PILL_KEYWORD_CHAR_W)
    expect(oneCharMin).toBe(252)
    expect(pillFitOf(1, oneCharMin - 1).keyword).toBe(false)
    expect(pillFitOf(1, oneCharMin).keyword).toBe(true)
    expect(pillFitOf(1, 100).voiceBars).toBe(false)
    expect(pillFitOf(1, PILL_WITH_BARS_W).voiceBars).toBe(true)
  })

  it('倍率不影響降級門檻(各段落的寬度不隨倍率縮,縮的只有膠囊本體)', () => {
    for (const scale of [0.8, 1, 1.3]) {
      expect(pillFitOf(scale, 400)).toEqual({ voiceBars: true, keyword: true })
      expect(pillFitOf(scale, 100)).toEqual({ voiceBars: false, keyword: false })
    }
  })
})

describe('overlayShapeMin / overlayShapeDesignSize', () => {
  it('三形態各自的下限(藥丸吃 pillScale,預設 1)', () => {
    expect(overlayShapeMin({ compact: true, lensMode: false })).toEqual({ w: 260, h: 48 })
    expect(overlayShapeMin({ compact: true, lensMode: false, pillScale: 1.3 })).toEqual({
      w: 338,
      h: 62
    })
    expect(overlayShapeMin({ compact: false, lensMode: true })).toEqual({ w: 640, h: 170 })
    expect(overlayShapeMin({ compact: false, lensMode: false })).toEqual({ w: 280, h: 40 })
  })

  it('compact 優先於 lensMode(與 OverlayApp 的渲染順序一致)', () => {
    expect(overlayShapeMin({ compact: true, lensMode: true }).w).toBe(260)
  })

  it('設計尺寸:展開形態沒有設計值(只能用使用者存的寬高)', () => {
    expect(overlayShapeDesignSize({ compact: true, lensMode: false, pillScale: 0.8 })).toEqual({
      w: 256,
      h: 38
    })
    expect(overlayShapeDesignSize({ compact: false, lensMode: true })).toEqual({ w: 640, h: 170 })
    expect(overlayShapeDesignSize({ compact: false, lensMode: false })).toBeNull()
  })
})



/* ── 面板圓角:CSS 與 TS 常數的漂移守衛 ──
   `.overlay-radius`(展開/貼鏡)與 `.is-shape-morphing`(morph 插值)裡的 22px 是
   同一組寫死的值,等於 OVERLAY_RADIUS_PX;藥丸一端是 pillRadiusOf = 高的一半(1.00× 為
   24px),也寫死在 .is-shape-morphing 的 --pill-r fallback。CSS 沒辦法引用 TS 常數,
   所以只能靠這條測試釘住 —— 少了它,「改了常數卻忘了改 CSS」的症狀是 morph 的第一帧
   半徑跳一格,或折射位移圖的半徑與實際外緣不一致(圓角外多出一塊東西)。 */
describe('面板圓角只有一個來源', () => {
  // __tests__ → lib → src → renderer → src → repo root
  const css = readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'src', 'renderer', 'src', 'styles', 'global.css'), 'utf-8')

  const ruleOf = (selector: RegExp): string => {
    const m = css.match(selector)
    if (!m) throw new Error(`global.css 裡找不到規則:${selector}`)
    return m[1]
  }

  it('面板圓角是 20–24px(偏橢圓,不是 14 的長方形)', () => {
    expect(OVERLAY_RADIUS_PX).toBeGreaterThanOrEqual(20)
    expect(OVERLAY_RADIUS_PX).toBeLessThanOrEqual(24)
  })

  it('.overlay-radius 等於 OVERLAY_RADIUS_PX,且 corner-smoothing 為 0%(與折射 SDF 的正圓角一致)', () => {
    const decl = ruleOf(/\.overlay-radius\s*\{([\s\S]*?)\}/)
    const px = decl.match(/border-radius:\s*([0-9.]+)px/)
    expect(px, `.overlay-radius 不是 px 圓角:${decl}`).toBeTruthy()
    expect(Number(px![1])).toBe(OVERLAY_RADIUS_PX)
    expect(decl).toMatch(/-electron-corner-smoothing:\s*0%/)
  })

  it('.is-shape-morphing:起點 = OVERLAY_RADIUS_PX、--pill-r fallback = pillRadiusOf(1)', () => {
    const decl = ruleOf(/\.is-shape-morphing\s*\{([\s\S]*?)\}/)
    const nums = [...decl.matchAll(/([0-9.]+)px/g)].map((x) => Number(x[1]))
    // 三個:calc 的起點、var(--pill-r, …) 的 fallback、被減掉的那一項(= 起點)
    expect(nums.length, `.is-shape-morphing 應該有三個 px(起點、fallback、扣減項):${decl}`).toBe(3)
    expect(nums[0]).toBe(OVERLAY_RADIUS_PX)
    expect(nums[1]).toBe(pillRadiusOf(1))
    expect(nums[2]).toBe(OVERLAY_RADIUS_PX)
    expect(decl).toMatch(/-electron-corner-smoothing:\s*0%/)
  })

  it('藥丸是膠囊:任何倍率下圓角 = 高度的一半(半徑 / 高 = 0.5)', () => {
    for (const s of [PILL_SCALE_MIN, 0.9, 1, 1.1, PILL_SCALE_MAX]) {
      const { h } = pillSizeOf(s)
      expect(pillRadiusOf(s), `${s}x 不是膠囊(半徑 ${pillRadiusOf(s)} ≠ ${h / 2})`).toBe(h / 2)
    }
    expect(pillRadiusOf(1)).toBe(24)
  })

  it('面板圓角比 1.00× 藥丸的半徑小 2px(morph 兩端差距小,形變平順)', () => {
    expect(pillRadiusOf(1) - OVERLAY_RADIUS_PX).toBe(2)
  })

  it('外層不畫 box-shadow(視窗無陰影且被裁成直角,圓角外會出現灰三角)', () => {
    for (const sel of [/\.glass-overlay\s*\{([\s\S]*?)\}/, /\.glass-pill\s*\{([\s\S]*?)\}/]) {
      const decl = ruleOf(sel)
      expect(decl).toMatch(/box-shadow:\s*none/)
      expect(decl).not.toMatch(/box-shadow:\s*0\s/)
    }
  })

  /**
   * 斷言的是「**宣告**」而不是「這幾個字有沒有出現」:舊版的註解本來就會提到
   * 那個機制(而解釋它為什麼被刪掉是必要的),所以掃字串會把說明誤判成缺陷。
   * 真正要防的是有人把遮罩或那個變數加回來。
   */
  it('rim 遮罩已移除(四個角都是圓角,rim 繞一圈)', () => {
    expect(css, '遮罩回來了 —— 牌子已經不是膠囊,兩端弧的遮罩會把 rim 切爛').not.toContain('-webkit-mask-image')
    expect(css, 'mask-image 回來了(上面那條只認 -webkit- 前綴時會漏掉)').not.toMatch(/(^|[^-])mask-image\s*:/m)
    expect(css, '那個 cap 變數又被宣告成 CSS 自訂屬性了').not.toMatch(/--rim-cap\s*:/)
  })

  it('藥丸底色是平的 —— 受光只能來自 rim 層,否則直邊會被頂部高光框住', () => {
    const decl = ruleOf(/\.glass-pill\s*\{([\s\S]*?)\}/)
    expect(decl).toMatch(/background:\s*rgba\(8,\s*8,\s*10,\s*0\.82\)/)
    expect(decl).not.toContain('linear-gradient')
  })
})


/* ── 底部讀數 chip 的高度預算(P4)──
   這條規則的產物是「不畫」—— 所以兩邊的失敗都是靜默的:門檻太小,持續讀數
   會永久蓋住工具列(使用者看得到讀數、看不到按鈕);門檻太大,在 720x260
   (實際使用的展開尺寸)就沒有讀數了。兩個極端都要有斷言才叫驗過。

   三個來源數字都是量出來的:工具列 36px(h-9)、堆疊離底 16px(bottom-4)、
   chip 25px(audit-deep 的 overlay.pace.geometry 實測 115x25 @ 720x260)。 */
describe('paceReadoutFits', () => {
  it('門檻是 36 + 16 + 25 = 77px,而且兩側各自成立', () => {
    expect(PACE_READOUT_MIN_H).toBe(77)
    expect(paceReadoutFits(77)).toBe(true)
    expect(paceReadoutFits(76)).toBe(false)
  })

  it('實測的兩個尺寸落在對的一側(720x260 顯示、280x40 收起)', () => {
    expect(paceReadoutFits(260)).toBe(true)
    expect(paceReadoutFits(40)).toBe(false)
  })

  /**
   * 這條斷言是「這條規則為什麼存在」的釘子:展開態的下限本身放不下 chip。
   * 哪天有人把 EXPANDED_MIN.h 抬到 77 以上,這一條會紅 —— 那時該回頭問的
   * 不是「測試怎麼了」,而是「這條規則還需要嗎」。
   */
  it('展開態下限(EXPANDED_MIN.h)自己一個人就放不下', () => {
    expect(paceReadoutFits(EXPANDED_MIN.h)).toBe(false)
  })

  it('非有限值不畫(NaN / Infinity 都不是「應該畫」的證據)', () => {
    expect(paceReadoutFits(Number.NaN)).toBe(false)
    expect(paceReadoutFits(Number.POSITIVE_INFINITY)).toBe(false)
  })

  /**
   * 第二條門檻:底部狀態條(說明列/跟讀條)可見時,堆疊被抬到 bottom-12,
   * 讀數需要的不是 77 而是 109px。
   *
   * 這條線與 77 是**兩條**,不是「取大的那一條」:沒有狀態條時也要求 109,
   * 等於讓讀數在 77–108px 這個狀態條不在場的高度區間白白消失(而那正是
   * 「把浮層拖成小長條、又剛好在講話」的情境)。所以要同時有下面兩個方向:
   * 有狀態條 → 108 不行;沒有狀態條 → 100 可以。
   */
  it('狀態條可見時門檻升到 36 + 48 + 25 = 109px', () => {
    expect(paceReadoutFits(109, true)).toBe(true)
    expect(paceReadoutFits(108, true)).toBe(false)
  })

  /**
   * 這一條補回的是上一版拿掉的那個斷言(當時的理由是「常數已不再導出」,
   * 但常數一直都在)—— 差別是現在它同時證明常數**是活的**:
   *
   * `paceReadoutFits` 讀的就是這兩條線,不是把算式抄在函式裡。把
   * `OVERLAY_STACK_BOTTOM_LIFTED` 改一格,下面的 109 與函式的邊界會一起紅 ——
   * 而上一版只會讓文件與判斷各自漂移(四條門檻裡只有它曾經是這個狀態:
   * `OVERLAY_STATUS_BAR_MIN_H` 一直由 statusBarFits 直接讀)。
   *
   * 三層都釘:門檻自己的值(量出來的 77 / 109)、它與三個來源常數的關係、
   * 以及函式在每一項的階梯上恰好翻面。
   */
  it('兩條門檻常數就是函式讀的那兩條(77 / 109),每一項的階梯都從它們長出來', () => {
    expect(PACE_READOUT_MIN_H_LIFTED).toBe(109)
    expect(PACE_READOUT_MIN_H_LIFTED).toBe(
      OVERLAY_TOOLBAR_H + OVERLAY_STACK_BOTTOM_LIFTED + PACE_READOUT_H
    )
    expect(PACE_READOUT_MIN_H).toBe(OVERLAY_TOOLBAR_H + OVERLAY_STACK_BOTTOM + PACE_READOUT_H)
    for (let n = 0; n <= 3; n++) {
      for (const [base, bar] of [
        [PACE_READOUT_MIN_H, false],
        [PACE_READOUT_MIN_H_LIFTED, true]
      ] as const) {
        const line = base + n * PACE_READOUT_PER_ITEM_H
        expect(
          paceReadoutFits(line, bar, n),
          `門檻 ${line}px、狀態條${bar ? '在' : '不在'}、${n} 項`
        ).toBe(true)
        expect(
          paceReadoutFits(line - 1, bar, n),
          `門檻 ${line - 1}px 差 1px、狀態條${bar ? '在' : '不在'}、${n} 項`
        ).toBe(false)
      }
    }
  })

  it('77–108px 之間:有沒有狀態條決定畫不畫(兩條線都不能被拿掉)', () => {
    for (const h of [77, 90, 100, 108]) {
      expect(paceReadoutFits(h, false), `沒有狀態條時 ${h}px 應該畫`).toBe(true)
      expect(paceReadoutFits(h, true), `有狀態條時 ${h}px 不該畫`).toBe(false)
    }
  })

  it('720x260 不會因為提示條而失去讀數(兩條提示 + 已靜默鈕也還在)', () => {
    expect(paceReadoutFits(260, false, 3)).toBe(true)
    expect(paceReadoutFits(260, true, 3)).toBe(true)
  })

  it('有狀態條時非有限值也不畫(barVisible 不能繞過那道檢查)', () => {
    expect(paceReadoutFits(Number.NaN, true)).toBe(false)
    expect(paceReadoutFits(Number.POSITIVE_INFINITY, true)).toBe(false)
  })

  /**
   * 第三條:堆疊裡的其他項也要算。
   *
   * 這一條是稽核**量出來**的:720x120 + 狀態條 + 一條提示條時,讀數被推到 top=8、
   * 與工具列重疊 24px —— 因為 bottom 錨定的 flex-col 在內容超高時,被推出頂端的
   * 是**第一項**(讀數)。「自己的高度放得下」不等於「自己和別人放得下」。
   *
   * 每一項 40px = 提示條 32(實測)+ gap 8。四個數字兩側都釘:
   *   沒有狀態條:77 / 117 / 157 / 197;有狀態條:109 / 149 / 189 / 229。
   */
  it('每一項同框提示多要 40px(32 + gap 8),兩側各自成立', () => {
    expect(PACE_READOUT_PER_ITEM_H).toBe(40)
    expect(paceReadoutFits(116, false, 1)).toBe(false)
    expect(paceReadoutFits(117, false, 1)).toBe(true)
    expect(paceReadoutFits(148, true, 1)).toBe(false)
    expect(paceReadoutFits(149, true, 1)).toBe(true)
  })

  it('0/1/2/3 項的門檻是一條等差線(77→117→157→197;有狀態條各 +32)', () => {
    const withBar = (n: number): number => 109 + n * 40
    expect([0, 1, 2, 3].map((n) => 77 + n * 40)).toEqual([77, 117, 157, 197])
    expect([0, 1, 2, 3].map((n) => 109 + n * 40)).toEqual([109, 149, 189, 229])
    for (let n = 0; n <= 3; n++) {
      expect(paceReadoutFits(77 + n * 40, false, n), `沒有狀態條、${n} 項`).toBe(true)
      expect(paceReadoutFits(76 + n * 40, false, n), `沒有狀態條、${n} 項差 1px`).toBe(false)
      expect(paceReadoutFits(withBar(n), true, n), `有狀態條、${n} 項`).toBe(true)
      expect(paceReadoutFits(withBar(n) - 1, true, n), `有狀態條、${n} 項差 1px`).toBe(false)
    }
  })

  /**
   * 反面:這個參數不能把讀數變成「有提示條就消失」。260px 是實際使用的展開尺寸,
   * 即使同時有兩個提示條 + 已靜默鈕(3 項)、而且狀態條也在,仍然放得下。
   */
  it('720x260 不會因為提示條而失去讀數(兩條提示 + 已靜默鈕也還在)', () => {
    expect(paceReadoutFits(260, false, 3)).toBe(true)
    expect(paceReadoutFits(260, true, 3)).toBe(true)
  })

  it('項數是 NaN 不畫;負數夾成 0、小數向下取整', () => {
    expect(paceReadoutFits(9999, false, Number.NaN)).toBe(false)
    expect(paceReadoutFits(Number.NaN, false, 1)).toBe(false)
    expect(paceReadoutFits(9999, false, -2)).toBe(true) // 負數夾成 0:沒有別人
    expect(paceReadoutFits(9999, false, 1.7)).toBe(true) // 1.7 → 1 項
    expect(paceReadoutFits(9999, false, 2)).toBe(true)
  })

})

/* ── 底部狀態條自己的高度預算(說明列 / 跟讀條)──
   它與讀數同一個位置,而且也**不會自己退場**(跟讀中、或焦點/游標把說明列
   叫出來之後就一直留著)。實測(audit-deep 的 tmp 探針,720 寬):
     720x40(展開態下限)→ 狀態條 11..34,與工具列重疊 23px
     720x60          → 上緣 31 < 工具列下緣 36,重疊 5px
     720x100         → 71..94,不重疊
   蓋住的是工具列左側那幾顆圖示鈕 —— 它們沒有文字,所以 domAudit 的文字
   遮擋規則看不到這種缺陷(只有矩形對矩形的量測看得到)。 */
describe('statusBarFits', () => {
  it('門檻是 36 + 6 + 23 = 65px,而且兩側各自成立', () => {
    expect(OVERLAY_STATUS_BAR_MIN_H).toBe(65)
    expect(statusBarFits(65)).toBe(true)
    expect(statusBarFits(64)).toBe(false)
  })

  it('實測重疊的兩個高度都在門檻之外(40px 下限、60px)', () => {
    expect(statusBarFits(EXPANDED_MIN.h)).toBe(false)
    expect(statusBarFits(60)).toBe(false)
    expect(statusBarFits(100)).toBe(true)
  })

  it('它需要的比讀數少(65 < 77):狀態條不會比讀數更早消失', () => {
    expect(OVERLAY_STATUS_BAR_MIN_H).toBeLessThan(PACE_READOUT_MIN_H)
  })

  it('非有限值不畫(NaN / Infinity 都不是「應該畫」的證據)', () => {
    expect(statusBarFits(Number.NaN)).toBe(false)
    expect(statusBarFits(Number.POSITIVE_INFINITY)).toBe(false)
  })
})

/**
 * 底欄的使用權(說明列 vs 跟讀狀態條)。
 *
 * 這條規則原本是「說明列一律優先」,而它的兩個死角都只在**跟讀真的在跑**時成立
 * —— 所以離線稽核(沒有麥克風、跟讀永遠 idle)量不到它,只有 e2e 能重現
 * (見 e2e/overlay-hide-follow.spec.ts:游標停在跟讀鈕上、而狀態列必須看得到)。
 */
describe('bottomBarOwnerOf', () => {
  it('跟讀在跑時是它,不管說明列在不在(loading / listening / error 都算)', () => {
    for (const followActive of [true]) {
      expect(bottomBarOwnerOf({ clickThrough: false, hint: false, followActive, notice: false })).toBe('follow')
      expect(bottomBarOwnerOf({ clickThrough: false, hint: true, followActive, notice: false })).toBe('follow')
      expect(bottomBarOwnerOf({ clickThrough: false, hint: true, followActive, notice: true })).toBe('follow')
    }
    // 三個非 idle 狀態都必須成立 —— 這條是呼叫端 followActive 的定義
    expect(bottomBarOwnerOf({ clickThrough: false, hint: true, followActive: true, notice: false })).toBe('follow')
  })

  /**
   * 穿透是**唯一**自己在畫面上沒有出口的狀態:它收不到滑鼠,所以工具列的按鈕與
   * 狀態點的 title 全部到不了,只剩底欄這一行字告訴使用者怎麼出來。因此它不能輸
   * 給任何其他使用者 —— 包括正在跑的跟讀(那會讓「怎麼出來」被一條狀態列蓋掉,
   * 而使用者已經點不到任何東西了)。
   */
  it('滑鼠穿透無條件優先於跟讀、一次性告知與說明列', () => {
    for (const hint of [true, false]) {
      for (const followActive of [true, false]) {
        for (const notice of [true, false]) {
          expect(
            bottomBarOwnerOf({ clickThrough: true, hint, followActive, notice }),
            JSON.stringify({ hint, followActive, notice })
          ).toBe('clickThrough')
        }
      }
    }
  })

  /**
   * 一次性告知也優先於說明列。
   *
   * 這一條是實測逼出來的,不是我原本的直覺(第一版寫的是「說明列優先」):
   * 「隱藏浮層」這個動作本身就是按工具列上的關閉鈕,所以藏起來再打開時游標
   * **必然**還停在工具列上 —— 於是「已自動停止語音跟讀」永遠看不到。
   * 它是隱私修正的一半(沒這句話,使用者只會以為跟讀壞了),而且只顯示 6 秒、
   * 沒有任何方法再叫一次。
   */
  it('一次性告知優先於說明列(它只有一次,而說明列隨時可以再叫)', () => {
    expect(bottomBarOwnerOf({ clickThrough: false, hint: true, followActive: false, notice: true })).toBe('follow')
    expect(bottomBarOwnerOf({ clickThrough: false, hint: false, followActive: false, notice: true })).toBe('follow')
  })

  it('什麼都沒有時才是 null;只有說明列時是它', () => {
    expect(bottomBarOwnerOf({ clickThrough: false, hint: false, followActive: false, notice: false })).toBeNull()
    expect(bottomBarOwnerOf({ clickThrough: false, hint: true, followActive: false, notice: false })).toBe('legend')
  })

  /**
   * 反面:None 只發生在「什麼都沒有」的時候 —— 底欄被讓位(高度不足)是呼叫端
   * 第二道判斷(statusBarFits),這裡不能把它混進來,否則「沒空間」與「沒內容」
   * 會變成同一個答案,而堆疊抬升的判斷讀得到差別。
   */
  it('四個旗標的十六種組合逐一釘住(只有四項皆無時底欄才是空的)', () => {
    const combos = [
      //                            clickThrough  hint   follow notice   期待值
      [false, false, false, false, null],
      [false, true, false, false, 'legend'],
      [false, false, false, true, 'follow'],
      [false, true, false, true, 'follow'],
      [false, false, true, false, 'follow'],
      [false, true, true, false, 'follow'],
      [false, true, true, true, 'follow'],
      [false, false, true, true, 'follow'],
      // 穿透:上面八種的每一種都必須被它蓋過去(它的出口只在底欄)
      [true, false, false, false, 'clickThrough'],
      [true, true, false, false, 'clickThrough'],
      [true, false, false, true, 'clickThrough'],
      [true, true, false, true, 'clickThrough'],
      [true, false, true, false, 'clickThrough'],
      [true, true, true, false, 'clickThrough'],
      [true, true, true, true, 'clickThrough'],
      [true, false, true, true, 'clickThrough']
    ] as const
    for (const [clickThrough, hint, followActive, notice, expected] of combos) {
      const input = { clickThrough, hint, followActive, notice }
      expect(bottomBarOwnerOf(input), JSON.stringify(input)).toBe(expected)
    }
  })
})

/**
 *
 * 這條測試是 LENS_SIZE 420 → 640 的存在理由:舊寬在 19px 字級下只有約 20 字/行,
 * 讀者每隔兩三字就要回掃一次。行寬 = (視窗寬 − 兩側 px-4 內距) ÷ 字級 ——
 * 三者任一被改(加寬/縮字級/改內距),這裡先紅,而不是等到有人盯著畫面覺得
 * 「行好像太短」。
 */
describe('貼鏡行寬 30–34 字/行', () => {
  it('LENS_SIZE × LENS_BODY_FONT_PX 守住中文排版甜蜜點', () => {
    const LENS_PADDING_X_PX = 32 // px-4 × 2(Surfaces.tsx 的 LensSurface)
    const charsPerLine = (LENS_SIZE.w - LENS_PADDING_X_PX) / LENS_BODY_FONT_PX
    expect(charsPerLine).toBeGreaterThanOrEqual(30)
    expect(charsPerLine).toBeLessThanOrEqual(34)
  })
})

/**
 * 工具列密度分級:280×40 是使用者拖得到的尺寸(見 EXPANDED_MIN 的證據),所以在
 * 那個寬度上「哪些控制項還在預算裡」是一條產品不變量,不是排版喜好。
 *
 * 這裡釘的是**加法**:bar 級的內容寬度必須真的塞得進 EXPANDED_MIN.w,而兩個
 * 門檻必須與那個預算一致(bar 預算 < COMPACT_MIN_W <= FULL_MIN_W)。把任一顆
 * 按鈕加回 bar 級、或是把門檻調小,這裡會先紅 —— 紅的不是「數字變了」,而是
 * 「你又把讀數推出可見區了」。
 */
describe('展開態工具列密度分級', () => {
  // bar 級實際渲染的控制項(2026-10-17 真實 Electron DOM 實測,200% DPI):
  //   狀態點 6 + 跟讀 28 + 播放/暫停 28 + 速度 − 28 + 讀數 56 + 速度 + 28
  //   + 收成精簡列 28 + 關閉 28 = 230
  //   控制項間距 gap-0.5 × 7 = 14、左側群組的 mr-1 + 列 gap-1 = 8、列內距 px-2.5 × 2 = 20
  const BAR_CONTENT_W = 230 + 14 + 8 + 20

  it('bar 級的預算塞得進最小展開寬度(280)', () => {
    expect(BAR_CONTENT_W).toBeLessThanOrEqual(EXPANDED_MIN.w)
  })

  it('分級門檻與預算一致:bar < compact 起點 <= full 起點', () => {
    expect(BAR_CONTENT_W).toBeLessThan(TOOLBAR_COMPACT_MIN_W)
    expect(TOOLBAR_COMPACT_MIN_W).toBeLessThan(TOOLBAR_FULL_MIN_W)
  })

  it('280 是 bar、400 是 compact、720(預設)是 full', () => {
    expect(toolbarTierOf(EXPANDED_MIN.w)).toBe('bar')
    expect(toolbarTierOf(TOOLBAR_COMPACT_MIN_W - 1)).toBe('bar')
    expect(toolbarTierOf(TOOLBAR_COMPACT_MIN_W)).toBe('compact')
    expect(toolbarTierOf(TOOLBAR_FULL_MIN_W - 1)).toBe('compact')
    expect(toolbarTierOf(TOOLBAR_FULL_MIN_W)).toBe('full')
  })

  it('非有限寬度退回 full(不因為一個壞值把控制項藏掉)', () => {
    expect(toolbarTierOf(Number.NaN)).toBe('full')
    expect(toolbarTierOf(Number.POSITIVE_INFINITY)).toBe('full')
  })
})
