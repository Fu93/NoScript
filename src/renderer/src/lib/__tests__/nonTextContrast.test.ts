import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

/**
 * 邊界的**非文字對比**下限(WCAG 1.4.11,3:1)——直接從設計來源釘住。
 *
 * ## 為什麼需要這一條
 *
 * 重設計把整頁的結構交給了「平塗面板 + 1px 細線」:card 的邊界、輸入框的框、
 * 分段控制的外框、按鈕的輪廓。而當時這四件事**共用同一個 token**(`ink-800`
 * = #e8e8e2),它對頁面 #f5f5f1 只有 1.19:1、對面板 #fbfbf9 只有 1.24:1 ——
 * 那條線在真實螢幕上等於不存在,面板與頁面塌成同一片。
 *
 * 所有既有的稽核當時都是綠的,因為 domAudit 的第 1 條只量**文字**對比
 * (color vs 底色),而邊界的顏色從來不是文字色。文字全過、結構全塌,是
 * 完全可能的 —— 這次就是。
 *
 * 修法是把角色拆開:`--color-rule` 是邊線、`--color-ink-800` 是凹陷面。
 * 這條測試守的就是那個拆法,它有三層:
 *
 *   1. 值:邊線 token 對它可能落到的**每一個**面都必須 ≥3:1(不是只對頁面)。
 *      這一層抓的是「有人把邊線調回淺灰」。
 *   2. 接線:面板/輸入框/分段控制/牌子/次要按鈕的框必須真的引用那個 token。
 *      一個正確的常數沒有被接上去,效果等於沒有那條規則 —— 也只錯在這裡。
 *   3. 作用域:`html.studio` 的寫法等於「只有浮層視窗拿得到棚內主題」,而
 *      主視窗裡也有棚內表面。這一層抓的是那個寫法回來。
 *
 * 它同時是 domAudit 規則 12 / 13 的來源說明:那兩條在**執行期**量同一件事,
 * 這一條在**設計來源**量它。少了這一條,缺陷只會在跑完整套稽核時才被發現;
 * 有了它,`npm test` 就會紅。
 */

/** __tests__ → lib → src → renderer → src → repo root */
const CSS = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'src', 'renderer', 'src', 'styles', 'global.css'),
  'utf-8'
)

