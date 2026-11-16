/**
 * closeGuard.ts — 「現在關掉會丟東西」的宣告、沖刷與關閉確認流程。
 *
 * 為什麼需要:
 *   側欄切頁有未存變更的確認,但**關閉視窗沒有**。講稿編輯到一半、或正在錄音
 *   時直接關掉,內容靜默消失(Record 的 unmount 只做 stopAll,不寫 DB)。
 *   後者損失更徹底:切頁只是換畫面,關窗是整場會議沒了。
 *
 * 方向為什麼是 renderer → main:
 *   main 沒有辦法同步查詢 renderer 的狀態,所以由 renderer 主動上報
 *   `state.closeBlocker`(src/main/state.ts);main 的 close 事件只讀那個值。
 *   使用者回答後再走 confirmClose / cancelClose 回到 main。
 *
 * 與 ToastHost / ConfirmHost 同一套分工:狀態與流程在這裡,畫面在元件裡。
 *
 * ── 另一半:能自己救的就先自己救(第十一輪)──
 *
 * 守衛的原始版本把「有未存變更」一律翻成一個二選一的對話框(放棄/取消)。
 * 但講稿的未存變更有一個 **pending 自動存檔**(停手 1.5 秒),它在關窗那一刻
 * 還沒落地 —— 此時問「放棄並關閉?」問的是一個假問題:內容本來不會掉,
 * 是「取消計時器 + 只給犧牲選項」讓它掉的。真機探針(修前 RED)四條路徑
 * 全部證實:退出靜默丟、關窗只給「放棄」、新講稿/切頁差 1 秒兩種命運。
 * 詳見 docs/UX_FINDINGS.md 之十二。
 *
 * 所以每一個守衛可以宣告自己的 flush:
 *   - flush 成功 =「已經落盤,沒有東西要問」→ 不出對話框,直接放行
 *   - flush 失敗 =「真的會掉」→ 對話框照舊(這時它說的是真的)
 *   - 沒有 flush(錄音/錄影)→ 對話框照舊(它們本來就不該被自動解決)
 *
 * 同一份登記表供三條路徑共用,否則「哪個判斷點有沖刷」會分裂成三份答案:
 *   1. 關窗:main 送 AppCloseRequested → 這裡先沖刷再決定問不問
 *   2. 側欄導航:App.navigate 呼叫 runCloseFlush('scripts-dirty')
 *   3. 退出:main 在 before-quit 經 executeJavaScript 呼叫
 *      `window.__aiTpFlushPending`(quitGuard 的 flush 組合,見 index.ts)
 * 導航與「切換/新建講稿」原本也各有一份「先問再說」,它們改走同一個
 * runCloseFlush —— 同一個判斷只准有一份實作。
 */
import { useEffect } from 'react'
import { confirmDialog } from './confirm'
import { isOverlayWindow } from './windowRole'

interface GuardEntry {
  /** 上一次 render 傳進來的訊息(null = 沒有阻擋) */
  msg: () => string | null
  /**
   * 這個守衛能不能自己救:回 true = 手上的東西已經落盤,沒有東西需要問。
   * 刻意與 msg 分開存:msg 是 render 快照(沖刷後要等下一次 render 才會變
   * null),而沖刷的**結果**是即時的 —— 決定「問不問」必須讀後者,
   * 否則會在沖刷成功之後又彈一次對話框(測試逼出來的時序)。
   */
  flush?: () => Promise<boolean>
}

const guards = new Map<string, GuardEntry>()

/**
 * 沖刷逾時。
 *
 * IndexedDB 寫入是毫秒級;2 秒還沒回來代表真的卡住了(另開的分頁鎖住資料庫、
 * 磁碟掛了)。這時寧可回到「誠實地問使用者」,也不要讓關窗流程等 main 的
 * 4 秒兜底、再疊一個關不掉的原生對話框(見 windows.ts 的 CLOSE_PROMPT_FALLBACK)。
 */
export const CLOSE_FLUSH_TIMEOUT_MS = 2000

/** 上一次上報給 main 的值,避免每次 render 都打一次 IPC */
let reported: string | null = null

