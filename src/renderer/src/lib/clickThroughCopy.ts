/**
 * clickThroughCopy.ts — 「滑鼠穿透中,要怎麼出來」這句話的**單一出處**。
 *
 * 為什麼需要一個模組(而不是在各處各寫一句):
 *   穿透是一個**單向門** —— `setIgnoreMouseEvents(true)` 之後浮層收不到任何滑鼠事件,
 *   所以「怎麼出來」只能在**畫面上用文字**講,而需要講的地方有三個、時機各不相同:
 *     1. 設定頁的開關說明(hint)—— 從主視窗開啟穿透的人是在**這裡**按下那顆開關的;
 *     2. 展開浮層的底欄 —— 穿透期間它一直在,是使用者回頭看浮層時唯一讀得到的一句;
 *     3. 狀態點的 title 與藥丸 —— 同一狀態的三個形態(藥丸的 `穿透` 兩字受寬度預算
 *        約束,見 OverlayApp 的那一段註解)。
 *   三處各寫一次的話,熱鍵改了、或退路從「兩步」變成「一步」時,只會有一兩處更新,
 *   而**落後的那一處正好是使用者當下讀到的那一句**(2026-10-16 實際發生的就是這個:
 *   設定頁寫「熱鍵…會自動解除」,卻沒有任何人告訴使用者是哪一顆熱鍵,而浮層上
 *   一個字都沒有 —— 使用者的處境是「點不到任何東西」,只能強制結束程式)。
 *
 * 為什麼退路是「收起浮層」(hideOverlay / toggleOverlay 的第一下):
 *   隱藏浮層現在**一律**解除穿透(main/windows.ts 的 setOverlayVisible),所以它是
 *   一步到位的出口:浮層一走開,滑鼠立刻回到它底下的視窗,而下次顯示浮層時它是
 *   可點的。用 toggleOverlay 則要兩下(第一下藏、第二下顯示)—— 也可以,但那句話
 *   得寫成「按兩次」,而一句需要解釋的指示就是一條會被讀錯的指示。
 *
 * 純函式:三處共用同一份字串,也讓「沒有熱鍵可用」這條分支可以被窮舉(它正好是
 * 使用者自己把熱鍵清空、或設定檔被手改的情況)。
 */
export interface ClickThroughKeys {
  /** 「收起浮層」全域熱鍵(settings.hotkeys.hideOverlay) */
  hideKey?: string | null
  /** 「顯示/隱藏浮層」全域熱鍵(settings.hotkeys.toggleOverlay) */
  toggleKey?: string | null
}

/** 顯示用的按鍵縮寫:與 Dashboard / 浮層其餘提示同一條規則(Control → Ctrl)。 */
export function shortAccel(accel: string | undefined | null): string {
  return (accel ?? '').trim().replaceAll('Control', 'Ctrl')
}

/** 這顆熱鍵在畫面上長什麼樣;沒有可用熱鍵時是空字串(呼叫端據此走另一句話)。 */
function escapeKeyOf(k: ClickThroughKeys): string {
  return shortAccel(k.hideKey) || shortAccel(k.toggleKey)
}

/**
 * 「設定裡有值」≠「按下去會動」:把註冊失敗(被別的程式佔走)的那幾顆扣掉。
 *
 * 為什麼這件事屬於這個模組而不是各畫面自己 filter:上面三句話的**真假**完全取決於它。
 * `globalShortcut.register` 對被佔用的組合是**回傳 false,不丟例外**(見 main/ipc.ts),
 * 所以設定檔、畫面、診斷快照全部正常,只有按下去沒反應。而在穿透中,浮層上那句話
 * 是**唯一的出口** —— 一顆按了沒反應的熱鍵寫在上面,使用者的結論會是「整個 App 壞了」。
 * 扣掉之後自然落回下面那兩句「到主視窗設定頁」的寫法:那條路一定到得了。
 */
export function usableEscapeKeys(
  keys: ClickThroughKeys,
  unavailable: readonly string[]
): ClickThroughKeys {
  const usable = (accel: string | undefined | null): string =>
    accel && !unavailable.includes(accel) ? accel : ''
  return { hideKey: usable(keys.hideKey), toggleKey: usable(keys.toggleKey) }
}

