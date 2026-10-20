/**
 * verify-ui-live.mjs — 獨立的 UI/UX 實測(不是既有測試腳本)。
 *
 * ── 為什麼要另開一支,而不是再跑一次 audit:ui / audit:deep / e2e ──
 *
 *   docs/UX_FINDINGS.md 這份文件的起點就是「六支稽核在同一天全部回報 0 problems,
 *   而使用者的問題一個都沒被量到」。它們量的是**幾何/對比/命中區/覆蓋率/狀態是否到達**
 *   —— 逐元素、逐狀態。它們**量不到跨頁面、跨狀態的合起來的東西**:
 *
 *     1. **荒謬的字串**。「-0:00」是一個完全合法的字串,沒有任何規則比對語意。
 *        這一支把所有頁面 + 浮層的可見文字掃一遍,找 NaN / Infinity / undefined /
 *        [object Object] / 負零時間。
 *     2. **整趟走下來有沒有任何 console error / 失敗請求**。稽核逐狀態截圖,
 *        沒有把「六頁走一遍之後的錯誤總數」當成一個觀測量。
 *     3. **最小視窗尺寸下的橫向溢出**。960×640 是這個 App 的下限,而
 *        「有一頁在最小尺寸下多出一條橫向捲軸」不屬於任何單一元素。
 *     4. **狀態的可辨識性**(設定頁目錄的「現在位置」底色)。
 *     5. **旗艦功能的可尋性**:全新 profile 上,30 秒內到得到浮層嗎。
 *
 *   刻意**不重做**既有稽核已經量得很好的東西(對比、命中區、覆蓋率)——
 *   重做只會讓人以為有兩份互相印證的證據,實際上是同一件事被量兩次。
 *
 * ── 用法 ──
 *   npm run build && node scripts/verify-ui-live.mjs
 *   產物:docs/verify-ui/report.json(機器可讀)+ 終端摘要
 *   有任何 finding → exit 1(它是一支可以放進閘門的腳本,不是印出來看看)
 */
import { _electron as electron } from '@playwright/test'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

// 產物放 test-results(已 gitignore):它是**執行產物**,不該跟著 commit 漂移。
const OUT = 'test-results/verify-ui'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 荒謬值掃描。只收「出現在畫面上就一定是 bug」的字串,不收模糊的樣式偏好。
 *
 * `-0:00` 是這個清單存在的主要理由(UX_FINDINGS P0-3):它是一個合法字串,
 * 沒有任何幾何規則會紅,而使用者看到的是「一個負的零」。
 */
const ABSURD = [
  { name: '負零時間', re: /-\s?0:00/ },
  { name: 'NaN', re: /NaN/ },
  { name: 'Infinity', re: /Infinity/ },
  { name: 'undefined', re: /undefined/ },
  { name: '[object Object]', re: /\[object Object\]/ }
]

// 側欄現在的每一頁都在這裡(4 項)。錄音轉錄與面試練習整條移除之後,
// 這裡曾經還留著那兩個標籤 —— 症狀是「找不到側欄項目」,而那種失敗
// 看起來像產品少了頁面,其實是清單沒跟上。
const PAGES = [
  ['總覽', '總覽'],
  ['提詞講稿', '提詞講稿'],
  ['個人化校準', '個人化校準'],
  ['設定', '設定']
]

const findings = []
const observations = []
const note = (kind, where, what) => findings.push({ kind, where, what })

const pinned = join(tmpdir(), `ai-tp-verifyui-${Date.now()}`)
mkdirSync(OUT, { recursive: true })

const app = await electron.launch({
  args: ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  timeout: 60_000,
  env: { ...process.env, AI_TP_E2E: '1', AI_TP_AUDIT: '1', AI_TP_E2E_USERDATA: pinned }
})

/** 主視窗是**只有它有側欄**的那一個(浮層與主視窗是同一個檔案,見 e2e/helpers/launch.ts) */
let main
for (let i = 0; i < 60 && !main; i++) {
  for (const w of app.windows()) {
    if (await w.evaluate(() => !!document.querySelector('aside')).catch(() => false)) {
      main = w
      break
    }
  }
  if (!main) await sleep(250)
}
if (!main) {
  console.error('❌ 15 秒內沒有任何視窗渲染出側欄')
  await app.close()
  process.exit(1)
}
await main.waitForLoadState('domcontentloaded')

// ── 收集整趟旅程的錯誤訊號 ──
const consoleErrors = []
const pageErrors = []
const failedRequests = []
main.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
})
main.on('pageerror', (e) => pageErrors.push(String(e.message ?? e)))
main.on('requestfailed', (r) => {
  const f = r.failure()?.errorText ?? ''
  // 使用者自己按取消 / 導航造成的 aborted 不算 —— 那會把訊號淹掉
  if (!/aborted|ERR_ABORTED/i.test(f)) failedRequests.push(`${r.url()} :: ${f}`)
})

