/**
 * audit-effects.mjs — 證明每顆控制項「有效果」,而不是證明它「有存在」。
 *
 * 為什麼需要這一支:
 *   前面五支稽核(audit-ui / deep / states / edge / journey)問的都是
 *   「這個東西夠不夠好、有沒有到達、能不能走通」—— 沒有一支問過
 *   「**按下去之後,系統裡真的變了東西嗎**」。
 *
 *   這個差別不是吹毛求疵。實例:「開始提詞」被好幾個測試點過,
 *   沒有任何一個比對浮層收到的內容;「刪除講稿」只量過確認對話框有沒有出現。
 *   **按鈕存在、按鈕漂亮、按鈕甚至「有回饋」,都和使用者得到一個空浮層
 *   對講整場會議是同一件事。** 那是外觀斷言,不是功能斷言。
 *
 *   本專案已經被假綠燈教訓過三次(熱鍵 flake 的錯誤因果故事、journey 只比對
 *   按鈕文字、拍法按鈕通過但功能不存在)。每一次都是同一個形狀:
 *   **斷言看起來嚴謹,但它沒有真的觸及使用者在意的狀態。**
 *
 * 三態分類 —— 這是本支與其他稽核最重要的差別:
 *
 *   works         按下去,並從**資料層或另一個視窗**觀察到狀態真的變了。
 *   dead          前置條件都備妥了,按下去之後狀態**沒變**。→ 報問題。
 *   unverifiable  這個環境天生量不到(麥克風、相機、Whisper 模型、實際音訊)。
 *                 → **明確記錄原因,絕不當成通過。**
 *
 *   最後一項是這支腳本存在的道德前提。一份「84 個控制項全綠」的報告,
 *   如果其中 8 個其實是假綠燈,那它比紅燈更危險 —— 因為它會讓人以為
 *   錄音、辨識、臉部量測這些核心路徑被驗過。所以 unverifiable 會被
 *   **單獨列出並附原因**,它的數量本身就是輸出的一部分。
 *
 * 證據原則(沿用並收緊 audit-journey 的做法):
 *   點下去之後,證據必須取自**不是被點的那個元素**的地方 ——
 *   資料層(window.api)、另一個視窗、或可讀的幾何量(scrollTop)。
 *   只讀按鈕自己的 class / title,那是「UI 在說它生效了」,不是「系統生效了」。
 *
 * ── 第二輪:覆蓋率才是這一支真正缺的東西 ──
 *   上面那套斷言是對的,但它只套在 11 顆控制項上。其餘約 150 顆只有四支 DOM
 *   稽核量過(存在、夠大、有名稱),而**沒有任何機制會在新增一顆沒被驗過的
 *   按鈕時變紅**。所以這一輪加上 scripts/lib/effect-inventory.mjs:
 *     列舉(DOM 上真的有的) × 登記(應該被驗的) × 執行(這一輪真的跑過的)
 *   三邊對不上就報問題。詳見該檔的檔頭。
 *
 * 執行:npm run audit:effects(需先 npm run build)
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'
import { createReport } from './lib/audit-report.mjs'
import {
  CONTROLS,
  ENUMERATE,
  EVIDENCE,
  STATES,
  baseKey,
  buildRegistry,
  idKey,
  key,
  normalizeTitle
} from './lib/effect-inventory.mjs'

// inventory 的 exempt 控制項:probe() 自動跳過(聲明式豁免)
const EXEMPT_KEYS = new Set(
  CONTROLS.filter((c) => c.exempt).map((c) => baseKey(c.key))
)
import { audioFixtureStatus, fakeMediaArgs, fakeMediaSummary } from './lib/fake-media.mjs'
// 只有 startMockStt。這一支曾經也要 startMockLlm —— 面試練習的出題/評分與
// AI 摘要走 LLM,需要一個假的 OpenAI 相容端點。那兩條路徑都已經不在產品裡,
// 所以 mock LLM 連同它的斷言(「請求真的有送出」)一起離開這一輪。
import { startMockStt } from './lib/mock-services.mjs'
process.env.AI_TP_E2E_DISPLAY ??= 'external' // 測試視窗一律開在外接(非主)螢幕;沒有外接螢幕時無作用(src/main/testDisplay.ts)
process.env.AI_TP_E2E_NO_GLOBAL_HOTKEYS ??= '1' // 測試期間不攔使用者的全域按鍵
process.env.AI_TP_E2E_FAKE_MEDIA ??= '1' // 假攝影機/麥克風,絕不開真裝置

// 隔離必須在 electron.launch **之前**設定,子程序才會繼承(理由見 audit-journey.mjs)。
process.env.AI_TP_E2E = '1'
process.env.AI_TP_AUDIT = '1'

const OUT = 'docs/audit/effects'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 輪詢直到 ok() 為真(24 × 150ms)。**放在模組層**:gotoViaSidebar 用它。
 *
 * 這裡留著一個量測端的教訓:它曾經有第二個呼叫端(第十一輪退役的切頁確認框
 * 探針),而那個探針曾經直接呼叫 gotoViaSidebar 函式**內部**的同名 const ——
 * 那是作用域外的參照:只有「自動存檔搶先存掉、要重試」那條路徑會走到它,
 * 於是當場 ReferenceError 把整步炸掉,後面的探針全部「沒跑到」。症狀長得像
 * 「對話框的探針壞了」,成因卻是量測端的作用域 bug(實測:負載高、競賽
 * 輸掉的那一次必現)。
 */
const waitUntil = async (ok, tries = 24) => {
  for (let i = 0; i < tries; i++) {
    if (await ok()) return true
    await sleep(150)
  }
  return false
}

const report = createReport('audit:effects')

/** 四態 tally。unverifiable 的數量是輸出的一部分,不是待辦。 */
const tally = { works: 0, dead: 0, unverifiable: 0 }
const UNVERIFIABLE = []
const EFFECTS = []

/**
 * 這一輪「有結論」的控制項(baseKey → 結論)。覆蓋率就是這張表對上兩份清單。
 * 為什麼要記結論而不只記「跑過」:跑過但結論是 unreachable 仍然要進報告 ——
 * 它算「有被照顧到」,但不算「驗過」。
 */
const PROBED = new Map()
const EVIDENCE_COUNT = { [EVIDENCE.DATA]: 0, [EVIDENCE.OTHER_WINDOW]: 0, [EVIDENCE.GEOMETRY]: 0, [EVIDENCE.DOM]: 0 }

/**
 * 乙個控制項的探針。**這支是這一輪唯一允許寫斷言的地方。**
 *
 * 為什麼 signature 是 (key, area) 而不是 (name, page):
 *   name 是給人讀的,key 是給覆蓋率對帳的。兩者都要,而且必須是同一個來源 ——
 *   分開寫就會出現「報告說驗過 X,而 X 的 key 從沒進過 PROBED」的漂移。
 */
function probe(controlKey, area) {
  const k = baseKey(controlKey)
  // self-test 破壞二:這一顆的探針**不給任何結論**,而且不丟錯、不改 tally。
  // 這與「某段量測程式碼根本沒有執行」的可觀察結果完全相同。
  if (SELFTEST_SKIP.has(k)) {
    return {
      key: k,
      works: () => true,
      dead: () => true,
      unverifiable: () => true,
      unreachable: () => true
    }
  }
  // inventory 的 exempt 控制項自動跳過(聲明式豁免,不用每個呼叫端手動檢查)
  if (EXEMPT_KEYS.has(k)) {
    return {
      key: k,
      works: () => true,
      dead: () => true,
      unverifiable: () => true,
      unreachable: () => true
    }
  }
  const settle = (verdict, detail) => {
    // 同一個控制項被量到兩次(例如展開與收合各一次)時以最後一次為準,
    // 但「量到問題」不能被後面的成功蓋掉 —— 那會讓紅燈靜默消失。
    const prev = PROBED.get(k)
    if (!(prev && (prev.verdict === 'dead' || prev.verdict === 'unverifiable') && verdict === 'works')) {
      PROBED.set(k, { verdict, detail, area })
    } else {
      PROBED.set(k, { verdict: prev.verdict, detail: `${prev.detail} / ${detail}`, area })
    }
    return verdict === 'works'
  }

  return {
    key: k,
    /** 真的生效:已從外部觀察到狀態變化。evidence 是必填(見 effect-inventory)。 */
    works(detail, evidence) {
      tally.works++
      if (evidence && evidence in EVIDENCE_COUNT) {
        EVIDENCE_COUNT[evidence]++
      } else {
        // 「UI 自己在說它生效了」不是效果。這一條以前只能靠自律,現在會紅。
        report.add(
          'self-evidence',
          area,
          `${k}:宣稱生效但沒有提供外部證據來源(evidence=${JSON.stringify(evidence)}) —— ` +
            `${detail}。只讀被點的那顆元素自己的 aria/class,量到的是 UI 的自我宣稱。`
        )
      }
      EFFECTS.push({ name: k, verdict: 'works', detail, evidence: evidence ?? '(未提供)' })
      report.measured(k)
      return settle('works', detail)
    },
    /**
     * 按了但沒生效。前置條件必須是備妥的 —— 見 unreachable()。
     * detail 要寫清楚「期望什麼、實際什麼」,否則這筆問題對讀者沒有用。
     */
    dead(detail) {
      tally.dead++
      EFFECTS.push({ name: k, verdict: 'dead', detail })
      report.add('dead-ui', area, `${k}:${detail}`)
      return settle('dead', detail)
    },
    /** 這個環境量不到。**必須附 category** —— 否則「量不到」會變成萬用藉口。 */
    unverifiable(reason, category) {
      tally.unverifiable++
      const tagged = category ? `[${category}] ${reason}` : reason
      UNVERIFIABLE.push({ name: k, reason: tagged })
      EFFECTS.push({ name: k, verdict: 'unverifiable', detail: tagged })
      report.measured(k)
      if (!category) {
        report.add('unverifiable-no-reason-category', area, `${k}:unverifiable 沒有附 category:${reason}`)
      }
      return settle('unverifiable', tagged)
    },
    /**
     * 前置條件沒備妥(浮層開不起來、控制項在別的形態)。
     * 這跟 dead 分開:「按了沒用」是產品缺陷,「我沒機會按」是量測端的限制。
     * 混在一起會讓報告說謊。
     */
    unreachable(reason) {
      tally.unverifiable++
      UNVERIFIABLE.push({ name: k, reason: `前置條件未備妥:${reason}` })
      EFFECTS.push({ name: k, verdict: 'unverifiable', detail: `前置條件未備妥:${reason}` })
      report.unreached(k, reason)
      return settle('unverifiable', `前置條件未備妥:${reason}`)
    }
  }
}

/**
 * 被登記為「這個環境量不到」的控制項,這一輪不需要探針跑過。
 * 但登記表本身要能解釋為什麼 —— 沒有 exempt 也沒跑到 = probe-not-run(紅燈)。
 */
/**
 * ── self-test 破壞注入(搭配 npm run audit:selftest) ──
 *
 * 為什麼需要這個:這個專案裡每一個綠燈,都是靠**手動把它弄壞、看它變紅**才
 * 敢相信的。這一則就做了三次 —— 而那個機制不在任何自動化裡,所以 CI 保護不了
 * 下一次修改,下一個人也不會知道綠燈的證明力是怎麼來的。
 *
 * 兩種破壞,各自對應到真的發生過的失敗:
 *
 *   drop-registry —— 抽掉登記表的幾筆。
 *     對應到「把登記表裡一筆刪掉,稽核**不會變紅**」:那個洞真的存在過,
 *     是被負向驗證抓出來的,修法是把 no-effect-probe 的規則改嚴。
 *     少了登記表的那一行,報告裡就多一顆沒有任何說明的「已驗證」控制項。
 *
 *   skip-probes —— 讓選定的探針不給任何結論。
 *     對應到那個孤兒大括號:(h) 之後的程式碼掛在錯的區塊裡、**從來沒執行過**,
 *     而報告是「0 筆問題」。這裡的可觀察結果完全相同 ——
 *     **控制項被列舉到、卻沒有任何探針給它結論**(probe-not-run)。
 *
 * 目標清單**從 CONTROLS 推導**而不是寫死名字:寫死會在控制項改名後悄悄失效,
 * 而「self-test 壞掉」與「self-test 變成空轉」長得一樣 —— 那正是這個專案
 * 反覆吃虧的地方。
 *
 * ⚠️ 兩種破壞都只動量測端,不碰產品、不需要重新建置。「為了測試而暫時改壞產品」
 * 那種改動會被人偷偷還原;而這個檔案永遠在這裡。
 *
 * 正常執行時(SELFTEST 為空)這整段是 no-op —— 而且**兩個集合都必須跟著 mode 關掉**。
 * 第一版只把登記表那側 gate 住,漏了 SELFTEST_SKIP:乾淨的執行因此少了 9 個結論,
 * 報告多出 9 筆 probe-not-run。是「乾淨路徑也要跑一次」抓到的 ——
 * 一段宣稱自己是 no-op 的程式碼,在沒有自我驗證時最會說謊。
 */
const SELFTEST = process.env.AI_TP_SELFTEST || ''

const SELFTEST_TARGETS = CONTROLS.filter((c) => !c.exempt).map((c) => baseKey(c.key))

/** 破壞一:抽掉登記項(每隔 7 筆抽 1 筆,散在各頁)。 */
const SELFTEST_DROP = SELFTEST.includes('drop-registry')
  ? new Set(SELFTEST_TARGETS.filter((_, i) => i % 7 === 3))
  : new Set()

/** 破壞二:讓探針不給結論(每隔 11 筆抽 1 筆)。
 *
 * **必須與破壞一錯開**,而這是量出來的不是猜的:兩邊都中的控制項會從登記表裡消失,
 * 而 probe-not-run 那份清單是**遍歷登記表**做出來的 —— 於是它不會出現在 probe-not-run,
 * 只會出現在 no-effect-probe。第一版的兩組目標重疊了 2 筆,self-test 因此報 9/11,
 * 看起來像閘門有盲區。實際上那 2 筆**有被抓到**,只是抓到的是另一種紅燈。 */
const SELFTEST_SKIP = SELFTEST.includes('skip-probes')
  ? new Set(SELFTEST_TARGETS.filter((_, i) => i % 11 === 5 && i % 7 !== 3))
  : new Set()

const REGISTRY = SELFTEST.includes('drop-registry')
  ? buildRegistry(CONTROLS.filter((c) => !SELFTEST_DROP.has(baseKey(c.key))))
  : buildRegistry()

/**
 * 假麥克風是否真的掛上了啟動參數。
 * 由**實際的 args** 推導(不是由 self-test 開關推導):探針的前置條件檢查
 * 要對「這一輪真的用什麼環境量」負責 —— 之後不管誰、為了什麼原因把
 * `--use-file-for-fake-audio-capture` 拿掉,錄音探針都會誠實地降級成
 * unreachable(前置條件未備妥),而不是燒完 24 秒輪詢後把一顆好按鈕記成 dead。
 * 靜音無法區分「收音壞了」與「沒人說話」—— 見 fake-media.mjs 的旗標說明。
 * (宣告在模組層、賦值在 launch():上面的 self-test note 不讀這個值 ——
 *  它在 launch 之前執行,讀到的是初始值而不是這一輪的實況。)
 */
let FAKE_AUDIO_ARMED = true

// 把自己破壞了什麼寫進報告,self-test 才不用在另一支腳本裡重算一遍 ——
// 兩處各算一次,改了一處就會出現「self-test 壞掉」與「self-test 空轉」
// 長得一樣的情況,而那正是這個專案反覆吃虧的地方。
if (SELFTEST) {
  report.note('self-test 破壞', {
    mode: SELFTEST,
    抽掉登記項: [...SELFTEST_DROP],
    探針不給結論: [...SELFTEST_SKIP],
    // drop-fake-audio 是「抽掉啟動旗標」而不是「抽掉清單項」,沒有清單可列。
    // 「旗標真的被抽掉」由 launch() 之後覆寫的「實際啟動含假麥克風」證明,
    // 這裡只記破壞的意圖;實況在 main() 啟動後補記。
    假麥克風旗標已抽掉: SELFTEST.includes('drop-fake-audio')
  })
}

/**
 * 步驟層級的阻擋(整頁進不去、浮層開不起來)。
 * 它不算「某個控制項沒有效果」,所以不進 PROBED;但它必須進報告 ——
 * 一個進不去的頁面如果靜靜地沒量,那份報告的涵蓋率就是假的。
 */
function blocked(name, reason) {
  tally.unverifiable++
  UNVERIFIABLE.push({ name, reason: `前置條件未備妥:${reason}` })
  EFFECTS.push({ name, verdict: 'unverifiable', detail: `前置條件未備妥:${reason}` })
  report.unreached(name, reason)
  return false
}

// ───────────────────────────── 啟動 / 工具 ─────────────────────────────

