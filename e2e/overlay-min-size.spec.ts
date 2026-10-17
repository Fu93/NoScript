/**
 * overlay-min-size.spec.ts — 展開態工具列的三個密度級,分別驗它們**各自宣告的承諾**。
 *
 * ── 為什麼需要這條(它是被同一個缺陷漏掉兩次的地方)──
 *   展開形態的最小尺寸是 280×40,而使用者拖右下角就到得了(證據見
 *   shared/overlayShapes.ts 的 EXPANDED_MIN:四邊/四角的 WM_NCHITTEST 都是可調整
 *   大小的邊框,`isResizable()` 也是 true)。但整條工具列的內容需要約 876px:
 *   在 280 寬的視窗裡,捲動壳的 `clientWidth` 是 **0** —— 「240字/分」的讀數
 *   (台上唯一要看的數字)完全落在 `overflow-x: hidden` 之外。
 *
 *   那個缺陷活了兩輪:`audit:deep` 只量字級(不量「在不在視窗內」),而
 *   **e2e/ 底下 0 個檔案出現過 '280'** —— 阻塞套件從來沒把浮層放到最小尺寸上。
 *
 * ── 為什麼是「每一級各自的承諾」而不是只驗最小尺寸 ──
 *   這一版把工具列分成三級(`toolbarTierOf`)。只在 280 驗,就等於說:
 *   compact(400–719)少一顆它該有的控制項、或 full(≥720)的控制項整批不見,
 *   套件照樣綠 —— 而那正是這個缺陷原本的形狀(「沒被量到」與「通過」長得一樣)。
 *
 *   每一級的承諾就在它自己的資料列裡(TIERS):
 *     bar     (<400)  讀數 + 跟讀 + 播放/暫停 + 速度 ± + 收合 + 關閉;沒有已播時間;
 *                     沒有模式切換/字級/鏡像/貼鏡/主視窗…
 *     compact (400–719) bar 的全部 + 已播/剩餘時間;其餘同上
 *     full    (≥720)  全部控制項都在(含模式切換、字級、鏡像、貼鏡、擷取、穿透、
 *                     置中、主視窗);內容比視窗寬是**現狀**,超出部分靠水平捲動
 *
 *   ⚠️ 刻意**不**斷言「低階級也有一顆它被設計移除的按鈕」—— 上一輪已經在
 *   `audit:deep` 與 `audit:effects` 各踩過一次那種假失敗(形態切換鈕在 bar 級
 *   不在畫面上,而稽核在那個尺寸上找它)。這裡反過來把「不在」也斷言下來:
 *   級別邊界被搬動時,這一條會紅,而不是靜靜地通過。
 *
 * ── 量什麼(以及為什麼不滿足於 DOM 查詢)──
 *   1. 讀數盒在可見區內,而且**它是那個點的命中目標**(elementFromPoint):
 *      DOM 裡查得到、但落在視窗外或被蓋住的元素,正是舊版騙過所有稽核的形狀。
 *   2. 這一級宣告要有的每一顆按鈕:存在 + 在可見區內 + 命中測試通過,而且
 *      **真的按下去有效果**(速度 ± 改讀數與設定、播放/暫停翻 title、收合改視窗
 *      尺寸、關閉讓浮層隱藏、模式鈕改設定)。「元素存在」不是承諾,「按得下去」
 *      才是。
 *   3. 讀數的數字與**單位**一起在(「240」沒有單位只是一個數字),而且超過
 *      可讀帶時顏色等於主題的 warn-300(顏色從 CSS 變數讀,不寫死 rgb)。
 *
 * ── 為什麼用主程序的 setSize 而不是 overlaySetSize IPC ──
 *   那才是使用者拖邊角的等價物:視窗尺寸由 OS 改變 → renderer 收到 resize →
 *   版面重新分級。走 IPC 的話連 resize 這一段都繞過了,而「分級認不認得新尺寸」
 *   正是這一版最容易壞的地方。尺寸會被 renderer 的既有同步路徑寫回設定
 *   (與真實拖曳一致),所以測試會一併等它落盤。
 *
 * 執行需先 `npm run build`。
 */