function currentBlocker(): string | null {
  for (const g of guards.values()) {
    const msg = g.msg()
    if (msg) return msg
  }
  return null
}

function report(): void {
  const next = currentBlocker()
  if (next === reported) return
  reported = next
  void window.api?.setCloseBlocker?.(next)
}

/**
 * 跑一次沖刷:成功(true)才代表「已落盤」。失敗、逾時、例外一律 false ——
 * 呼叫端拿到 false 就回到原本的確認對話框,所以這裡不能丟錯。
 */
async function flushOne(flush: () => Promise<boolean>): Promise<boolean> {
  try {
    const ok = await Promise.race([
      flush(),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), CLOSE_FLUSH_TIMEOUT_MS))
    ])
    return ok === true
  } catch {
    return false
  }
}

/**
 * 跑具名守衛的沖刷。
 *
 * 回 false 的三種意思(呼叫端一律當作「要問」):沒登記 flush、flush 失敗、
 * 沖刷逾時。導航與講稿頁的「切換/新建」都走這一個入口。
 */
export async function runCloseFlush(name: string): Promise<boolean> {
  const entry = guards.get(name)
  if (!entry?.flush) return false
  return flushOne(entry.flush)
}

/**
 * 同步讀取「此刻會丟什麼」。
 *
 * 為什麼需要同步版本(而且不能走 IPC):
 *   ErrorBoundary 的復原畫面要回答「你剛剛正在錄音 / 講稿沒存」。它若在
 *   `componentDidCatch` 之後才去問 main,拿到的一定是 null —— 因為崩潰時
 *   useCloseGuard 的 effect cleanup 會跟著跑,而 cleanup 的動作正是
 *   `report()` 把它清成 null。**這不是猜的:e2e 實測過,走 IPC 讀回來是空的。**
 *
 *   而 componentDidCatch 執行的當下,`reported` 還holding著真正的值。所以正確
 *   的做法是同步取,存在邊界的 state 裡,而不是事後再去查一個已經被清掉的來源。
 *
 * 這裡刻意不導出 currentBlocker(會即時問所有守衛):那在 cleanup 跑完之後
 * 同樣是 null。`reported` 是「上一次回報給 main 的值」,它的語意正好是
 * 「崩潰發生時,App 認為自己手上有什麼」。
 */
export function peekCloseBlocker(): string | null {
  return reported
}

/**
 * React 端的註冊方式。blocker 為 null 表示目前沒有阻擋。
 *
 * 用 hook 而不是叫呼叫端自己寫 useEffect,是因為「取消註冊」很容易寫錯
 * (條件式 `if (!blocker) return` 忘了回傳 undefined 就會在卸載時留著舊守衛)。
 *
 * flush(選填)是第十一輪加的:能自己救的守衛把「救回來」的函式一起登記,
 * 沒有的(錄音/錄影)維持原本的行為。呼叫端要傳**穩定的函式參考**
 * (useCallback + ref),否則每次 render 都會重跑這個 effect。
 */
export function useCloseGuard(
  name: string,
  blocker: string | null,
  flush?: () => Promise<boolean>
): void {
  useEffect(() => {
    if (!blocker) {
      // 沒有阻擋時也要確保清掉同名的舊守衛
      guards.delete(name)
      report()
      return undefined
    }
    guards.set(name, flush ? { msg: () => blocker, flush } : { msg: () => blocker })
    report()
    return () => {
      guards.delete(name)
      report()
    }
  }, [name, blocker, flush])
}

/**
 * main 送來「有人想關視窗」時,先沖刷、再決定要不要問。
 *
 * 由 main.tsx 在啟動時安裝一次。
 */