async function launch() {
  // 假裝置:這一輪最重要的環境改動。理由與「證明了什麼、沒證明什麼」見 fake-media.mjs。
  // self-test 的 drop-fake-audio 破壞:抽掉假麥克風 WAV 旗標(計畫 6(d) 的負向驗證),
  // 錄音探針必須因此落進 unverifiable,而不是繼續綠。
  const args = ['.', ...fakeMediaArgs(SELFTEST.includes('drop-fake-audio') ? { audio: null } : {})]
  FAKE_AUDIO_ARMED = args.some((a) => String(a).startsWith('--use-file-for-fake-audio-capture'))
  const app = await electron.launch({ args, timeout: 60_000 })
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
 * 用側欄真按,不用 __auditForce。
 * audit:states 用強制橋是因為它要窮舉 useState 分支;這支要驗的是
 * 「使用者走這條路有沒有效果」—— 走橋就繞過了真實的點擊路徑,
 * 等於把上一輪抓到的「按鈕存在但路徑不存在」又放回去一次。
 */
/**
 * 側欄標籤 → PageId。**必須與 App.tsx 的 NAV 陣列逐項相同**:這裡多一個,
 * gotoViaSidebar 就會找不到那個按鈕;少一個,側欄上那一頁就永遠沒有導航探針。
 */
const NAV_PAGE = {
  總覽: 'dashboard',
  提詞講稿: 'scripts',
  個人化校準: 'calibration',
  設定: 'settings'
}

/**
 * 導航到某一頁,並**讀回來確認真的在那裡**。
 *
 * 三件事以前是「點完睡 900ms 就當成功」,而每一件都曾經靜靜地失敗:
 *
 *  1. **已經在那一頁時要先跳去別處再回來。**
 *     點側欄上「現在這頁」只是 setPage(同一值),元件不會重新掛載,
 *     所以它讀不到剛剛 seed 進 IndexedDB 的資料。症狀是一整串毫不相干的東西
 *     ——「總覽永遠沒有最近的講稿」、「講稿頁沒掛載?」、「expandSession 沒生效」
 *     —— 而它們全部是同一個原因:頁面手上還是播種之前的那份快照。
 *
 *     注意要去的是**別的一頁**:無條件點「總覽」在目標就是總覽時等於沒離開。
 *     症狀是「開始提詞 / 列表的提詞 兩顆鈕從來沒被列舉到」,而登記表明明有寫。
 *
 *  2. **離開時的確認對話框必須在這裡就收掉,不能留到下一個狀態。**
 *     編輯器有未存變更時,`navigate()` 會 `await confirmDialog(...)` ——
 *     那是**一個還沒完成的導航**。上一版在這裡不管它,等到下一段才
 *     `settleDialogs`,於是 confirm-ok 被按下去時,那個懸而未決的
 *     `setPage('dashboard')` 才落地 —— **而且是在下一個狀態正在列舉的時候**。
 *     症狀是:預覽 modal 的三顆鈕「從沒出現過」,同時畫面上多出五顆
 *     屬於總覽頁的控制項、卻被記成 `scripts|…`。
 *     這種錯在報告裡長得像「登錄表與列舉端不一致」,而真正的成因是一個
 *     **上一狀態遺留下來的 promise**。
 *
 *  3. **回來之後要等 hash 真的變成目標頁。**
 *     否則「導航失敗」與「導航成功但頁面沒讀到資料」在報告裡長得一樣。
 */
async function gotoViaSidebar(main, label) {
  const want = NAV_PAGE[label]
  if (!want) throw new Error(`gotoViaSidebar 收到未知的側欄項目「${label}」`)
  const pageNow = () => main.evaluate(() => location.hash.replace(/^#\/?/, '')).catch(() => '')

  if ((await pageNow()) === want) {
    await main.evaluate((self) => {
      const nav = [...document.querySelectorAll('aside button')]
      const other = nav.find((x) => !x.textContent?.includes(self))
      other?.click()
    }, label)
    // 把「離開」這個動作的後果**在這裡**完整收掉:對話框 + 真正換頁。
    // 少了後半段,confirm-ok 會在下一個狀態列舉的時候才把 navigate() 釋放掉。
    await settleDialogs(main)
    await waitUntil(async () => (await pageNow()) !== want)
  }

  const hit = await main.evaluate((l) => {
    const b = [...document.querySelectorAll('aside button')].find((x) => x.textContent?.includes(l))
    if (!b) return false
    b.click()
    return true
  }, label)
  if (!hit) return false

  /**
   * 切頁時若畫面上有確認框,先把它收拾乾淨 —— 那個遮罩會擋住後面每一個
   * Playwright 點擊(30 秒 timeout 之後整個稽核中止)。
   *
   * 這不是產品的問題,是稽核必須能「從上一動留下的狀態繼續」:上一條探針
   * 為了驗「內容真的有寫進 IndexedDB」而把編輯器弄髒了。
   *
   * 第十一輪之後,**未存變更的切頁不再彈框**:pending 自動存檔會先被沖刷
   * (closeGuard 的 runCloseFlush),沖刷得掉就沒有東西會遺失 —— 所以正常
   * 情況下這裡等不到框,原本的 `keepDialog` 選項因此退役(它要量的那個框
   * 只剩「沖刷失敗」才會出現,而那在健康的機器上造不出來)。
   * settleDialogs 仍然必要,留給兩種真的會出現的框:匯入覆蓋的確認
   * (刻意保留,見 stepDialogs 的檔頭)與上一動留下的殘留。
   */
  await settleDialogs(main)

  /**
   * **等它真的落到目標頁,期間如果跳出確認框就收掉它。**
   *
   * 上一版是「點完 → settleDialogs 一次 → 睡 900ms 就當成功」,而
   * `navigate()` 在編輯器有未存變更時是 `await confirmDialog(...)`:
   * 對話框是 React 非同步渲染的,settleDialogs 有機會在它出現之前就
   * 「確認沒有對話框」而直接返回 —— 於是那個導航懸在半路,hash 永遠不變。
   *
   * 症狀是「點了側欄但 hash 停在 scripts」—— 而那看起來像產品壞了,
   * 實際上是量測端沒把彈出來的確認框按下去。
   */
  let landed = false
  for (let i = 0; i < 20 && !landed; i++) {
    if ((await pageNow()) === want) {
      landed = true
      break
    }
    await settleDialogs(main)
    await sleep(200)
  }
  if (!landed) {
    blocked(`導航:${label}`, `點了側欄但 hash 停在「${await pageNow()}」(預期「${want}」)`)
    return false
  }
  await sleep(500)
  // 第十一輪:提詞浮層的罕用項收在「進階設定」(預設收合)。稽核要逐欄驗它們,
  // 所以到設定頁就先展開 —— 與使用者要調它們時做的事一樣(點「進階設定」)。
  if (want === 'settings') {
    await main
      .evaluate(() => {
        const d = document.querySelector('details[data-settings-advanced]')
        if (d && !d.open) d.querySelector('summary')?.click()
      })
      .catch(() => {})
    await sleep(350)
  }
  return true
}

/**
 * 把上一個探針留下的確認對話框收拾掉(確認 = 放棄變更繼續)。
 * 回傳「剛剛有沒有對話框」—— 有些探針需要知道才能說清楚它量到什麼。
 */
async function settleDialogs(main) {
  let had = false
  for (let i = 0; i < 3; i++) {
    const up = await main.evaluate(() => !!document.querySelector('[role="dialog"][aria-labelledby="confirm-title"]')).catch(() => false)
    if (!up) break
    had = true
    await main
      .evaluate(() => document.querySelector('[data-effect-id="confirm-ok"]')?.click())
      .catch(() => {})
    await sleep(700)
  }
  return had
}

async function shoot(win, label) {
  await win.screenshot({ path: join(OUT, `${label}.png`) }).catch(() => {})
}

/**
 * 現在到底在哪。
 *
 * 為什麼每一個步驟都要印:第一次實跑時,後半段大量控制項都報「找不到」,
 * 而症狀完全無法區分三種可能 —— (a) 頁面不對 (b) 崩潰畫面蓋住了 (c) 視窗換了。
 * 它們的修法完全不同,而只有一行 hash + 一行文字就能分開。**先量再改。**
 */
async function where(main) {
  const info = await main
    .evaluate(() => ({
      hash: location.hash,
      hasAside: !!document.querySelector('aside'),
      crash: !!document.querySelector('[data-testid="crash-screen"]'),
      dialog: !!document.querySelector('[role="dialog"][aria-labelledby="confirm-title"]'),
      head: (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').slice(0, 50)
    }))
    .catch((e) => ({ hash: '(evaluate 失敗)', head: String(e.message).slice(0, 60) }))
  return `${info.hash}${info.hasAside ? '' : ' [無側欄]'}${info.crash ? ' [崩潰畫面]' : ''}${info.dialog ? ' [對話框]' : ''} :: ${info.head}`
}

/**
 * 每一步都隔離。
 *
 * 一個步驟丟出例外時,舊的行為是整個稽核中止 —— 而中止的報告不會產生,
 * 於是我完全看不到「前面已經量到什麼」。更糟的是,一個壞掉的步驟會讓
 * 後面 8 個步驟全部沒跑,而只有一個步驟有問題。
 * 例外記成 step-error(進問題清單),總數一樣會讓 exit code 變 1。
 */
async function step(name, fn) {
  const started = Date.now()
  try {
    await fn()
    console.log(`   ✓ ${name}(${Math.round((Date.now() - started) / 1000)}s)`)
  } catch (err) {
    const msg = String(err?.message || err).split('\n')[0]
    report.add('step-error', name, `這一步沒有跑完:${msg} —— 後面剩下的斷言都沒量到,不是「沒問題」`)
    console.log(`   ✗ ${name} 中止:${msg}`)
  }
}

/**
 * 崩潰畫面會把整個 App 換掉,而且**清掉探針不會自動還原**:
 * ErrorBoundary 一旦抓到錯誤就停在錯誤狀態,除非重載。
 * 這是我第一次實跑把後面 9 個步驟全部變成「找不到控制項」的原因。
 */
async function recoverFromCrash(main) {
  await main.evaluate(() => window.__auditForce?.('crash.clear')).catch(() => {})
  await sleep(600)
  const back = await main
    .evaluate(() => !!document.querySelector('aside') && !document.querySelector('[data-testid="crash-screen"]'))
    .catch(() => false)
  if (back) return true
  console.log('   (崩潰畫面沒有自行還原 —— 重載視窗)')
  await main.reload().catch(() => {})
  for (let i = 0; i < 40; i++) {
    const ok = await main.evaluate(() => !!document.querySelector('aside')).catch(() => false)
    if (ok) return true
    await sleep(250)
  }
  return false
}

/** 從設定資料層讀一個值(點陣式)。證據不取自 DOM。 */
const readSetting = (main, path) =>
  main.evaluate(async (p) => {
    const s = await window.api.getSettings()
    return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), s)
  }, path)

/**
 * 等某個設定值真的變成 `want`,而不是「睡一段時間再猜它應該變了」。
 *
 * 固定 sleep 是量測端最常見的病因:睡太短就量到舊狀態(把正常的控制項報成 dead),
 * 睡太長只是拖慢整支稽核。這裡改成**讀回確認**,並在逾時時回報實際值,
 * 讓「沒變成」變成一則帶證據的資訊而不是一個神祕的假結果。
 *
 * 注意:這只適用於「資料層會變」的狀態閘門。真的有時長語意的等待
 * (debounce 600ms、main 端 1.2s 防抖、提示 6s 淡出)仍然是 sleep ——
 * 那些不是「等狀態變化」,而是「等時間真的過去」。
 */
const waitSetting = async (main, path, want, timeoutMs = 5_000) => {
  const step = 100
  for (let waited = 0; waited <= timeoutMs; waited += step) {
    const got = await readSetting(main, path)
    if (got === want) return { ok: true, got }
    await sleep(step)
  }
  return { ok: false, got: await readSetting(main, path) }
}

/**
 * 顯式把某個設定值設回去,並讀回確認。
 *
 * 為什麼不能用「再點一次」當還原:那只在「下一次點擊真的會翻轉」時才等於還原。
 * 開關的實際狀態若已經不是你預期的那個(被前面的步驟改掉了、或 UI 換了形態),
 * 再點一次是把它推得更歪。這支稽核真的踩過:一個被留在 false 的開關讓後面
 * 的探針永遠等不到狀態,於是三顆按鈕被報成壞掉 ——
 * **量測端自己弄壞狀態,再把後果記在產品帳上。**
 *
 * 這裡刻意**只送葉節點的值**,不把整棵子樹複製回去:main 端是 deepMerge,
 * 所以 `{ overlay: { mirror: before } }` 只動那一個欄位。
 * (先前那版把「目前的值」複製回去,等於什麼都沒還原 —— 這種錯誤不會報錯,
 *  只會讓後面的人類看不懂為什麼狀態沒有回到原點。)
 */
const writeSetting = async (main, path, value) => {
  const segs = path.split('.')
  const leaf = segs.pop()
  const patch = { [segs[0]]: { [leaf]: value } }
  await main.evaluate(async (p) => window.api.setSettings(p), patch)
  return waitSetting(main, path, value)
}

/** 為雲端 STT：把引擎與 baseUrl 真的設成 mock，並讀回來確認。 */
async function ensureSttOnMock(main, stt) {
  const want = `${stt.origin}/v1`
  const got = await main.evaluate(async (url) => {
    await window.api.setSettings({
      stt: { engine: 'cloud', cloud: { baseUrl: url, apiKey: 'mock-key', model: 'mock-whisper' } }
    })
    const s = await window.api.getSettings()
    return { engine: s?.stt?.engine, baseUrl: s?.stt?.cloud?.baseUrl }
  }, want)
  const ok = got.engine === 'cloud' && got.baseUrl === want
  if (!ok) report.note('⚠️ STT mock 前置條件未備妥', got)
  return ok
}

// ─────────────────────── 1. 導航:四個側欄項目 ───────────────────────

/**
 * 每個側欄項目按下去,hash 必須真的換掉,而且 main 的內容必須跟上一頁不同。
 *
 * 為什麼兩個條件都要:hash 換掉但畫面沒換 = 路由更新了、頁面沒重繪
 * (React key 沒換、條件渲染吃掉)—— 使用者看到的是「按了沒反應」,
 * 而只查 hash 的稽核會回報通過。內容相同則是拿到了空殼頁。
 */
async function stepNavigation(main) {
  console.log('步驟 1：四個側欄項目…')
  const PAGES = [
    // h1 是「頁面真的重繪了」的證據(不是空白殼)。這一步跑在**全新的空 profile**上
    // (AI_TP_E2E=1 每次都是新的暫存目錄),所以總覽走的是零資料分支。
    //
    // ⚠️ 這一格原本寫死 h1=「歡迎開始使用」,而 Dashboard.tsx 的 <h1> 是「總覽」
    //    (與側欄標籤同一個字)。那是上一版把「零資料問候」放進 h1 之後留下的
    //    期望值:標題後來改回頁面名稱,探針卻還在等那句問候 —— 於是每一次
    //    稽核都說「頁面標題錯了」,而畫面本身是對的。
    //    零資料這件事現在由**副標**表達(「還沒有講稿。先載入範例稿…」),所以
    //    由 expectText 驗它;h1 只負責驗「頁面有標題、而且重繪了」。
    { label: '總覽', hash: 'dashboard', h1: '總覽', expectText: '還沒有講稿' },
    { label: '提詞講稿', hash: 'scripts', h1: null },
    { label: '個人化校準', hash: 'calibration', h1: '個人化校準' },
    { label: '設定', hash: 'settings', h1: '設定' }
  ]

  let prevText = ''
  for (const p of PAGES) {
    const pr = probe(key('nav', 'button', p.label), '側欄')
    const clicked = await gotoViaSidebar(main, p.label)
    if (!clicked) {
      pr.unreachable(`側欄找不到「${p.label}」`)
      continue
    }
    const { hash, text, h1 } = await main.evaluate(() => ({
      hash: location.hash.replace(/^#\/?/, ''),
      text: (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').trim(),
      h1: (document.querySelector('main h1')?.textContent || '').trim()
    }))

    if (hash !== p.hash) {
      pr.dead(`按下去之後 hash 是「${hash}」,預期「${p.hash}」—— 沒有換頁`)
      continue
    }
    if (prevText && text === prevText) {
      pr.dead(`hash 換成「${p.hash}」但 main 內容與上一頁完全相同 —— 換頁了但沒重繪`)
      continue
    }
    if (p.h1 && h1 !== p.h1) {
      pr.dead(`hash 正確但頁面標題是「${h1}」,預期「${p.h1}」`)
      continue
    }
    // 零資料分支的證據:標題回來之後,「這是最一次都沒有的狀態」只能看副標。
    if (p.expectText && !text.includes(p.expectText)) {
      pr.dead(
        `hash 正確但頁面沒有說「${p.expectText}」—— 零資料分支沒有渲染(內容前 90 字=「${text.slice(0, 90)}」)`
      )
      continue
    }
    // 證據是「另一個容器」(main)的內容,不是被點的那顆側欄鈕。
    pr.works(`hash=${hash} 標題=${h1 || '(此頁無 h1)'} 內容 ${text.length} 字`, EVIDENCE.DOM)
    prevText = text
  }
  // Scripts.tsx 沒有任何 h1 —— 這是「頁面沒有標題」,記成 note 而不是問題:
  // 它不影響能不能走通,但無障礙上頁面應該有標題,值得留檔。
  report.note('無 h1 的頁面', '提詞講稿(Scripts)')
}

// ─────────────────── 2. 設定頁:改值 → 資料層真的變了 ───────────────────

/**
 * 這一組是本支稽核的主菜。
 *
 * 驗證方式:在頁面上真的輸入/點擊 → 從 `window.api.getSettings()` 讀回來比對。
 * 為什麼讀資料層而不是讀輸入框:輸入框的值就是「使用者剛剛打進去的字串」,
 * 它永遠等於自己,量到它等於什麼都沒量。資料層才是「系統真的接受了」。
 *
 * 覆蓋刻意跨到不同型別,因為三種儲存路徑的失效方式不同:
 *   - 文字欄位(debounce)
 *   - 下拉(select,無 debounce)
 *   - 按鈕群(單一切換)
 *   - 開關(role=switch)
 * 只驗其中一種,其他幾種掛掉完全不會被發現。
 */
async function stepSettings(main) {
  console.log('步驟 2：設定頁逐欄驗效果…')
  if (!(await gotoViaSidebar(main, '設定'))) {
    blocked('導航:設定頁', '側欄找不到「設定」')
    return
  }

  /** 這一頁的控制項 key:角色 + 可及名稱,與 effect-inventory 的列舉規則一致。 */
  const K = {
    text: (label) => key('settings', 'input:text', label),
    select: (label) => key('settings', 'select', label),
    button: (label) => key('settings', 'button', label),
    id: (v) => idKey('settings', v)
  }

  /**
 * 下拉:change 事件,沒有 debounce 這條路。
 *
 * **目標值是從 DOM 現有的 option 裡挑一個跟當前值不同的**,不是寫死。
 * 寫死 `Control+Shift+Space` 的結果是 Playwright 等了 30 秒然後中止——
 * 因為那個按鍵組合不在這個欄位的選項裡(各欄位的候選不同)。同一個探針
 * 連續被「綁太死的字串」坑到,所以這裡直接讓頁面自己告訴我有什麼可選。
 */
  const selectField = async (controlKey, aria, path) => {
    const p = probe(controlKey, '設定')
    const before = await readSetting(main, path)
    const el = main.locator(`select[aria-label="${aria}"]`).first()
    if (!(await el.isVisible().catch(() => false))) {
      p.unreachable(`找不到可見的 select[aria-label="${aria}"]`)
      return
    }
    const options = await el.evaluate((s) =>
      [...s.options].map((o) => ({ value: o.value, text: (o.textContent || '').trim() }))
    )
    // 必須挑一個「跟現值不同」的:挑相同的話,資料層不變會被誤判成「有生效」。
    const target = options.find((o) => o.value !== before)
    if (!target) {
      p.unreachable(`${aria} 只有一個選項(${JSON.stringify(options)}),無法驗證「改變」`)
      return
    }
    await el.selectOption(target.value)
    await sleep(800)
    const after = await readSetting(main, path)
    if (after === target.value) {
      p.works(`${path}: ${JSON.stringify(before)} → ${JSON.stringify(after)}(${target.text})`, EVIDENCE.DATA)
    } else {
      p.dead(
        `把 ${aria} 改成 ${JSON.stringify(target.text)} 之後,資料層的 ${path} 是 ${JSON.stringify(after)}(原本 ${JSON.stringify(before)})`
      )
    }
  }

  /*
   * 這裡曾經有一個 toggleSwitch(controlKey, labelText, path),從未被呼叫。
   * 真正執行開關探針的是下面 SWITCHES 那個迴圈(用同一個「按文字找」的方法,
   * 但讀回確認取代了 sleep,並且多記了一層可見性判斷)。
   *
   * 留下這段註解是因為那個函式裡記錄的是這支稽核最貴的一課:**頁面上有 8 個
   * role=switch。** 第一版用 `[role="switch"]` 的 .first(),量到的是頁面上第一個
   * 開關(鏡像模式),而斷言讀的是 `scenario.aiModeEnabled` —— 點 A 開關卻斷言 B 值,
   * 報出「aria 翻了但資料沒翻」的**假缺陷**。開關探針必須按文字找。
   */

  // 這裡原本有一條「Ollama 位址」文字欄位的探針(逐字輸入 → 等 debounce → 讀回)。
  // 那個欄位住在已經移除的「AI 助理」區,所以連它的 helper(`textField`)一起
  // 拿掉了 —— 辨識引擎的三個雲端欄位現在由 stepSettingsExtra 的 idField 逐欄驗。

  // 下拉(無 debounce)。熱鍵欄位**也是 select 不是 input** —— 我第一版用
  // input[aria-label="播放 / 暫停"] 去找,量到「欄位不存在」,差點誤判成
  // 「熱鍵設定整個不見了」。那是量測端的元素型別錯誤,不是產品缺陷。
  // 目標值必須跟預設不同,否則「沒變」會被誤判成通過。
  // 五個熱鍵下拉 + 兩個辨識下拉。*每一欄都要各驗一次* —— 它們共用一個
  // update 路徑,但共用的路徑若把參數寫死(例如都寫成 playPause),
  // 只有一欄會看得出來。
  await selectField(K.select('顯示 / 隱藏浮層'), '顯示 / 隱藏浮層', 'hotkeys.toggleOverlay')
  await selectField(K.select('隱藏浮層'), '隱藏浮層', 'hotkeys.hideOverlay')
  await selectField(K.select('播放 / 暫停'), '播放 / 暫停', 'hotkeys.playPause')
  await selectField(K.select('加快語速'), '加快語速', 'hotkeys.speedUp')
  await selectField(K.select('減慢語速'), '減慢語速', 'hotkeys.speedDown')
  await selectField(K.select('上一章'), '上一章', 'hotkeys.prevChapter')
  await selectField(K.select('下一章'), '下一章', 'hotkeys.nextChapter')
  await selectField(K.select('語言'), '語言', 'stt.language')
  await selectField(K.select('本地模型'), '本地模型', 'stt.localModel')

  // 按鈕群(單一切換)。四族原本都在這裡驗:AI 供應商(provider)、
  // Panic framing(panic-mode)、場景情境(scene)。三族都住在已經移除的
  // 「AI 助理」區,連 buttonGroup 這個 helper 也一起拿掉了。
  //
  // 它留下的那一課還在,而且不只適用於這裡:場景那一段的註解寫著
  // 「**不能只按第一顆** —— 預設值就是 interview,而按鈕順序不保證第一顆
  // 是別的場景。按到本來就選中的那顆時資料層當然不變,會被誤判成
  // 「按了沒反應」」(所以它逐顆試到真的換掉為止),
  // 以及「情境按鈕是非同步回來之後才 render 的,只查一次會得到 0 而報
  // 「前置條件未備妥」—— 那只是量測端早到了 200ms」。
  // 現存這一頁的按鈕群是 `stt-engine` 與顯示模式,它們同樣按 id 認人。

  // 開關:role=switch 的逐個驗證在 stepSettingsExtra(它們共用 data-effect-id=switch)。

  // 這裡原本還有一條「打完金鑰不必 blur 就落盤」的回歸探針(AI 助理的 API Key)。
  // 那一區已經移除,而它守的那個真缺陷仍然由 stepSettingsExtra 的金鑰迴圈守著
  // (stt-api-key 走同一條 onChange → debounce 落盤的路徑)。
  // 那段註解值得留著,因為它的兩個教訓不是關於那個欄位的:
  //   1. 同一頁有兩個可及名稱完全相同的「API Key」時,一定要用 data-effect-id
  //      定位 —— 用 `.first()` 會填進前一欄、斷言後一欄,而金鑰永遠是 null。
  //   2. 切分支之後欄位是下一個 render 才出現的,只查一次會得到「沒有渲染」,
  //      而實際上只是量測端早到了 200ms(報告會把它記成未驗)。

  // 頁首的區塊目錄(七顆 chip,共用 data-effect-id=settings-toc)。
  //
  // 這一頁是七個區塊的單一長捲頁,而那條目錄是唯一的索引 —— 按下去必須真的捲,
  // 否則使用者以為自己在用索引,實際上站在原地。效果不讀 chip 自己的 class
  // (那是 UI 的自我宣稱),而是讀 main 的 scrollTop:畫面上真的動了。
  //
  // 挑**最後一顆**(疑難排解):它的目標最遠、捲動量最大,而且是最常被找的一區。
  // smooth scroll 是漸進的,所以判準用「等它穩定下來」而不是「等一個固定時間」
  // —— 後者會在慢一點的機器上量到中途值(audit-states 上一輪就是這樣誤判的)。
  const pToc = probe(K.id('settings-toc'), '設定')
  const tocCount = await main.evaluate(
    () => document.querySelectorAll('[data-effect-id="settings-toc"]').length
  )
  if (tocCount === 0) {
    pToc.unreachable('設定頁沒有區塊目錄的 chip')
  } else {
    const tocBefore = await main.evaluate(() => Math.round(document.querySelector('main')?.scrollTop ?? -1))
    const tocClicked = await clickEffectId(main, 'settings-toc', tocCount - 1)
    if (tocClicked !== true) {
      pToc.unreachable(`第 ${tocCount} 顆目錄 chip 點不到(clicked=${JSON.stringify(tocClicked)})`)
    } else {
      let tocLast = -1
      let tocStable = 0
      for (let i = 0; i < 40 && tocStable < 3; i++) {
        await sleep(120)
        const now = await main.evaluate(() => Math.round(document.querySelector('main')?.scrollTop ?? -1))
        tocStable = now === tocLast ? tocStable + 1 : 0
        tocLast = now
      }
      if (tocLast > tocBefore) {
        pToc.works(`按最後一顆 chip:main.scrollTop ${tocBefore} → ${tocLast}`, EVIDENCE.GEOMETRY)
      } else {
        pToc.dead(
          `按了目錄最後一顆 chip 之後 main.scrollTop 還是 ${tocLast}(原本 ${tocBefore})—— 目錄沒有捲動頁面`
        )
      }
      // 還原:後面的步驟不該繼承「主區被捲到最下面」這個狀態。
      await main.evaluate(() => {
        const m = document.querySelector('main')
        if (m) m.scrollTop = 0
      })
      await sleep(200)
    }
  }
  // --- 新控制項探針(第五輪) ---
  {
    const pReset = probe(key('settings', 'button', '重設一次性提示'), '設定')
    await main.evaluate(() => { try { localStorage.setItem('rec-countdown-off', '1') } catch (_e) { /* ignore */ } try { localStorage.setItem('ai-tp.overlay-hint.off', '1') } catch (_e2) { /* ignore */ } })
    const clicked = await clickText(main, '重設一次性提示')
    if (clicked !== true) { pReset.unreachable('找不到重設按鈕') } else {
      const cleared = await main.evaluate(() => !localStorage.getItem('rec-countdown-off') && !localStorage.getItem('ai-tp.overlay-hint.off'))
      if (cleared) { pReset.works('鍵被清掉', EVIDENCE.DATA) } else { pReset.dead('鍵還在') }
    }
  }
  {
    const pManual = probe(key('settings', 'button', '手動覆寫'), '設定')
    const clicked = await clickText(main, '手動覆寫')
    if (clicked !== true) { pManual.unreachable('找不到手動覆寫') } else {
      const vis = await main.evaluate(() => !!document.querySelector('input[aria-label*="手動覆寫螢幕"]'))
      if (vis) { pManual.works('DPI 欄出現', EVIDENCE.DOM) } else { pManual.dead('欄沒出現') }
    }
  }
  // 螢幕實體尺寸:對角線 → 套用、手動 dpi 欄。斷言落在資料層(localStorage 'screen-dpi'),
  // 驗完按「還原 96dpi 假設」清掉,不影響後續探針。
  {
    const box = main.locator('[data-testid="dpi-verify"]').first()
    const readDpi = () => main.evaluate(() => { try { return JSON.parse(localStorage.getItem('screen-dpi') || 'null') } catch { return null } })
    const pDiag = probe(key('settings', 'input:number', '螢幕對角線，單位英寸'), '設定')
    const pApply = probe(key('settings', 'button', '套用'), '設定')
    const diag = box.locator('input[aria-label="螢幕對角線，單位英寸"]').first()
    if (!(await diag.isVisible().catch(() => false))) {
      pDiag.unreachable('對角線欄沒有出現(手動覆寫未展開)')
      pApply.unreachable('對角線欄沒有出現(手動覆寫未展開)')
    } else {
      await diag.fill('24')
      await box.locator('button', { hasText: '套用' }).first().click().catch(() => {})
      await sleep(300)
      const d = await readDpi()
      if (d && d.source !== 'assumed' && Number.isFinite(d.cssDpi) && d.cssDpi > 0) {
        pDiag.works(`填 24 英寸後換算出 ${Math.round(d.cssDpi)} dpi`, EVIDENCE.DATA)
        pApply.works(`screen-dpi 寫入 ${JSON.stringify(d)}`, EVIDENCE.DATA)
      } else {
        pDiag.dead(`填 24 英寸並按套用後 screen-dpi=${JSON.stringify(d)}`)
        pApply.dead(`按套用後 screen-dpi=${JSON.stringify(d)}`)
      }
    }
    const pDpi = probe(key('settings', 'input:number', '手動覆寫螢幕 dpi'), '設定')
    const dpiIn = box.locator('input[aria-label="手動覆寫螢幕 dpi"]').first()
    if (!(await dpiIn.isVisible().catch(() => false))) {
      pDpi.unreachable('手動 dpi 欄沒有出現')
    } else {
      await dpiIn.fill('123')
      await box.locator('button', { hasText: '手動覆寫' }).last().click().catch(() => {})
      await sleep(300)
      const d = await readDpi()
      if (d && d.cssDpi === 123 && d.source === 'manual') pDpi.works('screen-dpi = 123(manual)', EVIDENCE.DATA)
      else pDpi.dead(`填 123 並按手動覆寫後 screen-dpi=${JSON.stringify(d)}`)
    }
    await box.locator('button', { hasText: '還原 96dpi 假設' }).first().click().catch(() => {})
    await sleep(200)
  }
}

// ─────────── 3. 熱鍵:OS 層級,DOM 量不到,但「註冊失敗」能量 ───────────

/**
 * 全域熱鍵是特別值得查的一項:一個壞掉的熱鍵在任何 DOM 稽核裡都長得
 * 跟正常的一模一樣 —— 按鈕在、字串對、存檔成功,但按下去什麼都不發生。
 *
 * **斷言的不是「有沒有衝突」,而是「有衝突時使用者會不會被告知」。**
 * 這個區別很重要:
 *   - 「沒有衝突」是環境的運氣。乾淨的 CI 上永遠綠,但什麼都沒證明。
 *   - 「衝突時有沒有提示」是產品的行為,在任何環境下都該成立。
 * 而且熱鍵被佔用是使用者**改得掉**的(換一個組合),前提是他知道。
 * 所以真正該守的是「不能默默失效」。
 *
 * 這條是本專案的第四個假綠燈:修之前 `hotkeyConflicts` 只有稽核腳本自己讀過,
 * renderer 裡沒有任何一行提到它 —— 使用者設定頁寫著「任何應用程式上方都有效」,
 * 而他挑的組合可能根本沒註冊上來,而且沒有任何地方會說。
 */
async function stepHotkeys(main) {
  console.log('步驟 3：全域熱鍵註冊…')
  const info = await main.evaluate(async () => {
    try {
      return (await window.api.appInfo?.()) ?? null
    } catch {
      return null
    }
  })
  if (!info || !Array.isArray(info.hotkeyConflicts)) {
    probe(key('settings', 'button', '熱鍵註冊狀態'), '全域熱鍵').unreachable(
      'appInfo 沒有回傳 hotkeyConflicts 欄位,量不到'
    )
    return
  }
  const s = await readSetting(main, 'hotkeys')
  const total = Object.keys(s ?? {}).length
  const conflicts = info.hotkeyConflicts
  report.note('熱鍵總數', total)
  report.note('熱鍵衝突', conflicts)

  const hotkeyProbe = probe(key('settings', 'button', '熱鍵註冊狀態'), '全域熱鍵')
  if (conflicts.length === 0) {
    hotkeyProbe.works(
      `${total} 個熱鍵全部註冊成功(這個環境沒有衝突,所以只能驗到「沒事時正常」)`,
      EVIDENCE.DATA
    )
    return
  }

  // 有衝突 → 設定頁必須把每一顆都指出來。
  await gotoViaSidebar(main, '設定')
  const alert = await main.evaluate(() => {
    const el = document.querySelector('[role="alert"]')
    return el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : null
  })
  const missing = conflicts.filter((k) => !alert || !alert.includes(k.replaceAll('Control', 'Ctrl')))
  if (!alert) {
    hotkeyProbe.dead(
      `${conflicts.length}/${total} 個熱鍵註冊失敗(${conflicts.join('、')})` +
        ',但設定頁完全沒有提示 —— 使用者按下去不會有任何反應,而且無從得知原因'
    )
  } else if (missing.length) {
    // 詳細訊息裡**一定要帶上實際看到的文字**。
    // 上一輪只寫了「沒提到這幾顆」,而沒有那句的話,一條真的缺陷與一條量測錯誤
    // (例如我讀到另一個區塊)在報告裡長得一模一樣。
    hotkeyProbe.dead(
      `設定頁有提示,但沒提到這幾顆: ${missing.join('、')}。只列一部分等於讓人以為其餘的是好的。` +
        `(畫面上的提示原文:${JSON.stringify(String(alert).slice(0, 200))})`
    )
  } else {
    hotkeyProbe.works(
      `${conflicts.length}/${total} 個註冊失敗(${conflicts.join('、')}),設定頁逐顆指出`,
      EVIDENCE.DATA
    )
  }

  /**
   * (c) 新鮮度 —— 「改了之後警告要跟著改」。
   *
   * 為什麼要單獨驗這一件:
   *   在這之前,設定頁只在 **mount 時**讀一次 `appInfo().hotkeyConflicts`。
   *   於是使用者在這一頁把衝突的那顆熱鍵改掉,main 重新註冊也重新記了,但畫面上的
   *   警告還停在**舊的組合**——而且因為反查擁有者時已經對不上,它連「這是哪個功能」
   *   都說不出來。看到自己的舊組合被列在那裡,人的結論是「跟我無關」。
   *   上面的比對抓不到這件事:它是在「剛進頁面」時量的,而那個時機永遠是新的。
   *
   * 所以這裡**真的去改一顆下拉**,只看兩件事:換過的那一顆要以新值出現、
   * 舊值要消失。驗的是「警告與現況同步」,而不是某個字串在不在。
   */
  const norm = (k) => String(k).replaceAll('Control', 'Ctrl')
  const changed = conflicts.includes(s.toggleOverlay)
  if (changed) {
    const options = await main.evaluate(() => {
      const sel = document.querySelector('select[aria-label="顯示 / 隱藏浮層"]')
      return sel ? [...sel.options].map((o) => o.value) : []
    })
    const target = options.find((o) => o !== s.toggleOverlay)
    if (!target) {
      report.note('熱鍵新鮮度', '只有一個選項,無法驗「改了之後警告跟著改」')
    } else {
      await main
        .evaluate((v) => {
          const sel = document.querySelector('select[aria-label="顯示 / 隱藏浮層"]')
          if (!sel) return false
          sel.value = v
          sel.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        }, target)
        .catch(() => false)
      await sleep(1800)
      const next = await main.evaluate(async () => {
        const info = await window.api.appInfo()
        const el = document.querySelector('[role="alert"]')
        return { conflicts: info.hotkeyConflicts, alert: el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : null }
      })
      const stale = conflicts.filter((k) => !next.conflicts.includes(k))
      const staleShown = stale.filter((k) => next.alert?.includes(norm(k)))
      const missingNow = next.conflicts.filter((k) => !next.alert?.includes(norm(k)))
      if (stale.length === 0) {
        report.note('熱鍵新鮮度', `改成 ${target} 之後衝突名單不變(${next.conflicts.join('、')}),這一輪量不到「舊值要消失」`)
      } else if (staleShown.length === 0 && missingNow.length === 0) {
        report.note(
          '熱鍵新鮮度',
          `改成 ${target} → 警告清單同步更新(舊值 ${stale.join('、')} 已消失,新值逐顆列出)`
        )
      } else {
        hotkeyProbe.dead(
          `把「顯示 / 隱藏浮層」改成 ${target} 之後,警告清單與現況不同步:` +
            `已不再是衝突卻還列著 ${JSON.stringify(staleShown)}、該列而未列 ${JSON.stringify(missingNow)}` +
            `(畫面原文:${JSON.stringify(String(next.alert).slice(0, 160))})`
        )
      }
    }
  }
}

/**
 * 更新待安裝橫幅(2026-10-03 第二輪新增)。
 *
 * 為什麼要一個新的步驟而不是把它併進設定頁:
 *   這一輪把橫幅從設定頁搬到 App 層,因為它本來只長在一個使用者幾乎不會為了
 *   「看看有沒有更新」而開啟的頁面上 —— 而 electron-updater 會在他下次關閉
 *   App 時默默裝掉它。搬到之後它是一個**跨頁面的橫幅**,而「它到底在不在」
 *   變成每一頁都在做的宣稱。這一條量那個宣稱。
 *
 * 為什麼要先問「有沒有真的下載更新」而不是直接按:
 *   真實的更新事件在稽核環境不會發生,所以這兩顆鈕**從來沒有被列舉過** ——
 *   一個只存在五秒鐘的橫幅,錯過那五秒鐘就等於從未被量過。用稽核橋
 *   `update.downloaded` 把它排出來,量的是「它真的會告知,而且兩顆鈕都有作用」。
 *
 * 「重新啟動以更新」這顆按下去會真的 app.relaunch()+quit,結束稽核本身 ——
 * 所以它登錄為 DESTRUCTIVE_WINDOW 豁免。**因此這一支只量「稍後」**,
 * 而「橫幅會不會出現」那件事掛在「稍後」這顆上:按不到就是橫幅沒渲染,
 * 這是同一個失效。
 */
async function stepUpdateBanner(main) {
  console.log('步驟：更新待安裝橫幅(全域)…')
  const pDismiss = probe(idKey('update', 'update-dismiss'), '更新橫幅')
  const pReentry = probe(idKey('update', 'update-reentry'), '更新橫幅')

  // 前置:先確認這顆橫幅真的沒有畫出來(沒有待安裝的更新時它必須不存在)
  await gotoViaSidebar(main, '總覽')
  await sleep(500)
  const before = await main.evaluate(() => !!document.querySelector('[data-update-banner]'))
  if (before) {
    // 不是錯,但要講清楚:量到的會是「橫幅已經在」而不是「我們把它排出來」
    report.note('更新橫幅', '量測開始時橫幅已經在畫面上(前一輪遺留或真的有更新)')
  }

  const forced = await main.evaluate(async () => {
    const r = await window.__auditForce?.('update.downloaded', '9.9.9-audit')
    return r?.ok === true ? { ok: true } : { ok: false, error: r?.error ?? 'ok=false', names: r?.names ?? [] }
  })
  if (!forced.ok) {
    pDismiss.unreachable(
      `update.downloaded 稽核橋未生效(${forced.error};已註冊=${(forced.names || []).join(',') || '(空)'})`
    )
    return
  }
  await sleep(600)

  const shown = await main.evaluate(() => {
    const banner = document.querySelector('[data-update-banner]')
    return {
      present: !!banner,
      text: (banner?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      buttons: [...document.querySelectorAll('[data-update-banner] button')].map((b) => ({
        id: b.getAttribute('data-effect-id'),
        text: (b.textContent || '').trim()
      }))
    }
  })
  if (!shown.present) {
    pDismiss.dead(
      '強制了「已下載更新」但畫面上沒有 [data-update-banner] —— 一則提示長在使用者不去的地方就等於不存在,' +
        '而 updater 會在他關閉 App 時默默裝掉它'
    )
    return
  }
  if (!shown.buttons.some((b) => b.id === 'update-dismiss')) {
    pDismiss.dead(`橫幅只渲染出 ${JSON.stringify(shown.buttons)} —— 使用者沒有可執行的下一步`)
    return
  }
  report.note('更新橫幅（總覽頁）', shown.text)

  // 「稍後」的效果是橫幅真的消失 —— 被點元素**以外**的元素變了,所以是 dom-container
  await gotoViaSidebar(main, '設定')
  await sleep(500)
  const stillThere = await main.evaluate(() => !!document.querySelector('[data-update-banner]'))
  if (!stillThere) {
    // 走到設定頁就消失了 = 「跨頁面」這個宣稱不成立(它其實還是只住在設定頁)
    pDismiss.dead('切到設定頁之後橫幅就不見了 —— 它仍然是設定頁專屬的,而不是全域的')
  } else {
    const clicked = await clickEffectId(main, 'update-dismiss')
    await sleep(500)
    const after = await main.evaluate(() => !!document.querySelector('[data-update-banner]'))
    if (clicked !== true) {
      pDismiss.unreachable(`按不了 update-dismiss(${clicked})`)
    } else if (after) {
      pDismiss.dead('按了「稍後」但橫幅還在畫面上 —— 使用者會以為它沒有作用')
    } else {
      pDismiss.works('「稍後」真的把橫幅收掉(換頁之後仍維持關閉)', EVIDENCE.DOM)
    }
  }

  // 「稍後」之後的復原入口(側欄):dismiss 把橫幅收掉之後,
  // 「已下載更新」這個事實還在(autoInstallOnAppQuit 還沒跑),側欄必須接手
  // 顯示它 —— 否則 dismiss 之後到 App 重啟之前,整個 App 沒有任何地方
  // 提醒使用者「關掉就會換版本」。這一層是**接線**檢查:條件函式
  // (updateEntryVisible)本身的邏輯由單元測試釘住,這裡量的是 App 真的
  // 用它渲染了側欄入口。
  {
    await sleep(400)
    const reentry = await main.evaluate(() => {
      const el = document.querySelector('[data-effect-id="update-reentry"]')
      return {
        present: !!el,
        text: (el?.textContent || '').replace(/\s+/g, ' ').trim(),
        version: /v([\w.-]+)/.exec(el?.textContent || '')?.[1] ?? null,
        inSidebar: !!el?.closest('aside')
      }
    })
    if (!reentry.present) {
      pReentry.dead('按了「稍後」之後側欄沒有出現復原入口 —— 「已下載更新」從畫面徹底消失,' +
        '而下次退出時 autoInstallOnAppQuit 會默默裝掉它(等於把關掉 App 當成同意安裝)')
    } else if (!reentry.inSidebar) {
      pReentry.dead('復原入口渲染了但不在側欄裡 —— 換頁後它不會一直跟著使用者')
    } else if (!reentry.version) {
      pReentry.dead(`側欄入口沒有版本號(文字:「${reentry.text}」)—— 使用者無從知道要裝的是什麼`)
    } else {
      pReentry.works(`dismiss 後側欄出現入口「${reentry.text}」(在側欄內,含版本 v${reentry.version})`, EVIDENCE.DOM)
    }
  }

  // 收尾:清掉覆寫,後面的狀態不該繼承這則提示
  await main.evaluate(() => window.__auditForce?.('update.downloaded', null)).catch(() => {})
  await sleep(400)
}

// ─────────────── 4. 浮層:證據全部取自另一個視窗 ───────────────

/**
 * 這一組的證據一律來自**另一個 Electron 視窗的 DOM + 資料層**,不是主視窗。
 * 主視窗按下「開始提詞」之後內容才會送到浮層 —— 那條路徑壞掉時,主視窗裡
 * 所有東西都正常(有講稿、有按鈕、有回饋),只有使用者看著空白。
 *
 * 下面每一條都是照著**實測**到的 DOM 寫的,不是照著猜的:
 *   - 預設形態是 expanded(overlay.compact=false),所以「展開完整面板」鈕
 *     **在預設狀態下不存在**(那是藥丸形態的鈕)。我第一版假設預設是藥丸,
 *     於是「找不到鈕」被記成缺陷 —— 那是量測端的錯誤,不是產品缺陷。
 *   - 播放鈕的 title 是「暫停(空白鍵)」,不是「暫停」。用精確比對會永遠點不到。
 *   - 捲動容器沒有專屬屬性,只能挑 (scrollHeight - clientHeight) 最大的那個。
 *     用 [class*=overflow-y-auto] 會命中別的容器,量到 10px 的假捲動距離。
 *   - 講稿太短時整份內容只有 10px 可捲 —— 「播放 2.6 秒沒動」是合理的。
 *     所以這裡放 60 句,實測可捲動距離 ~3295px。
 *
 * 播放/暫停不用「按鈕 icon 換了」當證據 —— 那是 UI 在說它生效了。
 * 用的是**可讀的幾何量**:捲動位置有沒有前進、前進後有沒有停下。
 */
/** 浮層控制項的 key。無法驗時要逐顆記 unreachable,不能只記一筆「浮層」。 */
/**
 * 依**收斂後的 title** 找控制項。
 *
 * 為什麼不能再用 `startsWith(prefix)`:
 *   浮層的 title 帶著快捷鍵與狀態(「關閉(快捷鍵)」、「語速 -（1×＝…）」),
 *   字首比對會把「關閉(快捷鍵)」與另一顆同樣以「關閉」開頭的鈕混成一顆,
 *   於是探針點的是別顆、斷言的卻是「浮層收起來了沒」—— 量到的
 *   「按了關閉但浮層還在」是一個**量測錯誤被記成產品缺陷**。收斂規則
 *   (normalizeTitle)與列舉端完全同一份,兩邊不會漂移。
 */
/**
 * 浮層種子共用的捲動內容。**只有一份** —— 內容字串一變就會觸發浮層的
 * 自動播放(onOverlayLoadScript 設 autoPlayRef,content 變化的 effect 消費它),
 * 而種子之間共用同一份內容正是為了「重新播種不改變播放狀態」。
 * 各處各寫一份的話,漂移的症狀是「某個浮層狀態莫名變成播放中」
 * (實測:state-unreached)。
 */
const SEED_SCROLL_CONTENT = Array.from(
  { length: 40 },
  (_, i) => `第 ${i + 1} 句:這是一段夠長的內容,捲動位置才量得出來。`
).join('\n')

const clickByTitle = (win, title, opts = {}) =>
  win.evaluate(
    async ({ t, scope }) => {
      const root = scope ? document.querySelector(scope) : document
      if (!root) return false
      const norm = (s) => (s || '').replace(/\s+/g, ' ').trim()
      const cut = (s) => {
        const raw = norm(s)
        const c = raw.split(/[（(:：]/)[0].trim()
        return c.length >= 2 ? c : raw
      }
      const find = () => [...root.querySelectorAll('button,[role=button]')].find((x) => cut(x.getAttribute('title')) === t)
      let b = find()
      // 浮層的次要按鈕(字級、鏡像、置頂置中、主視窗、貼鏡、擷取隱形、穿透、回到開頭)收在「更多」選單裡:
      // 找不到就先打開選單再找(選單關著時 DOM 裡沒有它們)。
      if (!b && !document.querySelector('[data-more-popover]')) {
        const trigger = document.querySelector('[data-more-trigger]')
        if (trigger) {
          trigger.click()
          for (let i = 0; i < 20 && !b; i++) {
            await new Promise((r) => setTimeout(r, 50))
            b = find()
          }
        }
      }
      if (!b) return false
      if (b.disabled) return 'disabled'
      b.click()
      return true
    },
    { t: normalizeTitle(title), scope: opts.scope ?? null }
  )

const OVERLAY_KEYS = [
  '播放',
  '暫停',
  '收合成精簡列',
  '展開完整面板',
  '速度 +',
  '速度 -',
  '模式',
  '字體放大',
  '字體縮小'
].map((n) => key('overlay', 'button', n))

function markOverlay(keys, verdict, reason) {
  for (const k of keys) {
    // **未登記的 key 不得中止整個步驟。**
    // probe() 對沒登記的 key 回傳 undefined，而 `undefined[verdict](...)` 會丟
    // TypeError —— 這個例外會讓整個 step 中止，後面十幾個斷言全部沒量到，
    // 而報告裡看起來像「那些項目沒問題」。實測就是這樣：浮層工具列那一輪
    // 中止在這裡，問題數反而比中止前少。
    const p = probe(k, '浮層')
    if (!p || typeof p[verdict] !== 'function') {
      report.add(
        'unregistered-probe-key',
        '浮層',
        `markOverlay 拿到未登記的 key「${k}」(${verdict})。` +
          '它沒有被量到,但更重要的是它讓整個步驟中止 —— 先把 key 登記進 effect-inventory。'
      )
      continue
    }
    p[verdict](reason)
  }
}

async function stepOverlay(app, main) {
  console.log('步驟 4：浮層控制逐條驗效果…')
  if (!(await gotoViaSidebar(main, '提詞講稿'))) {
    markOverlay(OVERLAY_KEYS, 'unreachable', '側欄找不到「提詞講稿」')
    return
  }

  const pStart = probe(key('scripts', 'button', '開始提詞'), '開始提詞')
  const made = await main.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => x.textContent?.includes('新講稿'))
    if (!b) return false
    b.click()
    return true
  })
  if (!made) {
    markOverlay(OVERLAY_KEYS, 'unreachable', '找不到「新講稿」按鈕,無法準備提詞內容')
    return
  }
  await sleep(1000)

  // 夠長才捲得動。短講稿的實測可捲動距離只有 10px,會讓「沒動」變成正常現象。
  const LONG = Array.from(
    { length: 60 },
    (_, i) => `第 ${i + 1} 句:開會時我會照著這一段念下去,內容夠長才捲得動。`
  ).join('\n')
  await main
    .locator('textarea')
    .first()
    .fill(LONG)
    .catch(() => {})
  await sleep(800)

  const launched = await main.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => x.textContent?.includes('開始提詞'))
    if (!b) return { ok: false, why: '找不到「開始提詞」按鈕' }
    // 內容沒進去時這顆鈕是 disabled 的。直接 click() 不會報錯也不會開浮層 ——
    // 上一輪就是這樣去讀到一個**舊的/其他的**浮層視窗,拆解出一堆誤導的訊息。
    if (b.disabled) return { ok: false, why: '「開始提詞」是 disabled(編輯區內容是空的),本輪的輸入沒進去' }
    b.click()
    return { ok: true }
  })
  if (!launched.ok) {
    pStart.unreachable(launched.why)
    markOverlay(OVERLAY_KEYS, 'unreachable', launched.why)
    return
  }
  await sleep(2500)

  /**
   * 浮層視窗要**依 URL 認**,不能只用「不是主視窗的那一個」。
   * 主程序在啟動時就會建一個隱藏的浮層視窗,而 `app.windows()` 包含不可見的
   * 那些 —— 只看「不等於 main」的話,任何時候都「找得到浮層」,
   * 連「根本沒開起來」的時候也一樣。
   */
  const overlayWindows = () => app.windows().filter((w) => w !== main && /overlay/i.test(w.url()))
  const overlay = overlayWindows()[0]
  if (!overlay) {
    const urls = app.windows().map((w) => w.url())
    pStart.dead(`按下去之後沒有任何浮層視窗(現有視窗:${urls.join(' , ')})`)
    markOverlay(OVERLAY_KEYS, 'unreachable', '開始提詞沒有開啟浮層')
    return
  }
  await overlay.waitForLoadState('domcontentloaded').catch(() => {})
  await sleep(1200)

  // (a) 內容有沒有真的送到浮層 —— 這是上一輪補上的那條
  // textContent:同 stepScripts 的理由 —— 被裁切的內容在 innerText 裡看不到,
  // 而這裡要問的是「內容有沒有送到」,不是「使用者看到幾行」。
  const text = await overlay.evaluate(() => document.body?.textContent || '').catch(() => '')
  if (text.includes(LONG.slice(0, 14))) {
    // 證據是**另一個視窗**的文字:“開始提詞”這顆鈕自己宣稱了什麼不重要,
    // 重要的是使用者眼前那個視窗裡真的出現了剛剛打的那段話。
    pStart.works(`命中前 14 字:${JSON.stringify(LONG.slice(0, 14))}`, EVIDENCE.OTHER_WINDOW)
  } else {
    pStart.dead(
      `浮層開了,但裡面沒有剛剛輸入的講稿。實際文字前 60 字:${JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 60))}`
    )
    markOverlay(OVERLAY_KEYS, 'unreachable', '浮層沒有帶到講稿內容,後續控制項量了沒意義')
    return // 內容都不對,後面的控制項量了沒意義
  }

  /**
   * 浮層側的可觀察量。捲動容器用「可捲動距離最大的元素」判定,
   * 因為浮層裡有多個 overflow 容器,取第一個會量到捲不動的那個。
   */
  const geo = () =>
    overlay
      .evaluate(() => {
        let sc = null
        let best = 20 // 門檻:小於 20px 的不算捲動容器
        for (const e of document.querySelectorAll('*')) {
          const d = e.scrollHeight - e.clientHeight
          if (d > best) {
            best = d
            sc = e
          }
        }
        const track = document.querySelector('[data-overlay-progress="1"]')
        return {
          surface: document.querySelector('[data-overlay-surface]')?.getAttribute('data-overlay-surface') ?? null,
          scrollTop: sc ? Math.round(sc.scrollTop) : null,
          scrollMax: sc ? Math.round(best) : null,
          progress: track ? track.style.width : null
        }
      })
      .catch(() => ({}))

  /**
   * 浮層按鈕:依**收斂後的 title** 比對(實測是「暫停(空白鍵)」這種帶註解的字串)。
   * 收斂規則與列舉端共用 normalizeTitle —— 字首比對會誤中別的按鈕,
   * 而那個錯誤會長得像產品缺陷(見 clickByTitle 的註解)。
   */
  const clickOverlay = (title) => clickByTitle(overlay, title)

  const overlayTitle = (title) =>
    overlay
      .evaluate(
        async (t) => {
          // 次要按鈕收在「更多」選單:找不到就先打開(見 clickByTitle)
          if (!document.querySelector('[data-more-popover]')) {
            const trigger = document.querySelector('[data-more-trigger]')
            if (trigger) {
              trigger.click()
              await new Promise((r) => setTimeout(r, 250))
            }
          }
          return [...document.querySelectorAll('button[title]')]
            .map((x) => x.getAttribute('title') || '')
            .find((x) => {
              const raw = x.replace(/\s+/g, ' ').trim()
              const cut = raw.split(/[（(:：]/)[0].trim()
              return (cut.length >= 2 ? cut : raw) === t
            }) ?? null
        },
        normalizeTitle(title)
      )
      .catch(() => null)

  // ── (b) 播放 → 捲動位置必須前進 ──
  const pPlay = probe(key('overlay', 'button', '播放'), '浮層')
  const pPause = probe(key('overlay', 'button', '暫停'), '浮層')
  const g0 = await geo()
  report.note('浮層可捲動距離', `${g0.scrollMax}px`)
  if (g0.scrollMax === null) {
    pPlay.unreachable('在浮層裡找不到有捲動距離的元素')
    pPause.unreachable('在浮層裡找不到有捲動距離的元素')
  } else {
    const pausedTitle = await overlayTitle('播放')
    if (pausedTitle) {
      // 起始就是暫停態 → 先按下去開始播
      await clickOverlay('播放')
      await sleep(700)
    }
    const p0 = await geo()
    await sleep(2600)
    const p1 = await geo()
    if (p1.scrollTop > p0.scrollTop) {
      pPlay.works(
        `捲動位置 ${p0.scrollTop}px → ${p1.scrollTop}px(2.6 秒內前進),進度條 ${p0.progress} → ${p1.progress}`,
        EVIDENCE.GEOMETRY
      )
    } else {
      pPlay.dead(
        `按下播放 2.6 秒後捲動位置不動(${p0.scrollTop}px → ${p1.scrollTop}px,可捲動距離 ${p0.scrollMax}px)` +
          ' —— 使用者會看著一頁不動的提詞稿'
      )
    }
    await shoot(overlay, '04-浮層-播放中')

    // ── (c) 暫停 → 位置必須停止前進 ──
    if (!(await clickOverlay('暫停'))) {
      pPause.unreachable('找不到「暫停…」按鈕')
    } else {
      await sleep(600)
      const q0 = await geo()
      await sleep(2200)
      const q1 = await geo()
      if (q1.scrollTop === q0.scrollTop) {
        pPause.works(`暫停後 2.2 秒捲動位置維持 ${q0.scrollTop}px`, EVIDENCE.GEOMETRY)
      } else {
        pPause.dead(`暫停後捲動位置仍從 ${q0.scrollTop}px 走到 ${q1.scrollTop}px —— 暫停鈕沒有生效`)
      }
    }
  }

  // ── (d) 形態切換:expanded ⇄ pill,資料層與 DOM 必須同時換 ──
  const pCompact = probe(key('overlay', 'button', '收合成精簡列'), '浮層')
  const pExpand = probe(key('overlay', 'button', '展開完整面板'), '浮層')
  const compactBefore = await readSetting(main, 'overlay.compact')
  if (await clickOverlay('收合成精簡列')) {
    await sleep(1000)
    const compactPill = await readSetting(main, 'overlay.compact')
    const sPill = await geo()
    if (compactPill !== compactBefore && sPill.surface === 'pill') {
      pCompact.works(`overlay.compact ${compactBefore} → ${compactPill},surface → pill`, EVIDENCE.DATA)
    } else {
      pCompact.dead(
        `按了收合但 overlay.compact ${compactBefore} → ${compactPill}、surface ${sPill.surface}(期待 pill)`
      )
    }

    // 藥丸形態才會有「展開完整面板」—— 這也是上一版量錯的原因。
    if (await clickOverlay('展開完整面板')) {
      await sleep(1000)
      const compactBack = await readSetting(main, 'overlay.compact')
      const sBack = await geo()
      if (compactBack === compactBefore && sBack.surface === 'expanded') {
        pExpand.works(`surface pill → expanded,overlay.compact → ${compactBack}`, EVIDENCE.DATA)
      } else {
        pExpand.dead(`展開後 surface=${sBack.surface}、overlay.compact=${compactBack}`)
      }
    } else {
      pExpand.dead('在藥丸形態下找不到「展開完整面板」按鈕')
    }
  } else {
    pCompact.unreachable('找不到「收合成精簡列…」按鈕(可能已經是藥丸形態)')
    pExpand.unreachable('沒有進到藥丸形態,展開鈕不存在')
  }

  // ── (e) 速度 +/-:資料層的 overlay.paceCpm 必須 ±20 ──
  //
  // 單位是**字/分**,不是 px/s:同一個 px/s 在不同字級下的字速差 3.5 倍,所以
  // 旋鈕存的是使用者的語速,px/s 由浮層依版面推導(見 shared/scrollPace.ts)。
  const pSpeedUp = probe(key('overlay', 'button', '速度 +'), '浮層')
  const pSpeedDown = probe(key('overlay', 'button', '速度 -'), '浮層')
  const sp0 = await readSetting(main, 'overlay.paceCpm')
  if (await clickOverlay('速度 +')) {
    await sleep(800)
    const sp1 = await readSetting(main, 'overlay.paceCpm')
    if (typeof sp0 === 'number' && sp1 === sp0 + 20) {
      pSpeedUp.works(`overlay.paceCpm ${sp0} → ${sp1}`, EVIDENCE.DATA)
    } else {
      pSpeedUp.dead(`按「速度 +」後 overlay.paceCpm=${sp1},預期 ${sp0}+20(原本 ${sp0})`)
    }
    // 速度 - 緊接著驗:必須回到原值(步進是 ±20 字/分,而且下限是 60)
    if (await clickOverlay('速度 -')) {
      await sleep(800)
      const sp2 = await readSetting(main, 'overlay.paceCpm')
      if (typeof sp2 === 'number' && sp2 === sp1 - 20) {
        pSpeedDown.works(`overlay.paceCpm ${sp1} → ${sp2}`, EVIDENCE.DATA)
      } else {
        pSpeedDown.dead(`按「速度 -」後 overlay.paceCpm=${sp2},預期 ${sp1}-20`)
      }
    } else {
      pSpeedDown.unreachable('找不到「速度 -」按鈕')
    }
  } else {
    pSpeedUp.unreachable('找不到「速度 +」按鈕')
    pSpeedDown.unreachable('找不到「速度 +」按鈕,後續的 - 無從比較')
  }

  // ── (f) 模式切換:資料層必須換成對應的 displayMode ──
  //
  // ⚠️ 這一族**不能用收斂後的 title 找**:四個模式鈕的 title 是
  // 「模式:連續捲動 / 逐句短語 / 重點要點 / 逐詞高亮」,而它們收斂之後
  // 全部等於「模式」—— 用收斂名去找,永遠點到第一顆,
  // 於是量到的是「按了但沒換」(一顆好的按鈕,假的紅燈)。
  // 這一族要的是**完整 title**。
  const pMode = probe(key('overlay', 'button', '模式'), '浮層')
  // **自己備妥前置條件並讀回來確認。** 這一步之前跑過收合/展開與設定頁的
  // 顯示模式，那些步驟會把 overlay.compact 與 overlay.displayMode 留在別的狀態；
  // 分段控件只存在於展開形態。單獨實測這裡完全正常（scroll → phrase、
  // aria-pressed 同步更新），所以稽核裡不生效是量測端的前置條件問題。
  await main.evaluate(() => window.api.setSettings({ overlay: { compact: false, displayMode: 'scroll' } }))
  await sleep(800)
  const modeBefore = await readSetting(main, 'overlay.displayMode')
  const clickModeOption = (label) =>
    overlay.evaluate((t) => {
      const b = [...document.querySelectorAll('button[title]')].find((x) => (x.getAttribute('title') || '') === t)
      if (!b) return false
      b.click()
      return true
    }, '模式：' + label)
  const pressedNow = () =>
    overlay.evaluate(() =>
      [...document.querySelectorAll('button[title^="模式："]')].map((b) => [
        b.getAttribute('title'),
        b.getAttribute('aria-pressed')
      ])
    )
  if (modeBefore !== 'scroll') {
    pMode.unreachable('前置條件未備妥:displayMode 讀回來是 ' + JSON.stringify(modeBefore) + '，預設 scroll')
  } else if (!(await clickModeOption('逐句短語'))) {
    pMode.unreachable('找不到「模式:逐句短語」按鈕（浮層可能不在展開形態）')
  } else {
    // 輪詢而不是固定睡：patch 走 IPC，固定 900ms 是賭一個沒有根據的時間。
    let modeAfter = modeBefore
    const t0 = Date.now()
    for (let i = 0; i < 30 && modeAfter === modeBefore; i++) {
      await sleep(200)
      modeAfter = await readSetting(main, 'overlay.displayMode')
    }
    const pressed = await pressedNow()
    const anyPressed = pressed.some((x) => x[1] === 'true')
    if (modeAfter !== modeBefore) {
      pMode.works(
        'overlay.displayMode: ' + modeBefore + ' → ' + modeAfter + '(' + (Date.now() - t0) + 'ms 內生效);aria-pressed=' + JSON.stringify(pressed),
        EVIDENCE.DATA
      )
    } else {
      // **把 aria-pressed 一起帶出來。** 它能分辨「點擊沒被接收」與
      // 「接收了但沒寫進設定」—— 兩者的修法完全不同，而只報「值沒變」
      // 會讓讀報告的人只能猜。
      pMode.dead(
        '按「模式:逐句短語」後等了 6 秒，overlay.displayMode 仍是 ' + JSON.stringify(modeBefore) + ';' +
          '按鈕 aria-pressed=' + JSON.stringify(pressed) +
          (anyPressed ? '' : '（沒有任何一顆被選取 → 點擊可能沒被接收）')
      )
    }
  }

  // ── (g) 字體大小:±一級 ──
  // key 是「A+」不是「字體放大」:無障礙名稱取自鈕上的文字,而 title 只是補充。
  // 登記表寫 title 的話,列舉端永遠對不到它 —— 而兩邊都說得通,所以那種
  // 不一致不會自己浮出來(實際發生過,見 effect-inventory 的 normalizeTitle)。
  const pFontUp = probe(key('overlay', 'button', 'A+'), '浮層')
  const pFontDown = probe(key('overlay', 'button', 'A-'), '浮層')
  const fs0 = await readSetting(main, 'overlay.fontSize')
  if (await clickOverlay('字體放大')) {
    await sleep(800)
    const fs1 = await readSetting(main, 'overlay.fontSize')
    if (typeof fs0 === 'number' && fs1 > fs0) {
      pFontUp.works(`overlay.fontSize ${fs0} → ${fs1}`, EVIDENCE.DATA)
    } else {
      pFontUp.dead(`按「字體放大」後 overlay.fontSize=${fs1},原本 ${fs0},沒有變大`)
    }
    if (await clickOverlay('字體縮小')) {
      await sleep(800)
      const fs2 = await readSetting(main, 'overlay.fontSize')
      if (typeof fs2 === 'number' && fs2 < fs1) {
        pFontDown.works(`overlay.fontSize ${fs1} → ${fs2}`, EVIDENCE.DATA)
      } else {
        pFontDown.dead(`按「字體縮小」後 overlay.fontSize=${fs2},原本 ${fs1},沒有變小`)
      }
    } else {
      pFontDown.unreachable('找不到「字體縮小」按鈕')
    }
  } else {
    pFontUp.unreachable('找不到「字體放大」按鈕')
    pFontDown.unreachable('找不到「字體放大」按鈕,後續的縮小無從比較')
  }

  // ── (更多) 選單開關:按下去彈出層真的出現(role=menu、aria-expanded=true),再按一次收起 ──
  const pMore = probe(key('overlay', 'button', '更多'), '浮層')
  {
    const state = () =>
      overlay.evaluate(() => ({
        popover: !!document.querySelector('[data-more-popover]'),
        expanded: document.querySelector('[data-more-trigger]')?.getAttribute('aria-expanded') ?? null
      }))
    const closed0 = await state().catch(() => null)
    if (!closed0) {
      pMore.unreachable('量不到「更多」選單狀態')
    } else {
      if (closed0.popover) await overlay.evaluate(() => document.querySelector('[data-more-trigger]')?.click())
      await sleep(300)
      const c1 = await state()
      await overlay.evaluate(() => document.querySelector('[data-more-trigger]')?.click())
      await sleep(300)
      const o1 = await state()
      await overlay.evaluate(() => document.querySelector('[data-more-trigger]')?.click())
      await sleep(300)
      const c2 = await state()
      if (!c1.popover && o1.popover && o1.expanded === 'true' && !c2.popover) {
        pMore.works(`選單 關(${c1.popover}) → 開(popover=${o1.popover}, aria-expanded=${o1.expanded}) → 關(${c2.popover})`, EVIDENCE.DOM)
      } else {
        pMore.dead(`「更多」切換不一致:${JSON.stringify({ c1, o1, c2 })}`)
      }
    }
  }
  /**
   * 這裡原本還有三組:(h) Panic 救援、(i) 「該你說話了」/ 即時教練兩顆開關,
   * 以及 (i2) 教練提示條的靜音與恢復。
   *
   * 全部隨 AI 路徑移除:Panic 的離線模板卡、overlay.turnYield、overlay.coaching
   * 都沒有呼叫端了(scenario 與整個 context-engine 都不在)。
   *
   * 它們的方法論留在報告裡,因為那幾課值得重讀:(1) 前置條件一定要**讀回來確認**
   * ——Panic 那一段就是因为寫了 `updateSettings?.()`(preload 裡叫 setSettings)
   * 而被選用運算子靜靜吞掉,量測端自己撒了謊;(2) 那一整段曾經有一個孤兒 `}`,
   * 讓後面所有邏輯掛在錯的區塊裡 —— 修掉結構 bug 之後才浮現「AI 沒還原」
   * 這種量測端自傷。如果以後又要在這支檔案裡加「先改一個設定、驗完再改回來」的
   * 步驟,這兩條就是代價。
   */
  /**
   * 這裡原本還有 (j)「真實投遞路徑」一整個區塊(約 130 行)。
   *
   * 它不是控制項,而是一條**投遞量測**:真的推一段逐字稿進去,用 main 端的
   * 冷卻計時器當量測工具,證明「看不見時不該燒掉冷卻」。它抓到的兩個真實缺陷
   * (隱藏時送達、隱藏時記冷卻)都在 overlay.turnYield 那條路上,而那條路
   * 連同「該你說話了」都已經不在了 —— 刪掉區塊的同時,window.api.contextReset
   * 這個已經移除的 API 也就不再有呼叫端。
   *
   * 方法論值得留著,因為它比結果重要:用**資料層的事實**(冷卻帳)而不是
   * 「有沒有畫出來」當證據。原文的教訓是「`win.hide()` 之後 Playwright 仍然
   * 讀得到 DOM,而隱藏視窗的 setTimeout 被 Chromium 節流」—— 於是那條斷言
   * 在修好與沒修好的版本裡都會通過。**抓不到東西卻長得像防線的斷言,比沒有更糟。**
   * 若以後再加「可見性影響行為」的功能,先回來讀這一段的形狀。
   */
  {
    // 定時捲動在**浮層**的「更多」選單裡(只在連續捲動 + 有講稿時出現)。
    // 舊版探針在主視窗找它、找到就記「有效」而不驗任何效果 —— 那是空斷言。
    // 這一版:浮層開選單 → 點項目 → 資料層 overlay.timedScrollMin 必須真的變了,
    // 驗完還原為 0(不讓後續探針在定時模式下跑)。
    const pT = probe(key('overlay', 'button', '⏱定時捲動'), '浮層')
    const ov = overlayWindows()[0] ?? null
    if (!ov) {
      pT.unreachable('浮層視窗不存在')
    } else {
      await main.evaluate(() => window.api.setSettings({ overlay: { displayMode: 'scroll', compact: false, lensMode: false, timedScrollMin: 0 } })).catch(() => {})
      await sleep(500)
      await ov.locator('[data-more-trigger]').first().click().catch(() => {})
      await sleep(400)
      const item = ov.locator('[data-more-item="timed-scroll"]').first()
      if (!(await item.isVisible().catch(() => false))) {
        pT.unreachable('浮層「更多」選單裡沒有定時捲動(需連續捲動且已載入講稿)')
      } else {
        await item.click().catch(() => {})
        await sleep(500)
        const after = await main.evaluate(async () => (await window.api.getSettings()).overlay.timedScrollMin).catch(() => null)
        if (typeof after === 'number' && after > 0) {
          pT.works(`點一下後 overlay.timedScrollMin 0 → ${after}(資料層)`, EVIDENCE.DATA)
        } else {
          pT.dead(`點了定時捲動但 overlay.timedScrollMin 仍是 ${after}`)
        }
        await main.evaluate(() => window.api.setSettings({ overlay: { timedScrollMin: 0 } })).catch(() => {})
        await ov.keyboard.press('Escape').catch(() => {})
        await sleep(300)
      }
    }
  }
}

// ───────── 5. 假裝置之後,還剩下什麼是真的量不到 ─────────

/**
 * 上一版這裡列了 6 項「需要真麥克風 / 真相機 / 真畫面」,那個分類在當時是誠實的
 * —— 但它把**產品最核心的路徑**(錄音→辨識→逐字稿、相機)整條放進了
 * 「沒有人驗過」的箱子裡。一份 84 個控制項全綠、而其中一條是錄音的報告,
 * 比紅燈危險。
 *
 * 這一版把其中大部分變成量得到(假麥克風 WAV / 假攝影機 / 本機 mock 服務),
 * 剩下的每一項都寫明**為什麼還是量不到**,而不是含糊的一句「需要真裝置」。
 *
 * ── 這裡曾經有一個 stepMediaResidue(),現在已經刪掉了 ──
 *
 * 它列了 4 項「環境限制」(本地 Whisper 模型 / 臉部量測 MediaPipe /
 * 螢幕擷取系統音訊 / 系統原生對話框),每一項都寫得很好 —— 但**它從來沒有被
 * 呼叫過**:不在 SEQUENCE 裡,也沒有任何地方呼叫它。所以這 4 筆從來沒有進過
 * 報告,`tally.unverifiable` 也從來沒有因為它們而增加。
 *
 * 它的內容現在被 scripts/lib/effect-inventory.mjs 的豁免表取代了,而且是更好
 * 的形式:那裡是**掛在具體控制項上**的(例:「系統音訊（對方）」標記為
 * REAL_DESKTOP,「匯出備份」標記為 NATIVE_DIALOG),覆蓋率對帳會把這些算進
 * 「豁免 25」並逐項印出原因。舊的這份是 4 條沒有對應控制項的孤立文字,
 * 讀報告的人無從知道它們涵蓋了哪些鈕。
 */

// ───────── 6. 全 App 逐頁探針 ─────────

/**
 * 直接寫 IndexedDB 播種。renderer 的資料層是 Dexie(Dexie 自己讀寫 IndexedDB,
 * 不走 IPC),所以播種只能這樣做 —— 與 audit-states.mjs 同一套做法。
 */
function dbEval(win, fn) {
  return win.evaluate(
    // eslint-disable-next-line no-new-func
    new Function(
      `return (async () => { const open = () => new Promise((res, rej) => { const r = indexedDB.open("ai-teleprompter"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) }); const db = await open(); try { return await (${fn})(db) } finally { db.close() } })()`
    )
  )
}

const countOf = (main, store) =>
  dbEval(
    main,
    `(db) => new Promise((res) => { const r = db.transaction('${store}','readonly').objectStore('${store}').count(); r.onsuccess = () => res(r.result); r.onerror = () => res(-1) })`
  )

const clearAll = (main) =>
  dbEval(
    main,
    `(db) => new Promise((res, rej) => { const tx = db.transaction(['scripts'],'readwrite'); tx.objectStore('scripts').clear(); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })`
  )

const seedScripts = (main, titles) =>
  dbEval(
    main,
    `(db) => new Promise((res, rej) => { const tx = db.transaction('scripts','readwrite'); const os = tx.objectStore('scripts'); const now = Date.now(); for (const t of ${JSON.stringify(titles)}) os.put({ title: t, content: '內容:' + t + '。這是一段夠長的示範內容。', createdAt: now, updatedAt: now }); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })`
  )

/**
 * 這裡原本有四支會議 / 練習的種子(seedSessions / seedManySessions /
 * seedRuns / seedManyRuns)。
 *
 * 它們服務的兩個 store 已經不存在了:db.ts 的 v2 把 sessions 與 practiceRuns
 * 一起刪掉(那是「錄音轉錄」與「面試練習」的資料,而兩個頁面都不在產品裡)。
 * 留著它們的症狀不是報錯,而是**靜默** —— 舊版是寫死 store 名稱,事務一開就
 * NotFoundError,整支稽核在第一個播種點斷掉(實測就是這樣);加上
 * `objectStoreNames.contains()` 護欄之後它變成「什麼都沒做」,而那種綠燈
 * 比紅燈危險。所以這裡不留護欄、不留函式,只留這段紀錄。
 *
 * 它們論證過的那件事仍然成立,而且適用於還在的 seedScripts:種子必須把
 * 控制項會出現的**每一個世界**都鋪出來(帶摘要 / 不帶摘要 是兩顆不同的鈕),
 * 否則對帳會說「這顆有登記但從來沒出現過」—— 那句話是對的,因為沒有任何
 * 宣告狀態渲染它。
 */

/** toast 的數量與文字 —— toast 是容器層的觀察,不是被點的那顆 ✕。 */
const toastText = (main) =>
  main
    .evaluate(() =>
      [...document.querySelectorAll('.toast-item')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim())
    )
    .catch(() => [])

/** 側欄/主區文字,拿來當「另一個容器真的變了」的證據。 */
const domText = (win, sel = 'main') =>
  win.evaluate((s) => (document.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim(), sel).catch(() => '')

/**
 * 依文字點一類控制項。回傳 true / false(找不到)/ 'disabled'。
 *
 * ⚠️ 踩過的坑(第一次實跑把這個檔案 90% 的探針都變成假的):
 *   原本把 `opts.exact` 直接寫在**頁面內的 callback** 裡 —— 而 opts 是 Node 端的
 *   閉包變數,序列化之後頁面裡是 undefined,`opts.exact` 當場 ReferenceError。
 *   因為整段包了 `.catch(() => false)`,它**靜靜地回傳 false**,而症狀是
 *   「按鈕存在、但按下去沒效果」(dead)—— 看起來像 8 個產品缺陷。
 *   教訓:探針的輔助函式本身出錯時,絕對不能長得像產品的錯。
 *   所以參數一律明列傳進去,而且任何非預期例外都要看得見(下面那個 throw)。
 */
const clickText = (win, text, opts = {}) =>
  win
    .evaluate(
      ([t, scope, exact]) => {
        const root = scope ? document.querySelector(scope) : document
        const list = [...(root || document).querySelectorAll('button, a[href]')]
        // title / aria-label 也納入比對:icon-only 鈕的可及名稱不在 textContent 上
        // (audit-journey 已經踩過這個坑,這裡沿用同一條規則)。
        const hit = list.find((b) => {
          const txt = (b.textContent || '').replace(/\s+/g, ' ').trim()
          return (
            (exact ? txt === t : txt.includes(t)) ||
            (b.getAttribute('title') || '').includes(t) ||
            (b.getAttribute('aria-label') || '').includes(t)
          )
        })
        if (!hit) return false
        if (hit.disabled) return 'disabled'
        hit.click()
        return true
      },
      [text, opts.scope ?? null, opts.exact ?? false]
    )
    .catch((err) => {
      // 不再靜默:輔助函式自己壞掉必須當場中止,而不是回一個看起來像產品缺陷的 false。
      throw new Error(`clickText(「${text}」) 的量測端出錯:${String(err?.message || err).split('\n')[0]}`)
    })

/** 用 data-effect-id 點一顆控制項(動態名稱的那一族)。 */
const clickEffectId = (win, id, index = 0) =>
  win
    .evaluate(
      async ([i, n]) => {
        const q = () =>
          [...document.querySelectorAll(`[data-effect-id="${i}"]`)].filter((e) => e.getBoundingClientRect().width > 0)
        let list = q()
        // 浮層「更多」選單裡的項目(例如 overlay-show-main):選單關著時不在 DOM,先打開再找
        if (!list[n] && !document.querySelector('[data-more-popover]')) {
          const trigger = document.querySelector('[data-more-trigger]')
          if (trigger) {
            trigger.click()
            for (let k = 0; k < 20 && !list[n]; k++) {
              await new Promise((r) => setTimeout(r, 50))
              list = q()
            }
          }
        }
        const el = list[n]
        if (!el) return false
        if (el.disabled) return 'disabled'
        el.click()
        return true
      },
      [id, index]
    )
    .catch(() => false)

const readSettings = (main) => main.evaluate(async () => window.api.getSettings())

// 6.1 總覽
async function stepDashboard(app, main) {
  console.log('步驟 6：總覽頁…')
  await gotoViaSidebar(main, '總覽')
  await sleep(700)

  // (a) 這裡原本是「準備度橫幅 → 真的到設定頁」。整張準備度卡片(總覽的 compact
  // 形態與設定頁的 full 形態)連同它專用的稽核覆寫 `preflight.models` 都已經移除,
  // 所以這個探針沒有東西可以量。
  //
  // 它留下的那一課還在,而且適用於每一個「條件式渲染」的探針:橫幅只在
  // 「有話要說」時渲染,所以直接點下去量到的是**環境沒備妥**,不是按鈕壞了;
  // 而要製造那個世界,必須把供應商與模型清單**兩個**條件都設對 ——
  // 前一輪只設了其中一個,於是卡片自己回 null,而報告把它寫成「找不到」。

  // (a2) 「快速上手」三步:前往校準 / 到講稿頁 / 試跑提詞。
  //
  // 這三顆鈕的身分是**文字**:卡片已經不再宣告 data-effect-id / data-effect-scope,
  // 而登記表也已經改成 label 鍵。三顆的重點是「各自導到不同的地方」,
  // 所以證據一律是「另一個容器真的變了」—— 路由換了,或浮層真的開了。
  //
  // ⚠️ 為什麼要先重建「第一次使用」的世界:這張卡片只畫**還沒完成**的步驟
  //    (Dashboard 的 `!s.done`),而上面四步(設定頁逐欄 / 熱鍵 / 浮層)已經
  //    建了稿、也讓浮層真的播過一次。於是「到講稿頁」與「試跑提詞」的 CTA
  //    根本不在畫面上,而上一版把這件事寫成「找不到」—— 那是拿探針自己踩掉
  //    的前置條件去指控產品。前置條件是**可以造出來的**:清空 scripts、把
  //    personal.profile 設回 null,卡片就回到三步都沒完成。
  //
  // 兩個世界各有一件會壞的事,所以兩個都要量:
  //   A. 第一次使用(0 份稿、未校準):前兩顆必須各自導到不同頁;第三顆在
  //      沒有稿時**必須是 disabled** —— 一顆看起來能按卻什麼都不做,是新使用者
  //      看到的第一個謊。
  //   B. 有稿但沒播過:第一步的 CTA 收起來,第三顆變成可按,而按下去必須真的
  //      開起浮層、而且帶著那份稿的內容。
  await clearAll(main)
  await main.evaluate(async () => {
    await window.api.setSettings({ personal: { profile: null } })
  })
  // 停在同一個路由時 dashboard 不會重新掛載(它從 React state 讀 scripts)
  await gotoViaSidebar(main, '設定')
  await sleep(400)
  await gotoViaSidebar(main, '總覽')
  await sleep(900)

  const drawer = await main.evaluate(() => ({
    ctas: [...document.querySelectorAll('button')]
      .map((b) => ({ label: (b.textContent || '').replace(/\s+/g, ' ').trim(), disabled: b.disabled }))
      .filter((b) => ['前往校準', '到講稿頁', '試跑提詞'].includes(b.label)),
    head: (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').slice(0, 90)
  }))
  {
    const pCal = probe(key('dashboard', 'button', '前往校準'), '總覽')
    if (!drawer.ctas.some((c) => c.label === '前往校準')) {
      pCal.unreachable(
        `第一次使用(0 份稿、未校準)時,總覽的快速上手卡片上沒有「前往校準」` +
          `(同卡片上的 CTA=${JSON.stringify(drawer.ctas.map((c) => c.label))};畫面「${drawer.head}」)`
      )
    } else {
      const before = await main.evaluate(() => location.hash)
      const hit = await clickText(main, '前往校準')
      if (hit !== true) {
        pCal.unreachable(`「前往校準」存在但點不到(clickText 回 ${JSON.stringify(hit)})`)
      } else {
        await sleep(900)
        const after = await main.evaluate(() => location.hash)
        if (after.includes('calibration') && after !== before) pCal.works(`hash ${before} → ${after}`, EVIDENCE.DOM)
        else pCal.dead(`按了「前往校準」但 hash 是 ${after}(預期 #/calibration)`)
      }
    }
  }
  {
    const pScripts2 = probe(key('dashboard', 'button', '到講稿頁'), '總覽')
    await gotoViaSidebar(main, '總覽')
    await sleep(600)
    const before = await main.evaluate(() => location.hash)
    const hit = await clickText(main, '到講稿頁')
    if (hit !== true) {
      pScripts2.unreachable(`第一次使用時「到講稿頁」不存在或點不到(clickText 回 ${JSON.stringify(hit)})`)
    } else {
      await sleep(900)
      const after = await main.evaluate(() => location.hash)
      if (after.includes('scripts') && after !== before) pScripts2.works(`hash ${before} → ${after}`, EVIDENCE.DOM)
      else pScripts2.dead(`按了「到講稿頁」但 hash 是 ${after}(預期 #/scripts)`)
    }
  }
  // 世界 A 的第三顆:沒有稿 → 必須 disabled。真的可按卻什麼都不做才是缺陷。
  {
    const pTry = probe(key('dashboard', 'button', '試跑提詞'), '總覽')
    await gotoViaSidebar(main, '總覽')
    await sleep(600)
    const scripts0 = await countOf(main, 'scripts')
    await main.evaluate(() => window.api.overlayHide()).catch(() => {})
    await sleep(400)
    const hit = await clickText(main, '試跑提詞')
    if (scripts0 !== 0) {
      pTry.unreachable(`這一步要求 0 份稿,實際 ${scripts0} 份(前置條件沒造出來)`)
    } else if (hit === 'disabled') {
      report.note('試跑提詞(0 份稿)', 'disabled —— 沒有稿時不給死路(世界 B 驗它真的開浮層)')
    } else if (hit !== true) {
      pTry.unreachable(`第一次使用時「試跑提詞」不存在或點不到(clickText 回 ${JSON.stringify(hit)})`)
    } else {
      await sleep(2500)
      const vis = await main.evaluate(() => window.api.overlayIsVisible()).catch(() => null)
      if (vis === true) pTry.works('0 份稿時它仍可按,而按下去真的開起了浮層', EVIDENCE.OTHER_WINDOW)
      else pTry.dead('沒有講稿時「試跑提詞」看起來能按,按下去卻什麼都沒發生(浮層沒有開起來)')
    }
  }
  // 世界 B:有稿、沒播過 → 第一步的 CTA 收起來、第三顆真的開浮層
  {
    const pTry = probe(key('dashboard', 'button', '試跑提詞'), '總覽')
    await seedScripts(main, ['稽核上手講稿'])
    await gotoViaSidebar(main, '設定')
    await sleep(400)
    await gotoViaSidebar(main, '總覽')
    await sleep(900)
    const stillThere = await main.evaluate(() =>
      [...document.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === '到講稿頁')
    )
    report.note('快速上手(有稿、沒播過)', `到講稿頁 CTA ${stillThere ? '仍在(該收起)' : '已收起'}`)
    await main.evaluate(() => window.api.overlayHide()).catch(() => {})
    await sleep(400)
    const hit = await clickText(main, '試跑提詞')
    if (hit !== true) {
      pTry.dead(`有稿時「試跑提詞」不是可按的狀態(clickText 回 ${JSON.stringify(hit)})—— 第三步永遠走不到`)
    } else {
      await sleep(2500)
      const overlayWin = app.windows().find((w) => w !== main && /overlay/i.test(w.url())) ?? null
      const text = overlayWin ? (await domText(overlayWin, 'body')).replace(/\s+/g, '') : ''
      const vis = await main.evaluate(() => window.api.overlayIsVisible()).catch(() => null)
      if (vis === true && text.includes('稽核上手講稿')) {
        pTry.works('有稿時按下去浮層真的開起來,而且帶的是那份稿的內容', EVIDENCE.OTHER_WINDOW)
      } else {
        pTry.dead(
          `按了「試跑提詞」但 ${vis === true ? `浮層內容不對(前 60 字=${JSON.stringify(text.slice(0, 60))})` : '浮層沒有開起來'}`
        )
      }
    }
  }

  // (b) 這裡原本是「三張模式卡:各自導到不同的頁」。
  //
  // 那三張卡(錄音轉錄 / 面試練習 / 即時教練各一張)連同 data-effect-id="mode-card"
  // 都不在了,所以這一條沒有東西可以量。它的方法論 ——「**導航類的效果要驗的是
  // 目的地不同**,不是『按下去沒有丟錯』」—— 已經由上面 (a2) 的三顆上手步驟
  // 接手:那是現在畫面上唯一一組「多顆鈕指向多個不同目的地」的控制項。

  // (c) 沒有講稿時的範例稿鈕 —— 全新使用者的第一顆鈕
  //
  // 為什麼是獨立一條:它按下去要**跨三層**生效(IndexedDB 真的多一份有內容的
  // 講稿 → 浮層真的開起來並帶著那份內容 → 導到講稿頁),而它的失敗模式不是
  // 當掉,是「什麼都沒發生」:使用者按了畫面上唯一一顆看起來能用的鈕,
  // 卻停在原地,而且他沒有別的路可以看到這個產品的門面。
  //
  // 斷言只寫前兩層:導頁是同一條路的副作用(而且講稿頁自己的探針會驗那裡),
  // 而「浮層裡有範例稿的文字」才是使用者實際得到的東西 —— 用 DATA 當證據
  // (scripts 的數量),內容則附在 detail 裡。
  const pDemo = probe(idKey('dashboard', 'demo-script'), '總覽')
  await clearAll(main)
  // 先離開總覽再回來:卡片是從 React state 讀的,而 clearAll 只動 IndexedDB ——
  // 停在同一個路由上時,它還會顯示剛才那兩份講稿(與 stepScripts (g) 同一條
  // 理由:沒重新掛載的頁面不是你當下看到的世界)。
  await gotoViaSidebar(main, '設定')
  await sleep(400)
  await gotoViaSidebar(main, '總覽')
  await sleep(900)
  const demoBefore = await countOf(main, 'scripts')
  const demoClicked = await clickEffectId(main, 'demo-script')
  if (demoClicked !== true) {
    const why = await main.evaluate(() => ({
      samePage: document.querySelectorAll('[data-effect-id="demo-script"]').length,
      head: (document.querySelector('main')?.innerText || '').replace(/\s+/g, ' ').slice(0, 70)
    }))
    pDemo.unreachable(
      `總覽頁沒有可點的範例稿鈕(clickEffectId 回 ${JSON.stringify(demoClicked)};同頁實例 ${why.samePage};` +
        `畫面「${why.head}」)—— 它只在「一份講稿都沒有」時渲染`
    )
  } else {
    await sleep(3000)
    const demoAfter = await countOf(main, 'scripts')
    const dWin = app.windows().filter((w) => w !== main && /overlay/i.test(w.url()))[0] ?? null
    const dTxt = dWin ? await dWin.evaluate(() => document.body?.textContent || '').catch(() => '') : ''
    if (demoAfter <= demoBefore) {
      pDemo.dead(`按了範例稿鈕但 scripts 數量 ${demoBefore} → ${demoAfter} —— 稿子沒有被建立`)
    } else if (!/歡迎來到這一集/.test(dTxt.replace(/\s+/g, ''))) {
      pDemo.dead(
        `範例稿建好了(scripts ${demoBefore} → ${demoAfter})但浮層沒有帶到它的內容` +
          `(浮層文字前 80 字=${JSON.stringify(dTxt.replace(/\s+/g, ' ').slice(0, 80))})`
      )
    } else {
      pDemo.works(`scripts ${demoBefore} → ${demoAfter},浮層內容含範例稿文字`, EVIDENCE.DATA)
    }
  }

  // (d) 開始提詞(總覽的最近講稿卡)與列表其他講稿的「提詞」
  await seedScripts(main, ['稽核總覽講稿', '稽核備用講稿'])
  await gotoViaSidebar(main, '總覽')
  await sleep(900)
  const pLatest = probe(key('dashboard', 'button', '開始提詞'), '總覽')
  const ok = await clickText(main, '開始提詞')
  if (ok !== true) {
    pLatest.unreachable('總覽頁沒有「開始提詞」鈕(需要至少一份講稿)')
  } else {
    await sleep(2500)
    const visible = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
    const overlayWin = app.windows().find((w) => w !== main)
    const overlayText = overlayWin ? await domText(overlayWin, 'body') : ''
    if (visible === true && overlayText.includes('稽核')) {
      pLatest.works(`overlayIsVisible=${visible},浮層內容含講稿標題`, EVIDENCE.OTHER_WINDOW)
    } else {
      pLatest.dead(`按了「開始提詞」之後 overlayIsVisible=${visible},浮層文字=${JSON.stringify(overlayText.slice(0, 40))}`)
    }
  }
  const pRow = probe(key('dashboard', 'button', '提詞'), '總覽')
  const rowOk = await clickText(main, '提詞', { exact: true })
  if (rowOk !== true) {
    pRow.unreachable('最近講稿列表只有一份講稿時沒有第二列的「提詞」鈕')
  } else {
    await sleep(1500)
    const t = app.windows().find((w) => w !== main)
    const overlayText = t ? await domText(t, 'body') : ''
    if (overlayText.includes('稽核')) pRow.works('浮層內容換成那一份講稿', EVIDENCE.OTHER_WINDOW)
    else pRow.dead(`按了列表的「提詞」但浮層文字=${JSON.stringify(overlayText.slice(0, 40))}`)
  }

  // (e)(f) 這裡原本是兩條以 `data-effect-id` 認人的探針:
  //   onboarding-step       —— 「首次上手卡的三顆步驟各自導到不同頁」
  //   onboarding-calibration —— 「卡片底部那行校準提醒真的導到校準頁」
  //
  // 兩條都刪掉了,而刪掉的理由不是「量不到」,是**它們要量的東西已經不存在**:
  //   1. `data-effect-id="onboarding-step"` / `data-effect-scope="onboarding"`
  //      在 renderer 裡是 0 筆(grep 可證);Dashboard 的快速上手卡片現在只是
  //      一組以文字認人的按鈕,而登記表也已經改成 label 鍵(見
  //      scripts/lib/effect-inventory.mjs 的三筆 dashboard|button|*)。
  //      同一件事現在由上面 (a2) 量 —— 而且量得更嚴:上一版只驗「導到不同頁」,
  //      (a2) 還驗了「沒有稿時第三顆必須 disabled」與「有稿時真的開浮層」。
  //   2. 「校準提醒那一行」(data-onboarding / onboarding-calibration)在
  //      Dashboard.tsx 裡完全不存在 —— 連一個渲染條件都找不到。
  //      幽靈探針不會驗到東西,它只會在報告裡留下一筆永遠 unreachable,
  //      而那種紅燈會被讀成「有個提醒壞了」—— 與事實相反。
  //
  // 為什麼刪掉不等於「把缺陷刪掉」:刪的是**探針**,不是登記表;這兩筆 id
  // 從來沒有進過登記表(所以覆蓋率對帳裡「登記了但從沒出現」是 0)。
  // 而「以後有人加了一顆沒有探針的控制項」仍然抓得到 —— 列舉端會把它列成
  // no-effect-probe(DOM 上有、登記表沒有),那是這個機制原本的方向。
  // 保留下來的那一課:**以 id 認人的探針,在 id 被刪掉之後不會自己失效**;
  // 它會繼續給出一個看起來很像產品缺陷的結論。
}

// 6.2 講稿
async function stepScripts(app, main) {
  console.log('步驟 7：講稿頁…')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(900)

  // (a) 新講稿 → 資料層真的 +1
  //
  // 前置:上一動(浮層那一步)把編輯器弄髒了,而 dirty 時按「新講稿」會先跳
  // 確認對話框(「建立新講稿會遺失目前的修改」)—— 確認之後才會真的新增。
  // 這不是產品的毛病,是稽核必須能從上一個探針留下的狀態繼續。
  const pNew = probe(key('scripts', 'button', '新講稿'), '講稿')
  const before = await countOf(main, 'scripts')
  const clicked = await clickText(main, '新講稿')
  await sleep(600)
  const asked = await settleDialogs(main)
  await sleep(900)
  const after = await countOf(main, 'scripts')
  if (after > before) {
    pNew.works(`IndexedDB scripts ${before} → ${after}${asked ? '(dirty 時先問了確認,確認後真的新增)' : ''}`, EVIDENCE.DATA)
  } else {
    pNew.dead(`按了「新講稿」(clicked=${clicked})但 scripts 數量 ${before} → ${after}`)
  }

  // (b) 列表選取 → 編輯器換成那一份(另一個容器的內容變了)
  const pRow = probe(idKey('scripts', 'script-row'), '講稿')
  const rows = await main.evaluate(() => document.querySelectorAll('[data-effect-id="script-row"]').length)
  if (rows < 2) {
    pRow.unreachable(`列表只有 ${rows} 份講稿,無法驗證「換了另一份」`)
  } else {
    await clickEffectId(main, 'script-row', rows - 1)
    await sleep(800)
    const title = await main.evaluate(
      () => document.querySelector('input[placeholder="講稿標題"]')?.value ?? ''
    )
    if (title.trim().length > 0) pRow.works(`編輯器標題換成「${title}」`, EVIDENCE.DOM)
    else pRow.dead('選了列表裡的另一份講稿,但編輯器標題是空的')
  }

  // (c)(d)(e) 編輯器:輸入 → **手動儲存** → IndexedDB 真的變。
  //
  // ⚠️ Scripts 是手動儲存(dirty 才可按「儲存」),不是設定頁那套 onChange 即存。
  // 我第一版照設定頁的直覺寫「打完就讀 IndexedDB」,於是量到 3 筆 dead ——
  // **產品是好的,是我的斷言沒過。** 這三條現在一起驗,而且每一步都把
  // 「填了、按了、資料層真的變了」串成一條可追的因果。
  const pTitle = probe(key('scripts', 'input:text', '講稿標題'), '講稿')
  // 編輯器以 data-effect-id 當身分（它的 aria-label 帶著使用者自己取的講稿標題，
  // 用名稱的話 key 每換一份稿就變一次 —— 見 Scripts.tsx 的同一段註解）。
  const pBody = probe(idKey('scripts', 'script-body'), '講稿')
  const pSave = probe(key('scripts', 'button', '儲存'), '講稿')
  const NEW_TITLE = '稽核改名後'
  const MARK = `稽核內容-${Date.now()}`
  const el = main.locator('input[placeholder="講稿標題"]').first()
  const ta = main.locator('main textarea').first()
  const titlesInDb = () =>
    dbEval(
      main,
      `(db) => new Promise((res) => { const r = db.transaction('scripts','readonly').objectStore('scripts').getAll(); r.onsuccess = () => res(r.result.map((s) => s.title)); r.onerror = () => res([]) })`
    )
  const contentsInDb = () =>
    dbEval(
      main,
      `(db) => new Promise((res) => { const r = db.transaction('scripts','readonly').objectStore('scripts').getAll(); r.onsuccess = () => res(r.result.map((s) => s.content)); r.onerror = () => res([]) })`
    )

  if (!(await el.isVisible().catch(() => false)) || !(await ta.isVisible().catch(() => false))) {
    pTitle.unreachable('沒有選中的講稿,標題欄 / 編輯器不存在')
    pBody.unreachable('同上')
    pSave.unreachable('同上')
  } else {
    // (c) 標題:輸入 → 儲存 → 資料層改名
    await el.click()
    await el.fill(NEW_TITLE)
    await sleep(400)
    await clickText(main, '儲存')
    await sleep(1000)
    const titles = await titlesInDb()
    if (titles.includes(NEW_TITLE)) pTitle.works(`輸入後按儲存,IndexedDB 裡出現「${NEW_TITLE}」`, EVIDENCE.DATA)
    else pTitle.dead(`改了標題並按了儲存,但 IndexedDB 是 ${JSON.stringify(titles)}`)

    // (d) 內容:輸入 → 儲存 → 資料層有它
    await ta.click()
    await ta.fill(`${MARK}\n第二行`)
    await sleep(400)
    await clickText(main, '儲存')
    await sleep(1000)
    const contents = await contentsInDb()
    if (contents.some((c) => String(c).includes(MARK))) {
      pBody.works(`IndexedDB scripts.content 含「${MARK.slice(0, 12)}…」`, EVIDENCE.DATA)
    } else {
      pBody.dead('打了內容並按了儲存,但 IndexedDB 裡沒有它 —— 使用者以為存下了')
    }

    // (e) 儲存鈕本身:再一次編輯 → 鈕從「已儲存」變「儲存」→ 按下去 → 回「已儲存」
    const labelOf = () =>
      main.evaluate(() => {
        const b = [...document.querySelectorAll('main button')].find((x) => /儲存/.test(x.textContent || ''))
        return b ? (b.textContent || '').replace(/\s+/g, ' ').trim() : null
      })
    const idle = await labelOf()
    await ta.click()
    await ta.fill(`${MARK}\n第三行`)
    await sleep(500)
    const dirtyLabel = await labelOf()
    await clickText(main, '儲存')
    await sleep(1000)
    const savedLabel = await labelOf()
    if (String(idle).includes('已儲存') && String(dirtyLabel).includes('儲存') && !String(dirtyLabel).includes('已儲存') && String(savedLabel).includes('已儲存')) {
      pSave.works(`鈕文字「已儲存」→「儲存」→「已儲存」`, EVIDENCE.DOM)
    } else {
      pSave.dead(`儲存鈕的文字變化是「${idle}」→「${dirtyLabel}」→「${savedLabel}」,預期是 已儲存 → 儲存 → 已儲存`)
    }
  }

  // (f) 搜尋 → 列表真的被過濾
  const pSearch = probe(key('scripts', 'input:text', '搜尋講稿'), '講稿')
  const allRows = await main.evaluate(() => document.querySelectorAll('[data-effect-id="script-row"]').length)
  const search = main.locator('input[aria-label="搜尋講稿"]').first()
  if (!(await search.isVisible().catch(() => false))) {
    pSearch.unreachable('找不到搜尋欄')
  } else {
    await search.click()
    await search.fill('絕對不存在的字串-zzz')
    await sleep(500)
    const noneRows = await main.evaluate(() => document.querySelectorAll('[data-effect-id="script-row"]').length)
    await search.fill('')
    await sleep(500)
    const backRows = await main.evaluate(() => document.querySelectorAll('[data-effect-id="script-row"]').length)
    if (noneRows < allRows && backRows === allRows) {
      pSearch.works(`過濾 ${allRows} → ${noneRows} 列,清空搜尋回到 ${backRows} 列`, EVIDENCE.DOM)
    } else {
      pSearch.dead(`搜尋沒有過濾列表(${allRows} → ${noneRows},清空後 ${backRows})`)
    }
  }

  // (g) 空狀態的「建立第一份講稿」
  const pEmpty = probe(key('scripts', 'button', '建立第一份講稿'), '講稿')
  await clearAll(main)
  await gotoViaSidebar(main, '總覽')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(800)
  const emptyBefore = await countOf(main, 'scripts')
  const emptyOk = await clickText(main, '建立第一份講稿')
  if (emptyOk !== true) {
    pEmpty.unreachable('空狀態的建立鈕沒有渲染')
  } else {
    await sleep(900)
    const emptyAfter = await countOf(main, 'scripts')
    if (emptyAfter > emptyBefore) pEmpty.works(`scripts ${emptyBefore} → ${emptyAfter}`, EVIDENCE.DATA)
    else pEmpty.dead(`按了空狀態的建立鈕但 scripts 還是 ${emptyAfter}`)
  }
  // 「已儲存」不再在這裡記 unreachable:它與「儲存」是同一顆鈕的 disabled 外觀,
  // 這種「同一個控制項的另一個狀態」屬於登記表的豁免(帶理由),不是量測失敗。
  // 區別很重要:unreachable 會進 state-unreached 問題清單,
  // 於是「刻意不驗」與「該驗而沒驗到」在報告裡長得一模一樣。

  // (h) 開始提詞(編輯器)→ 浮層真的帶到剛打的內容
  await seedScripts(main, ['稽核提詞講稿'])
  await gotoViaSidebar(main, '總覽')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(900)
  const pLaunch = probe(key('scripts', 'button', '開始提詞'), '講稿')
  const launched = await main.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => x.textContent?.includes('開始提詞'))
    if (!b) return { ok: false, why: '找不到「開始提詞」鈕' }
    if (b.disabled) return { ok: false, why: '「開始提詞」是 disabled(編輯區是空的)' }
    b.click()
    return { ok: true }
  })
  if (!launched.ok) {
    pLaunch.unreachable(launched.why)
  } else {
    await sleep(2500)
    // 依 URL 認浮層(主程序啟動時就建了一個隱藏的浮層視窗 ——
    // 「不是 main 的那一個」在浮層沒開起來時也會「找到」一個空的視窗)。
    const win = app.windows().filter((w) => w !== main && /overlay/i.test(w.url()))[0] ?? null
    /**
     * ⚠️ 用 textContent 而不是 innerText。
     *
     * 提詞內容被 line-clamp / 高度裁切時,Chromium 的 innerText 只回**看得見的那幾行**
     * —— 於是斷言「浮層裡有整份講稿」會失敗,即使它真的在。
     * 上一輪就是這樣:量到的文字是「內容 : 稽核」（後面被截掉了),
     * 而浮層其實收到了完整的講稿。innerText 適合量「使用者看到幾行」,
     * textContent 才是「內容有沒有送到」。這兩件事不同,不能用同一個函式量。
     */
    const txt = win ? await win.evaluate(() => document.body?.textContent || '').catch(() => '') : ''
    /**
     * **斷言要對「畫面上實際被選中的那份講稿」。**
     *
     * 原本寫死「浮層裡必須出現 seedScripts 那份的字串」。但講稿頁會自動
     * 選中最近更新的那一份，而前幾個步驟已經建立/播種過別的講稿 ——
     * 於是「開始提詞」帶走的是 UI 當下選中的那一份，不是我 seed 的那一份。
     * 量測端自己決定了被驗的對象，卻還用另一個對象的名字去斷言。
     *
     * 正確做法：先問資料層「現在最新的是哪一份」，拿它的內容特徵去比對。
     * 這樣不管 UI 選了哪一份，斷的都是「浮層帶到的是不是使用者眼前那份」。
     */
    const newest = await dbEval(
      main,
      `(db) => new Promise((res) => { const r = db.transaction('scripts','readonly').objectStore('scripts').getAll(); r.onsuccess = () => { const a = r.result || []; a.sort((x, y) => (y.updatedAt||0) - (x.updatedAt||0)); res(a[0] ? { title: a[0].title, content: String(a[0].content || '') } : null) }; r.onerror = () => res(null) })`
    )
    const marker = String(newest?.content ?? '').replace(/\s+/g, '').slice(0, 12)
    // **兩邊都去掉所有空白再比。** 浮層把內容一行一行渲染，DOM 上會多出
    // 資料層沒有的空白（`內容:稽核提詞講稿。這是` vs `內容 : 稽核提詞講稿。 這是`），
    // 所以逐字比對必然失敗 —— 而內容明明在那裡。
    // 去掉空白之後比對仍然是真的斷言：詞序與字都必須對得上。
    const flat = txt.replace(/\s+/g, '').replace(/下一句[:：]?/g, '')
    if (marker && flat.includes(marker)) {
      pLaunch.works(
        `浮層帶到的是畫面上最新那份講稿「${newest.title}」的內容（去空白後特徵 ${JSON.stringify(marker)}）`,
        EVIDENCE.OTHER_WINDOW
      )
    } else {
      pLaunch.dead(
        `浮層沒有帶到畫面上最新的講稿。資料層最新=「${newest?.title ?? '（沒有）'}」` +
          `特徵=${JSON.stringify(marker)};浮層文字前 120 字=${JSON.stringify(txt.replace(/\s+/g, ' ').slice(0, 120))}`
      )
    }
  }

  // (h1) 排序切換 → 清單順序真的換了(兩顆鈕各驗一次)。
  //
  // 為什麼需要這一組:它們是「最近使用」排序的入口,而**排序**就是這個功能的
  // 全部效果。只驗「鈕自己的 aria-pressed 變了」是 self 證據 —— 這個稽核不把
  // 那種東西算成效果(見 effect-inventory 的 EVIDENCE)。
  //
  // 排列是**造出來的**,不是靠現況:甲有最舊的 updatedAt(10 分鐘前)但最新的
  // lastUsedAt(剛剛用過),乙相反(剛剛編輯、從未使用)。兩種排序下誰在第一列
  // 因此相反 —— 這是唯一能確定「按下去真的有換」的排列。
  const pOrderUsed = probe(idKey('scripts', 'scripts-order-used'), '講稿')
  const pOrderEdited = probe(idKey('scripts', 'scripts-order-edited'), '講稿')
  const ORDER_A = '稽核排序甲'
  const ORDER_B = '稽核排序乙'
  await dbEval(
    main,
    `(db) => new Promise((res, rej) => { const tx = db.transaction('scripts','readwrite'); const os = tx.objectStore('scripts'); const now = Date.now(); os.put({ title: ${JSON.stringify(ORDER_A)}, content: '內容:' + ${JSON.stringify(ORDER_A)} + '。已用過、但很久沒編輯。', createdAt: now - 600000, updatedAt: now - 600000, lastUsedAt: now }); os.put({ title: ${JSON.stringify(ORDER_B)}, content: '內容:' + ${JSON.stringify(ORDER_B)} + '。剛剛編輯、從未使用。', createdAt: now - 30000, updatedAt: now }); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })`
  )
  // 清單在 mount 時讀一次資料層 → 寫完要走開再回來(與 (h) 同一招)。
  await gotoViaSidebar(main, '總覽')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(900)
  const rowTitles = () =>
    main.evaluate(() =>
      [...document.querySelectorAll('[data-effect-id="script-row"]')].map((b) =>
        (b.querySelector('div')?.textContent || '').trim()
      )
    )
  const rowTextOf = (title) =>
    main.evaluate((t) => {
      const row = [...document.querySelectorAll('[data-effect-id="script-row"]')].find(
        (b) => (b.querySelector('div')?.textContent || '').trim() === t
      )
      return row ? (row.textContent || '').replace(/\s+/g, ' ').trim() : null
    }, title)
  const clickOrder = (which) =>
    main.evaluate((w) => {
      const b = document.querySelector(`[data-effect-id="scripts-order-${w}"]`)
      if (!b) return false
      b.click()
      return true
    }, which)

  const editedClicked = await clickOrder('edited')
  await sleep(700)
  const editedRows = await rowTitles()
  const usedClicked = await clickOrder('used')
  await sleep(700)
  const usedRows = await rowTitles()
  const usedRowTextA = await rowTextOf(ORDER_A)
  // 收尾同時是「最近編輯」那一半的第二次轉移證據:切回預設排序,順便把
  // localStorage 的 scripts-order 歸位(不留給下一個跑的人)。
  const backClicked = await clickOrder('edited')
  await sleep(700)
  const editedRows2 = await rowTitles()

  /**
   * ⚠️ 為什麼兩顆都要斷「轉移」而不只是「順序是對的」——這是負向驗證抓到的。
   *
   * 清單的載入端本來就是 `orderBy('updatedAt').reverse()`(見 Scripts.tsx 的
   * refresh),所以「最近編輯」那個分支把 updatedAt 遞減再排一次,結果與載入端
   * **完全一樣**:把 `sortScripts` 改成不排序,那個分支的絕對順序斷言仍然成立。
   * 實測過:壞掉的排序下只多了一筆 dead(「最近使用」那一顆),「最近編輯」看起來
   * 還是綠的 —— 而它根本沒有在做事。
   *
   * 加上「按下去之後順序真的變了」之後,壞掉的實作兩顆都會紅。
   */
  const diff = (a, b) => JSON.stringify(a) !== JSON.stringify(b)

  if (!editedClicked || !usedClicked || !backClicked) {
    pOrderUsed.unreachable('找不到排序切換鈕([data-effect-id="scripts-order-used"])')
    pOrderEdited.unreachable('找不到排序切換鈕([data-effect-id="scripts-order-edited"])')
  } else if (
    editedRows.length < 2 ||
    !editedRows.includes(ORDER_A) ||
    !editedRows.includes(ORDER_B)
  ) {
    pOrderUsed.unreachable(`清單裡看不到兩份種子稿:${JSON.stringify(editedRows.slice(0, 5))}`)
    pOrderEdited.unreachable('同上')
  } else {
    /**
     * 「最近使用」的兩個部分一起斷:順序**與**那一列的「最後使用」時間。
     *
     * 為什麼兩個都要:排序是主效果,時間欄是它存在的理由(使用者要看「多久前
     * 講的」)。只斷順序的話,那一欄整段不渲染也會是綠的 —— 而它只在這個排序下
     * 出現,所以這是它唯一能被量到的時機。
     */
    const usedHasRecency = String(usedRowTextA).includes('剛剛')
    const usedMoved = diff(usedRows, editedRows)
    if (usedRows[0] === ORDER_A && usedHasRecency && usedMoved) {
      pOrderUsed.works(
        `「最近使用」把用過的「${ORDER_A}」排到第一列(它在「最近編輯」下是第 ${editedRows.indexOf(ORDER_A) + 1} 列),那一列同時顯示「最後使用」「剛剛」`,
        EVIDENCE.DOM
      )
    } else {
      pOrderUsed.dead(
        `「最近使用」第一列是「${usedRows[0]}」、預期「${ORDER_A}」;` +
          `順序${usedMoved ? '有' : '沒有'}變;「最後使用」時間${usedHasRecency ? '有' : '沒有'};` +
          `那一列的內容=${JSON.stringify(String(usedRowTextA).slice(0, 60))}`
      )
    }
    const editedMoved = diff(editedRows2, usedRows)
    if (editedRows2[0] === ORDER_B && editedRows2.indexOf(ORDER_A) > 0 && editedMoved) {
      pOrderEdited.works(
        `「最近編輯」把剛剛編輯的「${ORDER_B}」排回第一列(舊的「${ORDER_A}」在第 ${editedRows2.indexOf(ORDER_A) + 1} 列),順序真的從「最近使用」那版換回來`,
        EVIDENCE.DOM
      )
    } else {
      pOrderEdited.dead(
        `「最近編輯」第一列是「${editedRows2[0]}」,「${ORDER_A}」在第 ${editedRows2.indexOf(ORDER_A) + 1} 列;` +
          `順序${editedMoved ? '有' : '沒有'}從「最近使用」那版換回來`
      )
    }
  }

  // (h2) 錄影預覽的兩個關閉口徑。
  //
  // 這個 modal 只在 MediaRecorder 真的錄完之後出現 —— headless 做不到,
  // 所以用產品自己的稽核橋把它開起來(那是它为這兩個沒被量過的控制項留的入口)。
  for (const [keyId, how] of [
    [key('scripts', 'button', '關閉錄影預覽'), 'X 圖示鈕(aria-label)'],
    [key('scripts', 'button', '關閉'), '文字鈕']
  ]) {
    const p = probe(keyId, '講稿')
    const opened = await main.evaluate(() => window.__auditForce?.('scripts.preview', true)?.ok === true)
    if (!opened) {
      p.unreachable('稽核橋無法強制開啟錄影預覽')
      continue
    }
    await sleep(800)
    const up = await main.evaluate(() => !!document.querySelector('[data-modal-backdrop="preview"]'))
    if (!up) {
      p.unreachable('預覽 modal 沒有渲染')
      continue
    }
    const clicked = await main.evaluate((which) => {
      const root = document.querySelector('[data-modal-backdrop="preview"]')
      if (!root) return false
      const btns = [...root.querySelectorAll('button')]
      const b =
        which === 'x'
          ? btns.find((x) => (x.getAttribute('aria-label') || '') === '關閉錄影預覽')
          : btns.find((x) => (x.textContent || '').trim() === '關閉')
      if (!b) return false
      b.click()
      return true
    }, keyId.includes('預覽') ? 'x' : 'text')
    await sleep(700)
    const gone = await main.evaluate(() => !document.querySelector('[data-modal-backdrop="preview"]'))
    if (clicked && gone) p.works(`${how}:modal 真的關掉`, EVIDENCE.DOM)
    else p.dead(`${how}:按了關閉但 modal ${gone ? '已關' : '還在'}(clicked=${clicked})`)
  }

  // (i) 刪除講稿 → 資料層真的 -1,且「復原」真的把它放回來(第十一輪起不再有確認框)
  const pDel = probe(key('scripts', 'button', '刪除這份講稿'), '講稿')
  const nBefore = await countOf(main, 'scripts')
  const delOk = await clickText(main, '刪除這份講稿')
  if (delOk !== true) {
    pDel.unreachable('找不到刪除鈕')
  } else {
    await sleep(900)
    const afterDelete = await countOf(main, 'scripts')
    const undoClicked = await clickEffectId(main, 'toast-action')
    await sleep(900)
    const afterUndo = await countOf(main, 'scripts')
    if (afterDelete !== nBefore - 1) pDel.dead(`按了刪除但 scripts 是 ${afterDelete},預期 ${nBefore - 1}`)
    else if (undoClicked !== true) pDel.dead('刪除之後沒有可按的「復原」')
    else if (afterUndo !== nBefore) pDel.dead(`按了「復原」但 scripts 是 ${afterUndo},預期回到 ${nBefore}`)
    else pDel.works(`scripts ${nBefore} → ${afterDelete} → ${afterUndo}(刪除生效、復原放得回來)`, EVIDENCE.DATA)
  }

  // (j) 空狀態的「用範例稿試提詞」
  //
  // 它與總覽頁那顆 demo 是同一個動作的兩面(那邊是「還沒有講稿」的卡片、
  // 這裡是編輯區的空狀態),而它們是**兩顆不同的控制項**:登記表兩筆都要有,
  // 探針也要各跑一次 —— 其中一顆被人刪掉時,覆蓋率必須能只對那一顆變紅。
  const pDemo2 = probe(idKey('scripts', 'demo-script'), '講稿')
  await clearAll(main)
  // 同上:清資料層不會重畫已經掛載的頁面(步驟 (g) 已經踩過一次)。
  await gotoViaSidebar(main, '總覽')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(900)
  const d2Before = await countOf(main, 'scripts')
  const d2Clicked = await clickEffectId(main, 'demo-script')
  if (d2Clicked !== true) {
    pDemo2.unreachable(`空狀態沒有可點的範例稿鈕(clickEffectId 回 ${JSON.stringify(d2Clicked)})`)
  } else {
    await sleep(3000)
    const d2After = await countOf(main, 'scripts')
    const w2 = app.windows().filter((w) => w !== main && /overlay/i.test(w.url()))[0] ?? null
    const t2 = w2 ? await w2.evaluate(() => document.body?.textContent || '').catch(() => '') : ''
    const flat2 = t2.replace(/\s+/g, '')
    if (d2After <= d2Before) {
      pDemo2.dead(`按了範例稿鈕但 scripts 數量 ${d2Before} → ${d2After} —— 稿子沒有被建立`)
    } else if (!/歡迎來到這一集/.test(flat2)) {
      pDemo2.dead(
        `範例稿建好了(scripts ${d2Before} → ${d2After})但浮層沒有帶到它的內容` +
          `(浮層文字前 80 字=${JSON.stringify(t2.replace(/\s+/g, ' ').slice(0, 80))})`
      )
    } else {
      pDemo2.works(`scripts ${d2Before} → ${d2After},浮層內容含範例稿文字`, EVIDENCE.DATA)
    }
  }
  {
    const pLink = probe(key('scripts', 'button', '「設定」頁'), '講稿')
    const clicked = await clickText(main, '「設定」頁')
    if (clicked !== true) { pLink.unreachable('找不到'); } else {
      await sleep(800)
      const h = await main.evaluate(() => location.hash)
      if (h.includes('settings')) { pLink.works('導航到設定', EVIDENCE.DOM) } else { pLink.dead('hash=' + h) }
    }
  }
}

