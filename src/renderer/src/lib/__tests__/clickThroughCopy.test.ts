/**
 * clickThroughCopy.test.ts — 穿透逃生指示的三句話。
 *
 * 為什麼值得一份測試:2026-10-16 的真實回報是「滑鼠穿透後卡死,只能強制結束」。
 * 那個狀態的**唯一**出口是文字(浮層收不到滑鼠,任何按鈕、tooltip 都到不了),
 * 所以「這句話有沒有說出那顆按鍵」是可測的產品行為,而不是文案偏好:
 *   - 熱鍵被清空(使用者自己改的、或設定檔被手改)→ 不能說出「按  取回滑鼠」這種半句話;
 *   - 兩顆熱鍵不同時,才補上第二條路(同一顆講兩次會稀釋第一句);
 *   - `Control+Alt+H` 必須縮寫成 `Ctrl+Alt+H`(與 Dashboard、浮層其餘提示同一條規則)。
 */
import { describe, expect, it } from 'vitest'
import {
  clickThroughBarText,
  clickThroughSwitchHint,
  clickThroughTitle,
  clickThroughToggleTitle,
  shortAccel,
  usableEscapeKeys,
  type ClickThroughKeys
} from '../clickThroughCopy'

const DEFAULTS: ClickThroughKeys = { hideKey: 'Control+Alt+H', toggleKey: 'Control+Alt+T' }

describe('shortAccel', () => {
  it('Control 縮寫成 Ctrl(與 Dashboard 的顯示規則一致)', () => {
    expect(shortAccel('Control+Alt+H')).toBe('Ctrl+Alt+H')
  })

  it('空字串與 undefined 都回空字串:呼叫端靠它決定要不要提按鍵', () => {
    expect(shortAccel('')).toBe('')
    expect(shortAccel(undefined)).toBe('')
    expect(shortAccel(null)).toBe('')
    expect(shortAccel('   ')).toBe('')
  })
})

describe('usableEscapeKeys(被別的程式佔走的熱鍵不算逃生出口)', () => {
  it('兩顆都註冊成功時原樣回傳', () => {
    expect(usableEscapeKeys(DEFAULTS, [])).toEqual(DEFAULTS)
  })

  it('隱藏熱鍵被佔走時,只剩顯示熱鍵(底欄那句話跟著換一顆)', () => {
    const keys = usableEscapeKeys(DEFAULTS, ['Control+Alt+H'])
    expect(keys.hideKey).toBe('')
    expect(keys.toggleKey).toBe('Control+Alt+T')
    expect(clickThroughBarText(keys)).toContain('Ctrl+Alt+T')
    expect(clickThroughBarText(keys)).not.toContain('Ctrl+Alt+H')
  })

  it('兩顆都被佔走時,三句話都指向主視窗設定頁', () => {
    const keys = usableEscapeKeys(DEFAULTS, ['Control+Alt+H', 'Control+Alt+T'])
    expect(clickThroughBarText(keys)).toContain('主視窗設定頁')
    expect(clickThroughSwitchHint(keys)).toContain('沒有可用的逃生熱鍵')
    expect(clickThroughTitle(keys)).toContain('設定頁')
  })

  it('無關的熱鍵衝突不影響逃生出口(扣的是那兩顆,不是整份名單)', () => {
    expect(usableEscapeKeys(DEFAULTS, ['Alt+K', 'Alt+Up'])).toEqual(DEFAULTS)
  })
})

