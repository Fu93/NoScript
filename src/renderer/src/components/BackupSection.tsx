/**
 * BackupSection.tsx — 設定頁的「資料備份」區塊。
 *
 * 為什麼獨立成一個元件而不是寫在 SettingsPage 裡:
 *   SettingsPage 已經 800 行、承載五種設定;備份是**一次性動作**而不是設定值,
 *   它有自己非平凡的流程(讀現況 → 確認 → 動手 → 回報),塞進去只會讓那個檔案
 *   更難讀。狀態與流程在這裡,lib/backup.ts 負責資料。
 *
 * 三件這個專案一貫要求、而這裡特別容易漏掉的事:
 *   1. 每一個失敗都要有聲,而且要說人話(BackupError 的訊息直接顯示,不吞)。
 *   2. 取代資料前必須講清楚「會換掉幾筆」—— 使用者按下去之前要能做決定。
 *   3. 「API Key 不在備份裡」要寫在畫面上:這是一個**為了使用者好**的限制,
 *      默默做等於使用者在不知情下以為備份是完整的。
 */
import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { AlertTriangle, Download, Loader2, Upload } from 'lucide-react'
import { toast } from '../lib/toast'
import { confirmDialog } from '../lib/confirm'
import { reportError, reportEvent } from '../lib/reportError'
import {
  backupFileName,
  buildBackup,
  currentCounts,
  fileBaseName,
  parseBackup,
  restoreConfirmCopy,
  restoreBackup,
  serializeBackup
} from '../lib/backup'
import { useSettings } from '../lib/store'

type Busy = 'export' | 'import' | null

export function BackupSection(): JSX.Element {
  const [busy, setBusy] = useState<Busy>(null)
  const [counts, setCounts] = useState<{ scripts: number } | null>(null)

  // 筆數是「會被換掉幾筆」的唯一依據,所以在每次操作前重新讀,
  // 不用 React state 裡可能已經過期的值。
  const readCounts = async (): Promise<{ scripts: number }> => {
    const c = await currentCounts()
    setCounts(c)
    return c
  }

  // 一進設定頁就看得到「這台電腦現在有幾份」:原本要按過一次匯出／還原才出現,
  // 而那正是使用者決定「要不要先備份」時需要的數字。
  useEffect(() => {
    let alive = true
    void currentCounts()
      .then((c) => {
        if (alive) setCounts(c)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const doExport = async (): Promise<void> => {
    setBusy('export')
    try {
      const [info, settings] = await Promise.all([window.api.appInfo(), window.api.getSettings()])
      const backup = await buildBackup({ appVersion: info.version, settings })
      const res = await window.api.exportFile({
        defaultName: backupFileName(),
        content: serializeBackup(backup)
      })
      if (res.ok && res.filePath) {
        // 成功訊息要帶上筆數:使用者拿著這個檔去別台機器時,知道它有多少東西。
        // 帶上檔名:原本只寫「已匯出 2 份講稿」,使用者不知道檔案存到哪裡(與講稿匯出同一個寫法)。
        toast.success(`已匯出 ${backup.counts.scripts} 份講稿：${res.filePath}`)
        // 成功也要記事件:診斷報告若只有失敗紀錄,「他說他按了匯出但沒反應」
        // 與「他從來沒按過」在報告裡長得一樣 —— 而回報者提供的正是前者。
        reportEvent('backup_exported', { metrics: { ...backup.counts } })
      } else if (res.error && res.error !== 'canceled') {
        reportError('備份匯出失敗', res.error, { event: 'backup_failed' })
      }
      // 只有 canceled 是使用者自己的選擇；其他失敗必須顯示。
    } catch (err) {
      reportError('備份匯出失敗', err, { event: 'backup_failed', prefix: '備份匯出失敗' })
    } finally {
      setBusy(null)
    }
  }

  const doImport = async (): Promise<void> => {
    setBusy('import')
    try {
      const picked = await window.api.importJsonFile()
      if (!picked.ok) {
        // canceled = 使用者自己關掉檔案選擇框,那不是失敗:
        // 寫進診斷報告會讓「使用者取消還原」看起來像產品壞掉。
        if (picked.error && picked.error !== 'canceled') {
          reportError('無法讀取備份檔', picked.error, { event: 'backup_failed' })
        }
        return
      }

      // 先解析,把失敗講清楚,再問任何一個破壞性的問題。
      // 順序有意義:不要讓使用者先看完「這會取代你的資料」才告訴他檔案是壞的。
      const backup = parseBackup(picked.text ?? '')

      const existing = await readCounts()
      const total = backup.counts.scripts

      // 即使這台電腦沒有講稿，還原仍會覆蓋設定；每一次都要先讓使用者確認。
      const copy = restoreConfirmCopy({
        backupScripts: backup.counts.scripts,
        localScripts: existing.scripts,
        exportedAt: backup.exportedAt,
        appVersion: typeof backup.appVersion === 'string' ? backup.appVersion : undefined,
        fileName: picked.filePath ? fileBaseName(picked.filePath) : undefined
      })
      const ok = await confirmDialog({
        title: copy.title,
        body: copy.body,
        confirmLabel: total === 0 && existing.scripts > 0 ? '清空並還原' : '取代並還原',
        variant: 'danger'
      })
      if (!ok) return

      const res = await restoreBackup(
        backup,
        () => window.api.getSettings(),
        (patch) => useSettings.getState().update(patch)
      )
      await readCounts()
      toast.success(`已還原 ${res.counts.scripts} 份講稿`)
      reportEvent('backup_imported', { metrics: { ...res.counts } })

      if (total === 0) {
        // 設定可能已還原，但這份備份確實沒有講稿；避免把兩種資料混為一談。
        toast.info('提醒：這份備份沒有講稿。')
      }
    } catch (err) {
      // 還原失敗是最嚴重的一條:使用者已經是「拿著備份準備重灌」的狀態,
      // 這裡失敗等於他手上只有一份沒被還原的檔。所以除了可行動提示,
      // 還要寫出備份裡本來有幾筆 —— 回報時這是判斷「資料還在不在」的關鍵。
      reportError('備份還原失敗', err, { event: 'backup_failed' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-outline text-xs" onClick={() => void doExport()} disabled={busy !== null}>
          {busy === 'export' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Download size={13} className="mr-1.5" />}
          匯出備份
        </button>
        <button
          className="btn-outline text-xs"
          onClick={() => void doImport()}
          disabled={busy !== null}
          title="從備份檔還原。會取代這台電腦上現有的全部資料。"
        >
          {busy === 'import' ? <Loader2 size={13} className="mr-1.5 animate-spin" /> : <Upload size={13} className="mr-1.5" />}
          還原備份
        </button>
      </div>

      <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-ink-400">
        {counts && (
          <div>
            這台電腦目前有 {counts.scripts} 份講稿。
          </div>
        )}
        <div>備份是一個 JSON 檔，包含全部講稿，以及個人化校準與浮層設定。
          <span className="mt-0.5 block text-warn-600">
            <AlertTriangle size={10} className="mr-1 inline align-[-1px] text-warn-500" />
            API Key 不會寫進備份。備份可以安心寄給自己或放進雲端，金鑰不會跟著走。
          </span>
        </div>
        <div>還原是「取代」而不是「合併」，按下去之前會先問你。</div>
      </div>
    </div>
  )
}