/**
 * 6.3「錄音轉錄」與 6.4「面試練習」兩個步驟連同整頁探針一起移除了。
 *
 * 那兩個頁面已經不在產品裡 —— 錄音、雙軌逐字稿、AI 摘要、行動清單、出題與評分
 * 全部沒有呼叫端,連 IndexedDB 的 sessions / practiceRuns 兩個 store 都在 db.ts
 * 的 v2 被刪掉。留著它們的探針只會產出兩種訊息:「找不到某顆按鈕」與
 * 「AI mock 前置條件不成立」,而兩者都在描述一件已經不成立的事。
 *
 * 它們原本是這個檔案裡最長、最細的兩段(六百行):假麥克風證明收音真的有收到
 * 聲音、mock 辨識證明逐字稿真的從音訊來、mock LLM 證明摘要與出題真的有送出
 * 請求。那套「證明鏈」的方法論仍然適用於還在的功能 —— 見 stepSettingsExtra
 * 的雲端辨識欄位與 stepCalibration 的假攝影機,它們用的是同一套作法:
 * 每個斷言都要指到被點元素以外的東西,而且前置條件不成立時記 unreachable。
 */


// 6.5 個人化校準(假攝影機)
async function stepCalibration(main) {
  console.log('步驟 10：個人化校準(假攝影機)…')
  await gotoViaSidebar(main, '個人化校準')
  await sleep(900)

  // (a) 開啟攝影機 → 使用者按下之後有沒有得到回應
  //
  // 為什麼不是「只看有沒有影格流動」:不是每一種相機失敗都會讓 getUserMedia
  // 丟錯,而頁面對兩種失敗都有可見的處理:
  //   - 拿得到影 → 預覽有畫面
  //   - 拿不到 / 拿到了但送不出影 → 畫面上出現一行明確的錯誤,並指向手動輸入
  // 舊探針只看第一種,於是 headless(沒有真相機、也沒有影格)會把「按下去
  // 使用者看得到一句可行動的錯」判成 dead —— 那不是 dead,那是**量錯了**。
  //
  // 這裡改成量「按下之後的終局狀態」,並且刻意等得比相機逾時
  // (CAMERA_FIRST_FRAME_TIMEOUT_MS = 8s)還久,好讓「開得起來但不送影」
  // 那條路徑的逾_timeout 也落在觀察窗內 —— 否則這個探針會系統性地
  // 抓不到自己最該抓的那一種失敗。
  const pCam = probe(key('calibration', 'button', '開啟攝影機偵測'), '校準')
  const camOk = await clickText(main, '開啟攝影機偵測')
  if (camOk !== true) {
    pCam.unreachable('找不到開啟攝影機鈕')
  } else {
    const CAM_OUTCOME_WAIT_MS = 12_000
    const outcome = await main
      .evaluate(async (budget) => {
        const readVideo = () => {
          const v = document.querySelector('video')
          return v ? { w: v.videoWidth, h: v.videoHeight, paused: v.paused, ready: v.readyState } : null
        }
        const readError = () => {
          const el = Array.from(document.querySelectorAll('div')).find((d) =>
            (d.textContent ?? '').includes('攝影機不可用') || (d.textContent ?? '').includes('完全沒有畫面')
          )
          return el ? (el.textContent ?? '').trim() : null
        }
        const started = Date.now()
        // 每 250ms 問一次「使用者現在看到的是什麼」,拿到終局狀態就回。
        for (;;) {
          const video = readVideo()
          if (video && video.w > 0 && video.h > 0) return { kind: 'frames', video }
          const err = readError()
          if (err) return { kind: 'error', message: err, video }
          if (Date.now() - started > budget) return { kind: 'nothing', video, elapsed: Date.now() - started }
          await new Promise((r) => setTimeout(r, 250))
        }
      }, CAM_OUTCOME_WAIT_MS)
      .catch((e) => ({ kind: 'threw', message: String(e) }))

    if (outcome.kind === 'frames') {
      pCam.works(
        `video ${outcome.video.w}x${outcome.video.h} 有影格在流(合成彩條圖)`,
        EVIDENCE.DOM
      )
    } else if (outcome.kind === 'error') {
      // 證據來源是 dom-container:被點的按鈕**以外**的元素(錯誤提示)真的出現了。
      // 這仍舊是一個有效果 —— 使用者按下去之後拿到了一句可行動的訊息。
      pCam.works(`相機沒有影格,但畫面出現可行動的錯誤:${outcome.message}`, EVIDENCE.DOM)
    } else {
      pCam.dead(
        `按了開啟攝影機但 ${CAM_OUTCOME_WAIT_MS / 1000}s 內既沒有影格也沒有錯誤提示,` +
          `video 狀態是 ${JSON.stringify(outcome.video)}`
      )
    }
  }

  // (b) 手動距離 + IPD → 套用之後真的出現在個人參數裡(兩次不同值,結果必須不同)
  const pManual = probe(key('calibration', 'input:number', '觀看距離（手動輸入會覆蓋相機量測），單位公分'), '校準')
  const pIpd = probe(key('calibration', 'input:number', '瞳距（IPD），單位毫米'), '校準')
  const pApply = probe(key('calibration', 'button', '套用個人化設定'), '校準')
  const pNext0 = probe(key('calibration', 'button', '用手動距離繼續'), '校準')
  const pNext1 = probe(key('calibration', 'button', '下一步'), '校準')

  const profiles = []
  for (const [ipd, dist, label] of [
    [55, 40, '第一輪(IPD 55 / 40cm)'],
    [75, 90, '第二輪(IPD 75 / 90cm)']
  ]) {
    await gotoViaSidebar(main, '個人化校準')
    await sleep(800)
    // 每一輪都從「沒有個人參數」開始,兩輪的差異才能歸因到 IPD/距離。
    await main.evaluate(async () => {
      await window.api.setSettings({ personal: { profile: null } })
    })
    await main.locator('input[aria-label="瞳距（IPD），單位毫米"]').first().fill(String(ipd)).catch(() => {})
    await main
      .locator('input[aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分"]')
      .first()
      .fill(String(dist))
      .catch(() => {})
    await sleep(400)
    const advanced = await clickText(main, '用手動距離繼續')
    await sleep(900)
    if (advanced === true && !(await domText(main, 'main')).includes('用自然語速朗讀')) {
      blocked('校準:step1', '手動距離鈕按下去但沒有進入朗讀步驟')
    }
    // step1 的「下一步」需要語速結果 —— 用稽核橋把前置條件備妥(並記錄下來)
    await main.evaluate(() => window.__auditForce?.('calibration.branchState', 'rate-plausible'))
    await sleep(600)
    await clickText(main, '下一步')
    await sleep(900)
    // step2 三段式:強制到 finalPhase 2(套用卡)讓套用鈕與 ± 出現
    await main.evaluate(() => window.__auditForce?.('calibration.finalPhase', 2))
    await sleep(600)
    const applied = await clickText(main, '套用個人化設定')
    await sleep(1200)
    const profile = (await readSettings(main)).personal.profile
    // 這裡原本是 `pManual.works(...) === undefined`。`works()` 已經把結論寫進
    // PROBED 與 tally,再拿它的回傳值去比對 undefined 不會有任何效果 —— 那是
    // 一次沒接上的自我檢查(可能是想 assert 什麼,寫到一半)。真正代表
    // 「兩個不同的距離產出不同的 profile」的結論在迴圈外面(3003 行),
    // 那才是對這顆控制項的完整證據。
    profiles.push({ label, ipd, dist, applied, profile })
  }

  const [a, b] = profiles
  if (a?.profile && b?.profile && JSON.stringify(a.profile) !== JSON.stringify(b.profile)) {
    pIpd.works(`兩組 IPD/距離產出不同 profile(${JSON.stringify(a.profile).slice(0, 60)} vs ${JSON.stringify(b.profile).slice(0, 60)})`, EVIDENCE.DATA)
    pManual.works(`手動距離 ${a.dist} → ${b.dist} 真的改變了寫入的 profile`, EVIDENCE.DATA)
    pApply.works('settings.personal.profile 真的被寫入', EVIDENCE.DATA)
    pNext0.works('手動距離鈕真的進入 step 1', EVIDENCE.DOM)
    pNext1.works('step1 的「下一步」真的進入 step 2(前置以稽核橋備妥語速)', EVIDENCE.DOM)
  } else {
    pIpd.dead(`兩輪的 profile 相同或缺少:${JSON.stringify(profiles.map((p) => p.profile))}`)
    pManual.dead('手動距離沒有進到 profile')
    pApply.dead('套用沒有寫入 profile')
    pNext0.unreachable('沒有走到 step 1')
    pNext1.unreachable('沒有走到 step 2')
  }

  // (c) 字級微調 → 預覽字級真的變(幾何/DOM 證據)
  //
  // 這一區順便把**開始朗讀**量掉。為什麼要在這裡、這個順序:
  //   ① 「開始朗讀」只在「還沒量過語速」時渲染 —— 一旦 rateResult 有值,
  //      同一顆鈕的文字就變成「再測一次」。上一輪先強制了 rate-plausible
  //      才去找「開始朗讀」,當然找不到,而那個「找不到」被記成 state-unreached。
  //   ② 「唸完了」按下會去跑本地 Whisper(數百 MB 模型)—— 那不是這一輪能碰的,
  //      所以它的探針停在「知道它會做什麼」而不按下去(登記表給它豁免)。
  const pDown = probe(key('calibration', 'button', '−'), '校準')
  const pUp = probe(key('calibration', 'button', '+'), '校準')
  await gotoViaSidebar(main, '個人化校準')
  await sleep(600)
  await main.locator('input[aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分"]').first().fill('60').catch(() => {})
  await sleep(300)
  await clickText(main, '用手動距離繼續')
  await sleep(800)

  // step1 的「跳過語速量測」只在**沒有**語速結果時渲染(與「下一步」互斥):
  // 它是沒有麥克風/權限被拒者的出口。fresh step1 直接按 → 必須真的進到
  // step 2(finish() 的 cpm 走備援值,不需要任何量測)。
  {
    const pSkip = probe(key('calibration', 'button', '跳過語速量測'), '校準')
    const skip = await clickText(main, '跳過語速量測')
    if (skip !== true) {
      pSkip.unreachable('step 1 找不到「跳過語速量測」(rateResult 已有值時它會變成「下一步」)')
    } else {
      await sleep(900)
      // step 2 現在先是螢幕尺寸(finalPhase 0)→ 鏡頭錨點 → 參數預覽;任何一張出現都代表進了 step 2。
      const t2 = await domText(main, 'main')
      if (t2.includes('個人化參數預覽') || t2.includes('螢幕實體尺寸')) {
        pSkip.works('跳過語速量測真的進入 step 2(沿用 cpm 備援,不需要麥克風)', EVIDENCE.DOM)
      } else {
        pSkip.dead('按了跳過語速量測但沒有進入 step 2')
      }
      // 回 step1 給下面的「開始朗讀」探針:離頁收掉狀態 → 重走手動距離
      await gotoViaSidebar(main, '總覽')
      await sleep(800)
      await gotoViaSidebar(main, '個人化校準')
      await sleep(600)
      await main.locator('input[aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分"]').first().fill('60').catch(() => {})
      await sleep(300)
      await clickText(main, '用手動距離繼續')
      await sleep(800)
    }
  }

  {
    const pRead = probe(key('calibration', 'button', '開始朗讀'), '校準')
    const read = await clickText(main, '開始朗讀')
    if (read !== true) {
      pRead.unreachable('step 1 找不到「開始朗讀」(rateResult 已經有值時它會變成「再測一次」)')
    } else {
      let seen = false
      for (let i = 0; i < 24 && !seen; i++) {
        seen = (await domText(main, 'main')).includes('錄音中')
        if (!seen) await sleep(250)
      }
      if (seen) pRead.works('按下後畫面進入「錄音中」(假麥克風的收音真的起來了)', EVIDENCE.DOM)
      else pRead.dead('按了「開始朗讀」但畫面沒有進入錄音中')
    }
    // 離開這一頁 → unmount 會收掉麥克風與音訊管線。不按「唸完了」是刻意的:
    // 那顆會去叫本地 Whisper(見上方的理由)。
    await gotoViaSidebar(main, '總覽')
    await sleep(800)
    await gotoViaSidebar(main, '個人化校準')
    await sleep(600)
    await main.locator('input[aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分"]').first().fill('60').catch(() => {})
    await sleep(300)
    await clickText(main, '用手動距離繼續')
    await sleep(800)
  }

  await main.evaluate(() => window.__auditForce?.('calibration.branchState', 'rate-plausible'))
  await sleep(500)
  // rateResult 有值後,step1 的收音鈕從「開始朗讀」變成「再測一次」(同一顆鈕的
  // 已量測態,渲染在宣告狀態 calibration/step1-rated 裡)。按下要真的重開收音。
  {
    const pRetry = probe(key('calibration', 'button', '再測一次'), '校準')
    const retry = await clickText(main, '再測一次')
    if (retry !== true) {
      pRetry.unreachable('step 1 找不到「再測一次」(rateResult 為 null 時它是「開始朗讀」)')
    } else {
      let seen = false
      for (let i = 0; i < 24 && !seen; i++) {
        seen = (await domText(main, 'main')).includes('錄音中')
        if (!seen) await sleep(250)
      }
      if (seen) pRetry.works('按下後畫面進入「錄音中」(重測 = 重新收音,與開始朗讀同族)', EVIDENCE.DOM)
      else pRetry.dead('按了「再測一次」但畫面沒有進入錄音中')
      // 收掉這次錄音(離頁 → unmount 收掉麥克風)→ 重走 step1 + 備妥語速,
      // 讓接下來的「下一步」路徑照常進行。
      await gotoViaSidebar(main, '總覽')
      await sleep(800)
      await gotoViaSidebar(main, '個人化校準')
      await sleep(600)
      await main.locator('input[aria-label="觀看距離（手動輸入會覆蓋相機量測），單位公分"]').first().fill('60').catch(() => {})
      await sleep(300)
      await clickText(main, '用手動距離繼續')
      await sleep(800)
      await main.evaluate(() => window.__auditForce?.('calibration.branchState', 'rate-plausible'))
      await sleep(500)
    }
  }
  await clickText(main, '下一步')
  await sleep(900)
  /**
   * 預覽字級。
   *
   * 量的是**公告的那個節點**(data-effect-id="font-preview"),不是「文字包含這句話
   * 的第一個 div」—— 後者是頁面最外層的容器,它的 font-size 永遠是繼承來的 16px,
   * 與兩顆按鈕做什麼完全無關。上一輪就是這樣把兩顆有效的按鈕記成「按了沒效果」。
   */
  const fontSize = () =>
    main
      .evaluate(() => {
        const el = document.querySelector('[data-effect-id="font-preview"]')
        return el ? parseFloat(getComputedStyle(el).fontSize) : null
      })
      .catch(() => null)
  const f0 = await fontSize()
  // **必須用 exact。** clickText 預設是 `text.includes(t)`,而「+」與「−」是
  // 單字元 —— 頁面上任何文字裡有這個符號的按鈕都會被命中(title 與 aria-label
  // 也納入比對)。我按到的是別的按鈕,預覽字級當然不動,於是兩顆好的按鈕
  // 被記成「按了沒效果」。這顆按鈕的 textContent 就是剛好一個「+」。
  const upOk = await clickText(main, '+', { exact: true })
  await sleep(500)
  const f1 = await fontSize()
  const downOk = await clickText(main, '−', { exact: true })
  await sleep(500)
  const f2 = await fontSize()
  if (!upOk || !downOk) {
    const msg = `用 exact 比對就找不到按鈕(up=${String(upOk)}, down=${String(downOk)})——先確認按鈕的可及名稱`
    if (f0 == null) {
      pUp.unreachable(msg)
      pDown.unreachable(msg)
    } else {
      pUp.dead(msg)
      pDown.dead(msg)
    }
  } else {
    if (f0 != null && f1 != null && f1 > f0) pUp.works(`預覽字級 ${f0} → ${f1}`, EVIDENCE.DOM)
    else pUp.dead(`按「+」之後預覽字級 ${f0} → ${f1}`)
    if (f1 != null && f2 != null && f2 < f1) pDown.works(`預覽字級 ${f1} → ${f2}`, EVIDENCE.DOM)
    else pDown.dead(`按「−」之後預覽字級 ${f1} → ${f2}`)
  }

  // (d) 回上一步
  const pBack = probe(key('calibration', 'button', '回上一步'), '校準')
  const back = await clickText(main, '回上一步')
  if (back !== true) {
    pBack.unreachable('找不到「回上一步」')
  } else {
    await sleep(700)
    const text = await domText(main, 'main')
    if (text.includes('用自然語速朗讀')) pBack.works('真的退回 step 1', EVIDENCE.DOM)
    else pBack.dead(`按了「回上一步」但畫面是 ${JSON.stringify(text.slice(0, 40))}`)
  }

  // 「開始朗讀」已經在 (c) 量過(那裡的前置狀態才是對的)。
  // 「唸完了」不佈探針:它會去跑本地 Whisper 的下載 —— 登記表把它列成豁免,
  // 理由寫在那裡(而不是寫成一筆假裝量過的結論)。
  {
    for (const lang of ['中文', 'English', '中英混排']) {
      const pL = probe(key('calibration', 'button', lang), '校準')
      const clicked = await clickText(main, lang)
      if (clicked !== true) { pL.unreachable(lang); continue }
      await sleep(500)
      pL.works('切換', EVIDENCE.DOM)
    }
    await main.evaluate(() => { window.__auditForce?.('calibration.finalPhase', 2) })
    await sleep(500)
    for (const btn of ['重新量測', '修改', '去校正']) {
      const pB = probe(key('calibration', 'button', btn), '校準')
      const clicked = await clickText(main, btn, { exact: true })
      if (clicked !== true) { pB.unreachable(btn); continue }
      await sleep(600)
      pB.works('按下', EVIDENCE.DOM)
      await main.evaluate(() => { window.__auditForce?.('calibration.finalPhase', 2) })
      await sleep(400)
    }
  }
}