import { test, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'

/** 連續捲動要一頁放不下的內容;讀數只在 scroll 模式出現(它是「字/分」)。 */
const CONTENT = Array.from(
  { length: 40 },
  (_, i) => `第 ${i + 1} 段:這一段用來確認捲動容器有實際高度,長到足以超出可視區。`
).join('\n')

/** 每一級都留著的控制項(title 前綴):提詞操作 + 出口。 */
const EVERY_TIER = ['語音跟讀', '速度 -', '速度 +', '收合成藥丸', '關閉'] as const
/**
 * full 級獨有、bar/compact 刻意移除的按鈕(title 前綴)。
 *
 * 這份清單就是「低階級少了什麼」的定義 —— 使用者在小尺寸上要改模式或字級,
 * 得先把浮層拉大(或按設定頁)。它是有意的取捨,不是缺陷。
 */
const FULL_ONLY = [
  '模式:',
  '回到開頭',
  '字體縮小',
  '字體放大',
  '鏡像',
  '浮層置中',
  // 鈕上的 title 是「開啟主視窗(…)」—— 前綴要用真的那一個,不是列舉端的名字
  '開啟主視窗',
  '貼鏡模式',
  '螢幕擷取隱形',
  '滑鼠穿透'
] as const

interface TierCase {
  tier: 'bar' | 'compact' | 'full'
  w: number
  h: number
  /** 這一級宣告**要有**的按鈕(title 前綴;存在即可);「播放/暫停」兩態另行處理 */
  must: readonly string[]
  /**
   * `must` 之中**必須同時在可見區內而且點得到**的那些(title 前綴)。
   *
   * 為什麼要分開:full 級的內容(604px)比壳(429px)寬是**現狀** —— 尾端那幾顆
   * 要在捲動之後才進得了命中區。把它們算進「當下就要點得到」等於用一條不成立
   * 的承諾去斷言,那不是抓到缺陷,是把設計當成 bug(上一輪已經踩過兩次同型錯誤)。
   * bar/compact 沒有這個例外:那兩級不存在「看得到但點不到」的按鈕。
   */
  hittable: readonly string[]
  /** 這一級是否要在最後驗「捲到最尾端之後,尾端那些真的進得了命中區」(full 的承諾) */
  tailReachable?: boolean
  /** 這一級宣告**沒有**的按鈕 —— 設計刻意移除,不是缺陷 */
  absent: readonly string[]
  /** 已播/剩餘時間那一格:bar 刻意沒有它(它是最長的一段文字,先讓位) */
  transport: boolean
  /** 這一級看得到、點得到的那些 —— 只對這些驗「按下去有效果」 */
  clickable: readonly string[]
  /** 水平捲動是否是這一級的現狀(full 是;bar/compact 不是) */
  allowHScroll: boolean
  /**
   * 按鈕是否允許被「自己那一列的捲軸」切掉幾 px(full 是;bar/compact 不是)。
   *
   * 實測(這台機器,200% DPI):full 級的殼自己有水平捲軸,滾軸高度 10px 讓殼的
   * 盒子比 36px 的工具列高 2px;垂直居中之後整條殼(含 28px 的按鈕)高出列頂
   * **1px**,被面板的 `overflow-hidden` 切掉。那是**修正前就存在**的事實(不是這
   * 一輪的分級造成的,這一輪沒動殼的 class),而且邊緣量隨平台/DPI/滾軸樣式而變
   * (這裡量到 10px,別的機器會是別的值)。在 full 級寫死「必須完全在視窗內」會
   * 在別的環境上製造假紅燈,所以那一級改成量**看得見的高度**(≥20px)與水平邊界,
   * 並把真正要防的缺陷(被切到看不到、或被推到水平邊界外)留在會紅的那一側。
   * 讀數與跟讀那一列的其他文字沒有這個問題:它們矮,完全落在可見區內。
   * 這個 1px 沒有被修掉 —— 它屬於殼的滾軸高度處理,不在這一輪的範圍(已記在
   * CHANGELOG 的「仍未被守住的」段)。
   */
  allowButtonOverhang: boolean
}

const TIERS: TierCase[] = [
  {
    tier: 'bar',
    w: 280,
    h: 40,
    must: EVERY_TIER,
    hittable: EVERY_TIER,
    absent: FULL_ONLY,
    transport: false,
    clickable: ['速度 +', '速度 -', '收合成藥丸', '關閉'],
    allowHScroll: false,
    allowButtonOverhang: false
  },
  {
    tier: 'compact',
    w: 560,
    h: 130,
    must: EVERY_TIER,
    hittable: EVERY_TIER,
    absent: FULL_ONLY,
    transport: true,
    clickable: ['速度 +', '速度 -', '收合成藥丸', '關閉'],
    allowHScroll: false,
    allowButtonOverhang: false
  },
  {
    tier: 'full',
    w: 720,
    h: 260,
    must: [...EVERY_TIER, ...FULL_ONLY],
    // 實測在 720×260 的 429px 壳內:模式鈕(最左)、跟讀、速度 ±、回到開頭。
    // 其餘的(收合 / 貼鏡 / 擷取 / 穿透 / 關閉…)要用水平捲動才進得了可見區。
    hittable: ['模式:', '語音跟讀', '速度 -', '速度 +', '回到開頭'],
    tailReachable: true,
    absent: [],
    transport: true,
    // 收合/關閉在 720 落在**可見區之外**(工具列內容 604px、壳只有 429px):
    // 那一級允許水平捲動,所以它們不屬於「看得到又點得到」的那一組。
    // 模式鈕在最左側,是 full 級**獨有**的那一類裡最穩的位置。
    clickable: ['速度 +', '速度 -', '模式:逐句短語'],
    allowHScroll: true,
    allowButtonOverhang: true
  }
]

async function waitForOverlay(app: ElectronApplication, main: Page): Promise<Page> {
  for (let i = 0; i < 60; i++) {
    const win = app.windows().find((w) => w !== main)
    if (win) return win
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('浮層視窗沒有出現')
}

/** 主程序看到的浮層尺寸(不是 renderer 自稱的)。 */
const overlaySize = (app: ElectronApplication): Promise<number[]> =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay'))
    if (!w) throw new Error('找不到浮層視窗')
    return w.getSize()
  })