/** @theme 裡的 --color-* 值(hex)。同名只會有一處定義,覆寫一律用 var()。 */
function token(name: string): string {
  const m = CSS.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`))
  if (!m) throw new Error(`global.css 裡找不到 token:--color-${name}`)
  return m[1]
}

function srgb(c: number): number {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * srgb((n >> 16) & 255) + 0.7152 * srgb((n >> 8) & 255) + 0.0722 * srgb(n & 255)
}

function ratio(a: string, b: string): number {
  const [l1, l2] = [lum(a), lum(b)]
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/** 取一段 CSS 規則的宣告區(selector 用 regex 給)。 */
function declOf(selector: RegExp): string {
  const m = CSS.match(selector)
  if (!m) throw new Error(`global.css 裡找不到規則:${selector}`)
  return m[1]
}

describe('邊線的非文字對比下限(WCAG 1.4.11)', () => {
  it('紙面:--color-rule 對頁面/面板/白面/凹陷面都 ≥3:1', () => {
    const rule = token('rule')
    for (const face of ['ink-950', 'ink-900', 'ink-850', 'ink-800']) {
      const r = ratio(rule, token(face))
      expect(r, `${rule} 對 --color-${face}(${token(face)}) 只有 ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
    }
  })

  it('棚內:--color-studio-rule 對 studio-800/900/950 都 ≥3:1', () => {
    const rule = token('studio-rule')
    for (const face of ['studio-800', 'studio-900', 'studio-950']) {
      const r = ratio(rule, token(face))
      expect(r, `${rule} 對 --color-${face}(${token(face)}) 只有 ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
    }
  })

  it('棚內的主要按鈕在深底上看得見(studio-100 對 studio-900 ≥3:1)', () => {
    // 這正是「看不見的按鈕」那個缺陷:紙面的 .btn-primary 是墨底(ink-100),
    // 擱在 studio-900 的面板上只有 1.04:1 —— 一顆使用者找不到的按鈕。
    // 棚內把它反過來(白底黑字),這一條釘的是「反過來」這件事還成立。
    const r = ratio(token('studio-100'), token('studio-900'))
    expect(r, `studio-100 對 studio-900 只有 ${r.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
  })

  it('邊線與凹陷面是兩個 token,不是同一個值', () => {
    // 拆開的意義就在這裡:同一個值就會回到「填色與邊界一樣看不見」。
    expect(token('rule')).not.toBe(token('ink-800'))
    expect(token('studio-rule')).not.toBe(token('studio-700'))
  })
})

describe('邊線 token 真的被接上(正確的值沒有接線 = 沒有規則)', () => {
  // 規則的宣告區一律用「縮排無關」的寫法比對:元件規則現在在 `@layer components`
  // 裡(見 global.css 的說明),而它們會隨層級縮排 —— 一個要求 `\n}` 緊貼行首的
  // 正則會因為多兩格空白就找不到規則,然後把「找不到」誤報成「沒有接線」。
  const WIRED: Array<[string, RegExp]> = [
    ['.card / .panel', /\.card,\s*\n\s*\.panel\s*\{([\s\S]*?)\n\s*\}/],
    ['.glass', /\.glass\s*\{([\s\S]*?)\n\s*\}/],
    ['.chip', /\.chip\s*\{([\s\S]*?)\n\s*\}/],
    ['.input', /\.input\s*\{([\s\S]*?)\n\s*\}/],
    ['.segmented', /\.segmented\s*\{([\s\S]*?)\n\s*\}/],
    ['.btn-outline', /\.btn-outline\s*\{([\s\S]*?)\n\s*\}/]
  ]

  for (const [name, re] of WIRED) {
    it(`${name} 的框用 var(--color-rule)`, () => {
      const decl = declOf(re)
      expect(decl, `${name} 的宣告區裡沒有 --color-rule:${decl}`).toContain('var(--color-rule)')
    })
  }

  it('沒有任何元件的框還在用凹陷面的顏色', () => {
    // 這條是那個缺陷的原文。它回來的時候,這一行會先紅 ——
    // 而不是等到六支稽核跑完之後的某一天。
    expect(CSS, '框又用了 --color-ink-800(凹陷面)').not.toContain('1px solid var(--color-ink-800)')
    expect(CSS, '框又用了 --color-ink-800(凹陷面)').not.toContain('border-color: var(--color-ink-800)')
  })
})

describe('元件規則必須在 @layer components 裡(否則 utility 會被靜默蓋掉)', () => {
  /**
   * 這是「重疊」那一類缺陷的根因守衛。
   *
   * Tailwind v4 的 `@import 'tailwindcss'` 宣告了
   * `@layer theme, base, components, utilities`;而未分層的樣式**一律**勝過
   * 分層的樣式。元件規則只要留在層外,同一元素上的 utility 就等於沒寫 ——
   * 實測症狀:放大鏡圖示壓在搜尋框的字上 10px、校準頁 96px 的欄位變 384.6px、
   * 所有 text-xs 變 14px。
   *
   * 這裡用便宜的方式守:從 @layer components 開始到檔尾,不得再出現任何
   * 「從行首開始」的規則(只有收尾的那一個 `}` 可以)。要搬出去就會紅。
   */
  it('@layer components 之後沒有未分層的規則', () => {
    const at = CSS.indexOf('@layer components {')
    expect(at, 'global.css 找不到 @layer components —— 元件規則沒有分層').toBeGreaterThan(-1)
    const tail = CSS.slice(at).split('\n')
    const topLevel = tail.filter((l) => /^[^\s}]/.test(l))
    // tail[0] 就是 `@layer components {` 那一行本身
    expect(
      topLevel.length,
      `@layer components 之後又出現了未分層的規則(會蓋掉 utility):${topLevel.slice(1).join(' | ').slice(0, 200)}`
    ).toBe(1)
    expect(topLevel[0].trim()).toBe('@layer components {')
  })

  /**
   * 這是同一條根因的**另一半**,而它是一個已經發生的回歸。
   *
   * 上面那一條只守住「元件規則要在層裡」,於是我把 560 行元件規則(含檔尾的
   * `.studio` 覆寫)一起包進 `@layer components`,留下 base reset(`body` 的字色
   * 與底色、`:focus-visible` 的圈、捲軸)在層外 —— 然後它們反過來蓋掉了
   * `@layer components` 裡的 `.studio` 覆寫(未分層勝過分層,與選擇器具體度無關)。
   *
   * 症狀量得出來:浮層裡**繼承** body 字色的文字(貼鏡模式的上一句/下一句,
   * 那兩行刻意不指定顏色)拿到紙面的墨 #12131a,擱在 studio-950 的黑玻璃上
   * = **1.06:1**。audit:deep 的 low-contrast 抓到它,而那兩行在截圖上是空白的。
   *
   * 守的方式和上面同一種寫法:在 `@layer components {` **之前**,所有「從行首開始」
   * 的行只能是這幾個 —— 其餘任何一行都是「一條留在層外的規則」。
   */
  it('@layer components 之前也沒有未分層的規則(reset 必須在 @layer base 裡)', () => {
    const at = CSS.indexOf('@layer components {')
    const head = CSS.slice(0, at).split('\n')
    const ALLOWED = ["@import 'tailwindcss';", '@theme {', '@layer base {']
    const topLevel = head.filter((l) => /^[^\s}/*]/.test(l))
    const stray = topLevel.filter((l) => !ALLOWED.includes(l.trim()))
    expect(
      stray,
      `@layer components 之前有未分層的規則 —— 它們會蓋掉 @layer components 裡的棚內覆寫(.studio):${stray.join(' | ').slice(0, 200)}`
    ).toEqual([])
  })

  it('base 層真的在 components 層之前(層序決定誰蓋誰)', () => {
    const base = CSS.indexOf('@layer base {')
    const comp = CSS.indexOf('@layer components {')
    expect(base, 'global.css 找不到 @layer base').toBeGreaterThan(-1)
    expect(comp).toBeGreaterThan(-1)
    expect(base).toBeLessThan(comp)
  })
})

describe('棚內樣式的作用域是 .studio,不是「浮層視窗」', () => {
  it('沒有任何棚內覆寫綁在 html.studio 上', () => {
    // `.studio` 可以由**任何元素**宣告(主視窗裡的攝影棚表面),而 `html.studio`
    // 只有浮層視窗的 <html> 拿得到 —— 那正是校準頁深底上的按鈕拿不到棚內主題的
    // 原因。綁回 html 就會帶著那個缺陷一起回來。
    expect(CSS).not.toMatch(/^html\.studio /m)
  })

  it('棚內的主要按鈕覆寫存在(白底黑字)', () => {
    const decl = declOf(/\.studio \.btn-primary\s*\{([\s\S]*?)\n\s*\}/)
    expect(decl).toContain('var(--color-studio-100)')
    expect(decl).toContain('var(--color-studio-950)')
  })
})