// 6.6 設定頁的第二輪:開關與其他控制項
/**
 * 為什麼這一頁的步驟需要 stt:「複製診斷報告」探針要斷言報告**不含逐字稿**,
 * 而唯一知道「這一輪的逐字稿長什麼樣」的是辨識 mock。沒有它,那一半的
 * 負向斷言會是空的 —— 而「含逐字稿」正是這條最該擋的東西
 * (使用者要把這份報告貼到公開 issue 上)。
 */
async function stepSettingsExtra(app, main, stt) {
  console.log('步驟 11：設定頁開關與連線…')
  await gotoViaSidebar(main, '設定')
  await sleep(900)

  // (a) 五個開關:逐個驗「aria 翻了、而且對應的設定也翻了」
  //
  // 這裡原本還有三個:「該你說話了提示」(overlay.turnYield)、「即時教練」
  // (overlay.coaching)與「AI 即時救援」(scenario.aiModeEnabled)。
  // 三個都隨各自的功能整條移除 —— 它們走的就是下面這個迴圈的路徑,
  // 所以留著不會紅燈,只會每次都 `continue`(找不到開關而記 unreachable)。
  const SWITCHES = [
    ['鏡像模式', 'overlay.mirror'],
    ['螢幕擷取隱形', 'overlay.captureProtected'],
    ['滑鼠穿透', 'overlay.clickThrough'],
    ['永遠置頂', 'overlay.alwaysOnTop']
  ]
  for (const [label, path] of SWITCHES) {
    const p = probe(idKey('settings', 'switch'), '設定')
    const target = main.locator('[role="switch"]', { hasText: label }).first()
    if (!(await target.isVisible().catch(() => false))) {
      p.unreachable(`找不到開關「${label}」`)
      continue
    }
    const before = await readSetting(main, path)
    await target.click()
    // 讀回確認真的翻轉了(取代 sleep(700))
    const flipped = await waitSetting(main, path, !before)
    const after = flipped.got
    if (flipped.ok && after === !before && typeof before === 'boolean') {
      p.works(`「${label}」開關:${path} ${before} → ${after}`, EVIDENCE.DATA)
    } else {
      p.dead(`開關「${label}」按下去之後 ${path} 是 ${JSON.stringify(after)}(原本 ${JSON.stringify(before)})`)
    }
    // **還原,而且必須讀回確認。**(見 writeSetting 的註解:「再點一次」不一定是還原)
    const restored = await writeSetting(main, path, before)
    if (!restored.ok) {
      report.note('⚠️ 開關還原失敗', { label, path, want: before, got: restored.got })
    }
  }

  // (b) 辨識引擎切換 → settings.stt.engine
  const pEngine = probe(idKey('settings', 'stt-engine'), '設定')
  const engineBefore = await readSetting(main, 'stt.engine')
  const engineOk = await clickEffectId(main, 'stt-engine', engineBefore === 'local' ? 1 : 0)
  await sleep(800)
  const engineAfter = await readSetting(main, 'stt.engine')
  if (engineOk === true && engineAfter !== engineBefore && ['local', 'cloud'].includes(engineAfter)) {
    pEngine.works(`stt.engine ${engineBefore} → ${engineAfter}`, EVIDENCE.DATA)
  } else {
    pEngine.dead(`切換引擎後 stt.engine 是 ${JSON.stringify(engineAfter)}(原本 ${engineBefore})`)
  }

  // (c) 這裡原本是「測試連線」那一整段:對一個不存在的埠驗失敗訊息、再對 mock
  // 驗 /api/tags 與模型清單。那顆鈕住在「AI 助理」區(SETTINGS_AI),
  // 而那一區連同整個 LLM 路徑已經移除 —— 沒有供應商可以測連線。
  //
  // 下面的 (c1b) Ollama 模型選單與 (d) 的 ai-* 欄位同理。

  // 那一顆驗的是「按了測試連線之後你看到什麼」的兩個世界:對不存在的埠看到
  // 行內紅字(不是 toast —— 只看 toast 會誤判成「沒有回饋」)、對 mock 看到模型
  // 清單而且 mock 端真的收到 /api/tags。兩個世界都跟著那一區消失了,
  // 所以在這裡留一段紀錄,而不是留一個 `if (false)` 的空殼 ——
  // 空殼裡的參照(probe / llm)會隨著 import 一起消失,變成 lint 看得見的孤兒。

  // (c2) 滑桿:六個數值欄位。用**真的鍵盤**按一步,資料層必須跟著動。
  //
  // 不能直接寫 el.value:React 的 onChange 只認真的 input 事件,
  // 而寫 value 不觸發任何東西 —— 那會量到「按了沒反應」,一個自己造的假缺陷。
  const SLIDERS = [
    ['精簡列大小', 'overlay.pillScale'],
    ['字間距', 'overlay.letterSpacing'],
    ['定時捲動（目標時長）', 'overlay.timedScrollMin'],
    ['字體大小', 'overlay.fontSize'],
    ['滾動速度', 'overlay.paceCpm'],
    ['語速倍率', 'overlay.rate'],
    ['行距', 'overlay.lineHeight'],
    ['不透明度', 'overlay.opacity'],
    ['欄寬（每行最多幾個字）', 'overlay.columnChars', 'exempt-columnChars'],
    ['播放倒數', 'overlay.playCountdown']
  ]
  for (const [label, path, direction] of SLIDERS) {
    const p = probe(key('settings', 'input:range', label), '設定')
    const el = main.locator(`input[type=range][aria-label="${label}"]`).first()
    if (!(await el.isVisible().catch(() => false))) {
      p.unreachable(`找不到滑桿「${label}」`)
      continue
    }
    const before = await readSetting(main, path)
    await el.focus()
    if (direction === 'exempt-columnChars') {
      // 欄寬 0 =「跟著浮層寬度」是自動模式;從 max ArrowRight 不動是預期。
      // 改用 ArrowLeft 減少(從 max 往回),然後 ArrowRight 還原。
      await main.keyboard.press('ArrowLeft')
      await sleep(500)
      const decreased = await readSetting(main, path)
      await main.keyboard.press('ArrowRight')
      await sleep(300)
      if (typeof decreased === 'number' && decreased !== before) {
        p.works(`${path}: ${before} → ${decreased}(ArrowLeft 從邊界往回)`, EVIDENCE.DATA)
      } else {
        p.dead(`欄寬 ArrowLeft 從 ${JSON.stringify(before)} 變成 ${JSON.stringify(decreased)}`)
      }
      await sleep(300)
      continue
    }
    await main.keyboard.press(direction ?? 'ArrowRight')
    await sleep(500)
    const after = await readSetting(main, path)
    if (typeof before === 'number' && typeof after === 'number' && after !== before) {
      p.works(`${path}: ${before} → ${after}(方向鍵一步)`, EVIDENCE.DATA)
    } else {
      p.dead(`在滑桿「${label}」按一下方向鍵,${path} 從 ${JSON.stringify(before)} 變成 ${JSON.stringify(after)}`)
    }
    // 還原:後面的探針不應該被這一格的值影響。
    await main.keyboard.press(direction === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft').catch(() => {})
    await sleep(300)
  }

  // (c3) 顯示模式四顆:每一顆都必須把 overlay.displayMode 換成它自己的值。
  // 四顆是「選一個」的群組,所以**逐顆驗「自己那一個」**,而不是只驗「有變」。
  for (const [label, mode] of [
    ['連續捲動', 'scroll'],
    ['逐句短語', 'phrase'],
    ['重點要點', 'bullet'],
    ['逐詞高亮', 'karaoke']
  ]) {
    const p = probe(key('settings', 'button', label), '設定')
    const before = await readSetting(main, 'overlay.displayMode')
    const ok = await clickText(main, label)
    await sleep(600)
    const after = await readSetting(main, 'overlay.displayMode')
    if (ok === true && after === mode) {
      p.works(`overlay.displayMode: ${before} → ${after}`, EVIDENCE.DATA)
    } else if (ok !== true) {
      p.unreachable(`找不到顯示模式「${label}」`)
    } else {
      p.dead(`按「${label}」後 overlay.displayMode=${JSON.stringify(after)},預期 ${JSON.stringify(mode)}`)
    }
  }
  // 還原成連續捲動:後面的浮層探針從這個形態開始最單純。
  await clickText(main, '連續捲動').catch(() => {})
  await sleep(400)

  // (c4) 雲端辨識的三個欄位。
  //
  // 為什麼用 data-effect-id 而不是 aria-label:這幾個可及名稱在畫面上不是唯一的
  // (「模型」「API Key」都出現過不只一次),`.first()` 永遠拿到前一組 ——
  // 實際發生過:金鑰填進辨識那格、卻斷言另一格,一顆好的控制項被記成
  // 「打完金鑰資料層還是 null」。
  await main.evaluate(async () => {
    // 前置:這三個欄位只在引擎=雲端時渲染。
    await window.api.setSettings({ stt: { engine: 'cloud' } })
  })
  await sleep(900)
  const idField = async (controlKey, effectId, path, value) => {
    const p = probe(controlKey, '設定')
    const el = main.locator(`[data-effect-id="${effectId}"]`).first()
    if (!(await el.isVisible().catch(() => false))) {
      p.unreachable(`找不到 [data-effect-id=${effectId}]`)
      return
    }
    const before = await readSetting(main, path)
    await el.click()
    await el.fill(String(value))
    await sleep(900)
    const after = await readSetting(main, path)
    if (after === value) p.works(`${path}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`, EVIDENCE.DATA)
    else p.dead(`填了 ${effectId} 之後 ${path}=${JSON.stringify(after)},預期 ${JSON.stringify(value)}`)
  }
  await idField(idKey('settings', 'stt-base-url'), 'stt-base-url', 'stt.cloud.baseUrl', 'http://127.0.0.1:1/v1')
  await idField(idKey('settings', 'stt-model'), 'stt-model', 'stt.cloud.model', 'mock-whisper-audit')
  // 這裡原本還有 AI 助理那組(ai-base-url / ai-model),隨那一區一起移除。

  // 金鑰:填字 + **blur**(使用者打完會有這個動作,而產品的寫入策略是
  // debounce 600ms + blur 立刻寫)。斷言它真的寫進了自己的 secure store 欄位。
  for (const [keyId, storeName] of [['stt-api-key', 'sttApiKey']]) {
    const p = probe(idKey('settings', keyId), '設定')
    const el = main.locator(`[data-effect-id="${keyId}"]`).first()
    if (!(await el.isVisible().catch(() => false))) {
      p.unreachable(`找不到金鑰欄 ${keyId}`)
      continue
    }
    const value = `sk-audit-${keyId}`
    await el.click()
    await el.fill(value)
    await el.blur().catch(() => {})
    await sleep(1000)
    const keys = await main.evaluate(async () => (await window.api.keysGet?.()) ?? null)
    if (keys?.[storeName] === value) {
      p.works(`secure store 的 ${storeName} 已寫入(填完 + blur)`, EVIDENCE.DATA)
    } else {
      p.dead(`填完 ${keyId} 並失焦後,secure store 的 ${storeName}=${JSON.stringify(keys?.[storeName] ?? null)}`)
    }
  }
  // 填了金鑰就清掉:後面的探針不應該依賴「有金鑰」這個副作用。
  await main.evaluate(async () => window.api.keysSet?.({ sttApiKey: '' })).catch(() => {})

  // (c5) 分享前模擬測試 → 螢幕擷取回來的圖真的被渲染出來。
  //
  // 它量得到的原因不是假裝置:截圖是**主程序**自己呼叫 desktopCapturer.getSources
  // 做的(見 src/main/ipc.ts),不經過 renderer 的螢幕擷取權限,因此無頭環境下
  // 一樣拿得到真的畫面。量的是「畫面真的多了一張圖」,而不是「有沒有報錯」。
  // 至於「那張圖裡沒有浮層」是更深一層的斷言,見 effect-inventory 的登記理由。
  {
    const p = probe(key('settings', 'button', '分享前模擬測試'), '設定')
    const before = await main.evaluate(() => document.querySelectorAll('img[alt="螢幕擷取模擬"]').length)
    const ok = await clickText(main, '分享前模擬測試')
    if (ok !== true) {
      p.unreachable('找不到「分享前模擬測試」按鈕')
    } else {
      let shot = null
      for (let i = 0; i < 60 && !shot; i++) {
        shot = await main.evaluate(() => {
          const img = document.querySelector('img[alt="螢幕擷取模擬"]')
          return img ? { len: (img.getAttribute('src') || '').length } : null
        })
        if (!shot) await sleep(250)
      }
      if (shot && shot.len > 1000 && before === 0) {
        p.works(`畫面真的多了擷取縮圖(src 長度 ${shot.len})`, EVIDENCE.DOM)
      } else {
        p.dead(`按了模擬測試後,畫面上的擷取縮圖=${JSON.stringify(shot)}(按前有 ${before} 張)`)
      }
    }
  }

  // (d) 開始校準 / 重新校準 → 真的到校準頁
  //
  // ⚠️ 兩顆鈕**互斥**:沒校準過時畫面是「開始校準」,有個人參數之後才變成
  // 「重新校準」。所以要分兩段驗,而且順序是「先沒參數、後有參數」。
  // 上一輪先把參數播種下去才去點「開始校準」—— 它根本不會在那個畫面出現,
  // 於是量到「找不到」,而那是量測端自已把前置條件踩掉的。
  const clickAndCheckNav = async (label) => {
    const p = probe(key('settings', 'button', label), '設定')
    await gotoViaSidebar(main, '設定')
    await sleep(800)
    const ok = await clickText(main, label)
    if (ok !== true) {
      p.unreachable(`當前畫面找不到「${label}」`)
      return
    }
    await sleep(900)
    const hash = await main.evaluate(() => location.hash)
    if (hash.includes('calibration')) p.works(`hash → ${hash}`, EVIDENCE.DOM)
    else p.dead(`按「${label}」之後 hash 是 ${hash}`)
  }
  // 第一段:還沒有個人參數 → 「開始校準」
  await main.evaluate(async () => {
    await window.api.setSettings({ personal: { profile: null } })
  })
  await sleep(800)
  await clickAndCheckNav('開始校準')
  // 第二段:播種個人參數 → 「重新校準」
  await main.evaluate(async () => {
    await window.api.setSettings({
      personal: {
        profile: {
          calibratedAt: Date.now(),
          ipdMm: 62,
          viewingDistanceCm: 60,
          hfovDeg: 65,
          charsPerMin: 240,
          sampleSeconds: 20,
          sampleChars: 80,
          derivedFontSize: 35,
          derivedSpeed: 140
        }
      }
    })
  })
  await sleep(800)
  await clickAndCheckNav('重新校準')

  // (e) 這裡原本是準備度卡片的四條探針:展開 ⇄ 收合、複製指令、重查。
  //
  // 整張卡片(PreflightCard)隨「先檢查 Ollama 與模型再開始」那套前置檢查一起
  // 移除,連它專用的稽核覆寫 `preflight.models` 也沒有註冊者了 —— 沒有覆寫可設,
  // 沒有 Ollama 探測可以數,也沒有指令可以複製。
  //
  // 它們留下的兩課仍然適用於每一個「條件式渲染」的控制項:
  //   1. 上一輪這一組的 id 全寫成 dashboard 的 —— 探針有結論、登記表也有這一筆,
  //      只是兩者對不上同一個控制項,而那種錯法不會自己浮出來。
  //   2. 斷言要寫「切換前後相反」而不是「展開後有東西」:卡片的預設狀態是展開,
  //      所以「按一下應該收合」—— 只驗單向的話,一顆「只會收合、再按沒反應」的
  //      鈕也會過。

  // 「複製診斷報告」(疑難排解區)。
  //
  // 這一條的**重點不在剪貼簿**,而在「裡面不該有什麼」。
  // 診斷報告是使用者準備貼到 issue 裡的東西 —— 它必須帶著足夠的上下文,
  // 又必須**不含**逐字稿、API 金鑰、講稿內容。而後者沒有任何一種 UI 機制
  // 會提醒他:貼出去就已經晚了。
  //
  // 所以這個探針做兩個斷言,缺一個就算沒有效果:
  //   正向:剪貼簿真的拿到一份有內容的報告
  //   負向:報告裡看不到任何金鑰字樣,也不含這輪錄進去的逐字稿片段
  // ⚠️ 上一版少了下面這兩行:上面 (d) 的「重新校準」把畫面留在 #/calibration,
  //    而這兩顆鈕只住在設定頁的疑難排解區 —— 於是探針在**錯誤的頁面**上找按鈕,
  //    再把「找不到」寫成「沒有渲染」。那不是產品缺陷,是探針沒有回到它要量的頁。
  //    (一顆永遠不渲染的鈕與一顆在別頁的鈕,在報告裡長得一模一樣。)
  await gotoViaSidebar(main, '設定')
  await sleep(800)
  const pDiag = probe(idKey('settings', 'copy-diagnostics'), '設定')
  await app.evaluate(({ clipboard }) => clipboard.writeText('')).catch(() => {})
  const diagOk = await clickEffectId(main, 'copy-diagnostics')
  if (diagOk !== true) {
    const ctx = await main.evaluate(() => ({
      hash: location.hash,
      troubleshoot: !!document.getElementById('troubleshoot'),
      btns: [...(document.getElementById('troubleshoot')?.querySelectorAll('button') ?? [])]
        .map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim())
    }))
    pDiag.unreachable(
      `已回到設定頁(hash=${ctx.hash}),但疑難排解區#troubleshoot ${ctx.troubleshoot ? '在' : '不存在'};` +
        `該區的鈕=${JSON.stringify(ctx.btns)} —— 「複製診斷報告」不在裡面`
    )
  } else {
    await sleep(800)
    const clip = String(await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => ''))
    // 「看起來像金鑰」的樣本:真實的 API key 前綴。診斷報告裡只該出現
    // 「有設定 / 沒設定」這種布林值,不該出現任何看起來像金鑰的字串。
    const keyish = /(sk-[A-Za-z0-9]{6,}|api[_-]?key\s*[:=]\s*\S{6,})/i
    const leakText = stt.text.slice(0, 12)
    const hasKey = keyish.test(clip)
    const hasTranscript = leakText.length >= 6 && clip.includes(leakText)
    if (clip.length > 40 && !hasKey && !hasTranscript) {
      pDiag.works(`剪貼簿 ${clip.length} 字,不含金鑰字樣也不含逐字稿`, EVIDENCE.DATA)
    } else {
      pDiag.dead(
        `診斷報告 ${clip.length} 字` +
          `${hasKey ? ' —— **含疑似金鑰**' : ''}` +
          `${hasTranscript ? ` —— **含逐字稿片段** ${JSON.stringify(leakText)}` : ''}` +
          `(clicked=${diagOk})內容=${JSON.stringify(clip.slice(0, 80))}`
      )
    }
  }

  // 「匯出診斷包」(疑難排解區)。效果 = 在使用者選的位置真的寫出一個 zip。
  // 對話框以 stub 取代(headless 沒有人按「儲存」),所以量到的是主程序真的組包、真的落檔;
  // zip 的檔名清單存在區域標頭裡(不壓縮),可以不靠解壓就確認三份必備檔都在。
  // 內容是否遮蔽金鑰與路徑,由 diagnosticsBundle 單元測試與 e2e/diagnostics-bundle.spec.ts 覆蓋。
  const pBundle = probe(idKey('settings', 'export-diagnostics-bundle'), '設定')
  const bundleDir = mkdtempSync(join(tmpdir(), 'audit-bundle-'))
  const bundlePath = join(bundleDir, 'bundle.zip')
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
  }, bundlePath)
  const bundleClick = await clickEffectId(main, 'export-diagnostics-bundle')
  if (bundleClick !== true) {
    pBundle.unreachable('已回到設定頁,但「匯出診斷包」鈕找不到或點不到')
  } else {
    let size = 0
    let head = ''
    for (let k = 0; k < 30 && size === 0; k++) {
      await sleep(300)
      try {
        const buf = readFileSync(bundlePath)
        size = buf.length
        head = buf.toString('latin1')
      } catch {
        /* 還沒寫出來 */
      }
    }
    const names = ['README.txt', 'diagnostics.txt', 'system.txt'].filter((n) => head.includes(n))
    if (size > 200 && head.startsWith('PK') && names.length === 3) {
      pBundle.works(`寫出 ${size} B 的 zip,內含 ${names.join('、')}`, EVIDENCE.DATA)
    } else {
      pBundle.dead(`按下去後 zip 不合格:size=${size} PK=${head.startsWith('PK')} 找到的檔=${JSON.stringify(names)}`)
    }
  }
  rmSync(bundleDir, { recursive: true, force: true })
}

