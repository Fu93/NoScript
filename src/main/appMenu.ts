/**
 * appMenu.ts — 應用程式選單與瀏覽器式快捷鍵的唯一決策點（第十三輪）。
 *
 * 第十二輪實測：沒有任何 `Menu.setApplicationMenu()`，Electron 的預設選單在正式版也是活的：
 *   - Ctrl+R 會把主視窗或**正在講的浮層**整個重新載入（播放位置、跟讀全部重置）；
 *   - Ctrl+Shift+I 會打開 DevTools —— 繞過 DEBUG 閘，`window.api` 的每個 IPC 都能手動呼叫；
 *   - 單按 Alt 會讓主視窗頂端跳出 File／Edit／View 選單列（而本 App 的熱鍵全是 Alt 系）。
 *
 * 規則（純函式，單元測試釘住）：
 *   - DEBUG（開發／AI_TP_DEBUG=1）：保留預設選單，開發者需要 Reload 與 DevTools。
 *   - Windows／Linux 正式版：沒有選單。文字欄位的複製貼上由 Chromium 原生處理，不靠選單。
 *   - macOS 正式版：不能完全沒有選單（Cmd+C／V／Q 靠選單角色運作），只放 App／編輯／視窗，
 *     沒有 Reload、DevTools、縮放。
 * 另外 `isBlockedBrowserShortcut` 在 before-input-event 再擋一層：就算以後有人加回選單或
 * 平台行為不同，這幾個鍵在正式版也不會動到視窗。
 */
import type { MenuItemConstructorOptions } from 'electron'

export type AppMenuPlan = 'default' | 'none' | 'mac-minimal'

export function appMenuPlan(opts: { debug: boolean; platform: NodeJS.Platform }): AppMenuPlan {
  if (opts.debug) return 'default'
  return opts.platform === 'darwin' ? 'mac-minimal' : 'none'
}

/** macOS 正式版的最小選單：只有複製貼上、隱藏與結束所需的角色。 */
export function macMinimalMenuTemplate(appName: string): MenuItemConstructorOptions[] {
  return [
    {
      label: appName,
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }]
    },
    {
      label: '編輯',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]
    },
    { label: '視窗', submenu: [{ role: 'minimize' }, { role: 'close' }] }
  ]
}

export interface KeyInput {
  type?: string
  key?: string
  control?: boolean
  meta?: boolean
  shift?: boolean
  alt?: boolean
}

/** 正式版要擋的瀏覽器式快捷鍵：重新載入、DevTools、縮放。 */
export function isBlockedBrowserShortcut(input: KeyInput): boolean {
  if (input.type && input.type !== 'keyDown') return false
  const k = (input.key ?? '').toLowerCase()
  const mod = Boolean(input.control || input.meta)
  if (k === 'f5' || k === 'f12') return true
  if (mod && (k === 'r')) return true
  if (mod && input.shift && k === 'i') return true
  if (mod && input.alt && k === 'i') return true // macOS: Cmd+Option+I
  if (mod && (k === '+' || k === '=' || k === '-' || k === '_' || k === '0')) return true
  return false
}