/**
 * 展開浮層底欄那一行。穿透期間**一直顯示**(不是 6 秒的一次性告知):穿透可以從
 * 主視窗的設定頁開啟,而那時使用者根本沒在看浮層 —— 短命的提示會在他回來之前
 * 就過期,留下的是一個說明不了自己的狀態。
 *
 * 刻意短:底欄寬度是 92% 且會截斷,而截斷是從尾巴砍 —— 所以按鍵放在前面。
 */
export function clickThroughBarText(k: ClickThroughKeys): string {
  const key = escapeKeyOf(k)
  return key
    ? `滑鼠穿透中 · 按 ${key} 取回滑鼠`
    : '滑鼠穿透中 · 到主視窗設定頁的「進階設定」關閉「滑鼠穿透」'
}

/**
 * 狀態點的 title(展開/藥丸/貼鏡三個形態共用一份)。
 *
 * 這裡可以長:title 是 hover 才出現的補充說明。但**不能當唯一出口** —— 穿透狀態下
 * 浮層收不到滑鼠事件,所以 title 在該狀態永遠不可能顯示出來(OverlayApp 的狀態點
 * 註解記的就是這件事)。它服務的是「還沒開穿透、想知道這顆是什麼」的人。
 */
export function clickThroughTitle(k: ClickThroughKeys): string {
  const toggle = shortAccel(k.toggleKey)
  const key = escapeKeyOf(k)
  if (!key) {
    // 沒有可用的熱鍵時,主視窗那兩條路都要寫出來:總覽頁的「提詞」(overlayShow
    // 一樣會經 setOverlayVisible → 解除)與設定頁的開關。只寫一條會讓看得懂的人
    // 白繞一圈 —— 而這一刻他正在找的是「怎麼把滑鼠拿回來」。
    return '滑鼠穿透中：浮層收不到點擊。到主視窗設定頁，展開「進階設定」關掉「滑鼠穿透」，或按主視窗的「提詞」重新顯示浮層即取回滑鼠'
  }
  const head = `滑鼠穿透中：浮層收不到點擊。按 ${key} 收起浮層即取回滑鼠`
  // 只有「第二條路真的不同」時才補:同一顆熱鍵講兩次只會稀釋第一句
  return toggle && toggle !== key
    ? `${head}；或按 ${toggle} 兩次（收起→顯示）後浮層恢復可點`
    : head
}

/**
 * 浮層工具列那顆「滑鼠穿透」鈕的 title。
 *
 * 為什麼也算一份(而不是讓呼叫端自己排那句話):它是**開啟前**唯一讀得到的一句
 * (hover 在穿透之後永遠不會再出現),所以它跟設定頁那顆開關的說明一樣,必須回答
 * 「按下之後怎麼回來」。原本的句子只寫了「重新顯示時自動解除」—— 那在「隱藏也是一步
 * 出口」之後就是不完整的,而兩處各寫一次正是上一輪漂移的形狀。
 *
 * latched 是必要的參數而不是兩個函式:同一顆鈕的兩個狀態只差一個字,而分成兩個
 * 函式會讓「兩邊的按鍵提示要一致」變成得靠人記得去同步。
 */
export function clickThroughToggleTitle(k: ClickThroughKeys, latched: boolean): string {
  const key = escapeKeyOf(k)
  if (latched) {
    return key
      ? `滑鼠穿透：開（浮層已收不到點擊；按 ${key} 收起浮層即取回滑鼠）`
      : '滑鼠穿透：開（浮層已收不到點擊；到主視窗關掉它、或按主視窗的「提詞」即取回滑鼠）'
  }
  return key
    ? `滑鼠穿透：關（開啟後浮層收不到點擊；按 ${key} 收起浮層即取回滑鼠）`
    : '滑鼠穿透：關（開啟後浮層收不到點擊，而且目前沒有可用的熱鍵——要從主視窗取回滑鼠）'
}

/**
 * 設定頁那顆開關的說明。
 *
 * 它是**開啟當下**唯一讀得到的一句(從主視窗開啟的人不會看到浮層上那一行),
 * 所以它必須回答「我按下之後要怎麼回來」,而不是只描述「穿透是什麼」。
 */
export function clickThroughSwitchHint(k: ClickThroughKeys): string {
  const key = escapeKeyOf(k)
  const base = '滑鼠點擊直接穿過浮層，操作底下的視窗'
  return key
    ? `${base}；按 ${key} 收起浮層即取回滑鼠`
    : `${base}。⚠ 目前沒有可用的逃生熱鍵——開了之後要從主視窗的「提詞」或這一頁的開關取回滑鼠，建議先到「快速鍵」設定一顆`
}