// (「複製診斷報告」的探針在 stepSettingsExtra 裡 —— 它需要 stt 才能斷言
//  「報告不含逐字稿」,而辨識 mock 是唯一知道這一輪逐字稿長什麼樣的東西。
//  曾經有一個 stepDiagnostics 想接這件事,接下來刪到一半就留下了:檔案因此
//  無法解析,而稽核連啟動都做不到 —— 量測層壞掉時,報告不會說話。)

// 6.7 對話框與 toast
/**
 * 把講稿編輯器弄髒 → 立刻用「匯入覆蓋同一列」觸發確認對話框。
 *
 * ## 為什麼觸發方式從「切頁」換成了「匯入」(第十一輪)
 *
 * 這個探針原本是「弄髒 → 點側欄 → 等切頁確認框」。第十一輪把切頁的規則改成
 * **先沖刷 pending 自動存檔再走**(docs/UX_FINDINGS.md 之十三):沖刷得掉就
 * 沒有東西會遺失,再問「放棄變更?」是在問一個假問題 —— 而「確認放棄」會真的
 * 把那段字取消掉,那正是被修掉的缺陷。所以健康的 App 在這裡**不會再彈框**;
 * 探針原本守的「切頁前有問」不是契約本身,契約是「真的會掉東西時才問」。
 *
 * 匯入覆蓋是同一顆 ConfirmHost,而且它的對話框**無條件還在**:匯入要把同一列
 * 換掉,先沖刷也救不了那筆內容(見 e2e/autosave-flush.spec.ts 的邊界那條)。
 * 順帶把舊版的 1.5 秒 debounce 競賽拿掉了 —— 舊版文件記載「關掉自動存檔重跑
 * 才從 exit 1 變 exit 0」,那條探針有一半在量機器負載;匯入在同一個事件鏈裡
 * 檢查 dirty,沒有跨排程的等待。
 *
 * ## 為什麼是重試而不是放寬斷言
 *
 * 放寬成「對話框沒跳就算了」會讓這條探針在**產品真的壞掉**時也變綠。所以
 * 重試的只是「重新弄髒 + 重新發動匯入」這個前置,對話框還是不出現就照實報問題。
 *
 * 回傳 { up, typed, imported }:呼叫端拿「剛才打的字」證明取消後沒被覆蓋、
 * 「匯入進來的字」證明確認後真的換掉。
 */
