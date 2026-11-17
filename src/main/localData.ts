/**
 * localData.ts — main 這一側的「刪除所有本機資料」實作(P1-5 的一半)。
 *
 * ── 這一條補的是什麼 ──
 *
 * 這個 App 對使用者的承諾是「資料只在你的電腦」。而承諾的另一半是
 * **「那你也要能讓我把它從我的電腦刪掉」** —— 在這之前,全 repo 的批量刪除
 * 只有備份還原時的「取代」與單筆刪除;使用者能做的只有自己找到
 * `%APPDATA%` 底下的資料夾手動砍(而且他得先知道它在哪)。
 *
 * ── 為什麼把「決策」與「副作用」分開 ──
 *
 * 與 permissions.ts 的 decidePermission 同一個手法:這支檔案裡唯一有判斷的
 * 部分是「要刪哪些檔、刪不掉時算不算失敗」,而那正是必須能被測試的部分。
 * 所以 `localDataFileTargets` 與 `wipeLocalDataFiles` 都吃注入的 io
 * (`{ existsSync, readdirSync, unlinkSync }`),單元測試用真的暫存目錄跑,
 * 不需要電子、也不需要動到使用者的真實資料。
 *
 * ── 一個刻意的決定:缺席不是失敗 ──
 *
 * 全新安裝的機器上 `keys.enc` / `settings.json` 可能根本不存在,而那不是
 * 「刪除失敗」——它是「本來就沒有」。把它記成失敗會讓一個成功的清理在
 * 畫面上顯示「有 2 項刪不掉」,使用者於是去找一個不存在的問題。
 * 所以:不存在 → 跳過(不列入 removed,也不算 failed)。
 */
import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { localDataIdsFor, type LocalDataItemId } from '@shared/localData'

/** 這一側要刪的檔案。注入 io 是為了讓「要刪哪些、漏了哪些」可以單元測試。 */
export interface WipeIo {
  existsSync: (p: string) => boolean
  readdirSync: (p: string) => string[]
  unlinkSync: (p: string) => void
}

/** 生產環境用的真實 io。刻意寫成一個常數而不是散在呼叫端:只有一份。 */
export const nodeWipeIo: WipeIo = { existsSync, readdirSync, unlinkSync }

export interface LocalDataWipeOutcome {
  /** 真的被刪掉的項目(去重;不存在的不會出現在這裡) */
  removed: LocalDataItemId[]
  /**
   * 刪不掉的:哪一項 + 為什麼。**不吞**。
   *
   * 為什麼要 id 而不只是字串:呼叫端要用同一份清單的人話名字去組訊息
   * (見 shared/localData.ts 的檔頭),而 `EBUSY` / `EPERM` 本身對使用者
   * 沒有任何意義 —— 他需要知道的是「哪一樣沒刪掉」。
   */
  failed: { id: LocalDataItemId; detail: string }[]
  ok: boolean
}

export interface LocalDataDirs {
  /** app.getPath('userData') */
  userData: string
  /** logging.ts 的 logDir() */
  logDir: string
}

/**
 * 這台機器上**真的存在**的待刪檔案清單。
 *
 * 日誌是整個目錄掃出來的(輪替會產生 `main.1.log` / `main.2.log`),而清單不能
 * 寫死檔名:寫死時輪替多出來的檔就活下來了,而「刪了但其實沒刪乾淨」正是這個
 * 功能最不能出的錯。
 *
 * 只認 `.log` 結尾。日誌目錄裡理論上只有日誌,但寧可窄一點:掃到什麼就刪什麼
 * 的話,未來任何一個住在同一個目錄的檔案都會被這個功能帶走,而它沒有任何
 * 測試會變紅。
 */
export function localDataFileTargets(dirs: LocalDataDirs, io: Pick<WipeIo, 'readdirSync'>): Array<{
  id: LocalDataItemId
  path: string
}> {
  const targets: Array<{ id: LocalDataItemId; path: string }> = [
    { id: 'settings', path: join(dirs.userData, 'settings.json') },
    { id: 'apiKeys', path: join(dirs.userData, 'keys.enc') }
  ]
  // 啟動時為損毀設定留下的救援副本可能含舊版明文金鑰；「刪除所有」必須一併清理。
  // keys.enc 損毀時啟動流程會改名成 keys.corrupt-<時間>.enc 保留（裡面仍是使用者的加密金鑰），
  // 「刪除所有」同樣要清掉。原子寫入中途當機也可能留下同目錄暫存檔。只匹配 App 自己產生的名稱。
  try {
    for (const name of io.readdirSync(dirs.userData)) {
      if (/^settings\.corrupt-\d+\.json$/.test(name) || name === 'settings.json.tmp') {
        targets.push({ id: 'settings', path: join(dirs.userData, name) })
      } else if (/^keys\.enc\.tmp-[0-9a-f-]{36}$/i.test(name) || /^keys\.corrupt-\d+\.enc$/.test(name)) {
        targets.push({ id: 'apiKeys', path: join(dirs.userData, name) })
      }
    }
  } catch {
    // 全新安裝尚無 userData 時，固定檔案也不會存在；交給 wipe 的 exists 判斷。
  }
  try {
    for (const name of io.readdirSync(dirs.logDir)) {
      if (name.endsWith('.log')) targets.push({ id: 'logs', path: join(dirs.logDir, name) })
    }
  } catch {
    // 目錄不存在(使用者從來沒產生過日誌):沒有東西要刪,不是失敗。
  }
  return targets
}

/**
 * 執行刪除。逐檔獨立 —— 一個檔案刪不掉(被占用、唯讀、權限)不該讓後面
 * 每一項都不動:那會讓「有一項刪不掉」變成「整個功能沒作用」,而使用者
 * 只會看到同一顆按鈕再按也沒用。
 */
export function wipeLocalDataFiles(
  targets: Array<{ id: LocalDataItemId; path: string }>,
  io: Pick<WipeIo, 'existsSync' | 'unlinkSync'>
): LocalDataWipeOutcome {
  const removed = new Set<LocalDataItemId>()
  const failed: { id: LocalDataItemId; detail: string }[] = []
  for (const t of targets) {
    try {
      if (!io.existsSync(t.path)) continue // 本來就沒有 ≠ 刪不掉(見檔頭)
      io.unlinkSync(t.path)
      removed.add(t.id)
    } catch (err) {
      failed.push({ id: t.id, detail: err instanceof Error ? err.message : String(err) })
    }
  }
  return { removed: [...removed], failed, ok: failed.length === 0 }
}

/**
 * 一次做完「這一側的全部刪除」。
 *
 * 回傳的 outcome 是給呼叫端**決定要不要重啟**用的:有一項刪不掉時不重啟,
 * 讓使用者看得見訊息並且可以再按一次(重啟之後他就看不到那顆按鈕了 ——
 * 而檔案還在,只是他再也不知道該刪什麼)。
 */
export function wipeMainLocalData(dirs: LocalDataDirs, io: WipeIo = nodeWipeIo): LocalDataWipeOutcome {
  return wipeLocalDataFiles(localDataFileTargets(dirs, io), io)
}

/**
 * 這一側認領的 id —— **必須**等於 shared 清單上 `side: 'main'` 的那一組。
 *
 * 為什麼要 export 這個而不是讓測試自己去讀 targets:清單上有但兩支清除程式
 * 都不認領的項目,症狀是「說明文字說會刪,實際上它活著」;而只有在有人
 * 明確宣告「這一項歸我」時,那句斷言才寫得出來。單元測試會把這兩邊釘在一起。
 */
export const mainLocalDataIds: readonly LocalDataItemId[] = localDataIdsFor('main')