describe('clickThroughBarText(展開浮層底欄,穿透期間一直顯示)', () => {
  it('說出「收起浮層」那顆熱鍵 —— 它是一步到位的出口', () => {
    const text = clickThroughBarText(DEFAULTS)
    expect(text).toContain('Ctrl+Alt+H')
    // 按鍵放在前面:底欄會從尾巴截斷,砍掉的不能是那顆按鍵
    expect(text.indexOf('Ctrl+Alt+H')).toBeLessThan(text.length / 2)
  })

  it('收起熱鍵被清空時退用顯示熱鍵,而不是說出半句話', () => {
    const text = clickThroughBarText({ hideKey: '', toggleKey: 'Control+Alt+T' })
    expect(text).toContain('Ctrl+Alt+T')
    expect(text).not.toContain('undefined')
    expect(text).not.toContain('按  取回')
  })

  it('兩顆都沒有時指路到設定頁(那是唯一還到得了的地方)', () => {
    const text = clickThroughBarText({})
    expect(text).toContain('主視窗設定頁')
    expect(text).not.toContain('按 ')
  })
})

describe('clickThroughTitle(狀態點的 hover 說明)', () => {
  it('兩顆熱鍵都在、且不同時,兩條路都寫出來', () => {
    const title = clickThroughTitle(DEFAULTS)
    expect(title).toContain('Ctrl+Alt+H')
    expect(title).toContain('Ctrl+Alt+T')
    expect(title).toContain('兩次')
  })

  it('只有一顆時不重複講同一顆(第二句會被讀成另一個方法)', () => {
    const onlyToggle = clickThroughTitle({ hideKey: '', toggleKey: 'Control+Alt+T' })
    expect(onlyToggle.match(/Ctrl\+Alt\+T/g)).toHaveLength(1)
    expect(onlyToggle).not.toContain('兩次')
  })

  it('兩顆都沒有時不提按鍵,只說主視窗那兩條路', () => {
    const title = clickThroughTitle({})
    expect(title).toContain('設定頁')
    expect(title).toContain('提詞')
    expect(title).not.toMatch(/按\s*取回/)
  })
})

describe('clickThroughToggleTitle(浮層工具列那顆鈕,開啟前唯一讀得到的一句)', () => {
  it('未開啟時說出按下之後怎麼回來(而不是只描述這個功能)', () => {
    const title = clickThroughToggleTitle(DEFAULTS, false)
    expect(title).toContain('Ctrl+Alt+H')
    expect(title).toContain('取回滑鼠')
  })

  it('已開啟時也說一次(那一秒還讀得到,之後 hover 就永遠不會再出現)', () => {
    const title = clickThroughToggleTitle(DEFAULTS, true)
    expect(title).toContain('Ctrl+Alt+H')
  })

  it('沒有可用熱鍵時不提按鍵,只說主視窗那條路', () => {
    const off = clickThroughToggleTitle({}, false)
    expect(off).toContain('沒有可用的熱鍵')
    expect(clickThroughToggleTitle({}, true)).toContain('提詞')
    expect(off).not.toContain('undefined')
  })
})

describe('clickThroughSwitchHint(設定頁開關的說明,開啟當下唯一讀得到的一句)', () => {
  it('描述穿透是什麼,並說出怎麼回來', () => {
    const hint = clickThroughSwitchHint(DEFAULTS)
    expect(hint).toContain('穿過浮層')
    expect(hint).toContain('Ctrl+Alt+H')
  })

  it('沒有熱鍵時警告:開了就只剩主視窗那兩條路(其餘出口都需要按鍵)', () => {
    const hint = clickThroughSwitchHint({})
    expect(hint).toContain('沒有可用的逃生熱鍵')
    // 說出**下一步**:兩條還到得了的路,而不是只說「沒有熱鍵」
    expect(hint).toContain('提詞')
    expect(hint).toContain('這一頁的開關')
    expect(hint).not.toContain('undefined')
  })
})

describe('進階設定的指路（第十二輪 P3-10）', () => {
  it('沒有可用熱鍵時，底欄與提示都說要到「進階設定」（滑鼠穿透、精簡列大小都收在那裡）', () => {
    expect(clickThroughBarText({ hideKey: '', toggleKey: '' })).toContain('進階設定')
    expect(clickThroughTitle({ hideKey: '', toggleKey: '' })).toContain('進階設定')
  })
})
