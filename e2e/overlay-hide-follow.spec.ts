/**
 * overlay-hide-follow.spec.ts — 浮層被隱藏時,語音跟讀必須自己收手。
 *
 * 為什麼這是一條隱私回歸:
 *   浮層隱藏只是「視窗不顯示」,裡面的 renderer 照常執行。語音跟讀一旦啟動,
 *   AudioSegmenter + Whisper worker 會繼續開著麥克風、繼續把使用者的每一句話
 *   轉成文字,而畫面上沒有任何指示。使用者按熱鍵「關掉提詞機」時要的是它閉嘴,
 *   不是讓它變成背景錄音機。
 *
 * 兩件事一起驗:
 *   1. main 的可見性廣播同時送到浮層視窗(原本只送主視窗,浮層是唯一不知道
 *      自己被藏起來的一方 —— 沒有這一半,後面那半不可能發生)。
 *   2. 隱藏時跟讀真的被停掉,而且重新顯示時會說明「已自動停止」(使用者回來
 *      看到跟讀自己停了,不能讓他以為是壞掉)。
 *
 * 執行需先 `npm run build`;AI_TP_E2E 由 playwright.config 注入(userData 隔離)。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

async function launch(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
  let main: Page | undefined
  let overlay: Page | undefined
  for (let i = 0; i < 60; i++) {
    const all = app.windows()
    main = all.find((w) => !w.url().includes('overlay'))
    overlay = all.find((w) => w.url().includes('overlay'))
    if (main && overlay) break
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!main || !overlay) throw new Error('windows not ready')
  await main.waitForLoadState('domcontentloaded')
  await overlay.waitForLoadState('domcontentloaded')
  return { app, main, overlay }
}

const bodyText = (p: Page): Promise<string> => p.evaluate(() => document.body.innerText)

const TITLE = '跟讀回歸測試'
const CONTENT = '各位好,今天要跟大家介紹三個重點。這是用來測試語音跟讀的講稿內容。'

test('浮層隱藏時自動停止語音跟讀，並在重新顯示時說明', async () => {
  test.setTimeout(120_000)
  const { app, main, overlay } = await launch()
  try {
    // 換一份講稿 → 展開形態的自動播放與跟讀按鈕才會出現
    await main.evaluate(
      ([title, content]) => window.api.overlayShow({ title, content }),
      [TITLE, CONTENT] as const
    )
    // 預設形態可能是上次留下的藥丸/貼鏡(設定會跨啟動保留)→ 先明確展開。
    // 原本死等 1_500ms 後用 count()===0 判斷形態(count() 不等待,內容未渲染會誤判):
    // 改成輪詢等「跟讀鈕(已展開)或展開鈕(藥丸形態)」其一出現再判斷(5s)。
    await expect
      .poll(
        async () =>
          (await overlay.locator('[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]').count()) +
          (await overlay.locator('[title="展開完整面板"]').count()),
        { timeout: 5_000 }
      )
      .toBeGreaterThan(0)
    if ((await overlay.locator('[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]').count()) === 0) {
      await overlay.locator('[title="展開完整面板"]').click()
      // 原本死等 1_400ms 不驗收 → 改輪詢等視窗回到展開面板尺寸 720x260(5s)
      await expect
        .poll(() => overlay.evaluate(() => `${window.innerWidth}x${window.innerHeight}`), { timeout: 5_000 })
        .toBe('720x260')
    }

    // 在浮層裡記錄 main 廣播過來的可見性事件
    await overlay.evaluate(() => {
      const w = window as unknown as { __vis: boolean[] }
      w.__vis = []
      window.api.onOverlayVisibility((v) => w.__vis.push(v))
    })

    /**
     * 前置條件必須**明確建立**,不能假設:
     * 先把游標放到跟讀鈕上(真實使用者的動作),再確認說明列真的在場。
     * 這一條是下面那條回歸的對照組 —— 說明列不在場時「跟讀條看得見」是顯然的,
     * 量不到任何缺陷(試過:不 hover 直接斷言,舊規則也會過,因為說明列只維持
     * 幾秒就自己消失,而跟讀條在那之後才出來)。
     */
    const followBtn = overlay.locator('[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]')
    await followBtn.hover()
    await expect(overlay.locator('[data-toolbar-legend="1"]')).toBeVisible({ timeout: 5_000 })

    await followBtn.click()

    /**
     * 底欄必須是**跟讀狀態條**,不是工具列說明列。
     *
     * 這一條是這一輪的核心回歸。`.click()` 把游標留在按鈕上 —— 真實使用者也一樣
     * (點完不會把滑鼠移開)。舊規則「說明列一律優先」下,底欄在**點完的頭幾秒**
     * 是說明列的(實測:120ms 後出現,約 5 秒後才因為工具列重繪而自己消失),
     * 而跟讀狀態條要等它消失才出得來。那幾秒正好是使用者在判斷「有沒有反應」的
     * 幾秒 —— 而再按一次走的是 toggleFollow 的**停止**分支(loading 時),
     * 跟讀就這樣被他自己的第二次點擊關掉。
     *
     * 前兩輪的 skip 訊息(「此環境無法載入模型」、「狀態列一個字都沒出現」)都是
     * 被這個畫面誤導的假歸因 —— 模型一直載得起來,狀態列一直在畫,只是底欄
     * 被說明列佔走了。
     *
     * 註:游標停在鈕上這件事**不能**改成「先移開滑鼠再斷言」——那會把要驗的
     * 情境刪掉,缺陷也就跟著回來。所以斷言的時間窗只給 2 秒:等「說明列自己
     * 消失」的版本太寬,連缺陷都會過(試過:20 秒的窗在舊規則下是綠的)。
     */
    const followBar = overlay.locator('[data-follow-bar="1"]')
    // 必須**立刻**換手(不是「等說明列自己消失」——那要等好幾秒,而使用者
    // 正好在那幾秒裡判斷「有沒有反應」)
    await expect(followBar).toBeVisible({ timeout: 2_000 })
    await expect(overlay.locator('[data-toolbar-legend="1"]')).toHaveCount(0)

    /**
     * 模型載入是非同步的(實測約 11 秒),而隱藏時能不能自動停止跟讀取決於
     * 「當下是不是在 loading/listening」—— 所以這一段要等它真的起來。
     * 等不到就只驗前半段(底欄的歸屬),並如實說明原因。
     */
    let started = false
    for (let i = 0; i < 160; i++) {
      const t = await bodyText(overlay)
      if (/載入模型|聆聽中/.test(t)) {
        started = true
        break
      }
      await overlay.waitForTimeout(125)
    }

    // 這一段與模型是否可下載無關:浮層必須收到「我被藏起來了」
    const beforeHide = await overlay.evaluate(() => (window as unknown as { __vis: boolean[] }).__vis)
    expect(beforeHide).not.toContain(false)

    // 走真正的使用者路徑:按浮層工具列的「關閉」。
    // 注意選擇器必須是「關閉(」——工具列上還有兩顆開關的 title 是
    // 「關閉「該你說話了」提示」與「關閉即時教練…」,用 ^=「關閉」會先命中它們
    // (實際踩過:點了等於只把提示開關關掉,視窗根本沒藏,而斷言看起來只是「沒收到事件」)。
    await overlay.locator('[title^="關閉（"]').first().click()
    await overlay.waitForTimeout(800)

    const afterHide = await overlay.evaluate(() => (window as unknown as { __vis: boolean[] }).__vis)
    expect(afterHide).toContain(false)

    if (!started) {
      // 前半段(底欄歸屬)已經驗過了,這裡誠實說明後半段缺的是什麼:沒有真的
      // 起來的跟讀,就沒有東西可以「自動停止」。
      test.skip(true, '模型/麥克風在此環境沒能進入 loading/聆聽中 → 沒有可停止的跟讀(前半段已驗)')
    }

    // 隱藏期間狀態列不得再顯示載入中/聆聽中
    const hiddenText = await bodyText(overlay)
    expect(hiddenText).not.toContain('載入模型')
    expect(hiddenText).not.toContain('聆聽中')

    // 重新顯示:使用者必須被告知跟讀已停,而不是默默發現它不見了。
    // 必須一起帶上 content —— 沒有稿的浮層只會渲染「尚未載入講稿」,
    // 而提示條長在正文區塊裡,就永遠看不到。
    //
    // 這一條是底欄歸屬的**第二個**死角,也是比較嚴重的那一個:
    // 「隱藏浮層」本身就是按工具列上的關閉鈕,所以重新顯示時游標還在工具列上
    // ——說明列必然在場。而這則告知只活 6 秒、沒有任何方法再叫一次
    // (一次隱藏只發生一次),所以舊規則下它對用滑鼠的人來說**永遠看不到**:
    // 隱私修正的另一半(「不是壞掉,是我幫你關了」)形同不存在。
    // 與上一條不同,這一個不會自己好:說明列在這裡是穩定的(游標沒動),
    // 實測 8 秒都沒有換手。
    await main.evaluate(
      ([title, content]) => window.api.overlayShow({ title, content }),
      [TITLE, CONTENT] as const
    )
    await overlay.waitForTimeout(1_200)
    const notice = overlay.locator('text=已自動停止語音跟讀').first()
    await expect(notice).toBeVisible({ timeout: 5_000 })

    /**
     * 再把游標放回工具列 —— 這也正是使用者把浮層叫回來的方式(那裡有那顆鈕)。
     * 說明列會想拿回底欄,而這則告知必須留住:它只活 6 秒、而且沒有任何方法
     * 再叫一次(一次隱藏只發生一次),所以被換掉等於永遠沒說過。
     *
     * 這一步不能省:不 hover 就斷言時,這一條在「說明列優先」的實作下也會過
     * (焦點/游標剛好不在工具列上時說明列根本不在場)。實測過的假綠。
     */
    // 用 focus 而不是 hover:說明列同時吃 mouseover 與 focus(事件委派在
    // [data-toolbar-shell] 上),而 focus 與指標幾何無關 —— hover 在這裡
    // 測不起來(滑鼠可能已經在那一點上,不會再送一次 pointerover)。
    // 這也是稽核量測說明列時用的同一條路徑(鍵盤使用者本來就靠它)。
    await overlay.locator('[title="語音跟讀：唸到哪、捲到哪（需麥克風）"]').focus()
    await overlay.waitForTimeout(600) // 說明列有 120ms 的顯示延遲
    await expect(notice).toBeVisible()
    await expect(overlay.locator('[data-toolbar-legend="1"]')).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})