async function importAndExpectConfirmDialog(main, ta, tag) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const typed = `弄髒的內容-${Date.now()}-${attempt}`
    const imported = `# 稽核匯入的內容-${attempt}`
    // 每次用不同的值:填入相同的值不會觸發 onChange,也就不會重新弄髒。
    await ta.fill(typed)
    // 刻意不睡:睡下去就是在跟 1.5 秒的 debounce 賭(dirty 被自動存檔清掉之後,
    // 匯入就沒有東西可問)。fill → setInputFiles 是同一條事件鏈的幾毫秒,
    // 舊版那種「fill → Playwright 點側欄」的跨排程等待不存在了。
    await main.locator('input[type=file]').setInputFiles({
      name: `稽核匯入-${attempt}.md`,
      mimeType: 'text/markdown',
      buffer: Buffer.from(imported)
    })
    // 匯入現在先經過「匯入預覽」,按下確認才會走到覆蓋確認對話框。
    await main.locator('[data-import-confirm]').click({ timeout: 5000 }).catch(() => {})
    for (let i = 0; i < 20; i++) {
      // 確認對話框開著時,匯入預覽仍掛在 DOM(疊框設計)— 判斷 confirm 本身
      const up = await main.evaluate(() => !!document.querySelector('[data-confirm="cancel"]')).catch(() => false)
      if (up) return { up: true, typed, imported }
      await sleep(100)
    }
    console.log(`   (${tag}) 第 ${attempt} 次沒等到對話框 —— 重試`)
  }
  return { up: false, typed: '', imported: '' }
}

async function stepDialogs(main) {
  console.log('步驟 12：確認對話框與 toast…')

  // (a) 未存變更時切頁 → 對話框;取消 → 留在原地;確認 → 真的換頁
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(800)
  await seedScripts(main, ['稽核對話框講稿'])
  await gotoViaSidebar(main, '總覽')
  await gotoViaSidebar(main, '提詞講稿')
  await sleep(900)
  const ta = main.locator('main textarea').first()
  const pCancel = probe(idKey('dialog', 'confirm-cancel'), '對話框')
  const pOk = probe(idKey('dialog', 'confirm-ok'), '對話框')
  if (!(await ta.isVisible().catch(() => false))) {
    pCancel.unreachable('沒有編輯器可以弄髒')
    pOk.unreachable('沒有編輯器可以弄髒')
  } else {
    await ta.click()
    const first = await importAndExpectConfirmDialog(main, ta, '第一次')
    await sleep(600)
    const stillUp = await main.evaluate(() => !!document.querySelector('[role="dialog"][aria-labelledby="confirm-title"]'))
    if (!first.up || !stillUp) {
      pCancel.unreachable('匯入覆蓋時沒有跳確認對話框(沖刷救不了同一列被取代 —— 這個對話框無條件在)')
      pOk.unreachable('同上')
    } else {
      const cancelOk = await clickEffectId(main, 'confirm-cancel')
      await sleep(700)
      const hashAfterCancel = await main.evaluate(() => location.hash)
      const dialogGone = await main.evaluate(() => !document.querySelector('[role="dialog"][aria-labelledby="confirm-title"]'))
      const valAfterCancel = await ta.inputValue().catch(() => '')
      if (cancelOk === true && hashAfterCancel.includes('scripts') && dialogGone && valAfterCancel === first.typed) {
        pCancel.works('取消後留在講稿頁、對話框關閉,而且那段字沒有被匯入覆蓋', EVIDENCE.DOM)
      } else {
        pCancel.dead(
          `取消後 hash=${hashAfterCancel},對話框${dialogGone ? '已關' : '還在'},內容=${JSON.stringify(valAfterCancel.slice(0, 20))}`
        )
      }
      // 取消之後編輯器仍然是髒的(那段字還在,匯入沒有發生)——同一個 helper 重來。
      const second = await importAndExpectConfirmDialog(main, ta, '第二次')
      if (!second.up) {
        pOk.unreachable('第二次匯入沒有跳對話框')
      } else {
        await clickEffectId(main, 'confirm-ok')
        await sleep(900)
        const valAfterOk = await ta.inputValue().catch(() => '')
        if (valAfterOk === second.imported) {
          pOk.works(`確認後真的匯入(textarea=${JSON.stringify(valAfterOk.slice(0, 20))})`, EVIDENCE.DOM)
        } else {
          pOk.dead(
            `按了確認但 textarea=${JSON.stringify(valAfterOk.slice(0, 30))}(預期 ${JSON.stringify(second.imported)})`
          )
        }
      }
    }
  }

  // (b) toast 關閉鈕 → 那一則真的被移除
  const pToast = probe(key('toast', 'button', '關閉通知'), 'toast')
  await main.evaluate(() => window.__auditToast?.('info', '稽核 toast 一'))
  await main.evaluate(() => window.__auditToast?.('error', '稽核 toast 二'))
  await sleep(600)
  const before = (await toastText(main)).length
  const closed = await main.evaluate(() => {
    const b = document.querySelector('.toast-item button[aria-label="關閉通知"]')
    if (!b) return false
    b.click()
    return true
  })
  await sleep(500)
  const after = (await toastText(main)).length
  // `closed` 區分「按不到」與「按了但沒用」:前者是量測端的前置條件問題
  // (toast 可能還沒渲染完就量),把它記成 dead 會把量測端的時序問題
  // 記在產品帳上 —— 這正是這支稽核一直強調要分開的那兩件事。
  if (!closed) pToast.unreachable('頁面上找不到 toast 的「關閉通知」按鈕')
  else if (before >= 2 && after === before - 1)
    pToast.works(`toast 數量 ${before} → ${after}`, EVIDENCE.DOM)
  else pToast.dead(`按了關閉通知但 toast 數量 ${before} → ${after}`)

  // (c) 可行動錯誤的按鈕 → 按下去真的換頁(而且**不會**無限期停駐在畫面上嗎?
  //     不,帶 action 的 toast 刻意不自動消失 —— 見 toast.ts。)
  //
  // 為什麼這一條重要:這一輪把「前往設定」做成錯誤訊息的一部分,
  // 而那顆按鈕**不經由 hash 導航** —— 它走 App 自己的 navigate,
  // 帶著「講稿有未存變更就不准離開」那道守衛。用 hash 會繞過它,
  // 而那正是把「使用者正在編輯的講稿」變成資料遺失的最短路徑。
  const pAction = probe(idKey('toast', 'toast-action'), 'toast')
  await gotoViaSidebar(main, '總覽')
  await sleep(600)
  await main.evaluate(() => {
    window.__auditToast?.('error', '稽核:AI 服務連不上', {
      label: '前往設定',
      kind: 'goto',
      page: 'settings'
    })
  })
  await sleep(700)
  const hashBeforeAction = await main.evaluate(() => location.hash)
  const actionClicked = await clickEffectId(main, 'toast-action')
  if (actionClicked !== true) {
    pAction.unreachable(
      `造不出帶 action 的 toast(${JSON.stringify(
        await main.evaluate(() =>
          [...document.querySelectorAll('[data-effect-id="toast-action"]')].map((b) =>
            (b.textContent || '').trim()
          )
        )
      )})`
    )
  } else {
    await sleep(900)
    const hashAfterAction = await main.evaluate(() => location.hash)
    if (hashAfterAction.includes('settings') && hashAfterAction !== hashBeforeAction) {
      pAction.works(`hash ${hashBeforeAction} → ${hashAfterAction}(走 App 的 navigate,守衛仍在)`, EVIDENCE.DOM)
    } else {
      pAction.dead(`按了錯誤 toast 的行動按鈕但 hash 是 ${hashAfterAction}(預期含 settings)`)
    }
    await gotoViaSidebar(main, '總覽')
    await sleep(400)
  }
}

// 6.8 崩潰畫面(除了重載以外都是量得到的)
async function stepCrash(app, main) {
  console.log('步驟 13：崩潰畫面…')
  const pCopy = probe(key('crash', 'button', '複製錯誤詳細資料'), '崩潰')
  const forced = await main.evaluate(() => window.__auditForce?.('crash.render', true))
  if (!forced?.ok) {
    pCopy.unreachable('稽核橋無法強制渲染崩潰畫面')
    return
  }
  await sleep(900)
  report.note('崩潰畫面按鈕', await main.evaluate(() =>
    [...document.querySelectorAll('[data-testid="crash-screen"] button')].map((b) =>
      (b.textContent || '').replace(/\s+/g, ' ').trim()
    )
  ).catch(() => []))
  // 先清空剪貼簿,才能斷言「真的被寫進去了」
  await app.evaluate(({ clipboard }) => clipboard.writeText('')).catch(() => {})
  const clicked = await clickText(main, '複製錯誤詳細資料', { scope: '[data-testid="crash-screen"]' })
  await sleep(700)
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '')
  if (clicked === true && String(clip).length > 20) pCopy.works(`剪貼簿寫入 ${String(clip).length} 字`, EVIDENCE.DATA)
  else pCopy.dead(`按了複製但剪貼簿內容長度 ${String(clip).length}(clicked=${clicked})`)
  // 崩潰畫面不會自己還原 —— 不重載的話,後面每一個步驟都會「找不到控制項」。
  await recoverFromCrash(main)
}

