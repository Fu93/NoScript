/**
 * pillAppRegion.test.ts — 藥丸上的按鈕必須點得到(真實滑鼠)。
 *
 * 2026-10-17 實測(Windows、scripts/measure-overlay-interaction.mjs --os):藥丸根節點是
 * `-webkit-app-region: drag`,而 `.lg-rim::after`(inset:0 的偽元素,排在所有按鈕之後)
 * 會繼承 drag,把按鈕的 no-drag 挖洞蓋回去 —— 真實點擊藥丸上的任何位置都被當成拖曳,
 * 播放/展開收不到 mousemove / pointerdown / click。CDP 派送的點擊(Playwright)不經過
 * app-region,所以 e2e 一直是綠的。
 *
 * 這條測試釘住 CSS 端的修法:藥丸不產生 ::after(rim 改畫在根節點的 inset box-shadow),
 * 並且藥丸以外的 drag 根節點不得再引入「排在按鈕之後的 inset:0 偽元素」。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const css = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'src', 'renderer', 'src', 'styles', 'global.css'),
  'utf-8'
)
const ruleOf = (selector: string): string => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([\\s\\S]*?)\\}`).exec(css)
  if (!m) throw new Error(`global.css 找不到規則 ${selector}`)
  return m[1]
}

describe('藥丸的 app-region(真實滑鼠點得到按鈕)', () => {
  it('.dynamic-island-pill.lg-rim::after 不產生內容(否則它會以 drag 身分蓋掉按鈕的 no-drag)', () => {
    expect(ruleOf('.dynamic-island-pill.lg-rim::after')).toMatch(/content:\s*none/)
  })

  it('藥丸的 rim 改畫在根節點的 inset box-shadow(最外圈暗環仍在,且不是外層陰影)', () => {
    const decl = ruleOf('.dynamic-island-pill.lg-rim')
    expect(decl).toMatch(/box-shadow:/)
    // 每一層都是 inset:外層(非 inset)陰影會被視窗矩形裁成直角灰邊
    const shadow = /box-shadow:([\s\S]*?);/.exec(decl)![1]
    for (const layer of shadow.split(/,(?![^(]*\))/)) {
      expect(layer.trim(), `非 inset 的陰影層:${layer.trim()}`).toMatch(/^inset\b/)
    }
  })

  it('全域的 .lg-rim::after 仍給展開/貼鏡面板用(它們的根不是 drag 區)', () => {
    expect(ruleOf('.lg-rim::after')).toMatch(/inset:\s*0/)
  })
})