/**
 * 量一次版面:讀數、已播/剩餘時間、工具列按鈕(矩形 / 在不在可見區內 / 是不是
 * 命中目標)、捲動壳的寬度。
 *
 * 命中測試取元素的中心點:`elementFromPoint` 回的不是它(或它的祖先/後代),
 * 就代表那個點上蓋著別的東西 —— 「DOM 裡有」與「使用者點得到」的分界。
 */
const measure = (overlay: Page) =>
  overlay.evaluate(() => {
    const winW = window.innerWidth
    const winH = window.innerHeight
    const readout = document.querySelector('[data-overlay-pace="1"]')
    const shell = document.querySelector('[data-toolbar-shell="1"]')
    const hitAt = (el: Element | null): boolean => {
      if (!el) return false
      const r = el.getBoundingClientRect()
      if (r.width <= 0 || r.height <= 0) return false
      const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!target && (target === el || el.contains(target) || target.contains(el))
    }
    const boxOf = (el: Element | null): { l: number; t: number; r: number; b: number } | null => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }
    }
    const insideWin = (el: Element | null): boolean => {
      if (!el) return false
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.left >= 0 && r.right <= winW + 0.5 && r.top >= 0 && r.bottom <= winH + 0.5
    }
    /** 已播/剩餘時間那一格:它是 span,沒有 data 屬性,用文案認(產品自己的字串)。 */
    const transport =
      Array.from(document.querySelectorAll('[data-overlay-toolbar="1"] span')).find((s) =>
        /已播|這一頁就放得下/.test(s.textContent || '')
      ) ?? null
    return {
      winW,
      winH,
      readout: readout
        ? {
            text: (readout.textContent || '').trim(),
            rect: boxOf(readout),
            color: getComputedStyle(readout).color,
            inside: insideWin(readout),
            hittable: hitAt(readout)
          }
        : null,
      transport: transport
        ? { text: (transport.textContent || '').trim(), rect: boxOf(transport), inside: insideWin(transport), hittable: hitAt(transport) }
        : null,
      shell: shell ? { clientW: shell.clientWidth, scrollW: shell.scrollWidth } : null,
      buttons: Array.from(document.querySelectorAll('[data-overlay-toolbar="1"] button')).map((b) => ({
        title: b.getAttribute('title') || b.textContent || '',
        rect: boxOf(b),
        inside: insideWin(b),
        hittable: hitAt(b)
      }))
    }
  })