export function installCloseGuard(): void {
  if (typeof window === 'undefined') return

  /**
   * 退出前的沖刷入口(quitGuard 用 executeJavaScript 叫它,見 index.ts)。
   *
   * 刻意**失敗就丟錯**而不是回 false:quitGuard 只認 reject 才會留下
   * 「退出前存檔失敗」的 WARN,回 false 會被記成「完成(成功)」——
   * 那正是這個專案反覆記載的「靜默失敗」。成功回 true。
   */
  const flushPending = window as Window & { __aiTpFlushPending?: () => Promise<boolean> }
  flushPending.__aiTpFlushPending = async () => {
    let allOk = true
    for (const entry of [...guards.values()]) {
      if (entry.flush && !(await flushOne(entry.flush))) allOk = false
    }
    if (!allOk) throw new Error('pending 自動存檔沖刷失敗（內容可能沒有落盤）')
    return true
  }

  // 每次 renderer 啟動都先把 main 端殘留的 blocker 清掉。
  //
  // 為什麼需要:report() 只在 useCloseGuard 掛載/卸載時才會呼叫,而重載之後
  // 停在總覽頁時一個守衛都沒有 —— 此時 main 端的 state.closeBlocker 還是上一次
  // 的值。症狀是:錄音中按了 F5,接著按視窗的 X,跳出一個「正在錄音。請先按
  // 「停止並儲存」再關閉」但畫面上根本沒在錄音,而且只能選「放棄並關閉」才關得掉。
  //
  // 放在 installCloseGuard 而不是某個元件裡:它必須比任何 useCloseGuard 更早跑。
  //
  // 只限主視窗:closeBlocker 在 main 端是**單一共享值**,而這份 entry 由兩個視窗
  // 共用。浮層 renderer 重載/重建(崩潰後 render-process-gone、下次 overlayShow)
  // 也會跑到這裡 —— 不限視窗的話,浮層啟動會把**主視窗**正在生效的守衛
  // (錄影中的「正在錄影。請先按停止…」)靜默清空,按 X 就直接關了。
  if (!isOverlayWindow() && window.api?.setCloseBlocker) {
    reported = null
    void window.api.setCloseBlocker(null)
  }

  if (!window.api?.onCloseRequested) return
  window.api.onCloseRequested((blocker) => {
    // 整段是一個非同步流程:main 在等 confirmClose / cancelClose,而且有 4 秒
    // 兜底(超時會退回原生對話框)。沖刷是毫秒級,不會踩到那個時限。
    void (async () => {
      // 第一步:每一個**能自己救**的守衛先試著把手上的東西落盤。
      // 快照後再跑:flush 是 async,期間登記表可能變動(切頁),用快照決定
      // 「誰需要問」,用**最新的**登記表決定「誰還站著」。
      const snapshot = [...guards.entries()]
      const resolved = new Set<string>()
      for (const [name, entry] of snapshot) {
        if (entry.flush && (await flushOne(entry.flush))) resolved.add(name)
      }

      // 第二步:沖刷後仍然站著的守衛才是「真的會掉東西」。
      // 只讀**當下**的 msg:失敗的守衛 state 沒變(msg 仍準),沒 flush 的
      // 守衛(錄音/錄影)與沖刷無關(msg 也仍準),成功沖刷的已被 resolved 排除
      // —— 所以不需要等任何一次 re-render。
      let remaining: string | null = null
      for (const [name, entry] of guards) {
        if (resolved.has(name)) continue
        const msg = entry.msg()
        if (msg) {
          remaining = msg
          break
        }
      }

      if (!remaining) {
        // 沖刷把 blocker 整個解決掉了 → 不問,直接放行。留一行痕跡:
        // 「按 X 沒有確認框就關了」在診斷上是預期行為,但沒有這行的話
        // 下一個人會把它當成守衛失效(第十輪的教訓:退出行為必須查得到)。
        if (blocker) {
          void window.api
            .logFromRenderer('INFO', `關窗：pending 寫入已沖刷，直接放行（原守衛：${blocker}）`)
            .catch(() => undefined)
        }
        void window.api.confirmClose()
        return
      }

      const ok = await confirmDialog({
        title: '結束前確認',
        body: `${remaining}\n\n繼續關閉會失去這些內容。`,
        confirmLabel: '放棄並關閉',
        variant: 'danger'
      })
      // 一定回覆一邊:main 那邊正在等,不回覆的話視窗要等到超時才關得掉
      if (ok) void window.api.confirmClose()
      else void window.api.cancelClose()
    })()
  })
}