/**
 * 最小視窗尺寸。960×640 是產品的下限(見 overlayShapes / 稽核的視窗尺寸),
 * 而「最小尺寸下橫向溢出」正是在那個尺寸才會出現的東西。
 */
await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0]
  w?.setSize(960, 640)
})
await sleep(600)

const collect = async (label) => {
  const snap = await main.evaluate(() => {
    const text = document.body.innerText
    return {
      text,
      headings: document.querySelectorAll('h1, h2').length,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }
  })
  for (const a of ABSURD) {
    const m = snap.text.match(a.re)
    if (m) note('absurd-text', label, `${a.name}:${JSON.stringify(m[0])}`)
  }
  if (snap.scrollWidth > snap.clientWidth + 1) {
    note('h-overflow', label, `在 960px 寬下內容 ${snap.scrollWidth}px > 視窗 ${snap.clientWidth}px`)
  }
  /**
   * 「這一頁畫出來了」的**下界**。
   *
   * 為什麼這是稽核結構上做不到的一條:domAudit 量的是「**存在**的東西」的
   * 幾何與對比 —— 而一個渲染失敗、內容區全白的頁面**沒有東西可以量**,
   * 所以它對那些規則來說是完全合格的。這裡問的是相反的問題:
   * 這一頁有沒有東西。門檻選得很寬(>40 字 + 至少一個標題),
   * 它只指一種故障:畫面沒畫出來。
   */
  const len = snap.text.trim().length
  if (len < 40) note('blank-page', label, `頁面可見文字只有 ${len} 字 —— 可能是渲染失敗或空畫面`)
  /**
   * 標題結構**記成觀察,不是 finding** —— 這個決定要寫清楚:
   *
   *   實測只有「提詞講稿」沒有 h1/h2(其餘五頁都有)。那不是渲染故障
   *   (那一頁的文字量正常),而是**文件結構的一致性**問題:對看得見的人沒差
   *   (側欄已經高亮在那裡),對螢幕閱讀器有差。
   *
   *   為什麼不直接修:UX_FINDINGS 檔頭明寫本專案的 UI/UX 一輪**不含 a11y**,
   *   而且視覺隱藏的 h1(sr-only)是一個 1×1、文字全被裁切的元素 ——
   *   domAudit 的 `truncated-no-label` 一類規則正好在量那種形狀。為了補一個
   *   被刻意排除的類別而讓既有的幾何閘門冒著出現假紅燈的風險,不划算。
   *   記下來,留給專門的 a11y 一輪。
   */
  if (snap.headings === 0) observations.push({ where: label, what: '沒有 h1/h2(文件結構;a11y 不在本輪範圍)' })
}

const goto = async (label) => {
  await main.locator('aside button', { hasText: label }).first().click()
  await sleep(900)
}

// ── 1. 六頁走一遍,每頁掃荒謬值與橫向溢出 ──
for (const [label] of PAGES) {
  await goto(label)
  await collect(label)
}

// ── 2. 設定頁:目錄的「現在位置」必須有**看得見**的區分(不只 aria-current) ──
await goto('設定')
const toc = await main.evaluate(() => {
  const chips = [...document.querySelectorAll('[data-settings-toc-link]')]
  const bg = (el) => getComputedStyle(el).backgroundColor
  const active = chips.filter((c) => c.getAttribute('aria-current') === 'true')
  // 閒置的那一顆必須是**另一顆** —— 第一版拿 chips[0] 比,而「現在位置」修好
  // 之後剛好就是第一顆(進頁時他正要去讀第一區),於是自己跟自己比。
  const idle = chips.find((c) => c.getAttribute('aria-current') !== 'true')
  return {
    count: chips.length,
    active: active.length,
    activeId: active[0]?.getAttribute('data-settings-toc-link') ?? null,
    idleId: idle?.getAttribute('data-settings-toc-link') ?? null,
    activeBg: active[0] ? bg(active[0]) : null,
    idleBg: idle ? bg(idle) : null
  }
})
if (toc.count < 6) note('settings-toc', '設定', `目錄只有 ${toc.count} 顆 chip,九個區塊應該都在`)
if (toc.active !== 1) note('settings-toc', '設定', `「現在位置」應該恰有一個,實際 ${toc.active}`)
if (toc.activeBg === toc.idleBg) {
  note('settings-toc', '設定', `「現在位置」(${toc.activeBg}) 與其他 chip(${toc.idleBg}) 的底色相同 —— 看不出來`)
}

