/**
 * audit-journey.mjs — 站在**使用者**的位置問問題,不是站在 DOM 的位置。
 *
 * 為什麼需要這一支:
 *   前面三輪(audit-ui / audit-deep / audit-states)量的是「頁面長什麼樣」——
 *   按鈕多大、有沒有可及名稱、有沒有截斷。每一輪都找到真缺陷,那是對的。
 *   但它們**沒有一輪問過「使用者走到這裡會不會卡住」**,而那才是產品真正的失敗。
 *
 *   這個差別在實例上很具體:總覽頁有一張卡片寫著浮層「隱藏中」,
 *   卡片上卻**沒有任何按鈕可以讓它顯示** —— 那張卡片對「只想看看浮層長什麼樣」
 *   的新使用者是純裝飾。而 audit-ui 量了每一顆按鈕的尺寸與命名,全都通過。
 *   按鈕通過是對的:問題不是按鈕壞了,是**按鈕不存在**。
 *
 *   所以這支工具的斷言跟前三支不同:不是「這個元素夠不夠好」,
 *   而是「**使用者想做 X 的時候,有沒有一條路**」。缺的時候報問題,有的時候記下
 *   那條路長什麼樣,讓報告可以回答「這個人現在能做什麼」。
 *
 *   它刻意**不判定美醜**。資訊夠不夠、順序對不對,是使用者測試的事;
 *   這裡只擋「零路徑」與「走了卻沒有回饋」——那是客觀的。
 *
 * 執行:npm run audit:journey(需先 npm run build)
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'
import { createReport, fileHash } from './lib/audit-report.mjs'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

// e2e/稽核隔離:必須在 electron.launch **之前**設好,子程序才會繼承。
// AI_TP_E2E=1 → main 把 userData 重導到暫存目錄(否則會碰到真實使用者資料,
//   而且會跟使用者正在跑的實例搶單一實例鎖,結果是整支腳本卡在 launch)。
// AI_TP_AUDIT=1 → 掛上狀態強制橋 window.__auditForce,這支腳本的導航靠它。
// 與 audit-states.mjs 完全相同。少了第一行時症狀是 launch 一直不出來,
// 而錯誤訊息不會提到 userData —— 這點值得寫下來。
process.env.AI_TP_E2E = '1'
process.env.AI_TP_AUDIT = '1'

const OUT = 'docs/audit/journey'
const VIEWPORT = { width: 1280, height: 800 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 啟動並篩出主視窗(有側欄的那個)。理由見 e2e/helpers/launch.ts。 */
async function launch() {
  const app = await electron.launch({ args: ['.'], timeout: 60_000 })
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
    await app.close().catch(() => {})
    throw new Error('15 秒內沒有任何視窗渲染出側欄')
  }
  await main.waitForLoadState('domcontentloaded')
  return { app, main }
}

/**
 * 導航到指定頁。橋不存在、evaluate 拋錯、`__auditForce` 回 ok:false 都會記
 * unreached —— 靜默吞掉的話,journey 會在同一頁上「量完」所有步驟且每步都記
 * measured,而空報告與「全清」長得一模一樣(audit-report.mjs 檔頭記載的失敗模式;
 * audit-ui / audit-deep 都修了,這支是最後跟上的一支)。
 */
async function nav(main, id) {
  const forced = await main
    .evaluate((x) => window.__auditForce?.('app.navigate', x) ?? { ok: false, names: [] }, id)
    .catch((e) => ({ ok: false, error: String(e) }))
  if (!forced?.ok) {
    report.unreached(
      `nav:${id}`,
      `導航沒有生效:${forced?.error ?? '控制項未註冊'} 可用=${(forced?.names || []).join(',')}`
    )
    return false
  }
  await sleep(900)
  return true
}