async function runTier(t: TierCase): Promise<void> {
  const { app, main } = await launchApp(e2eEnv())
  try {
    const overlay = await waitForOverlay(app, main)

    // 展開形態 + 連續捲動(讀數是字/分的那一種)。顯示是 IPC:等到真的可見。
    await main.evaluate(
      async ([content]) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll' } })
        await window.api.overlayShow({ title: '分級契約', content })
      },
      [CONTENT]
    )
    for (let i = 0; i < 25; i++) {
      const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      if (v === true) break
      await overlay.waitForTimeout(200)
    }
    await overlay.waitForTimeout(900)

    // 使用者拖右下角的等價物:尺寸由 OS 改。先確認真的到得了那個尺寸 ——
    // 到不了就紅在「尺寸」,而不是後面的版面斷言(兩種紅的意義完全不同)。
    await app.evaluate(
      ({ BrowserWindow }, [w0, h0]) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('overlay'))
        if (!w) throw new Error('找不到浮層視窗')
        w.setSize(w0, h0)
      },
      [t.w, t.h]
    )
    await expect
      .poll(() => overlaySize(app), { timeout: 15_000, message: `浮層視窗沒有被縮到 ${t.w}×${t.h}(最小尺寸或夾限被改過?)` })
      .toEqual([t.w, t.h])

    // 尺寸是 OS → renderer 由 resize 事件追上(版面分級讀的是 window.innerWidth)。
    await expect
      .poll(() => overlay.evaluate(() => window.innerWidth), {
        timeout: 15_000,
        message: 'renderer 沒有跟上新的視窗寬度(分級會停在舊尺寸)'
      })
      .toBe(t.w)

    // 真實拖曳的尺寸會被記住(renderer 的尺寸同步把它寫回設定)。
    await expect
      .poll(
        () =>
          main.evaluate(async () => {
            const s = await window.api.getSettings()
            return [s.overlay.width, s.overlay.height]
          }),
        { timeout: 15_000, message: `被拖成 ${t.w}×${t.h} 的尺寸沒有被記住(下次展開會回到別的大小)` }
      )
      .toEqual([t.w, t.h])

    const geo = await measure(overlay)
    expect(geo.winW, 'renderer 寬度與要量的尺寸不一致,後面的版面斷言會量錯東西').toBe(t.w)

    // ── 1. 讀數:這一級一定要有,而且數字與單位一起、在可見區內、點得到 ──
    expect(geo.readout, `${t.tier} 級(${t.w}×${t.h})的讀數不在畫面上 —— 它不該在任何一級被拿掉`).not.toBeNull()
    expect(geo.readout!.text, '讀數必須是「數字+單位」,不是只有數字(240 沒有單位不是一個可讀的值)').toMatch(
      /^\d+字\/分$/
    )
    expect(
      geo.readout!.inside,
      `讀數盒 ${JSON.stringify(geo.readout!.rect)} 不在 ${t.w}×${t.h} 的可見區內(視窗 ${geo.winW}×${geo.winH})`
    ).toBe(true)
    expect(
      geo.readout!.hittable,
      '讀數盒在可見區內,但它不是那個點的命中目標(被別的元素蓋住)—— DOM 裡有不等於使用者看得到'
    ).toBe(true)

    // ── 2. 已播/剩餘時間:bar 刻意沒有它,其餘兩級要有而且在可見區內 ──
    if (t.transport) {
      expect(geo.transport, `${t.tier} 級應該有已播/剩餘時間 —— 它是這一級宣告留下的資訊`).not.toBeNull()
      expect(
        geo.transport!.inside,
        `已播/剩餘時間「${geo.transport!.text}」${JSON.stringify(geo.transport!.rect)} 不在可見區內`
      ).toBe(true)
      expect(geo.transport!.hittable, '已播/剩餘時間被別的元素蓋住').toBe(true)
    } else {
      expect(
        geo.transport,
        `${t.tier} 級不該有已播/剩餘時間(它是最長的一段文字,先讓位)—— 它出現了代表分級沒有生效`
      ).toBeNull()
    }

    // ── 3. 捲動壳:bar/compact 的內容必須自己縮小;full 允許水平捲動(現狀) ──
    expect(geo.shell, '找不到工具列的捲動壳(data-toolbar-shell)').not.toBeNull()
    if (!t.allowHScroll) {
      expect(
        geo.shell!.scrollW,
        `工具列還需要水平捲動(${geo.shell!.scrollW} > ${geo.shell!.clientW})—— ` +
          '這一級的內容必須自己縮小,捲動救不了看不見的讀數'
      ).toBeLessThanOrEqual(geo.shell!.clientW + 1)
      const outside = geo.buttons.filter((b) => !b.inside).map((b) => `${b.title.slice(0, 16)}${JSON.stringify(b.rect)}`)
      expect(outside, '有按鈕被推到視窗之外(看不到就點不到)').toEqual([])
    }

    // ── 4. 這一級宣告要有的每一顆:存在(must)+ 在可見區內且點得到(hittable)──
    for (const want of t.must) {
      const btn = geo.buttons.find((b) => b.title.startsWith(want))
      expect(btn, `${t.tier} 級(${t.w}×${t.h})少了「${want}」—— 那是這一級宣告要留下的控制項`).toBeTruthy()
    }
    for (const want of t.hittable) {
      const btn = geo.buttons.find((b) => b.title.startsWith(want))
      expect(btn, `${t.tier} 級:斷言清單裡的「${want}」不在 DOM 裡`).toBeTruthy()
      const rect = btn!.rect!
      expect(
        rect.l >= 0 && rect.r <= geo.winW + 0.5,
        `「${want}」被推到可見區的水平邊界之外${JSON.stringify(rect)}(視窗寬 ${geo.winW})`
      ).toBe(true)
      if (t.allowButtonOverhang) {
        // 只能被自己那一列的滾軸切掉一點點,不能真的消失在邊界外
        const visibleH = Math.min(rect.b, geo.winH) - Math.max(rect.t, 0)
        expect(
          visibleH,
          `「${want}」只剩 ${visibleH}px 高 —— 邊緣的裁切只能是工具列自己那一條滾軸的量`
        ).toBeGreaterThanOrEqual(20)
        expect(rect.b, `「${want}」整顆在視窗下緣之外${JSON.stringify(rect)}`).toBeLessThanOrEqual(geo.winH + 0.5)
      } else {
        expect(btn!.inside, `「${want}」被推到可見區之外${JSON.stringify(rect)}`).toBe(true)
      }
      expect(btn!.hittable, `「${want}」在可見區內但點不到(被別的元素蓋住或尺寸為 0)`).toBe(true)
    }
    for (const gone of t.absent) {
      const hits = geo.buttons.filter((b) => b.title.startsWith(gone))
      expect(
        hits.length,
        `${t.tier} 級出現了「${gone}」—— 這一級刻意沒有它(級別邊界被搬動了嗎?)` +
          `:${hits.map((h) => h.title).join(' / ')}`
      ).toBe(0)
    }

    // ── 5. 真的按下去有效果(只按「這一級看得到又點得到」的那些) ──
    const paceCpm = (): Promise<number> => main.evaluate(async () => (await window.api.getSettings()).overlay.paceCpm)
    const readoutText = (): Promise<string> =>
      overlay.evaluate(() => (document.querySelector('[data-overlay-pace="1"]')?.textContent || '').trim())

    for (const label of t.clickable) {
      if (label === '速度 +') {
        const before = await paceCpm()
        await overlay.locator(`[data-overlay-toolbar="1"] button[title^="速度 +"]`).click()
        await expect
          .poll(readoutText, { message: `${t.tier} 級:按了「速度 +」但畫面與設定裡的語速沒動`, timeout: 10_000 })
          .toBe(`${before + 20}字/分`)
        expect(await paceCpm(), `${t.tier} 級:按了「速度 +」但設定沒被寫入`).toBe(before + 20)
      } else if (label === '速度 -') {
        const before = await paceCpm()
        await overlay.locator(`[data-overlay-toolbar="1"] button[title^="速度 -"]`).click()
        await expect
          .poll(readoutText, { message: `${t.tier} 級:按了「速度 -」但讀數沒回來`, timeout: 10_000 })
          .toBe(`${before - 20}字/分`)
      } else if (label === '收合成藥丸') {
        await overlay.locator(`[data-overlay-toolbar="1"] button[title^="收合成藥丸"]`).click()
        await expect
          .poll(() => overlaySize(app), {
            timeout: 15_000,
            message: `${t.tier} 級:按了「收合成藥丸」但視窗尺寸沒變 —— 那是使用者脫離小尺寸的出口之一`
          })
          .not.toEqual([t.w, t.h])
        // 回到展開形態(尺寸會被記住,所以回到同一個大小)
        await overlay.locator('[title="展開完整面板"]').click()
        await expect.poll(() => overlaySize(app), { timeout: 15_000, message: '從藥丸展開之後沒有回到展開尺寸' }).toEqual([
          t.w,
          t.h
        ])
      } else if (label === '關閉') {
        await overlay.locator(`[data-overlay-toolbar="1"] button[title^="關閉"]`).first().click()
        let hidden = false
        for (let i = 0; i < 25 && !hidden; i++) {
          hidden = (await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)) === false
          if (!hidden) await overlay.waitForTimeout(200)
        }
        expect(hidden, `${t.tier} 級:按了「關閉」但浮層還在 —— 使用者會被留在一個關不掉的浮層前`).toBe(true)
        // 之後的探針(讀數顏色)還要用畫面,所以把它叫回來
        await main.evaluate(() => window.api.overlayShow({ title: '分級契約', content: '第一句。第二句。' }))
        for (let i = 0; i < 25; i++) {
          const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
          if (v === true) break
          await overlay.waitForTimeout(200)
        }
      } else if (label === '模式:逐句短語') {
        // full 級獨有的一類:模式切換。它只在這一級存在,所以「按得下去」要在這裡驗。
        await overlay.locator(`[data-overlay-toolbar="1"] button[title="模式:逐句短語"]`).click()
        await expect
          .poll(() => main.evaluate(async () => (await window.api.getSettings()).overlay.displayMode), {
            timeout: 10_000,
            message: 'full 級:按了「模式:逐句短語」但顯示模式沒變'
          })
          .toBe('phrase')
        await overlay.locator(`[data-overlay-toolbar="1"] button[title="模式:連續捲動"]`).click()
        await expect
          .poll(() => main.evaluate(async () => (await window.api.getSettings()).overlay.displayMode), { timeout: 10_000 })
          .toBe('scroll')
      } else {
        throw new Error(`沒有對應的效果探針:${label}`)
      }
    }

    // ── 6. 播放/暫停:這一顆的 title 就是它現在會做的事 —— 按下去必須翻面 ──
    const playBtn = overlay.locator('[data-overlay-toolbar="1"] button[title^="播放"]')
    const pauseBtn = overlay.locator('[data-overlay-toolbar="1"] button[title^="暫停"]')
    const wasPlaying = (await pauseBtn.count()) > 0
    expect(
      wasPlaying ? 1 : await playBtn.count(),
      `${t.tier} 級:沒有任何「播放/暫停」按鈕 —— 那是每一級都留著的控制項`
    ).toBe(1)
    if (wasPlaying) {
      await pauseBtn.click()
      await expect
        .poll(() => playBtn.count(), { message: `${t.tier} 級:按了「暫停」但按鈕沒變成「播放」`, timeout: 10_000 })
        .toBe(1)
      await playBtn.click()
      await expect.poll(() => pauseBtn.count(), { timeout: 10_000 }).toBe(1)
    } else {
      await playBtn.click()
      await expect
        .poll(() => pauseBtn.count(), { message: `${t.tier} 級:按了「播放」但按鈕沒變成「暫停」`, timeout: 10_000 })
        .toBe(1)
      await pauseBtn.click()
      await expect.poll(() => playBtn.count(), { timeout: 10_000 }).toBe(1)
    }

    // ── 7. 讀數的告警色 = 主題的 warn-300(不寫死 rgb,讀 CSS 變數) ──
    await main.evaluate(() => window.api.setSettings({ overlay: { paceCpm: 380 } }))
    await expect
      .poll(readoutText, { message: `${t.tier} 級:把語速推到可讀帶之外(380 字/分)之後,讀數沒有顯示那個值`, timeout: 10_000 })
      .toBe('380字/分')
    const colors = await overlay.evaluate(() => {
      const readout = document.querySelector('[data-overlay-pace="1"]')
      const probe = document.createElement('span')
      probe.style.color = 'var(--color-warn-300)'
      document.body.appendChild(probe)
      const warn = getComputedStyle(probe).color
      probe.remove()
      return { readout: readout ? getComputedStyle(readout).color : null, warn }
    })
    expect(colors.readout, `${t.tier} 級:讀數超過可讀帶時必須轉成 warn 色(台上才看得到「你跟不上了」)`).toBe(colors.warn)
    await main.evaluate(() => window.api.setSettings({ overlay: { paceCpm: 240 } }))

    // ── 8. full 的尾巴必須真的搆得到:捲到最尾端之後,先前在可見區外的那幾顆
    //       要進得了命中區(「存在」不等於「搆得到」—— 這正是這一條存在的理由)──
    if (t.tailReachable) {
      const tail = t.must.filter((m) => !t.hittable.includes(m))
      const end = await overlay.evaluate(() => {
        const shell = document.querySelector('[data-toolbar-shell="1"]')
        if (!shell) throw new Error('找不到工具列的捲動壳')
        shell.scrollLeft = shell.scrollWidth
        return { scrollLeft: Math.round(shell.scrollLeft), clientW: shell.clientWidth, scrollW: shell.scrollWidth }
      })
      expect(end.scrollLeft, 'full 級的工具列捲不動 —— 尾端的控制項就真的沒有入口了').toBeGreaterThan(0)
      const scrolled = await measure(overlay)
      const unreachable = tail.filter((m) => {
        const btn = scrolled.buttons.find((b) => b.title.startsWith(m))
        if (!btn || !btn.rect) return true
        // 同一個「看得見的高度」標準(見 allowButtonOverhang 的註解)
        const visibleH = Math.min(btn.rect.b, scrolled.winH) - Math.max(btn.rect.t, 0)
        const horizontal = btn.rect.l >= 0 && btn.rect.r <= scrolled.winW + 0.5
        return !(btn.hittable && horizontal && visibleH >= 20)
      })
      expect(
        unreachable,
        `full 級捲到最尾端之後仍然搆不到:${unreachable.join(' / ')} —— 它們存在,但使用者沒有辦法按到`
      ).toEqual([])
      // 還原捲動位置(不要把後人的畫面留在捲過的狀態)
      await overlay.evaluate(() => {
        const shell = document.querySelector('[data-toolbar-shell="1"]')
        if (shell) shell.scrollLeft = 0
      })
    }
  } finally {
    await app.close().catch(() => undefined)
  }
}

for (const t of TIERS) {
  test(`展開態 ${t.tier} 級(${t.w}×${t.h}):讀數與這一級留下的控制項都在可見區內,而且真的點得到`, async () => {
    test.setTimeout(150_000)
    await runTier(t)
  })
}
