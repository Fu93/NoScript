/**
 * blindspot.spec.ts — 校準 / 貼鏡 完整旅程回歸測試
 * (上輪 user-journey 未覆蓋的兩條盲區路徑)
 *
 * 前提:npm run build;AI_TP_E2E=1 由 playwright.config 注入(userData 隔離)。
 * 校準以「手動距離 + mock STT server」走完(真 face-landmarker 為本地 wasm+model,
 * fake camera 無臉 → 自動走手動路徑);貼鏡以工具列實際進出驗還原。
 */
import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { revealMore } from './helpers/overlayMenu'
import { LENS_SIZE } from '../src/shared/overlayShapes'
import type { Server } from 'node:http'
import http from 'node:http'

let mockStt: Server | null = null
let sttPort = 0

/** 迷你 mock:STT 回固定逐字稿(校準用) */
function startMocks(): void {
  mockStt = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ text: '我們的產品願景是幫助每個人在重要場合自信表達並且建立長期的溝通信心與表達能力' }))
  })
  mockStt.listen(0, '127.0.0.1', () => {
    sttPort = (mockStt!.address() as { port: number }).port
  })
}

async function launchApp(): Promise<{ app: ElectronApplication; main: Page; overlay: Page }> {
  const app = await electron.launch({
    args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    timeout: 60_000
  })
  await app.waitForEvent('window', { timeout: 30_000 })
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

/**
 * 側欄切頁。
 *
 * 原本是 `page.evaluate` + `btn?.click()`:按鈕還沒渲染時那是**靜默 no-op**,
 * 呼叫端不會知道任何事 —— 症狀會在三十秒後以「下一個步驟的元素出不來」的形式
 * 出現,指向完全錯誤的地方。這支 spec 長期間歇性紅燈(全量跑紅、單跑必綠)就是
 * 這個:全量跑時 Electron 啟動與 React 首次繪製比較慢,側欄還沒畫完就出發。
 *
 * 用真的 locator 會自動等元素出現、可點、沒有遮罩,失敗時直接指著「按不到這顆
 * 按鈕」—— 而不是三十秒後在別處爆炸。`aside` 限定側欄,避開頁面內容裡同名的
 * 按鈕(例如空狀態的「建立第一份講稿」)。
 */
async function navTo(main: Page, label: string): Promise<void> {
  await main.locator('aside button', { hasText: label }).first().click()
  await main.waitForTimeout(400)
}

test('校準 + 貼鏡 盲區巡檢', async () => {
  // 180 → 240 秒:多段語速取樣每一段都要真的錄 6 秒(stopReading 擋掉 <5 秒的),
  // 再加上設定頁那一段導航。留足夠的餘裕比在 CI 上偶爾紅燈便宜。
  test.setTimeout(240_000)
  startMocks()
  const { app, main, overlay } = await launchApp()
  try {
    // ── A. 校準:手動距離 + mock 轉錄 ──
    await navTo(main, '個人化校準')
    await main.locator('input[placeholder="例如 60"]').fill('60')
    await main.locator('button', { hasText: '用手動距離繼續' }).click()
    await main.waitForTimeout(300)
    // Step 2 語速:設雲端引擎指 mock,開始朗讀 6s(fake mic 白噪)後「唸完了」
    await main.evaluate((p) => {
      void window.api.setSettings({
        stt: { engine: 'cloud', cloud: { baseUrl: `http://127.0.0.1:${p}/v1`, apiKey: 'x', model: 'm' } }
      })
    }, sttPort)
    await main.locator('button', { hasText: '開始朗讀' }).click()
    await main.waitForTimeout(6_000)
    await main.locator('button', { hasText: '唸完了' }).click()
    // mock 轉錄 ≥20 字 → 應出現結果而非錯誤
    await expect(main.locator('text=字/分').first()).toBeVisible({ timeout: 10_000 })

    /**
     * 單段取樣時不能假裝穩定。
     *
     * pooled 值是時間加權平均,而一段取樣**沒有散布可言** —— sd 用 0 表示會
     * 被讀成「很穩定」,所以這裡的位置是「無從判斷」。這一條是那個設計決定的
     * 可執行版本:誰把單段寫成「穩定」,這裡就紅。
     */
    await expect(
      main.locator('text=目前只有一段取樣'),
      '只有一段時必須說散布無從判斷,不能說它穩定'
    ).toBeVisible({ timeout: 5_000 })

    // ── B. 多段取樣:再測兩次,散布讀數才說得準 ──
    // 每一段都要 ≥5 秒(stopReading 擋掉更短的),所以這裡每個循環 6 秒。
    for (let i = 0; i < 2; i++) {
      await main.locator('button', { hasText: '再測一次' }).click()
      await main.waitForTimeout(6_000)
      await main.locator('button', { hasText: '唸完了' }).click()
      await expect(main.locator(`text=第 ${i + 2} 段`)).toBeVisible({ timeout: 10_000 })
    }
    // 三段之後:樣本列要攤開三段、合計那一行要帶出散布
    await expect(main.locator('text=合計')).toBeVisible()
    await expect(main.locator('text=各段散布 ±')).toBeVisible({ timeout: 5_000 })
    /**
     * 可靠度那一行必須是**三種實話的其中一句**,而不是永遠不出現。
     *
     * 三段同一份 mock 逐字稿、但每段長度不同 → 各段的字/分差異很大,所以這
     * 裡刻意接受兩個分支(散布在合理範圍內 / 各段差異偏大):這條測試要驗的是
     * 「接了線、而且講得出話」,不是機率上會落哪一邊。
     */
    const spread = main.locator('[data-effect-id="rate-spread"]')
    await expect(spread).toBeVisible({ timeout: 5_000 })
    const spreadText = (await spread.innerText()).trim()
    expect(
      spreadText,
      `三段取樣的可靠度必須說出段數或散布，實際：「${spreadText}」`
    ).toMatch(/(各段散布在合理範圍內|再測 \d+ 段會更穩|各段差異偏大)/)

    await main.locator('button', { hasText: '下一步' }).click()
    await main.waitForTimeout(300)
    // 真的量到語速時,那一格必須寫「由量測到的 N 字/分」——
    // 與跳過量測時的「尚未量測語速」(見 calibration-manual-distance.spec.ts)
    // 是同一段程式的兩條分支;兩邊各驗一次才不會有一邊退化成固定的謊話。
    // 步驟 2 先經過「螢幕尺寸」「凝視錨點」兩張卡(各按下一步),才到摘要
    await main.locator('[data-testid=cal-screen-card] button', { hasText: '下一步' }).click()
    await main.locator('[data-testid=cal-gaze-card] button', { hasText: '下一步' }).click()
    await expect(main.locator('text=由量測到的')).toBeVisible({ timeout: 5_000 })
    await main.locator('button', { hasText: '套用個人化設定' }).click()
    // onDone → 導回設定頁;profile 應已寫入
    const profile = await main.evaluate(async () => (await window.api.getSettings()).personal.profile)
    expect(profile).toBeTruthy()
    expect((profile as { viewingDistanceCm: number }).viewingDistanceCm).toBe(60)
    expect((profile as { charsPerMin: number }).charsPerMin).toBeGreaterThan(0)

    /**
     * ── B2. 設定頁的滾動速度:實證可讀帶要畫出來、越帶要說話 ──
     *
     * 這一條守的是一個**沉默的謊**:滑桿可以一路拉到 480 字/分(那是
     * isPlausibleRate 的合理帶上界),而移動文字的文獻上限約 205–225、中文 RSVP
     * 到 350 仍良好、430 最差 —— 先前 350 以上那一大段無論設定頁或浮層都不發
     * 一語。沒接線的話純函式測試會全綠,而使用者看不到任何東西。
     */
    await navTo(main, '設定')
    await expect(main.locator('input[aria-label="滾動速度"]')).toBeVisible({ timeout: 10_000 })
    await expect(
      main.locator('text=實證可讀帶 ≤ 350'),
      '可讀帶必須畫在軌道上(它是在帶內做提示,不是夾限)'
    ).toBeVisible()

    // 先回到帶內再開始斷言:上面那一段校準剛把**量到的**語速寫進來,而 mock
    // 逐字稿的速率比 350 快 —— 不先歸零就無法分辨「警告會動」與「警告一直掛著」。
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 240 } })
    })
    await expect(
      main.locator('text=已超出實證可讀範圍'),
      '240 字/分在帶內,不該有越帶警告'
    ).toHaveCount(0, { timeout: 5_000 })

    // 剛過帶(360):說「超出實證可讀範圍」
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 360 } })
    })
    await expect(
      main.locator('text=已超出實證可讀範圍'),
      '360 剛過 350 一步:警告就必須出現(邊界不是「大於一大截才觸發」)'
    ).toBeVisible({ timeout: 5_000 })

    //
    // 再往上一段(470):那句話要**換成**另一句,而不是繼續說同一句——
    // 「沒有證據」與「有反證」對使用者的建議不一樣(430 是文獻中最差的一格)。
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 470 } })
    })
    await expect(
      main.locator('text=超過文獻中最差的一格'),
      '470 字/分 已越過 430:提示必須升級成「最差的一格」而不是停在「超出範圍」'
    ).toBeVisible({ timeout: 5_000 })
    await expect(main.locator('text=已超出實證可讀範圍')).toHaveCount(0)

    // 負向對照:回到帶內必須消失(而不是一句永遠掛在下面的裝飾文字)
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 240 } })
    })
    await expect(main.locator('text=超過文獻中最差的一格')).toHaveCount(0, { timeout: 5_000 })

    /**
     * ── B3. 語速滑桿:讀數與拇指必須是同一個數字 ──
     *
     * 這一條守的是**一支同時說兩個數字的滑桿**(修正前在真實 App 上量到):
     * 校準量到的 470 直接寫進 overlay.paceCpm,而滑桿是 min=60 / step=20 ——
     * Chromium 把非格點的 DOM value 吸附成 480,上方讀數卻仍是 470。
     * 更糟的是鍵盤:按「←」(變慢)時 change 從 480 出發 → 460,
     * **讀數卻從 470 跳到 480**(看起來像變快),按「→」則完全沒反應。
     */
    /*
     * 字體大小是**同一個 bug 的另一個入口**:校準在 60cm 推導出 35px
     * (0.58 px/cm × 60),而那支滑桿原本是 min=16 / step=2 —— 35 不在格點上。
     * 這裡不寫死 35,而是量「讀數的數字」與「拇指的值」相不相等。
     */
    const fontSlider = main.locator('input[aria-label="字體大小"]')
    const fontReadout = await fontSlider.evaluate(
      (el) => (el.parentElement?.firstElementChild?.textContent ?? '').match(/\d+/)?.[0] ?? ''
    )
    expect(
      await fontSlider.evaluate((el) => (el as HTMLInputElement).valueAsNumber),
      `字體大小的拇指必須等於讀數(讀數寫 ${fontReadout}px)`
    ).toBe(Number(fontReadout))

    const paceSlider = main.locator('input[aria-label="滾動速度"]')
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 470 } })
    })
    // 470 不是格點(60 + 20k):寫入口必須吸附成 480,而不是把它原樣存起來
    expect(
      await main.evaluate(async () => (await window.api.getSettings()).overlay.paceCpm),
      '非格點語速必須在寫入時吸附（470 → 480）'
    ).toBe(480)
    await expect(main.locator('text=480 字/分')).toBeVisible({ timeout: 5_000 })
    expect(
      await paceSlider.evaluate((el) => (el as HTMLInputElement).valueAsNumber),
      '滑桿拇指的位置必須等於上方讀數'
    ).toBe(480)

    // 按「←」= 變慢:讀數必須變小。修正前這裡的讀數會從 470 **變大**成 480。
    await paceSlider.focus()
    await main.keyboard.press('ArrowLeft')
    await expect(main.locator('text=460 字/分')).toBeVisible({ timeout: 5_000 })
    await expect(paceSlider).toHaveValue('460')

    // 螢幕閱讀器也要聽得到單位:aria-label 只給「滾動速度」,數字若沒有
    // valuetext 就只會唸「480」—— 是字/分、px 還是倍率分不出來。
    await expect(paceSlider).toHaveAttribute('aria-valuetext', '460 字/分')

    /*
     * 量到的值與旋鈕不同時,軌道上要有一個唯讀標記。
     *
     * 這是「吸附」那個決定的另一半:設定只落在 20 字/分的格線上,所以量到的
     * 470 套用後是 480。如果畫面上什麼都不說,使用者看到的就是一個他從沒量過、
     * 也無從解釋的數字。標記必須是唯讀的(它代表那次量測,不是現在的值)。
     */
    await main.evaluate(async () => {
      const s = await window.api.getSettings()
      const profile = s.personal.profile
      if (!profile) throw new Error('這條測試需要先校準過(前面已經走完)才驗得到標記')
      await window.api.setSettings({
        personal: { profile: { ...profile, charsPerMin: 470, sampleSeconds: 30 } },
        overlay: { paceCpm: 480 }
      })
    })
    await expect(
      main.locator('[data-effect-id="slider-marker"]'),
      '軌道上要有一個「你量到 N」的標記(唯讀,拖動不會移動)'
    ).toHaveCount(1, { timeout: 5_000 })
    await expect(main.locator('text=你量到 470')).toBeVisible()

    // 位置也必須對:標記在軌道上的**比例**要等於量測值在 min–max 的比例。
    // 只看「有沒有那個 div」的話,一個永遠貼在最左邊或最右邊的標記也會過。
    const markerGeom = await main.evaluate(() => {
      const m = document.querySelector('[data-effect-id="slider-marker"]') as HTMLElement | null
      const track = m?.parentElement as HTMLElement | null
      if (!m || !track) return null
      const mr = m.getBoundingClientRect()
      const tr = track.getBoundingClientRect()
      return {
        ratio: (mr.left + mr.width / 2 - tr.left) / tr.width,
        withinTrack: mr.top >= tr.top - 0.5 && mr.bottom <= tr.bottom + 0.5
      }
    })
    expect(markerGeom, '標記必須渲染在軌道容器裡').not.toBeNull()
    expect(
      markerGeom!.ratio,
      `標記的位置應該是 (470-60)/(480-60) ≈ 0.976,實際 ${markerGeom!.ratio.toFixed(3)}`
    ).toBeCloseTo(410 / 420, 2)
    expect(markerGeom!.withinTrack, '標記的垂直位置必須落在 4px 軌道內').toBe(true)

    /*
     * 標記不只要落在**自己那條說明軌道**上的正確比例,還要落在**滑桿本身**的對應位置。
     *
     * 修正前(真實視窗量到):說明列是 flex row,軌道被旁邊的說明文字擠成 504px,而
     * 滑桿是 654px —— 標記在軌道的 97.6%,換到滑桿座標卻是 75%(與拇指差 154px),
     * 視覺上像「量到 376」。只驗容器內比例抓不到這件事:錯的是容器寬度。
     */
    const alignment = await main.evaluate(() => {
      const m = document.querySelector('[data-effect-id="slider-marker"]') as HTMLElement | null
      const input = document.querySelector('input[aria-label="滾動速度"]') as HTMLInputElement | null
      if (!m || !input) return null
      const mr = m.getBoundingClientRect()
      const ir = input.getBoundingClientRect()
      const pct = (input.valueAsNumber - 60) / (480 - 60)
      // global.css:拇指 18px,中心從 9px 走到 width − 9px
      const thumbX = ir.left + 9 + (ir.width - 18) * pct
      return {
        trackWidth: m.parentElement!.getBoundingClientRect().width,
        inputWidth: ir.width,
        delta: Math.abs(mr.left + mr.width / 2 - thumbX)
      }
    })
    expect(alignment, '標記與滑桿都必須量得到').not.toBeNull()
    expect(
      Math.abs(alignment!.trackWidth - alignment!.inputWidth),
      `帶/標記的軌道寬 ${alignment!.trackWidth.toFixed(1)} 必須等於滑桿寬 ${alignment!.inputWidth.toFixed(1)}`
    ).toBeLessThan(1.5)
    expect(
      alignment!.delta,
      `標記與拇指中心差了 ${alignment!.delta.toFixed(1)}px(值 480)—— 刻度必須指在滑桿上那個值的位置`
    ).toBeLessThanOrEqual(10)

    // 收尾:回到預設,後面的貼鏡段落不要繼承一個 460 字/分的稿子
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 240 } })
    })

    // ── C. 貼鏡:進出與還原 ──
    await navTo(main, '提詞講稿')
    // 按鈕還沒渲染時不要靜默跳過:讓它在這裡就紅,而不是三十秒後以
    // 「textarea 填不進去」的形式指向錯誤的地方。
    await main.locator('button', { hasText: '新講稿' }).first().click()
    const editor = main.locator('textarea')
    await expect(editor).toBeVisible({ timeout: 10_000 })
    await editor.fill(
      Array.from({ length: 8 }, (_, i) => `第${i + 1}點,產品願景幫助每個人在重要場合自信表達並建立長期信心。`).join('\n')
    )
    await main.locator('button', { hasText: '開始提詞' }).first().click()
    await expect(overlay.locator('[title^="暫停"]')).toHaveCount(1, { timeout: 5_000 })

    /**
     * 浮層的語速讀數:那句話必須在浮層上(不只是設定頁)。
     *
     * 理由:使用者很可能是在**台上**才發現跟不上 —— 那時他看的是浮層,不是設定
     * 頁。所以讀數在越帶時要自己轉 warn 並帶上同一句話。這裡量的是真實渲染的
     * computed color(不是斷言 class 字串),而且先用帶內的值取得基準色:只斷言
     * 「變了」而不斷言變成什麼,下一個人把 warn 換成任何顏色都不會紅。
     */
    const paceReadout = overlay.locator('span[title*="移動文字可讀性"], span[title*="文獻中最差的一格"]')
    await expect(paceReadout, '浮層的語速讀數必須帶上可讀性的說明').toHaveCount(1, {
      timeout: 5_000
    })
    const inBand = await paceReadout.evaluate((el) => getComputedStyle(el).color)
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 470 } })
    })
    await expect
      .poll(
        async () => paceReadout.getAttribute('title'),
        { timeout: 5_000, message: '浮層讀數的說明必須跟著語速升級成「最差的一格」' }
      )
      .toContain('最差的一格')
    const outOfBand = await paceReadout.evaluate((el) => getComputedStyle(el).color)
    expect(outOfBand, `浮層讀數越帶必須變色(帶內 ${inBand} → 越帶 ${outOfBand})`).not.toBe(inBand)
    // 還原成帶內值,後面的貼鏡段不受影響
    await main.evaluate(async () => {
      await window.api.setSettings({ overlay: { paceCpm: 240 } })
    })

    await revealMore(overlay)
    await overlay.locator('[title^="貼鏡模式"]').click()
    // 原本死等 1_200ms 後同步讀視窗尺寸 → 改輪詢等視窗變成貼鏡設計尺寸(5s)
    await expect
      .poll(() => overlay.evaluate(() => `${window.innerWidth}x${window.innerHeight}`), { timeout: 5_000 })
      .toBe(`${LENS_SIZE.w}x${LENS_SIZE.h}`)
    // 進貼鏡:設計尺寸(640×170)、lens 工具列存在
    await expect(overlay.locator('[title="退出貼鏡模式"]')).toHaveCount(1)
    await overlay.locator('[title="退出貼鏡模式"]').click()
    // 原本死等 1_200ms 後同步讀視窗尺寸 → 改輪詢等視窗離開貼鏡設計尺寸(5s)
    await expect
      .poll(() => overlay.evaluate(() => `${window.innerWidth}x${window.innerHeight}`), { timeout: 5_000 })
      .not.toBe(`${LENS_SIZE.w}x${LENS_SIZE.h}`)
  } finally {
    mockStt?.close()
    await app.close()
  }
})