/** 截圖 + 記錄。journey 的每一步都截圖:這是使用者視角的證據,文字描述說不夠。 */
let lastShotHash = null
async function shoot(main, label, { compare = true } = {}) {
  const shot = join(OUT, `${label}.png`)
  const ok = await main
    .screenshot({ path: shot })
    .then(() => true)
    .catch(() => false)
  if (!ok) {
    // 截圖失敗仍記 measured 的話,「沒量到」就會被記成「量到了且乾淨」。
    report.unreached(label, '截圖沒有產生,無法判定是否量測成功')
    return
  }
  // 與**上一個**狀態比對(audit-deep 的 expectStateChange 同一個道理):
  // 文字 regex 找不到、點擊被擋、React 沒更新 —— 全都表現成「截圖一模一樣」。
  // 只比相鄰兩步,且 observation 步驟(compare:false)不比:01→02 之間沒有任何
  // 操作,同一頁的兩次截圖本來就該相同 —— 那不是「操作沒有生效」。
  const hash = fileHash(shot)
  if (compare && hash && lastShotHash && hash === lastShotHash) {
    report.unreached(label, `截圖與上一個狀態完全相同(${hash.slice(0, 12)}…):操作沒有生效`)
    return
  }
  if (hash) lastShotHash = hash
  report.measured(label)
}

/** 主區內所有可點元素的「使用者可見名字」。 */
const READ_CLICKABLE = () => {
  const main_ = document.querySelector('main') || document.body
  const name = (e) =>
    (e.textContent || '').replace(/\s+/g, ' ').trim() ||
    e.getAttribute('aria-label') ||
    e.getAttribute('title') ||
    e.getAttribute('placeholder') ||
    e.tagName.toLowerCase()
  return [...main_.querySelectorAll('button, a[href], input, select, textarea')].map((e) => ({
    name: name(e).slice(0, 30),
    tag: e.tagName.toLowerCase(),
    disabled: e.disabled === true
  }))
}