// 點每一顆 chip,確認那一區真的被帶進視野(TOC 的「有沒有壞掉」不會有任何錯誤訊息)
//
// 判準是「進得了視野」而不是「停在 24px」:**最後一區捲不到頂端** ——
// 它下面沒有內容可填,容器已經到底了。要求每一區都停在 24px 會把一個正確的
// 行為報成缺陷(第一版就是這樣,把 troubleshoot@363px 報成 finding)。
const chipJump = await main.evaluate(async () => {
  const chips = [...document.querySelectorAll('[data-settings-toc-link]')]
  const scroller = document.querySelector('main')
  const viewH = scroller?.clientHeight ?? window.innerHeight
  const offset = (id) => {
    const el = document.getElementById(id)
    return el && scroller ? Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) : null
  }
  const dead = []
  for (const c of chips) {
    const id = c.getAttribute('data-settings-toc-link')
    c.click()
    await new Promise((r) => setTimeout(r, 800))
    const off = offset(id)
    // 區塊要在容器視野內:不該被推到上方看不到(-40 容忍 scroll-mt),
    // 也不該還在視野下緣之外
    if (off === null || off < -40 || off > viewH - 40) dead.push(`${id}@${off}px`)
  }
  return dead
})
if (chipJump.length) note('settings-toc', '設定', `這些 chip 按了沒有捲到定位:${chipJump.join(', ')}`)

// ── 3. 旗艦功能的可尋性:全新 profile 上到不到得了浮層 ──
await goto('提詞講稿')
const flagship = await main.evaluate(() => {
  const btns = [...document.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())
  return {
    demo: !!document.querySelector('[data-effect-id="demo-script"]'),
    emptyHint: !!document.querySelector('[data-scripts-empty-hint="1"]'),
    labels: btns.filter((t) => /範例|示範/.test(t))
  }
})
if (!flagship.demo) {
  note('discoverability', '提詞講稿', `空狀態沒有一鍵載入範例稿的入口(畫面按鈕:${flagship.labels.join(' / ') || '無'})`)
}

// ── 4. 浮層:載入示範稿 → 掃語意(負零時間在這裡出現過) ──
let overlay = app.windows().find((w) => w !== main)
await main.evaluate(() =>
  window.api.overlayShow({ title: 'UI 實測 · 示範稿', content: '這是一段用來檢查浮層顯示的示範講稿內容,會出現在時間列旁邊。' })
)
for (let i = 0; i < 40 && !overlay; i++) {
  await sleep(250)
  overlay = app.windows().find((w) => w !== main)
}
if (!overlay) {
  note('overlay', '浮層', '呼叫 overlayShow 之後 10 秒內沒有建立浮層視窗')
} else {
  await overlay.waitForLoadState('domcontentloaded')
  await sleep(1200)
  const text = await overlay.evaluate(() => document.body.innerText)
  for (const a of ABSURD) {
    const m = text.match(a.re)
    if (m) note('absurd-text', '浮層', `${a.name}:${JSON.stringify(m[0])}`)
  }
  // 時間列的語意:兩個數字必須講清楚哪個是哪個(「已播 X · 剩 Y」)
  observations.push({ where: '浮層時間列', what: text.split('\n').join(' ').slice(0, 120) })
}

// ── 5. 整趟走完的錯誤訊號 ──
for (const e of pageErrors) note('page-error', '整趟旅程', e)
for (const e of consoleErrors.slice(0, 10)) note('console-error', '整趟旅程', e)
for (const r of failedRequests.slice(0, 10)) note('request-failed', '整趟旅程', r)
if (consoleErrors.length > 10) note('console-error', '整趟旅程', `另有 ${consoleErrors.length - 10} 筆未列出`)

await app.close().catch(() => undefined)
rmSync(pinned, { recursive: true, force: true })

const report = {
  at: new Date().toISOString(),
  windowSize: '960x640',
  findings,
  observations,
  counts: {
    findings: findings.length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    failedRequests: failedRequests.length
  }
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))

console.log('\n══════ UI/UX 實測(獨立於既有測試腳本)══════')
console.log(`視窗:${report.windowSize} · 六頁 + 設定目錄 + 浮層`)
if (findings.length === 0) {
  console.log('✅ 沒有 finding')
} else {
  console.log(`❌ ${findings.length} 個 finding:`)
  for (const f of findings) console.log(`   [${f.kind}] ${f.where} — ${f.what}`)
}
if (observations.length) {
  console.log('\n觀察(不是 finding,只是記錄下來的畫面事實):')
  for (const o of observations) console.log(`   ${o.where}: ${o.what}`)
}
console.log(`\n報告:${join(OUT, 'report.json')}`)

process.exit(findings.length === 0 ? 0 : 1)