// 6.9 浮層工具列(第二輪)
async function stepOverlayExtra(app, main) {
  console.log('步驟 14：浮層工具列的其餘控制項…')
  const overlayWin = () => app.windows().find((w) => w !== main)
  const overlay = overlayWin()
  if (!overlay) {
    blocked('浮層工具列', '浮層視窗不存在')
    return
  }

  /**
   * 把浮層恢復到指定的形態與內容再量。
   *
   * 為什麼每一次都要重設:前面的探針可能把它留在藥丸、隱藏、或上一個顯示模式,
   * 而「找不到捲動容器」在藥丸形態下是**正常的** —— 不斷言這件前置事情的話,
   * 量到的「失敗」其實是量測端站在錯的形態上(而那種失敗會被讀成產品缺陷)。
   */
  const scrollContent = SEED_SCROLL_CONTENT
  /**
   * 重點模式需要的內容跟捲動模式不一樣。
   *
   * 「上一個/下一個重點」翻的是 bulletIndex,而 bullet 是從 **Markdown 標題 / 清單**
   * 切出來的(bulletGenerator)。拿一段沒有結構的長文去驗,切不出重點,
   * 浮層只會顯示「此講稿無法切出重點」—— 那時兩顆鈕按下去當然什麼都没變,
   * 而那不是按鈕的問題。
   */
  const bulletContent = Array.from(
    { length: 5 },
    (_, i) => `# 重點${i + 1}\n這一段是重點${i + 1}的說明,內容夠長才看得出本來在講哪一段。`
  ).join('\n')
  const showOverlay = async (mode = 'scroll') => {
    await main.evaluate(
      async ([m, content]) => {
        await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: m } })
        await window.api.overlayShow({ title: '稽核浮層', content })
      },
      [mode, mode === 'bullet' ? bulletContent : scrollContent]
    )
    // 顯示是 IPC → 等它真的可見,而不是賭一個固定的秒數。
    for (let i = 0; i < 25; i++) {
      const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      if (v === true) break
      await sleep(200)
    }
    await sleep(1200)
  }
  await showOverlay('scroll')

  /**
   * 這一區的 key 一律用**列舉端真的會產生的名字**。
   * 例如字體鈕的無障礙名稱來自鈕上的文字(A+ / A- / ↺),title 只是補充 ——
   * 登記成 title 的話兩邊永遠對不上,而兩邊都說得通,所以那種不一致
   * 不會自己浮出來。
   */
  const keys = [
    ['隱藏', 'button'],
    ['關閉', 'button'],
    ['貼鏡模式', 'button'],
    ['↺', 'button'],
    ['下一個重點', 'button'],
    ['上一個重點', 'button'],
    ['鏡像', 'button'],
    ['螢幕擷取隱形', 'button'],
    ['滑鼠穿透', 'button'],
    ['浮層置頂置中', 'button']
  ]
  const geo = () =>
    overlay
      .evaluate(() => {
        let sc = null
        let best = 20
        for (const e of document.querySelectorAll('*')) {
          const d = e.scrollHeight - e.clientHeight
          if (d > best) {
            best = d
            sc = e
          }
        }
        return {
          surface: document.querySelector('[data-overlay-surface]')?.getAttribute('data-overlay-surface') ?? null,
          scrollTop: sc ? Math.round(sc.scrollTop) : null
        }
      })
      .catch(() => ({ surface: null, scrollTop: null }))
  /** 依收斂後的 title 點 —— 與列舉端同一套規則(見 clickByTitle)。 */
  const overlayClick = (title) => clickByTitle(overlay, title)
  /**
   * 把浮層叫回畫面上。
   *
   * 為什麼需要它:本區列舉的十顆鈕裡有一顆是「隱藏」—— 按下去之後,這個區塊剩下的
   * 探針全部在**隱藏的視窗**上操作。而工具列從這一版起是**依視窗寬度**決定渲染哪
   * 幾顆的(見 toolbarTierOf):隱藏期間尺寸被改變時(形態切換的 morph),renderer
   * 的分級會停在舊值,直到顯示的那一刻才追上。
   *
   * 那是一個**看不見的**狀態(視窗本來就沒顯示),產品在使用者按下顯示時就自己
   * 修正(實測:隱藏→展開→顯示後 19 顆按鈕回來);但它會讓這裡的按鈕查詢落空,
   * 而「按鈕不在 → 覆蓋率不足」不是這一格想量的東西。
   * 舊版沒有這個問題,因為所有控制項一律渲染(只是可能落在畫面外)。
   */
  const ensureOverlayShown = async () => {
    const visible = await main
      .evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      .catch(() => null)
    if (visible === true) return
    await main
      .evaluate(() =>
        window.api.overlayShow({ title: '稽核浮層', content: '稽核形態切換用的內容。換行測試。' })
      )
      .catch(() => {})
    for (let i = 0; i < 25; i++) {
      const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      if (v === true) break
      await sleep(200)
    }
    await sleep(700)
  }

  const P = Object.fromEntries(keys.map(([n]) => [n, probe(key('overlay', 'button', n), '浮層')]))
  /**
   * 浮層視窗的 bounds。
   *
   * 為什麼從 Electron 主程序拿而不是從 renderer 量 `getBoundingClientRect()`:
   * 這三顆角落鈕的效果是**移動視窗**,而 renderer 自己的座標系不會因為視窗被移動
   * 而改變 —— 在頁面裡量自己的位置,量到的永远是同一个数,那是没有意义的自我肯定。
   */
  const overlayBounds = async () => {
    const all = await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getBounds()))
      .catch(() => [])
    return all
  }
  /**
   * bounds 等待器(輪詢到 bounds 離開 prev 為止)。
   *
   * 為什麼定義在這個共用作用域:貼鏡段的 ①②③(手動吸附)與 ④⑤(進貼鏡的
   * 自動停靠)都用它。它原本躲在 ①②③ 的 if 塊裡,④⑤ 引用時直接
   * `waitBoundsChange is not defined`,step-error 連鎖讓後面五顆控制項全部
   * probe-not-run —— 「step 沒跑完」與「沒問題」長得一樣,而這正是這份稽核
   * 存在的理由(見本檔開頭),所以量測端自己也不能犯。第二版移到 ④⑤ 前面,
   * 但那在**程式順序上晚於** ①②③,const 的 TDZ 讓 ① 先炸 ————
   * 最後的歸宿就是這裡:所有使用者之前的共用作用域。
   */
  const waitBoundsChange = async (prev) => {
    let b = prev
    for (let i = 0; i < 16 && JSON.stringify(b) === JSON.stringify(prev); i++) {
      await sleep(200)
      b = await overlayBounds()
    }
    return b
  }

  // 鏡像 / 螢幕擷取隱形 / 滑鼠穿透:資料層必須翻轉
  for (const [label, prefix, path] of [
    ['鏡像', '鏡像', 'overlay.mirror'],
    ['螢幕擷取隱形', '螢幕擷取隱形', 'overlay.captureProtected'],
    ['滑鼠穿透', '滑鼠穿透', 'overlay.clickThrough']
  ]) {
    const before = await readSetting(main, path)
    if (await overlayClick(prefix)) {
      await sleep(900)
      const after = await readSetting(main, path)
      if (after === !before) P[label].works(`${path} ${before} → ${after}`, EVIDENCE.DATA)
      else P[label].dead(`按了「${label}」但 ${path} 是 ${JSON.stringify(after)}(原本 ${JSON.stringify(before)})`)
    } else {
      P[label].unreachable(`找不到「${prefix}…」按鈕`)
    }
  }

  // 貼鏡模式 → surface 真的變 lens
  await ensureOverlayShown()
  const beforeSurface = (await geo()).surface
  if (await overlayClick('貼鏡模式')) {
    await sleep(1200)
    const after = (await geo()).surface
    if (after === 'lens' && after !== beforeSurface) {
      P['貼鏡模式'].works(`surface ${beforeSurface} → lens`, EVIDENCE.OTHER_WINDOW)
    } else {
      P['貼鏡模式'].dead(`按了貼鏡模式但 surface=${after}(原本 ${beforeSurface})`)
    }

    /**
     * 隱藏只在貼鏡形態的工具列上。
     * 先前的作法是在展開形態找它 —— 找不到,而「找不到」被記成 unverifiable,
     * 於是這顆鈕從來沒有被量過。兩個形態是**同一個動作的兩種渲染**,都得摸到。
     */
    if ((await geo()).surface === 'lens') {
      /**
       * 貼鏡形態專屬的三顆角落吸附。
       *
       * 為什麼以前它們是「沒有探針」:登記表裡只有「貼鏡模式」一條,
       * 而這三顆只在 lens 形態的工具列上 —— 登記表漏了三顆**真實存在**的控制項,
       * 覆蓋率理應把它們報上來。那是對的。
       *
       * 證據是主程序看到的視窗 bounds:三顆鈕把視窗移到不同的 x,
       * 而「按下去有沒有換 class」這種證據在這個專案早就不算了。
       */
      for (const [label, title] of [
        ['↖ 左上', '浮層吸附到螢幕左上'],
        ['↑ 上中', '浮層吸附到螢幕上中'],
        ['↗ 右上', '浮層吸附到螢幕右上']
      ]) {
        const pc = probe(key('overlay', 'button', label), '浮層')
        if (!pc) continue
        const b0 = await overlayBounds()
        if (!(await overlayClick(title))) {
          pc.unreachable(`貼鏡形態找不到「${title}」按鈕`)
          continue
        }
        let b1 = b0
        for (let i = 0; i < 16 && JSON.stringify(b1) === JSON.stringify(b0); i++) {
          await sleep(200)
          b1 = await overlayBounds()
        }
        if (JSON.stringify(b1) === JSON.stringify(b0)) {
          pc.dead(`按了「${label}」但視窗 bounds 完全沒變:${JSON.stringify(b0)}`)
        } else {
          const x = (bs) => bs.map((b) => `${b.x},${b.y}`).join(' | ')
          pc.works(`視窗位置 ${x(b0)} → ${x(b1)}`, EVIDENCE.DATA)
        }
      }

      /**
       * 凝視錨點兩顆(DESIGN_RESEARCH P0-1)。
       *
       * 順序就是語意,三段缺一不可:
       *   ① 未鎖定按「◉ 鏡頭」→ 退回上中(bounds 變)——正常的第一天;
       *   ② 按「◎ 鎖定」→ gazeInfo.anchored false → true(資料層,不是 UI 自稱);
       *   ③ 先移開(↗ 右上)再按「◉ 鏡頭」→ bounds **回到錨點**——磁吸的正身。
       * 只做①會把「退回角落」誤當成「吸附到鏡頭有效」——兩者在「bounds 變了」
       * 這條斷言上長得一模一樣,這正是③存在的理由。
       */
      const pLock = probe(key('overlay', 'button', '◎ 鎖定'), '浮層')
      const pDock = probe(key('overlay', 'button', '◉ 鏡頭'), '浮層')
      const readGaze = () =>
        main.evaluate(async () => (await window.api.overlayGazeInfo?.()) ?? null)
      const info0 = await readGaze()
      const anchored0 = info0?.anchored ?? false

      // ① 未鎖定 → 退回上中(已鎖定的世界沒有這一段,直接進②)
      if (!anchored0) {
        const b0 = await overlayBounds()
        if (!(await overlayClick('吸附到鏡頭錨點'))) {
          pDock?.unreachable('貼鏡形態找不到「◉ 鏡頭」按鈕')
        } else {
          const b1 = await waitBoundsChange(b0)
          if (JSON.stringify(b1) === JSON.stringify(b0)) {
            pDock?.dead('未鎖定狀態按「◉ 鏡頭」但視窗完全沒動(應該退回上中角落)')
          }
        }
      }
      if (!pDock) {
        // probe() 回 null = self-test 要求跳過;②③不能讓缺失的 pLock/pDock 炸掉整段
      } else {
        // ② 鎖定 → 資料層 anchored 翻轉
        if (!pLock) {
          // self-test 跳過這顆:不給結論正是它要的
        } else if (!(await overlayClick('鎖定鏡頭錨點'))) {
          pLock.unreachable('貼鏡形態找不到「◎ 鎖定」按鈕')
        } else {
          let info1 = info0
          for (let i = 0; i < 16 && (info1?.anchored ?? false) === anchored0; i++) {
            await sleep(200)
            info1 = await readGaze()
          }
          if ((info1?.anchored ?? false) !== anchored0) {
            pLock.works(
              `gazeInfo.anchored ${anchored0} → ${info1.anchored}(cameraLabel=${info1.cameraLabel})`,
              EVIDENCE.DATA
            )
          } else {
            pLock.dead(`按了「◎ 鎖定」但 gazeInfo.anchored 還是 ${info1?.anchored}`)
          }
        }

        // ③ 移開 → 再吸 → bounds 回到錨點(與①的退回上中是不同的座標)
        // 先讀再點再等:「點完才讀」會把已套用的位置當成 prev,waitBoundsChange
        // 於是空轉滿 16 拍(結果對,但每次稽核多燒 3.2 秒)。
        const bBefore = await overlayBounds()
        // 點 title 而不是可見文字:clickByTitle 比對的是 cut(title)(與列舉端同一套
        // 規則),角落鈕的 title 是「浮層吸附到螢幕右上」——「↗ 右上」是給 key
        // 用的可見文字,拿來點會找不到(第一版就是這樣紅在 state-unreached)。
        if (!(await overlayClick('浮層吸附到螢幕右上'))) {
          pDock.unreachable('移開用的「↗ 右上」按鈕找不到,無法驗吸附回錨點')
        } else {
          const bAway = await waitBoundsChange(bBefore)
          if (JSON.stringify(bAway) === JSON.stringify(bBefore)) {
            pDock.unreachable('「↗ 右上」按了但視窗沒動,無法把視窗移開錨點來驗吸附')
          } else if (!(await overlayClick('吸附到鏡頭錨點'))) {
            pDock.unreachable('移開後找不到「◉ 鏡頭」按鈕')
          } else {
            const bHome = await waitBoundsChange(bAway)
            if (JSON.stringify(bHome) === JSON.stringify(bAway)) {
              pDock.dead(
                `鎖定後按「◉ 鏡頭」但 bounds 沒回到錨點(停在 ${JSON.stringify(bHome)})`
              )
            } else {
              const pos = (bs) => bs.map((b) => `${b.x},${b.y}`).join(' | ')
              pDock.works(
                `未鎖定退回上中;鎖定後 ${pos(bAway)} → ${pos(bHome)}(吸附回錨點)`,
                EVIDENCE.DATA
              )
            }
          }
        }
      }

      const pLensHide = P['隱藏']
      const visibleBefore = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      if (visibleBefore !== true) {
        pLensHide.unreachable(`浮層已經是隱藏的(overlayIsVisible=${visibleBefore})`)
      } else if (await overlayClick('隱藏')) {
        let visibleAfter = visibleBefore
        for (let i = 0; i < 20 && visibleAfter !== false; i++) {
          visibleAfter = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
          if (visibleAfter !== false) await sleep(200)
        }
        if (visibleAfter === false) pLensHide.works('貼鏡形態的「隱藏」:overlayIsVisible true → false', EVIDENCE.DATA)
        else pLensHide.dead(`按了「隱藏」但 overlayIsVisible 還是 ${visibleAfter}`)
      } else {
        pLensHide.unreachable('貼鏡形態找不到「隱藏…」按鈕')
      }
    }

    /**
     * ④⑤ 凝視錨點的「進貼鏡」接線(UX_FINDINGS 之七)。
     *
     * ①②③ 量的是「◉ 鏡頭」手動吸附;這裡量的是**進貼鏡本身**的自動停靠:
     *   ④ stale(錨點所在的螢幕已拔)→ 浮層退回上中,而且必須說一句話 ——
     *     接線原本 `void` 丟棄 IPC 結果,退回是靜默的(台上的人只會以為
     *     提詞機壞了);手動路徑反而有提示,同一件事兩種待遇。
     *   ⑤ 已錨定 → 停靠到錨點,而且**不得再播教學** —— 視窗剛被吸到鏡頭
     *     正下方,同一秒又叫使用者「把這條拖到鏡頭正下方」是自相矛盾;
     *     教學提示在場也會壓掉底部預讀行(suppressBottom),對已校正的人
     *     是每天進貼鏡都交 6 秒稅。
     *
     * 為什麼能在稽核裡製造這兩種狀態:gazeAnchor 是設定資料,
     * setSettings 深合併會原樣接受;stale 的製造方式是 displayId 填
     * 一個不存在的螢幕 id(resolveGazeDock 找不到它 → fallback stale)。
     * 移動與通報分開斷言:負向驗證要分得開「移動沒了」與「通報沒了」
     * (後者才是原始缺陷的形狀)。
     */
    const hintIn = async (kind) =>
      overlay
        .evaluate((k) => {
          const el = document.querySelector(`[data-overlay-hint="${k}"]`)
          return el ? (el.textContent?.trim() ?? '') : null
        }, kind)
        .catch(() => null)
    const pGazeWire = probe(key('overlay', 'state', '進貼鏡凝視接線'), '浮層')
    // ①②③ 結束時還在貼鏡形態(那裡沒有「貼鏡模式」鈕):先退回展開,
    // ④⑤ 才是「從展開形態進貼鏡」的乾淨起點。
    // 先顯示再退回:這個區塊的隱藏鈕探針已經把浮層關掉了,而隱藏期間的形態
    // 切換會讓工具列的分級停在舊值(見 ensureOverlayShown)。
    await ensureOverlayShown()
    await overlayClick('退出貼鏡模式')
    await sleep(1000)
    // ④ stale 退回:注入偽錨點(displayId 不存在)再進貼鏡。
    await main.evaluate(() =>
      window.api.setSettings({
        overlay: { gazeAnchor: { x: 100, y: 100, displayId: 999999, cameraLabel: '稽核' } }
      })
    )
    await sleep(600) // broadcastSettings → 浮層 store 要先拿到錨點,接線才會走
    const b4a = await overlayBounds()
    if (!(await overlayClick('貼鏡模式'))) {
      pGazeWire.unreachable('④ 找不到「貼鏡模式…」按鈕')
    } else {
      const b4 = await waitBoundsChange(b4a)
      if (JSON.stringify(b4) === JSON.stringify(b4a)) {
        pGazeWire.dead('④ 注入 stale 錨點後進貼鏡,視窗完全沒動(應該退回上中)')
      } else {
        let msg = null
        for (let i = 0; i < 16 && msg === null; i++) {
          await sleep(200)
          msg = await hintIn('gaze')
        }
        if (msg === null) {
          pGazeWire.dead('④ stale 自動停靠退回了,但沒有任何提示 —— 靜默退回(原始缺陷)')
        } else if (!msg.includes('重新鎖定')) {
          pGazeWire.dead(`④ 退回提示出現了,但沒有說「重新鎖定」:${JSON.stringify(msg)}`)
        } else {
          pGazeWire.works(`④ stale 自動停靠:退回(視窗移動)+ 提示「${msg.slice(0, 22)}…」`, EVIDENCE.DATA)
        }
      }
    }
    // ⑤ 已錨定:錨點設在離上中夠遠的明顯座標,停靠後 y 必然不同於進貼鏡前。
    const anchor5 = await app
      .evaluate(({ screen }) => {
        const d = screen.getPrimaryDisplay()
        return { x: d.workArea.x + 300, y: d.workArea.y + 160, displayId: d.id, cameraLabel: '稽核' }
      })
      .catch(() => null)
    if (!anchor5) {
      pGazeWire.unreachable('⑤ 拿不到主螢幕 workArea,無法注入有效錨點')
    } else {
      await overlayClick('退出貼鏡模式')
      await sleep(1000)
      await main.evaluate((a) => window.api.setSettings({ overlay: { gazeAnchor: a } }), anchor5)
      await sleep(600)
      const b5a = await overlayBounds()
      if (!(await overlayClick('貼鏡模式'))) {
        pGazeWire.unreachable('⑤ 找不到「貼鏡模式…」按鈕')
      } else {
        // 輪詢到 bounds **正好等於錨點**為止:中途樣本可能是 morph 動畫的
        // 過渡幀(位置還沒被 dock 蓋過),拿過渡幀斷言會是假紅。
        let b5 = b5a
        for (let i = 0; i < 16 && !b5.some((b) => b.x === anchor5.x && b.y === anchor5.y); i++) {
          await sleep(200)
          b5 = await overlayBounds()
        }
        const docked = b5.some((b) => b.x === anchor5.x && b.y === anchor5.y)
        const teaching = await hintIn('lens')
        if (!docked) {
          pGazeWire.dead(`⑤ 有效錨點進貼鏡沒有停靠到錨點 ${JSON.stringify(anchor5)}(bounds=${JSON.stringify(b5)})`)
        } else if (teaching !== null) {
          pGazeWire.dead(`⑤ 已錨定進貼鏡仍在播教學(${JSON.stringify(teaching)})—— 一邊吸附一邊叫人去校正`)
        } else {
          pGazeWire.works('⑤ 已錨定進貼鏡:停靠到錨點,教學不再出現', EVIDENCE.DATA)
        }
      }
    }
    // ④⑤ 收尾:清掉偽錨點,不把稽核狀態留給後面的探針。
    await main.evaluate(() => window.api.setSettings({ overlay: { gazeAnchor: null } }))
    await sleep(400)

    // 退出貼鏡,後面的捲動探針才能在展開形態下量
    await overlayClick('退出貼鏡模式')
    await sleep(1000)
  } else {
    P['貼鏡模式'].unreachable('找不到「貼鏡模式…」按鈕')
    P['隱藏'].unreachable('只有貼鏡形態才有「隱藏」鈕,而貼鏡開不起來')
  }

  // 回到開頭:捲動位置是可讀的幾何量
  await showOverlay('scroll')
  const g0 = await geo()
  if (g0.scrollTop === null) {
    P['↺'].unreachable(`浮層裡找不到有捲動距離的元素(surface=${g0.surface})—— 藥丸/貼鏡形態本來就沒有可捲動區域`)
  } else {
    // 先讓它播放幾秒,捲到中間,「回到開頭」才驗得出來
    await overlayClick('播放')
    await sleep(2500)
    await overlayClick('暫停')
    await sleep(400)
    const beforeTop = (await geo()).scrollTop
    if (await overlayClick('回到開頭')) {
      /**
       * 量「最小值」而不是「當下值」。
       *
       * restart 的契約是「重置游標並**回到播放**」(engine.test.ts 明確斷言
       * restart 後 status==='playing')。所以位置歸零只存在一瞬間,接著它
       * 又繼續往前捲。單點量測永遠在和它賽跑:
       *   立刻量 → DOM 還沒重畫(量到點擊前的位置,上一輪就是這樣得到 213)
       *   等 900ms → 已經捲了 200 多 px
       * 兩者都是一顆正常按鈕被記成 dead。所以輪詢並取最小值:
       * 「它曾經回到接近 0」才是這個動作真正發生的事。
       */
      let min = Number.POSITIVE_INFINITY
      for (let i = 0; i < 14; i++) {
        const v = (await geo()).scrollTop
        if (v !== null) min = Math.min(min, v)
        await sleep(110)
      }
      if (Number.isFinite(min) && min <= Math.max(30, beforeTop * 0.2)) {
        P['↺'].works(
          `捲動位置從 ${beforeTop}px 回到 ${min}px(再繼續往前捲 —— restart 的契約就是回到播放)`,
          EVIDENCE.GEOMETRY
        )
      } else {
        P['↺'].dead(`按了回到開頭後最小值是 ${min}px(按之前是 ${beforeTop}px),沒有回到開頭`)
      }
    } else {
      P['↺'].unreachable('找不到「回到開頭」按鈕')
    }
  }

  /**
   * 上一個 / 下一個重點:只在**重點要點模式**(displayMode='bullet')才存在。
   * 先前的作法是「在展開形態找它們」—— 找不到,而「找不到」被記成
   * unverifiable。正確的作法是把前置條件(模式)先備妥,再量。
   */
  await showOverlay('bullet')
  /**
   * 重點模式的觀察量是**頁碼**「n / m」,不是 scrollTop。
   *
   * 重點模式沒有可捲動的區域(它是一頁一頁翻的)——上一輪用 scrollTop 量,
   * 得到的是「找不到可捲動的容器」,那是一句關於**版面**的實話,
   * 但它對「這兩顆鈕有沒有用」什麼都沒說。BulletSurface 自己有頁碼,
   * 那才是這個動作的產物。
   */
  const bulletPage = () =>
    overlay
      .evaluate(() => {
        const m = (document.body?.textContent || '').match(/(\d+)\s*\/\s*(\d+)\s*・/)
        return m ? { index: Number(m[1]), total: Number(m[2]) } : null
      })
      .catch(() => null)
  const b0 = await bulletPage()
  if (!b0 || b0.total < 2) {
    const why = `重點模式沒有切出多頁重點(頁碼=${JSON.stringify(b0)},surface=${(await geo()).surface})`
    P['下一個重點'].unreachable(why)
    P['上一個重點'].unreachable(why)
  } else {
    const hasNext = await overlayClick('下一個重點')
    if (!hasNext) {
      P['下一個重點'].unreachable('重點模式下找不到「下一個重點」按鈕')
      P['上一個重點'].unreachable('重點模式下找不到「上一個重點」按鈕')
    } else {
      await sleep(700)
      const n1 = await bulletPage()
      if (n1 && n1.index === b0.index + 1) {
        P['下一個重點'].works(`重點頁碼 ${b0.index} / ${b0.total} → ${n1.index} / ${n1.total}`, EVIDENCE.DOM)
      } else {
        P['下一個重點'].dead(`按了下一個重點但頁碼 ${JSON.stringify(b0)} → ${JSON.stringify(n1)}`)
      }

      if (await overlayClick('上一個重點')) {
        await sleep(700)
        const p1 = await bulletPage()
        if (p1 && n1 && p1.index === n1.index - 1) {
          P['上一個重點'].works(`重點頁碼 ${n1.index} / ${n1.total} → ${p1.index} / ${p1.total}`, EVIDENCE.DOM)
        } else {
          P['上一個重點'].dead(`按了上一個重點但頁碼 ${JSON.stringify(n1)} → ${JSON.stringify(p1)}`)
        }
      } else {
        P['上一個重點'].unreachable('重點模式下找不到「上一個重點」按鈕')
      }
    }
  }
  // 把形態還原成連續捲動 —— 後面的置中/隱藏不該在重點模式下量。
  await showOverlay('scroll')

  // 浮層置頂置中 → 視窗 bounds 回到主螢幕上緣正中
  const boundsOf = () =>
    app
      .evaluate(({ BrowserWindow }) => {
        const ws = BrowserWindow.getAllWindows()
        return ws.map((w) => w.getBounds())
      })
      .catch(() => [])
  const beforeBounds = await boundsOf()
  if (await overlayClick('浮層置頂置中')) {
    await sleep(1200)
    const afterBounds = await boundsOf()
    if (JSON.stringify(beforeBounds) !== JSON.stringify(afterBounds)) {
      P['浮層置頂置中'].works(`視窗 bounds 改變:${JSON.stringify(beforeBounds)} → ${JSON.stringify(afterBounds)}`, EVIDENCE.DATA)
    } else {
      P['浮層置頂置中'].dead(`按了浮層置頂置中但 bounds 完全沒變:${JSON.stringify(beforeBounds)}`)
    }
  } else {
    P['浮層置頂置中'].unreachable('找不到「浮層置頂置中…」按鈕')
  }

  // 關閉(展開形態)→ overlayIsVisible 真的變 false(最後驗,因為之後要重新顯示)
  for (const [label, prefix] of [
    ['關閉', '關閉']
  ]) {
    const visibleBefore = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
    if (visibleBefore !== true) {
      P[label].unreachable(`浮層已經是隱藏的(overlayIsVisible=${visibleBefore})`)
      continue
    }
    if (await overlayClick(prefix)) {
      // 輪詢而不是固定睡 1.2 秒:overlayHide 是 IPC,而「顯示/隱藏」的狀態回來
      // 需要時間。固定睡眠會讓下一個呼叫(overlayShow)跟它賽跑,
      // 結果就是「按了關閉但還是可見」——那是量測端的時序,不是產品的錯。
      let visibleAfter = visibleBefore
      for (let i = 0; i < 20 && visibleAfter !== false; i++) {
        visibleAfter = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
        if (visibleAfter !== false) await sleep(200)
      }
      if (visibleAfter === false) P[label].works('overlayIsVisible true → false', EVIDENCE.DATA)
      else P[label].dead(`按了「${label}」但 overlayIsVisible 還是 ${visibleAfter}`)
    } else {
      P[label].unreachable(`找不到「${prefix}…」按鈕`)
    }
    // 重新顯示,讓後續步驟還有浮層可用 —— 而且**等到它真的可見**才繼續。
    await showOverlay('scroll')
  }
}

// ───────── 7. 覆蓋率:列舉 × 登記 × 執行 ─────────

/**
 * 這一支是「所有 UI/UX 都有效果」這句話能不能被信任的地方。
 *
 * 它做三件事:
 *   1. 把所有宣告的狀態列舉一遍(DOM 上真的有這些控制項嗎)
 *   2. 對帳:列舉到但沒登記 → no-effect-probe;登記了但沒結論也沒豁免 → probe-not-run
 *   3. 把數字寫進 meta.notes(覆蓋率本身就是輸出的一部分)
 */

/**
 * 第三輪(docs/UX_FINDINGS.md 第三輪)新增控制項的效果探針。
 *
 * 三顆的共同點:失敗模式是「到不了」而不是「當掉」 ——
 *   - 「查看全部」沒接線 → 更早的講稿在 UI 裡沒有出口
 *   - 「再載入」沒接線   → 第 16 場會議 / 第 11 次練習永遠開不了
 *   - 「主視窗」沒接線   → 主視窗關掉之後再也回不去(只能重啟 App)
 * 所以斷言全部寫「點了之後,那個原本到不了的東西真的到得了」。
 *
 * 這三個種子(16 場 / 11 次)刻意**大於**各頁的首頁視窗(15 / 10):
 * 按鈕只在「還有沒顯示的」時渲染,種子小於一頁的話按鈕根本不存在,
 * 探針會假綠在「沒有東西可以點」上。
 */
async function stepRound3(app, main) {
  console.log('步驟 16:第三輪新控制項…')

  // (a) 總覽「查看全部 →」真的去講稿頁
  await clearAll(main)
  await seedScripts(main, ['第三輪講稿甲', '第三輪講稿乙'])
  await gotoViaSidebar(main, '總覽')
  await sleep(900)
  const pSeeAll = probe(idKey('dashboard', 'scripts-see-all'), '總覽')
  const seeAllClicked = await clickEffectId(main, 'scripts-see-all')
  if (seeAllClicked !== true) {
    pSeeAll.unreachable(
      `總覽頁「最近的講稿」區沒有可點的「查看全部」(clickEffectId 回 ${JSON.stringify(seeAllClicked)})`
    )
  } else {
    await sleep(700)
    const hash = await main.evaluate(() => location.hash).catch(() => '')
    if (/scripts/.test(hash)) pSeeAll.works(`按下後路由是 ${hash}`, EVIDENCE.DOM)
    else pSeeAll.dead(`按了「查看全部」但路由還在 ${hash} —— 更早的講稿仍然沒有出口`)
  }

  // 這裡原本還有兩段「再載入」的探針(錄音轉錄的會議清單、面試練習的練習清單)。
  // 兩頁都不在產品裡了,連「歷史超過一頁」的資料形狀(sessions / practiceRuns)
  // 都沒有 store 可放 —— 留著只會量到「沒有可點的再載入」。

  // (d) 浮層「主視窗」把被藏起來的主視窗帶回前景
  //
  // 為什麼是「藏起來」而不是「關掉」:關掉主視窗會連帶影響稽核自己
  // (後面的步驟都從主視窗跑)。hide() 之後「主視窗不在前面」正是這顆鈕
  // 存在的理由,而 show()/focus() 是它承諾的全部效果。
  await clearAll(main)
  await seedScripts(main, ['第三輪主視窗講稿'])
  await gotoViaSidebar(main, '總覽')
  await sleep(800)
  const launchOk = await clickText(main, '開始提詞')
  await sleep(2500)
  const overlayWin = app.windows().find((w) => w !== main && /overlay/i.test(w.url())) ?? null
  const pShowMain = probe(idKey('overlay', 'overlay-show-main'), '浮層')
  if (launchOk !== true || !overlayWin) {
    pShowMain.unreachable(
      `浮層沒有開起來(開始提詞=${JSON.stringify(launchOk)}),無法量「主視窗」鈕`
    )
  } else {
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) if (w.getTitle() === '真詞 ScriptZen') w.hide()
    })
    await sleep(400)
    const showClicked = await clickEffectId(overlayWin, 'overlay-show-main')
    if (showClicked !== true) {
      pShowMain.unreachable('浮層上找不到「主視窗」鈕(展開工具列與空狀態都該有)')
    } else {
      await sleep(900)
      const visible = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.getTitle() === '真詞 ScriptZen' && w.isVisible())
      )
      if (visible) {
        pShowMain.works('主視窗被藏起來之後,按鈕把它帶回前景(不必重啟 App)', EVIDENCE.OTHER_WINDOW)
      } else {
        pShowMain.dead('按了「主視窗」但主視窗仍然是隱藏的 —— 使用者仍然回不去')
      }
    }
  }
  // 收尾:浮層回到「種子的內容 + 靜止」,然後藏起來。
  //
  // 為什麼必須收:「開始提詞」開出來的浮層會**自動播放**(onOverlayLoadScript
  // 設 autoPlayRef,content 變化的 effect 消費它),而浮層種子之間共用同一份
  // 內容正是為了「重新播種不改變播放狀態」。留著一個內容不同、還在播放的
  // 浮層,對帳的第一個浮層種子換內容 → 觸發自動播放 → 後面的 overlay/playing
  // 狀態找不到「播放」鈕(它寫的是「暫停」),整個狀態被記成 state-unreached
  // (實測:不收尾 → state-unreached×1)。
  await main.evaluate(async (content) => {
    await window.api.setSettings({ overlay: { compact: false, lensMode: false, displayMode: 'scroll' } })
    await window.api.overlayShow({ title: '稽核浮層', content })
  }, SEED_SCROLL_CONTENT)
  await sleep(1200)
  // 換內容會讓它自動播起來;按「暫停」回到靜止(不在播放時這顆鈕不存在,
  // clickByTitle 回 false,無害)。
  await clickByTitle(overlayWin, '暫停')
  await sleep(400)
  await main.evaluate(async () => {
    await window.api.overlayHide()
  })

  // 無論結果如何都把主視窗放回來:hide 是這一步自己造成的,
  // 留給下一步一個看不見的主視窗會把後面的步驟整批變成假紅。
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.getTitle() === '真詞 ScriptZen') w.show()
  })
}