const READ_TEXT = () => (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').trim()

/**
 * 依名稱點一個可點元素;回傳有沒有點到。
 *
 * 為什麼同時比對 title:講稿列表的刪除鈕是 icon-only(沒有可見文字),
 * 它的可及名稱在 title 與 aria-label 上。只比對 textContent 會讓「刪除講稿」
 * 這一條永遠點不到 —— 而那正是最需要驗「真的刪掉沒有」的一條。
 * 這個坑 audit-states.mjs 的註解已經記過一次(waitClick 的前綴語義),
 * 這裡直接採用「文字或 title 或 aria-label 任一命中」。
 */
async function clickByText(main, fragment) {
  return main
    .evaluate((f) => {
      // 範圍是整份 document 而不是 main:確認對話框由 ConfirmHost 渲染在
      // App 层級(App.tsx 的 <ConfirmHost /> 是頁面的兄弟),不在 <main> 裡。
      // 只搜 main 的話「刪除講稿」的確認鈕永遠點不到 —— 而那正是最需要
      // 驗「真的刪掉沒有」的一顆。
      const list = [...document.querySelectorAll('button, a[href]')]
      const hit = list.find((b) => {
        // \s 的斜線原本漏了:`/s+/g` 比對的是「一個以上的字母 s」,會把講稿
        // 標題裡的 s 壓成空白。中文片段比對時看不出來,而那正是它活了這麼久
        // 的原因 —— 一條只在那種情況才會錯的規則。
        const txt = (b.textContent || '').replace(/\s+/g, ' ').trim()
        const ti = b.getAttribute('title') || ''
        const al = b.getAttribute('aria-label') || ''
        return txt.includes(f) || ti.includes(f) || al.includes(f)
      })
      if (!hit) return false
      hit.click()
      return true
    }, fragment)
    .catch(() => false)
}

/**
 * scripts store 現在有幾筆。
 *
 * 為什麼要用「數量變化」來驗成效:這個 App 的資料層是 renderer 直接讀寫
 * IndexedDB(lib/db.ts 的 Dexie),不走 IPC —— 所以直接開同一個資料庫就是
 * 最接近事實的證據。
 *
 * 它放在模組層級而不是某一步的區域函式:第 4 步(空狀態 → 用範例稿看到浮層)
 * 與第 6 步(核心動作)都要用它。同一個問題有兩份實作時,漂移的症狀是
 * 「一邊說有建、一邊說沒建」,而那種分歧最難查 —— 所以那兩步都呼叫這一份。
 */
async function countScripts(main) {
  return main.evaluate(async () => {
    const req = indexedDB.open('ai-teleprompter')
    const db = await new Promise((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    const tx = db.transaction('scripts', 'readonly')
    return new Promise((res) => {
      const r = tx.objectStore('scripts').count()
      r.onsuccess = () => res(r.result)
      r.onerror = () => res(-1)
    })
  })
}

// ─────────────────────────── 步驟 ───────────────────────────

/**
 * 1. 冷啟動第一眼。
 *
 * 問:我打開一個沒用過的 App,現在知道該做什麼嗎?
 * 判定不是「有沒有引導文案」,而是**「有沒有一個明確的下一步」**:
 * 頁面上可點的元素裡,能不能找出一個看起來就是「開始」的那個。
 */
async function stepFirstSight(main) {
  const text = await main.evaluate(READ_TEXT)
  const clicks = await main.evaluate(READ_CLICKABLE)

  const hasPrep = /還差|準備|Ollama|模型|尚未|還沒有/.test(text)
  report.note('冷啟動可點元素數', clicks.length)

  if (clicks.length === 0) {
    report.add('journey-no-path', '首次開啟', '主區沒有任何可點元素:使用者完全不知道能做什麼')
  }
  // 「開始提詞」必須在有講稿時才出現 —— 這不是缺陷,後面第 3 步會專門量它。
  // 這裡只檢查有沒有任何「繼續往下」的提示。
  if (!hasPrep && !/開始|建立|新增|新講稿/.test(text)) {
    report.add(
      'journey-no-hint',
      '首次開啟',
      '既沒有說缺什麼,也沒有任何指向下一步的文字(使用者只能自己猜)'
    )
  }
  await shoot(main, '01-冷啟動第一眼')
}

/**
 * 2. 想看浮層,但還沒有講稿。
 *
 * 這是這支工具存在的理由。卡片寫著浮層「隱藏中」,使用者讀到的訊息是
 * 「有個東西是關的」—— 而卡片上如果沒有開關,他就永遠打不開。
 *
 * 判定:有沒有任何一條路徑能在**沒有講稿**的情況下顯示浮層。
 * 「按熱鍵」算(使用者看得見熱鍵提示);「開始提詞」不算(它需要講稿)。
 */
async function stepSeeOverlayWithoutScript(main) {
  const text = await main.evaluate(READ_TEXT)
  const clicks = (await main.evaluate(READ_CLICKABLE)).map((c) => c.name)

  const statusChip = /顯示中|隱藏中/.test(text)
  const hotkeyHint = /浮層熱鍵/.test(text)
  const canOpen = clicks.some((n) => /顯示浮層|開啟浮層|顯示浮層視窗|預覽浮層/.test(n))

  report.note('浮層狀態晶片存在', statusChip)
  report.note('浮層熱鍵提示存在', hotkeyHint)
  report.note('無講稿時顯示浮層的按鈕', canOpen ? clicks.find((n) => /浮層/.test(n)) : '（無）')

  if (statusChip && !canOpen && !hotkeyHint) {
    report.add(
      'journey-no-path',
      '想看浮層',
      '總覽頁告訴使用者浮層「隱藏中」,但沒有任何按鈕能打開它,也沒提示熱鍵 —— ' +
        '一個只想看看浮層長什麼樣的人,在還沒有講稿時無路可走'
    )
  }
  // 觀察步驟:只讀文案與可點元素,與 01 之間沒有導航 — 截圖相同是預期
  await shoot(main, '02-想看浮層但沒講稿', { compare: false })
}

/**
 * 4. 第一次看到浮層:空狀態有沒有把使用者帶到**成品**?
 *
 * 為什麼要新增這一則(2026-10-03):
 *   步驟 2 原本就會把「無講稿時顯示浮層的按鈕:(無)」寫進 notes —— 而
 *   notes 不會擋人。那一行觀察在報告裡放了很久,卻沒有任何一則斷言在乎它。
 *   這一則把它變成斷言,而且是使用者視角的斷言:空狀態要有**一顆按得下去**
 *   的鈕,按下去之後浮層要真的開起來、而且帶著內容(不是一個空視窗)。
 *
 * 為什麼順序必須在這裡:它要的是「真的一個講稿都沒有」的狀態,而後面
 * 每一則都會寫資料進來。順序即前置條件,不是排版偏好。
 *
 * 為什麼斷言要分兩段(先驗講稿、再驗浮層):
 *   只驗浮層開沒開,無法分辨「按鈕沒生效」與「生效了但浮層壞了」——
 *   而這兩件事的修正方向完全不同。
 */
async function stepFirstOverlayEver(app, main) {
  const label = '第一次看到浮層'
  await nav(main, 'scripts')
  const text = await main.evaluate(READ_TEXT)
  if (!/尚未建立講稿/.test(text)) {
    report.unreached(label, '講稿列表不是空的 —— 這一則需要零資料狀態')
    return
  }

  const before = await countScripts(main)
  const clicked = await clickByText(main, '用範例稿試提詞')
  if (!clicked) {
    report.add(
      'journey-dead-end',
      label,
      '空狀態裡沒有「用範例稿試提詞」(或它名稱變了)—— 浮層需要一份有內容的講稿才出現,' +
        '所以「只想看看浮層長什麼樣」的人必須先自己想出一段稿子才看得到這個產品的' +
        '門面。這與產品一直守著的「不擋只想看看浮層長什麼樣的人」那條原則直接衝突'
        // (原本這裡指名 lib/preflight.ts 與 lib/onboarding.ts 的檔頭,而那兩個
        //  模組已經隨前置檢查與上手步驟一起移除 —— 註解指向不存在的檔案時,
        //  下一個讀的人會以為是自己找不到。)
    )
    return
  }

  await sleep(2600)
  const after = await countScripts(main)
  if (after <= before) {
    report.add(
      'journey-broken-flow',
      label,
      `按下「用範例稿試提詞」之後講稿數沒有變化(${before} → ${after})—— ` +
        '鈕存在但沒有真的建立任何東西'
    )
    return
  }

  // 浮層視窗是非同步開的:等它出現,而不是睡固定時間後假設它在
  let overlay = null
  for (let i = 0; i < 12 && !overlay; i++) {
    overlay = app.windows().find((w) => w !== main)
    if (!overlay) await sleep(500)
  }
  if (!overlay) {
    report.add(
      'journey-broken-flow',
      label,
      '範例講稿建立了,但浮層視窗沒有出現 —— 使用者還是看不到這個產品的門面'
    )
    return
  }

  await overlay.waitForLoadState('domcontentloaded').catch(() => {})
  await sleep(900)
  const overlayText = await overlay.evaluate(() => document.body?.innerText || '').catch(() => '')
  // 範例稿的內容是共用的那一份(lib/demoScript.ts);這裡只取一句特徵字串,
  // 不整段比對 —— 這樣改文案不會讓這條檢查變成「永遠紅的檢查」。
  const gotContent = /歡迎來到這一集/.test(overlayText)
  report.note('範例稿 → 浮層文字前 40 字', JSON.stringify(overlayText.replace(/\s+/g, ' ').slice(0, 40)))
  if (!gotContent) {
    report.add(
      'journey-broken-flow',
      label,
      `浮層開起來了但沒有帶到範例內容:${JSON.stringify(overlayText.replace(/\s+/g, ' ').slice(0, 60))}`
    )
  } else {
    await shoot(main, '03b-用範例稿看到浮層')
    report.measured(`${label}(範例稿建立成功,浮層帶著內容開啟)`)
  }

  // 收掉浮層:後續步驟會自己開它,留著會讓「視窗多一個」這種判斷失準
  await main.evaluate(() => window.api.overlayHide()).catch(() => {})
  await sleep(700)
}

/** 3. 零資料的講稿頁。問:我知道下一步該做什麼嗎? */
async function stepEmptyScripts(main) {
  await nav(main, 'scripts')
  const text = await main.evaluate(READ_TEXT)
  const clicks = (await main.evaluate(READ_CLICKABLE)).map((c) => c.name)

  const isEmpty = /尚未建立講稿|沒有符合的講稿/.test(text)
  if (isEmpty) {
    // 空狀態的文案有沒有指向任何一個真的可以按的東西
    const mentionsAction = /新講稿|匯入|建立/.test(text)
    report.note('空狀態有指向動作', mentionsAction)
    if (!mentionsAction) {
      report.add(
        'journey-dead-end',
        '講稿列表（空）',
        '空狀態只寫「尚未建立講稿」,沒有指向旁邊就有的「新講稿」或匯入鈕 —— ' +
          '使用者要自己猜畫面上哪個東西能做這件事'
      )
    }
  }
  report.note('空講稿頁可點元素', clicks.join(' | ') || '（無）')
  await shoot(main, '03-講稿列表空狀態')
}

/** 5. 匯入既有講稿之後,使用者還需要設定什麼? */
async function stepAfterImport(main) {
  // 這一步原本只「看」畫面、不做任何事,於是截圖必然與上一步相同,能不能過全看
  // 上一步的 toast 動畫有沒有剛好收完(第十一輪 Windows CI 就因此誤判 state-unreached)。
  // 改成真的走一次匯入:選檔 → 預覽 → 確認 → 編輯器裡有那份稿。
  await nav(main, 'scripts')
  await sleep(500)
  const label = '匯入既有講稿'
  const marker = '稽核匯入的第一句話。'
  const input = main.locator('input[type=file]').first()
  if ((await input.count()) === 0) {
    report.unreached(label, '找不到匯入用的檔案欄位')
  } else {
    await input.setInputFiles({ name: '稽核匯入.txt', mimeType: 'text/plain', buffer: Buffer.from(`# 開場\n${marker}\n# 結尾\n謝謝大家。\n`) })
    const dlg = main.locator('[data-import-preview]')
    const shown = await dlg.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)
    if (!shown) {
      report.add('journey-broken-flow', label, '選了檔案但沒有出現匯入預覽')
    } else {
      await dlg.locator('[data-import-confirm]').click()
      await sleep(900)
      const value = await main.evaluate(() => document.querySelector('textarea')?.value ?? '')
      if (!value.includes(marker)) report.add('journey-broken-flow', label, '按了確認匯入,編輯器裡卻沒有那份稿')
      else report.measured(`${label}(預覽 → 確認 → 編輯器有內容)`)
    }
  }
  const text = await main.evaluate(READ_TEXT)
  const clicks = (await main.evaluate(READ_CLICKABLE)).map((c) => c.name)
  const blockers = /必須先|請先設定|需要設定|尚未設定/.test(text)
  report.note('匯入後是否有擋路設定', blockers)
  report.note('匯入後可點元素', clicks.join(' | '))
  await shoot(main, '05-匯入講稿後')
}

/**
 * 6. 核心動作逐條驗證:每個按鈕都要真的產生效用。
 *
 * 這一則把「按鈕存在不等於路徑存在」推廣到其餘的動作。
 * 「只挑一條路徑來驗」本身就是一個假設,盤點之後發現它站不住:
 *   - **開始提詞**(整個產品的主功能):有 6 個測試會點它,但沒有一個比對
 *     浮層收到的內容。visual.spec.ts 驗的是 hasFilter / hasRefractClass ——
 *     全是外觀。**浮層拿不到內容時,使用者會對著一片空白講整場會議。**
 *   - **刪除講稿**:只有 audit-states 量過,而它只量「對話框有沒有出現」。
 *     確認鍵點下去之後有沒有真的刪掉,從來沒被驗過。
 *
 * 驗證方式統一成:**點下去 → 去資料層(或另一個視窗)確認狀態真的變了**。
 * 刻意不用 toast 或按鈕樣式當證據 —— 那些是 UI 對動作的反應,
 * 而上一輪量到的正是「UI 在假裝成功」。
 */
async function stepCoreActions(app, main) {
  // 講稿數一律用模組層級的 countScripts(見它的註解):這一則原本自己又寫了一份
  // 一模一樣的實作,而「同一個問題兩份實作」正是最難查的那種漂移。
  await nav(main, 'scripts')
  await sleep(700)

  const beforeNew = await countScripts(main)
  const clickedNew = await clickByText(main, '新講稿')
  await sleep(1100)
  const afterNew = await countScripts(main)
  report.note('新講稿 scripts before→after', beforeNew + ' → ' + afterNew)
  if (!clickedNew) {
    report.unreached('core/new-script', '找不到「新講稿」按鈕')
  } else if (afterNew !== beforeNew + 1) {
    report.add(
      'journey-dead-button',
      '講稿列表',
      '按「新講稿」之後 scripts 數量是 ' + beforeNew + ' → ' + afterNew +
        '(預期 +1)—— 使用者按了但沒有東西被建立'
    )
  }
  await shoot(main, '06-按下新講稿之後')

  const SENTINEL = '這是驗證用講稿內容。開會時我會照著這段念。'
  await main
    .locator('textarea')
    .first()
    .fill(SENTINEL)
    .catch(() => {})
  await sleep(800)
  const clickedLaunch = await clickByText(main, '開始提詞')
  await sleep(2200)

  const overlay = app.windows().find((w) => w !== main)
  report.note('開始提詞按到了', clickedLaunch)
  report.note('浮層視窗存在', !!overlay)
  if (!overlay) {
    report.add(
      'journey-broken-flow',
      '開始提詞',
      '按「開始提詞」之後沒有任何浮層視窗 —— 這是整個 App 的主功能,' +
        '使用者按下去等於什麼都沒發生'
    )
  } else {
    await overlay.waitForLoadState('domcontentloaded').catch(() => {})
    await sleep(900)
    const overlayText = await overlay
      .evaluate(() => document.body?.innerText || '')
      .catch(() => '')
    const gotIt = overlayText.includes(SENTINEL.slice(0, 12))
    report.note('浮層帶到了講稿內容', gotIt)
    report.note('浮層文字前 80 字', JSON.stringify(overlayText.replace(/\s+/g, ' ').slice(0, 80)))
    if (!gotIt) {
      report.add(
        'journey-broken-flow',
        '開始提詞',
        '浮層視窗開了,但裡面沒有剛剛輸入的講稿內容。' +
          '使用者會對著空白或舊內容講整場會議 —— ' +
          '而現有測試只驗浮層的外觀(hasFilter / hasRefractClass),所以一直全綠'
      )
    }
    await overlay.screenshot({ path: join(OUT, '07-浮層真的有內容.png') }).catch(() => {})
    report.measured('core/overlay-has-script')
  }

  await nav(main, 'scripts')
  await sleep(800)
  const beforeDel = await countScripts(main)
  const clickedDel = await clickByText(main, '刪除這份講稿')
  await sleep(900)
  // 第十一輪起:刪除是「立刻刪 + 10 秒可復原」,不再先問。安全網改成:
  //   (1) 資料層真的少了一筆;(2) 畫面上有「復原」可按;(3) 按下去資料層真的回來。
  // 仍然只拿資料層當證據,不拿 toast 的存在當成功 —— 見這一則開頭的說明。
  const afterDel = clickedDel ? await countScripts(main) : beforeDel
  report.note('刪除講稿 scripts before→after', beforeDel + ' → ' + afterDel)
  // 不能用 clickByText('復原'):刪除鈕的 title 是「刪除這份講稿(10 秒內可復原)」,
  // 也含「復原」,會先點到它而再刪一份。指名 toast 上的行動鈕。
  const undoClicked = clickedDel
    ? await main
        .evaluate(() => {
          const b = [...document.querySelectorAll('[data-effect-id="toast-action"]')].find((x) => (x.textContent || '').includes('復原'))
          if (!b) return false
          b.click()
          return true
        })
        .catch(() => false)
    : false
  if (!clickedDel) {
    report.unreached('core/delete-script', '找不到刪除講稿的按鈕')
  } else if (afterDel >= beforeDel) {
    report.add(
      'journey-dead-button',
      '講稿列表',
      '按「刪除這份講稿」之後 scripts 數量是 ' + beforeDel + ' → ' + afterDel +
        '(預期減少)—— 使用者以為刪掉了,重新打開還在'
    )
  } else if (!undoClicked) {
    report.add(
      'journey-broken-flow',
      '講稿列表',
      '刪除之後畫面上沒有可按的「復原」—— 誤觸會直接刪掉使用者的講稿,而且沒有任何後悔的機會'
    )
  } else {
    await sleep(900)
    const afterUndo = await countScripts(main)
    report.note('復原 scripts after→undo', afterDel + ' → ' + afterUndo)
    if (afterUndo !== beforeDel) {
      report.add(
        'journey-dead-button',
        '講稿列表',
        '按「復原」之後 scripts 數量是 ' + afterUndo + '(預期回到 ' + beforeDel + ')—— 復原鈕在假裝成功'
      )
    }
  }
  await shoot(main, '08-刪除講稿之後')
}

// ─────────────────────────── main ───────────────────────────
const report = createReport('audit-journey')

async function main_() {
  mkdirSync(join(OUT), { recursive: true })
  const srcLen = guardSerializable(READ_CLICKABLE, 'readClickable')
  console.log(`journey 探針序列化檢查通過(${srcLen} 字元)`)

  const { app, main } = await launch()
  await main.setViewportSize(VIEWPORT).catch(() => {})
  await sleep(1200)

  console.log('步驟 1：冷啟動第一眼…')
  await stepFirstSight(main)
  console.log('步驟 2：想看浮層但沒有講稿…')
  await stepSeeOverlayWithoutScript(main)
  console.log('步驟 3：講稿列表空狀態…')
  await stepEmptyScripts(main)
  console.log('步驟 4：空狀態 → 用範例稿看到浮層…')
  await stepFirstOverlayEver(app, main)
  console.log('步驟 5：匯入既有講稿之後…')
  await stepAfterImport(main)
  console.log('步驟 6：核心動作逐條驗證…')
  await stepCoreActions(app, main)

  const problems = report.finish(join(OUT, 'report.json'))
  console.log(`\n輸出: ${OUT}/`)
  await app.close()
  return problems
}

/** 探針必須能序列化過去(page.evaluate 的字串化規則)。 */
function guardSerializable(fn, name) {
  const s = fn.toString()
  if (/=>\s*[^\s]/.test(s) && !s.includes('return')) {
    throw new Error(`${name} 看起來不是可序列化的函式`)
  }
  return s.length
}

main_()
  // 問題數必須進 exit code:這支工具如果抓到死路卻回傳 0,就是又一份綠燈報表。
  .then((problems) => {
    console.log(`\n使用者會卡住的地方:${problems.length} 筆`)
    process.exit(problems.length ? 1 : 0)
  })
  .catch((e) => {
    console.error('ABORT:', e.stack || e.message)
    process.exit(1)
  })