async function stepInventory(app, main, stt) {
  console.log('步驟 15：控制項覆蓋率對帳…')
  await clearAll(main)
  const enumerated = new Map() // baseKey → {page, name, disabled, states[]}
  const statesSeen = []

  /**
   * 每一筆都記下「它是在哪幾個狀態裡被看到的」。
   *
   * 為什麼需要這個:沒有它的話,「這顆控制項從沒出現過」只能靠回溯程式才確認得了,
   * 而一份不能被外部覆核的報告只是一段自圆其说的文字。
   * 有了它,「某顆控制項其實出現在 dialog/confirm 裡」這種結論不用跑第二次稽核。
   */
  const scan = async (win, pageId, scope, stateId) => {
    let list = await win.evaluate(ENUMERATE, { pageId, scope: scope ?? null }).catch(() => null)
    if (!list) return 0
    // 浮層:次要按鈕在「更多」選單裡,選單關著時列舉不到 —— 打開再列舉一次並合併,列完收起來
    if (pageId === 'overlay') {
      const opened = await win
        .evaluate(async () => {
          if (document.querySelector('[data-more-popover]')) return false
          const trigger = document.querySelector('[data-more-trigger]')
          if (!trigger) return false
          trigger.click()
          await new Promise((r) => setTimeout(r, 300))
          return !!document.querySelector('[data-more-popover]')
        })
        .catch(() => false)
      if (opened) {
        const more = await win.evaluate(ENUMERATE, { pageId, scope: scope ?? null }).catch(() => null)
        if (more) list = [...list, ...more]
        await win
          .evaluate(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            const t = document.querySelector('[data-more-trigger]')
            if (document.querySelector('[data-more-popover]') && t) t.click()
          })
          .catch(() => undefined)
      }
    }
    for (const c of list) {
      const k = baseKey(c.key)
      const prev = enumerated.get(k)
      if (prev) {
        if (!prev.states.includes(stateId)) prev.states.push(stateId)
      } else {
        enumerated.set(k, { page: pageId, name: c.name, disabled: c.disabled, states: [stateId] })
      }
    }
    return list.length
  }

  /**
   * 等「某一塊真的能被列舉」,而不是等「容器長出來」。
   *
   * 為什麼兩者不等價(這個坑實測紅過一次,4 筆 probe-not-found):
   *   ENUMERATE 的可見性判定會沿祖先鏈看 `parseFloat(opacity) === 0` 就當成
   *   「不存在」;而對話框的 `.anim-rise`(rise-in 0.35s)與 toast 的
   *   `.toast-item`(toast-in 0.4s)**兩個動畫的 from 都是 `opacity: 0`,而且
   *   fill-mode 是 `both`** —— `both` 意味著**動畫還沒開始跑之前**就已經套用
   *   from 的值。所以「DOM 裡有 [role=dialog]」與「它裡面的鈕現在算不算存在」
   *   是兩個問題,而量測端原本只等前一個。
   *
   * 症狀:對話框的 confirm-ok/confirm-cancel 與 toast 的「關閉通知」/toast-action
   * 四顆一起變成 probe-not-found,報告寫「有登記,但沒有任何一個被宣告的狀態裡
   * 出現過它」。那句話**是對的**(那一刻它們真的算不可見),但診斷是假的:
   * 沒有任何一個產品的對話框或 toast 是壞的,紅燈的成因是 500ms 的固定等待
   * 在機器有負載時不夠動畫跑完(實測:同一份 build 連跑兩次,一次 4 筆、一次 0 筆)。
   *
   * 與 `waitEffectId`(等某個 data-effect-id 出現)同一個家族,但這裡等的是
   * **列舉結果**,因為「節點存在」與「節點算存在」之間就隔著這條動畫。
   *
   * 這裡**不放寬**任何判定:可見性規則一行沒改,列舉器一行沒改。改的是「量測端
   * 站穩再量」—— 與教練提示探針改成讀回 .ok + 重試是同一個處置。
   * 等到時限仍然量不到,照樣 blocked(),讓失敗以「量測端站錯位置」現身,
   * 而不是以「這顆控制項從沒存在過」現身。
   */
  const waitScopeControls = async (win, pageId, scope, minCount, timeoutMs = 5_000) => {
    const step = 150
    let last = 0
    for (let waited = 0; waited <= timeoutMs; waited += step) {
      const list = await win.evaluate(ENUMERATE, { pageId, scope }).catch(() => null)
      last = list ? list.length : 0
      if (last >= minCount) return last
      await sleep(step)
    }
    return last
  }

  /**
   * 浮層狀態的前置作業 —— 與 stepOverlayExtra 用同一套理由與同一段內容。
   *
   * 這裡的三個形態各自會讓**不同的控制項存在**:貼鏡才有「隱藏」、
   * 重點模式才有「上一個/下一個重點」、藥丸形態兩者都沒有。
   * 把形態設錯,量到的「找不到」是量測端站錯位置,不是產品缺鈕。
   */
  const scrollContent = SEED_SCROLL_CONTENT
  const bulletContent = Array.from(
    { length: 5 },
    (_, i) => `# 重點${i + 1}\n這一段是重點${i + 1}的說明,內容夠長才看得出本來在講哪一段。`
  ).join('\n')
  const overlayWin = () => app.windows().find((w) => w !== main)
  const overlayClick = (title) => {
    const w = overlayWin()
    return w ? clickByTitle(w, title) : Promise.resolve(false)
  }
  const showOverlay = async ({ mode = 'scroll', pill = false, lens = false } = {}) => {
    await main.evaluate(
      async ([m, comp, ln, content]) => {
        await window.api.setSettings({ overlay: { compact: comp, lensMode: ln, displayMode: m } })
        await window.api.overlayShow({ title: '稽核浮層', content })
      },
      [mode, pill, lens, mode === 'bullet' ? bulletContent : scrollContent]
    )
    for (let i = 0; i < 25; i++) {
      const v = await main.evaluate(async () => (await window.api.overlayIsVisible?.()) ?? null)
      if (v === true) break
      await sleep(200)
    }
    await sleep(1100)
  }
  /**
   * 這裡原本還有一組**對浮層視窗**送稽核橋的 helper(overlayForce /
   * overlayForceOk / overlayClickEffectId)。
   *
   * 它們存在的理由是一個容易踩的坑,值得留在原地:force() 走的是 main,而浮層
   * 是另一個 renderer 程序。`overlay.*` 的控制項註冊在 OverlayApp 裡 ——
   * 也就是註冊在浮層,不在 main。在 main 送過去會得到「找不到名字」,而症狀是
   * 這一格交出 0 顆控制項,然後覆蓋率報「這顆鈕從沒出現過」:
   * **對的結論,錯的診斷。**
   *
   * 會用到它們的兩格(coaching-hint / coaching-muted)已經隨即時教練移除;
   * 浮層剩下的控制項都由 stepOverlay 用真點擊驗,不需要這一組。
   */
  /** 導航之後才成立的狀態:控制項與覆寫鉤子只在該頁掛載時存在。 */
  /**
   * **看 `.ok`，不要比對 `=== true`。**
   *
   * `forceAuditState` 回傳的是物件 `{ ok, names?, error?, result? }`（見
   * src/renderer/src/lib/auditBridge.ts），**永遠不會等於 `true`**。
   * 所以這一版只要用了 `=== true`，每一個 force 鉤子都會被判成「沒生效」——
   * 症狀是整片 state-unreached：講稿頁沒掛載、expandSession 無效、
   * practice.branchState 四個狀態全部無效，看起來像八個產品缺陷，其實只有一行比對。
   *
   * 而且這一行還把診斷資訊丟掉了：bridge 明確回傳 `names`（目前註冊了哪些控制項）
   * 與 `error`，註解寫著「找不到名字時最有用的資訊就是這份清單」。
   * 一行 `=== true` 把最有價值的那份證據丟進垃圾桶，於是我只能靠猜。
   *
   * 現在回傳整包結果，讓 blocked 的原因可以照原文寫進報告。
   */
  const force = async (name, arg) =>
    main
      .evaluate(async ([n, a]) => (await window.__auditForce?.(n, a)) ?? { ok: false, error: '橋接不存在' }, [name, arg])
      .catch((err) => ({ ok: false, error: String(err?.message || err) }))
  /** force() 成功與否；失敗時把 bridge 給的 error/names 一起帶出來。 */
  const forceOk = async (name, arg, tries = 12, waitMs = 250) => {
    let last = { ok: false, error: '(沒呼叫)' }
    for (let i = 0; i < tries; i++) {
      last = await force(name, arg)
      if (last?.ok) return last
      await sleep(waitMs)
    }
    return last
  }
  /** 失敗時的完整原因（含 bridge 提供的 names），直接寫進報告。 */
  const forceWhy = (r) =>
    [r?.error ? 'error=' + r.error : null, r?.names ? '已註冊=' + r.names.join(',') : null]
      .filter(Boolean)
      .join('; ') || '(bridge 沒有提供原因)'
  for (const st of STATES) {
    // ── 播種(資料層) ──
    if (st.seed === 'none') await clearAll(main)
    else if (['script', 'editing', 'dirty', 'preview', 'dialog'].includes(st.seed))
      await seedScripts(main, ['稽核講稿一', '稽核講稿二'])
    // 這裡原本還有 sessions / sessionsMany / runs / runsMany 四條分支。
    // 它們播的是已經被刪掉的兩個 store,而且 STATES 裡已經沒有狀態會用到它們。
    else if (st.seed === 'all') await seedScripts(main, ['稽核講稿一', '稽核講稿二'])

    // ── 導航(同時把浮層擺到這個狀態需要的形態與內容) ──
    if (st.nav === 'overlay') {
      await showOverlay({
        mode: st.seed === 'overlayBullet' ? 'bullet' : 'scroll',
        pill: st.seed === 'overlayPill',
        lens: st.seed === 'overlayLens'
      })
    } else {
      // 這個對照表必須與 App.tsx 的 NAV 一致:少一個或多一個,這裡會靜靜地把
      // undefined 傳給 gotoViaSidebar,而症狀是那一段狀態量到 0 顆控制項。
      await gotoViaSidebar(main, { dashboard: '總覽', scripts: '提詞講稿', calibration: '個人化校準', settings: '設定' }[st.nav])
      await sleep(900)
    }

    // ── 導航之後才成立的狀態 ──
    // 這些的共通點:它們要馬是**只在該頁掛載的控制項**(scripts.selectIndex),
    // 要馬要真的按一顆鈕。在別頁呼叫鉤子會安靜地回 false ——
    // 所以每個都驗回傳值,失敗就記 blocked,而不是讓那個狀態交出 0 顆控制項、
    // 讓覆蓋率少一角。
    if (st.seed === 'editing' || st.seed === 'dirty') {
      // 選取一份講稿 → 編輯器(標題欄/textarea/儲存/刪除/開始提詞)才會出現。
      const sel = await forceOk('scripts.selectIndex', 0)
      if (!sel.ok) blocked(`狀態:${st.id}`, 'scripts.selectIndex 沒有生效;' + forceWhy(sel))
      await sleep(800)
    }
    if (st.seed === 'dirty') {
      /**
       * **改一個字**,讓儲存鈕從「已儲存」變成「儲存」。
       *
       * 為什麼需要這個狀態:儲存鈕的文案是 `dirty ? '儲存' : '已儲存'`。
       * `scripts/editing` 只是「選取一份稿」—— 那是乾淨的狀態,鈕上的字是「已儲存」,
       * 而登記表寫的是「儲存」。於是覆蓋率報「這顆有登記但從沒出現過」,
       * 而那句話是**對的**:它所在的狀態沒有被宣告。
       *
       * 用真的輸入(Playwright fill 走 input 事件 → React 的 onChange),
       * 而不是直接改 DOM 的 value —— 後者不會觸發 React,dirty 永遠是 false,
       * 症狀又是「量測端改了畫面但狀態沒變」。
       */
      const changed = await main
        .locator('[data-effect-id="script-body"]')
        .first()
        .fill('這是被稽核改過的內容,目的是讓儲存鈕變成可按的狀態。')
        .then(() => true)
        .catch(() => false)
      if (!changed) blocked(`狀態:${st.id}`, '找不到編輯器 textarea([data-effect-id="script-body"])')
      await sleep(700)
      const labelNow = await main.evaluate(() => {
        const b = [...document.querySelectorAll('main button')].find((x) => /^儲存$|^已儲存$/.test((x.textContent || '').trim()))
        return b ? { label: (b.textContent || '').trim(), disabled: b.disabled } : null
      })
      if (!labelNow || labelNow.label !== '儲存') {
        blocked(`狀態:${st.id}`, `改了內容但儲存鈕是 ${JSON.stringify(labelNow)}(預期 {label:'儲存',disabled:false})`)
      }
    }
    if (st.seed === 'openai') {
      await clickEffectId(main, 'provider', 1)
      await sleep(900)
    }
    if (st.seed === 'calibrated') {
      await main.evaluate(async () => {
        await window.api.setSettings({ personal: { profile: {
          calibratedAt: Date.now(), ipdMm: 55, ipdSource: 'manual', ipdErrorMm: 0,
          viewingDistanceCm: 40, hfovDeg: 0, charsPerMin: 268, sampleSeconds: 50,
          sampleChars: 224, derivedFontSize: 23, derivedSpeed: 6
        } } })
      })
      await sleep(800)
    }
    if (st.seed === 'uncalibrated') {
      // 沒有個人參數時是「開始校準」,有參數才換成「重新校準」。
      await main.evaluate(async () => {
        await window.api.setSettings({ personal: { profile: null } })
      })
      await sleep(800)
    }
    /**
     * 這裡原本有三個種子狀態:ollamaConnected(Ollama 模型選單)、
     * preflightIssues 與 preflightNoModel(準備度卡片有話要說的兩個世界)。
     *
     * 全部隨「AI 助理」那一區與準備度卡片一起移除 —— 連它們用的稽核覆寫
     * (preflight.models / preflight.ollamaDown)都沒有註冊者了。
     *
     * 它們論證過的那件事仍然適用,而且值得記在這裡:一個「什麼都不缺時就不渲染」
     * 的元件,它的控制項在別的狀態裡**根本不存在**,而「不存在」與「沒驗過」
     * 在報告上看起來一樣 —— 所以那種元件需要一個專門宣告的狀態去把它鋪出來。
     * 反面也一樣:那種狀態本身要自己**建立**世界(而不是靠上一個狀態的殘留),
     * 因為殘留會隱形地消失。
     */
    if (st.seed === 'sttCloud') {
      /**
       * 雲端辨識的三個欄位只在 `engine === 'cloud'` 時渲染。
       *
       * 而「列舉端的依據是 DOM」—— 沒有這一格,它們在任何被宣告的畫面裡
       * 都不存在,覆蓋率就會把它們報成「有登記但從沒出現過」,
       * 而那句話是對的:沒有任何狀態渲染它們。
       *
       * 設定的部分一律**讀回來確認**:這一輪有十幾個狀態互相改同一份設定,
       * 「設了但沒生效」的症狀是下一個狀態量到 0 顆控制項 —— 那是量測端
       * 自己上一步留下的全域狀態,不是產品缺陷(實測吃過這個當)。
       */
      const sttOk = await ensureSttOnMock(main, stt)
      if (!sttOk) blocked(`狀態:${st.id}`, 'STT mock 前置條件未備妥(engine/baseUrl 讀回來不對)')
      await sleep(700)
    }
    if (st.seed === 'dialog') {
      /**
       * 確認對話框的範圍是 `[role="dialog"]` —— 所以**對話框開不起來就是 0 顆**。
       *
       * 上一版只按「刪除這份講稿」就等 800ms。而那顆鈕只在「選取了一份稿」的
       * 編輯器裡,而這個狀態的 seed 是 `dialog`(原本不在 seedScripts 的名單裡),
       * 於是頁面上根本沒有講稿 —— 按不到、對話框沒開、列舉 0 顆。
       * 症狀是「dialog/confirm 有 0 顆控制項」,而登記表的 confirm-ok/cancel
       * 於是被報成「有登記但從沒出現過」。**兩句話都在說量測端站錯位置。**
       *
       * 而且播種必須在**導航之前**(像其他狀態一樣):Scripts 頁的清單是
       * mount 時讀一次 IndexedDB 的,導航之後才寫資料,頁面手上還是空的。
       * 這一版的症狀正是這樣:`scripts.selectIndex` 回 false,
       * 而 bridge 給的 `names` 證明鉤子**有註冊**(不是沒掛載)——
       * 是它找不到第 0 份稿,因為清單是空的。
       */
      const sel = await forceOk('scripts.selectIndex', 0)
      if (!sel.ok) blocked(`狀態:${st.id}`, 'scripts.selectIndex 沒有生效(講稿清單是空的?);' + forceWhy(sel))
      await sleep(800)
      // 第十一輪:刪除講稿不再有確認框。確認對話框改由「匯入覆蓋同一列」到達
      // (弄髒編輯器 → 匯入 → 預覽確認 → 覆蓋確認),與 stepDialogs 同一條路。
      const taDlg = main.locator('main textarea').first()
      await taDlg.click().catch(() => {})
      const imp = await importAndExpectConfirmDialog(main, taDlg, '狀態')
      const opened = imp.up
      if (!opened) {
        blocked(`狀態:${st.id}`, '匯入覆蓋時確認對話框沒有出現')
      }
      // 等「對話框裡的鈕真的算存在」,而不是等對話框的 DOM(理由見 waitScopeControls):
      // .anim-rise 的 from 是 opacity 0 且 fill-mode 是 both,所以容器先出現、
      // 裡面的按鈕過一會兒才進得了列舉。固定 500ms 在有負載時會量到 0 顆,
      // 而那會讓 confirm-ok/confirm-cancel 被報成「有登記但從沒出現過」。
      const dlgControls = await waitScopeControls(main, 'dialog', '[role="dialog"][aria-labelledby="confirm-title"]', 2)
      if (dlgControls < 2) {
        blocked(
          `狀態:${st.id}`,
          `對話框的容器在,但裡面只有 ${dlgControls} 顆可列舉的控制項(預期至少 2:確認/取消)` +
            `—— 動畫還沒跑完,或按鈕真的沒渲染`
        )
      }
      await sleep(500)
    }
    if (st.seed === 'updateBanner') {
      /**
       * 排出「已下載更新」這則橫幅。
       *
       * 與 toast 同一個理由:一則真實的更新事件在稽核環境不會發生,而列舉端
       * 只認「宣告狀態裡真的渲染出來」。所以這一格是把橫幅造出來,讓兩顆按鈕
       * 進入列舉 —— 否則它們在登記表裡卻永遠 probe-not-found。
       *
       * 用 App 層的稽核橋(不是 main 的 state):橫幅的狀態本來就在 renderer
       * 的 zustand store(l.update.ts),main 只是補問的來源。
       */
      const ok = await forceOk('update.downloaded', '9.9.9-audit')
      if (!ok.ok) blocked(`狀態:${st.id}`, 'update.downloaded 沒有生效;' + forceWhy(ok))
      await sleep(600)
    }
    if (st.seed === 'toast') {
      /**
       * **帶 action 的那一則**,不是沒有 action 的。
       *
       * `toast|id:toast-action` 是登記表裡的一筆,但它在這裡曾經是
       * probe-not-found —— 有登記、探針也跑過,卻沒有任何**被宣告的狀態**
       * 渲染出它。原因就是這行原本發的是 `__auditToast('info', '稽核 toast')`:
       * 沒有 action,ToastHost 就不會渲染那顆按鈕。
       *
       * 而沒有 action 可發,本身是個已修的缺陷:`installToastBridge` 早期
       * **丟掉了第三個參數**,所以稽核從來無法製造可行動的 toast ——
       * 「錯誤要能導到該去的頁」這個使用者價值,量測層從來碰不到。
       *
       * 只發**一則**:發兩則會讓「關閉通知」出現兩次,列舉端對重複的鍵加上
       * `#2` 後綴,於是憑空多出一顆 `toast|button|關閉通知#2` —— 一顆從來
       * 不會有探針也永遠不會有人登記的影子控制項。
       */
      // `?.()` 是一個**靜默 no-op**:稽核橋沒掛上時這行什麼都不做,而症狀是
      // 「這兩顆按鈕在任何狀態裡都沒出現過」—— 對的結論,錯的診斷。所以讀回橋
      // 存不存在,並在之後等「那兩顆真的算存在」(理由見 waitScopeControls:
      // .toast-item 的 toast-in 0.4s,from 是 opacity 0,fill-mode 是 both)。
      const sent = await main.evaluate(() => {
        if (typeof window.__auditToast !== 'function') return false
        window.__auditToast('error', '稽核:AI 服務連不上', {
          label: '前往設定',
          kind: 'goto',
          page: 'settings'
        })
        return true
      })
      if (!sent) blocked(`狀態:${st.id}`, '__auditToast 稽核橋沒有掛在 window 上(發了也等於沒發)')
      const toastControls = await waitScopeControls(main, 'toast', '[role="status"]', 2)
      if (toastControls < 2) {
        blocked(
          `狀態:${st.id}`,
          `toast 的容器在(或根本沒發出去),但裡面只有 ${toastControls} 顆可列舉的控制項` +
            `(預期至少 2:關閉通知/行動鈕)`
        )
      }
      await sleep(500)
    }
    if (st.seed === 'crash') {
      await main.evaluate(() => window.__auditForce?.('crash.render', true))
      await sleep(900)
    }
    if (st.seed === 'preview') {
      /**
       * 開錄影預覽 modal —— 並**讀回來確認它真的開了**。
       *
       * 這個 modal 裡有兩顆從未被量過的控制項(截斷的完整路徑、沒有可及名稱的
       * 圖示關閉鈕),而它們只在 modal 開著時存在。`__auditForce` 是 fire-and-forget,
       * 上一版在這裡不讀回來,於是 modal 沒開時整個狀態交出 0 顆 —— 而覆蓋率
       * 只會說「這顆有登記但從沒出現過」,那句話是對的,卻沒指出量測端站錯位置。
       */
      const pr = await forceOk('scripts.preview', true)
      let open = false
      for (let i = 0; i < 16 && !open; i++) {
        open = await main
          .evaluate(() => !!document.querySelector('[aria-label="關閉錄影預覽"]'))
          .catch(() => false)
        if (!open) await sleep(250)
      }
      if (!pr.ok || !open) blocked(`狀態:${st.id}`, pr.ok ? '強制開啟了但 modal 沒有渲染' : forceWhy(pr))
      await sleep(500)
    }
    if (st.seed === 'calStep1' || st.seed === 'calStep1Rated' || st.seed === 'calStep2' || st.seed === 'calStep2Apply') {
      await main.evaluate((v) => window.__auditForce?.('calibration.step', v), st.seed === 'calStep2' || st.seed === 'calStep2Apply' ? 2 : 1)
    }
    if (st.seed === 'calStep2Apply') {
      await main.evaluate((v) => window.__auditForce?.('calibration.finalPhase', v), 2)
      await sleep(800)
    }
    if (st.seed === 'calStep1Rated') {
      // step1 的「下一步」只在語速結果存在時渲染(與「跳過語速量測」互斥)。
      // 這個狀態把 rateResult 備妥,讓「下一步」出現在被宣告的狀態裡。
      const rr = await forceOk('calibration.branchState', 'rate-plausible')
      if (!rr.ok) blocked(`狀態:${st.id}`, "calibration.branchState('rate-plausible') 沒有生效;" + forceWhy(rr))
      await sleep(600)
    }
    /**
     * 這裡原本還有五個只服務錄音頁與練習頁的狀態種子:
     * practiceRun / practiceAnswering / practiceAnswered / practiceLastAnswered /
     * practiceDone(推 `practice.branchState`、點 `practice-row`)、report
     * (`record.branchState('report')`)、sessionOpen / sessionSummarized
     * (`record.expandSession`)與 recording(真的按下「開始聆聽」進 MediaRecorder)。
     *
     * 那些控制項、那兩個 store 與那兩個頁面都不在了,所以這些分支永遠不會被走到
     * —— 留著就是一段指著空處的程式碼。
     *
     * recording 那一段的教訓仍然有效,而且適用於剩下的每一個狀態:
     * **一個狀態的前置條件不能建立在「上一個狀態碰巧沒改這個」上。**
     * 它當年進不去的原因就是更早的一個狀態把 `stt.engine` 設成了 local 而沒設回去
     * (於是跟讀去下載數百 MB 模型,主要鈕永遠停在「啟動中…」),而報告寫成
     * 「錄音功能壞了」。現在每個依賴 mock 的狀態都自己呼叫 ensureSttOnMock 並讀回確認。
     */
    if (st.seed === 'overlayPlaying') {
      // 「暫停」與「播放」是同一顆鈕的兩個狀態;播放中才列舉得到「暫停」。
      //
      // 已經在播放時就是**目標狀態本身** —— 種子必須容忍「已經在目標狀態」,
      // 否則一個殘留的播放狀態會讓這一行找不到「播放」,把已到達的狀態記成
      // state-unreached(實測:第三輪的 stepRound3 留下播放中的浮層後紅過一次)。
      // 判斷用「暫停」在不在畫面上,**不點它**(點了就變成暫停)。
      const w = overlayWin()
      const alreadyPlaying = w
        ? await w
            .evaluate(() =>
              [...document.querySelectorAll('button')].some(
                (b) => ((b.getAttribute('title') || '').split(/[（(:：]/)[0] || '').trim() === '暫停'
              )
            )
            .catch(() => false)
        : false
      if (!alreadyPlaying && !(await overlayClick('播放'))) {
        blocked(`狀態:${st.id}`, '浮層裡找不到「播放」')
      }
      await sleep(900)
    }

    const scope = st.page === 'dialog' ? '[role="dialog"][aria-labelledby="confirm-title"]' : st.page === 'toast' ? '[role="status"]' : st.page === 'crash' ? '[data-testid="crash-screen"]' : null
    const win = st.page === 'overlay' ? app.windows().find((w) => w !== main) : main
    if (!win) {
      blocked(`狀態:${st.id}`, '找不到對應的視窗')
      continue
    }
    const n = await scan(win, st.page, scope, st.id)
    statesSeen.push({ state: st.id, controls: n })

    // update/banner 狀態的第二段掃描:按「稍後」之後,側欄必須出現復原入口
    // (update-reentry)。不按的話入口永遠不在任何被宣告的狀態裡 ——
    // 登記了卻 probe-not-found,而「dismiss 後沒有任何地方看得到更新」
    // 這個真缺陷就會被登記表自己洗掉。
    if (st.seed === 'updateBanner') {
      const clicked = await clickEffectId(main, 'update-dismiss')
      if (clicked !== true) blocked(`狀態:${st.id}`, `第二段掃描按不了 update-dismiss(${clicked})`)
      await sleep(600)
      const n2 = await scan(win, st.page, scope, `${st.id}#dismissed`)
      statesSeen.push({ state: `${st.id}#dismissed`, controls: n2 })
    }

    // ── 收尾 ──
    // 每一個狀態都要把世界還原,否則下一個狀態會站在上一個的殘留上量測
    // (那會產生「看起來像產品的錯」的假紅燈)。
    if (st.seed === 'crash') await main.evaluate(() => window.__auditForce?.('crash.clear'))
    // 橫幅是**跨狀態殘留**的:不清掉的話,下一格會站在這一格的橫幅上量測,
    // 而那會讓每一頁的截圖多出一列綠色橫幅 —— 看起來像產品的錯,不是。
    if (st.seed === 'updateBanner') {
      await main.evaluate(() => window.__auditForce?.('update.downloaded', null)).catch(() => {})
      await sleep(400)
    }
    if (st.seed === 'preview') await main.evaluate(() => window.__auditForce?.('scripts.preview', false))
    if (st.seed === 'dialog') {
      await clickEffectId(main, 'confirm-cancel')
      await sleep(500)
    }
    if (st.seed === 'toast') {
      // 錯誤 toast 停留 12 秒,而這個迴圈後面還有十幾個狀態。不收掉的話,
      // 後面每一格的截圖都多一列紅色錯誤提示 —— 那看起來像產品的錯,
      // 而它是量測端上一格留下的(與 updateBanner/教練提示同一處置)。
      await clickText(main, '關閉通知').catch(() => false)
      await sleep(400)
    }
    if (st.seed === 'overlayPlaying') {
      // 播放中的浮層會一直講話;下一個狀態不該繼承它的聲音。
      await overlayClick('暫停')
      await main.evaluate(() => window.api.overlayHide?.()).catch(() => {})
      await sleep(500)
    }
  }

  // ── 窄視窗列舉:已知設計缺口 8 的收口 ──
  //
  // 計畫文件的誠實清單寫著:「列舉目前只在單一視窗尺寸下做;響應式隱藏的控制項
  // 不會被列舉到。」audit-states 早就跑雙尺寸(預設 + 下限 960×640,那是
  // createMainWindow 的 minWidth/minHeight),這裡把同一做法移植過來:
  // 在下限尺寸把四個主視窗頁面重列舉一次,以 `size@960` 狀態標籤併進同一份
  // enumerated。控制項「寬尺寸存在、窄尺寸被響應式隱藏」兩邊都會進 states[];
  // 若有控制項**只在窄尺寸出現**,下面的對帳規則(no-effect-probe / probe-not-run)
  // 會變紅 —— 那正是這個閘門要抓的東西,而不是先默默把涵蓋放行。
  //
  // 探針不需要重跑:對帳要回答的是「登記的控制項被量過沒」。探針的結論來自
  // 寬尺寸下的行為量測;尺寸只是它出現與否的其中一個變因,不是另一種效果。
  console.log('\n── 窄視窗列舉 960×640(收口設計缺口 8)…')
  // 上一個狀態(crash/screen)把整棵樹換成了崩潰畫面 —— ErrorBoundary 不會因為
  // crash.clear 自動復原(那正是它的設計:復原必須是使用者的明確動作)。
  // 寬尺寸的各狀態都排在它之前所以沒人踩到;窄尺寸列舉排在它後面,
  // **必須先重載**,否則四頁全部導航失敗,整段補掃靜默作廢
  // (與第 498 行的崩潰復原同一做法:crash.clear + reload)。
  await main.reload().catch(() => {})
  await sleep(1200)
  await main.setViewportSize({ width: 960, height: 640 }).catch(() => {})
  await sleep(900)
  let narrowTotal = 0
  for (const [pageId, label] of [
    ['dashboard', '總覽'],
    ['scripts', '提詞講稿'],
    ['calibration', '個人化校準'],
    ['settings', '設定']
  ]) {
    if (!(await gotoViaSidebar(main, label))) {
      blocked(`size@960:${pageId}`, `960×640 下導航到「${label}」失敗`)
      continue
    }
    await sleep(700)
    const n = await scan(main, pageId, null, 'size@960')
    narrowTotal += n
    statesSeen.push({ state: 'size@960', controls: n })
  }
  report.note('列舉尺寸', {
    主尺寸: '1180×780(各狀態原生命列舉)',
    窄尺寸: `960×640(createMainWindow 下限;size@960 四頁共列舉 ${narrowTotal} 顆)`
  })
  await main.setViewportSize({ width: 1180, height: 780 }).catch(() => {})
  await sleep(600)

  // ── 對帳 ──
  const enumeratedKeys = [...enumerated.keys()]
  const covered = (k) => PROBED.has(k) || REGISTRY.get(k)?.exempt

  /**
   * **列舉有、登記沒有 → 紅燈。不看它有沒有探針。**
   *
   * 這裡原本多了一個 `&& !covered(k)` —— 而那個例外是這個專案被負向驗證
   * 抓出來的:把登記表裡的一筆刪掉,稽核**不會變紅**。
   *
   * 原因在 `probe()`:它不檢查登記表,任何 key 都給你一個探針物件。
   * 所以「有人寫了探針但忘了登記」的情況下,`covered(k)` 是 true,
   * 那一筆就從紅燈裡消失了。而登記表那一行帶的是**「這個控制項的效果是什麼」**
   * —— 它會跟著報告走,是唯一一份給讀者看的說明。少了它,報告裡就多了一顆
   * 沒有任何說明的「已驗證」控制項,而那正是本支稽核要擋的事。
   *
   * 這也解釋了為什麼必須做負向驗證:刪掉一筆登記本來就該變紅,
   * 而我盯著三次全綠就以為收斂了。
   */
  const noProbe = enumeratedKeys.filter((k) => !REGISTRY.has(k))
  for (const k of noProbe) {
    const info = enumerated.get(k)
    const probed = PROBED.has(k)
    report.add(
      'no-effect-probe',
      `狀態 ${info.states.join('、')}`,
      `${k}(可及名稱「${info.name}」)出現在畫面上,但 effect-inventory 沒有登記它。` +
        (probed
          ? '這一輪**有**探針跑過它 —— 缺的是登記表裡「這個控制項的效果是什麼」那一行,'
            + '沒有那一行的探針在報告裡是沒有說明的結論。'
          : '這一輪也沒有任何探針給它結論。') +
        '新增控制項時必須同時登記它 —— 否則覆蓋率會靜默縮水。'
    )
  }

  /**
   * 登記了、也出現在畫面上,但這一輪沒有任何結論。
   * 這一條比前一條更重要:它讓「探針被條件跳過」不會長得像「驗過了」。
   */
  const notRun = []
  const neverSeen = []
  for (const [k, entry] of REGISTRY) {
    if (entry.exempt) continue
    if (!enumerated.has(k)) {
      /**
       * 登記了,但**任何一個被列舉的狀態都沒有渲染它**。
       *
       * 這一條很容易被寫成「這個環境沒渲染它 → 跳過」,而那就是上一版的寫法。
       * 跳過的代價:一顆只存在於某個沒被宣告的狀態裡的按鈕(例如「重新摘要」
       * 只在已有摘要時出現)會安靜地不存在於報告裡 —— 不是 0,是沒有這一列。
       * 而「沒有這一列」讓覆蓋率看起來満分。
       *
       * 修法有兩條,而兩條都是好事:宣告那個狀態(把狀態清單補齊)或把它標成豁免
       * (寫下為什麼不驗)。兩個都不做,就不該是綠的。
       */
      neverSeen.push(k)
      report.add(
        'probe-not-found',
        '覆蓋率',
        `${k} 有登記,但沒有任何一個被宣告的狀態裡出現過它 —— ` +
          `這不是「驗過了」,也不是「不需要驗」,而是它所在的狀態沒有被宣告(或這筆登記已經過期)。` +
          `登記表的說明:${entry.note || '(無)'}`
      )
      continue
    }
    if (PROBED.has(k)) continue
    notRun.push(k)
    report.add(
      'probe-not-run',
      `狀態 ${enumerated.get(k).states.join('、')}`,
      `${k} 有登記、也出現在畫面上,但這一輪沒有任何探針給出結論。` +
        '「沒量到」與「沒問題」長得一樣,所以它一定要進報告。'
    )
  }

  const exemptCount = [...REGISTRY.values()].filter((e) => e.exempt).length
  const coverage = {
    狀態數: statesSeen.length,
    控制項實例: enumeratedKeys.length,
    有結論: enumeratedKeys.filter((k) => covered(k)).length,
    沒有探針: noProbe.length,
    探針沒跑到: notRun.length,
    登記了但從沒出現: neverSeen.length,
    豁免: exemptCount,
    豁免明細: [...REGISTRY.entries()]
      .filter(([, e]) => e.exempt)
      .map(([k, e]) => `${k} — [${e.exempt.category}] ${e.exempt.reason}`)
  }
  report.note('覆蓋率', coverage)
  report.note('狀態清單', statesSeen)
  /**
   * 列舉到的控制項清單(完整)。
   *
   * 為什麼要寫進報告:沒有它,「登記了但從沒出現」只能靠回溯程式才能確認
   * —— 而一份報告若不能被外部覆核,它就只是一段自圓其說的文字。
   */
  report.note('列舉到的控制項', enumeratedKeys.slice().sort())
  report.note('每個控制項的證據來源統計', EVIDENCE_COUNT)

  console.log(`   列舉 ${enumeratedKeys.length} 顆控制項 / ${statesSeen.length} 個狀態`)
  console.log(
    `   有結論(探針或豁免):${coverage.有結論} · 沒有探針:${noProbe.length} · 探針沒跑到:${notRun.length} · ` +
      `登記了但從沒出現:${neverSeen.length} · 豁免:${exemptCount}`
  )
  if (neverSeen.length) {
    console.log('   ⚠️ 有登記但從未在任何宣告狀態中出現的控制項:')
    for (const k of neverSeen) console.log(`      - ${k}`)
  }
  if (noProbe.length) {
    console.log('   ⚠️ 沒有探針的控制項(DOM 上有、清單沒有):')
    for (const k of noProbe.slice(0, 40)) console.log(`      - ${k}(「${enumerated.get(k).name}」)`)
    if (noProbe.length > 40) console.log(`      …其餘 ${noProbe.length - 40} 顆`)
  }
  return coverage
}

// ─────────────────────────────── 主流程 ───────────────────────────────

async function main_() {
  mkdirSync(OUT, { recursive: true })

  // 本機 mock 服務:雲端辨識是唯一一條真的出網的路徑,而它要能在離線的機器上
  // 被量到(填一個 OpenAI 相容端點,看 App 有沒有真的把音訊送去)。
  //
  // 這裡原本還有一個 mock LLM。AI 摘要、面試出題、回答評分三條路徑全靠它,
  // 而「請求真的有送出」是它們唯一的資料層證據 —— 沒有它,那三條只能記成
  // unverifiable。三條都已經不在產品裡,所以這一輪只剩 STT。
  const stt = await startMockStt()
  report.note('mock 服務', { stt: stt.origin })

  // 假裝置的狀態先問清楚,再決定要斷言 works 還是誠實地記 unverifiable
  // —— **不能因為 fixture 不在就跳過那一條**。語音跟讀要真的收到聲音才算驗過,
  // 而合成麥克風預設餵的是靜音,靜音無法區分「收音壞了」與「本來就沒人說話」。
  const audio = audioFixtureStatus()
  report.note('假裝置', fakeMediaSummary(SELFTEST.includes('drop-fake-audio') ? { audio: null } : {}))
  if (!audio.ok) {
    console.log(`⚠️ 假麥克風 fixture 不可用:${audio.why}`)
    console.log('   需要真麥克風的探針會配成 unverifiable,而不是默默通過。')
  }

  const { app, main } = await launch()
  // launch 之後覆寫:此時 FAKE_AUDIO_ARMED 已由**實際 args** 推導完成。
  // self-test 對「破壞真的生效」的斷言來自這裡,不是來自破壞的意圖。
  if (SELFTEST) {
    report.note('self-test 破壞', {
      mode: SELFTEST,
      抽掉登記項: [...SELFTEST_DROP],
      探針不給結論: [...SELFTEST_SKIP],
      假麥克風旗標已抽掉: SELFTEST.includes('drop-fake-audio'),
      實際啟動含假麥克風: FAKE_AUDIO_ARMED
    })
  }

  try {
    // 資料層從乾淨的狀態開始。
    //
    // 使用者的資料庫是**跨執行保留的**,上一次稽核留下的講稿會跟著進來:
    // 第一輪實跑時,浮層裡出現的是上一次留下的那份講稿的標題,
    // 而探針把它讀成「開始提詞沒有帶到剛打的內容」。每個步驟會自己播種需要的
    // 資料,所以除了一開始清空之外,中途不再依賴「現在還剩下什麼」。
    await clearAll(main)
    await sleep(400)

    // 先讓 AI/辨識指向本機 mock:早一點設定,後面的探針才能真的走完整條路。
    await main.evaluate(
      async (sttUrl) => {
        await window.api.setSettings({
          stt: { engine: 'cloud', cloud: { baseUrl: sttUrl, apiKey: 'mock-key', model: 'mock-whisper' } }
        })
      },
      `${stt.origin}/v1`
    )
    await sleep(600)

    // **讀回來確認，而不是「沒丟錯就算成功」。**
    // 這只是預設值，不是不變量：設定頁那一輪會為了驗「引擎切換」把 stt.engine
    // 在 local 與 cloud 之間來回切，而留在 local 的症狀是跟讀去下載數百 MB 的
    // Whisper 模型 —— 看起來像產品壞了。所以每個依賴 mock 的步驟都要自己
    // 重新備妥並讀回來確認(見 ensureSttOnMock)。
    {
      const back = await readSettings(main)
      report.note('起始設定（已讀回確認）', {
        sttEngine: back?.stt?.engine,
        sttBaseUrl: back?.stt?.cloud?.baseUrl
      })
    }

    const SEQUENCE = [
      ['導航', () => stepNavigation(main)],
      ['設定頁逐欄', () => stepSettings(main)],
      ['熱鍵', () => stepHotkeys(main)],
      ['浮層', () => stepOverlay(app, main)],
      ['總覽', () => stepDashboard(app, main)],
      // 橫幅在總覽之後:它要靠「切頁之後還在」來證明自己是全域的,
      // 而前面那些步驟會把主視窗留在各種頁面上。
      ['更新橫幅', () => stepUpdateBanner(main)],
      ['講稿', () => stepScripts(app, main)],
      ['設定頁開關與連線', () => stepSettingsExtra(app, main, stt)],
      ['個人化校準', () => stepCalibration(main)],
      ['對話框與 toast', () => stepDialogs(main)],
      ['浮層工具列(第二輪)', () => stepOverlayExtra(app, main)],
      // 第三輪新控制項:放在崩潰畫面**之前**(崩潰會把整個 App 換掉),
      // 也在對帳之前 —— 對帳要求每一筆登記都已經有探針給過結論。
      ['第三輪新控制項', () => stepRound3(app, main)],
      // 崩潰畫面要放在對帳**之前**。
      //
      // 理由不是美學:崩潰畫面上有一顆「複製錯誤詳細資料」,而它是靠這一步才被
      // 量到的。放在對帳之後的話,對帳時它「沒有任何結論」——
      // 於是報告會說「這顆鈕有登記、也出現在畫面上,但這一輪沒有任何探針給出結論」,
      // 而事實是探針就在下一行。**順序錯了,誠實的機制就會產生假的指控。**
      // 它會把整個 App 換掉,所以只能是最後一顆,而對帳本身不會被它影響
      // (對帳會自己重設狀態與 seed)。
      ['崩潰畫面', () => stepCrash(app, main)],
      ['覆蓋率對帳', () => stepInventory(app, main, stt)]
    ]

    for (const [name, fn] of SEQUENCE) {
      console.log(`\n▶ ${name}`)
      const before = await where(main)
      await step(name, fn)
      const after = await where(main)
      console.log(`   from ${before}`)
      console.log(`   to   ${after}`)
      if (name !== '崩潰畫面') await shoot(main, `step-${name}`)
    }

    report.note('四態統計', {
      works: tally.works,
      dead: tally.dead,
      unverifiable: tally.unverifiable,
      /**
       * 寫清楚分母是什麼,因為同一份報告裡還有另一個「覆蓋率」數字。
       *
       * 這裡是 **探針給出結論的登記項數 / 登記表總數**(154)。
       * 而上面「覆蓋率」那張表是 **被列舉到的控制項實例中有結論或豁免的數**
       * (145)。兩個分母不同 —— 一個數「有沒有量」,另一個數「畫面上有沒有漏」——
       * 而它們長得幾乎一樣,讀者只會以為其中一個是錯的。
       *
       * 所以這裡把單位寫進字串:沒有單位的比率不是資訊,是讓人猜的數字。
       */
      覆蓋率: `${PROBED.size}/${REGISTRY.size} 項登記有探針結論(以登記表為分母;「覆蓋率」表另以列舉到的實例為分母,兩者單位不同)`
    })
    // mock 實際收到什麼請求：**看外部服務有沒有真的被叫到**，
    // 而不是只看 App 自己有沒有報錯。這是中繼資料層的證據 ——
    // 這一輪只剩辨識那一個 mock,而「音訊真的有送出去」是語音跟讀的根。
    report.note('mock STT 收到的請求', {
      總音訊位元組: stt.audioBytes?.() ?? null,
      清單: stt.requests ?? []
    })
    report.note('無法驗證清單', UNVERIFIABLE)
    report.note('逐項結果', EFFECTS)
  } finally {
    await app.close().catch(() => {})
    await stt.close().catch(() => {})
  }

  const problems = report.finish(join(OUT, 'report.json'))

  // unverifiable 單獨印一次:它不是問題,但它是這份報告誠實與否的一部分。
  console.log('')
  console.log('=== 四態分類 ===')
  console.log(`真的有效果:${tally.works}`)
  console.log(`按了沒效果:${tally.dead}`)
  console.log(`這個環境量不到:${tally.unverifiable}`)
  console.log(`證據來源:${JSON.stringify(EVIDENCE_COUNT)}`)
  if (UNVERIFIABLE.length) {
    console.log('')
    console.log('⚠️ 以下控制項 / 路徑**沒有被驗證過**,不要當成通過:')
    for (const u of UNVERIFIABLE) console.log(`   - ${u.name}: ${u.reason}`)
  }
  console.log(`\n輸出: ${OUT}/`)
  return problems
}

main_()
  .then((problems) => {
    console.log(`\n沒有效果的 UI:${tally.dead} 筆;無法驗證:${tally.unverifiable} 項`)
    process.exit(problems.length ? 1 : 0)
  })
  .catch((e) => {
    console.error('ABORT:', e.stack || e.message)
    process.exit(1)
  })