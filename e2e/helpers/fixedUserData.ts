/**
 * fixedUserData.ts — 以**指定的 userData 目錄**啟動 App（可預先放壞掉的 settings.json／
 * keys.enc 等檔，再重啟驗證復原）。
 *
 * 為什麼不能用 launchApp：AI_TP_E2E=1 會讓 main 把 userData 重導到隨機暫存目錄
 * （見 settings-persistence.spec.ts 檔頭），預先放進去的檔案根本讀不到。
 * 這裡把 AI_TP_E2E 從子行程環境拿掉（只影響這個 Electron），改靠 `--user-data-dir`。
 * 守門：userData 不是指定目錄就立刻關掉，絕不碰真實使用者資料。
 */
import { _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function makeUserDataDir(tag: string): string {
  return mkdtempSync(join(tmpdir(), `ai-tp-${tag}-`))
}

export interface FixedLaunch {
  app: ElectronApplication
  main: Page | undefined
  /** 啟動後 15 秒內是否出現主視窗 */
  ud: string
}

export async function bootWithUserData(ud: string, opts: { env?: Record<string, string> } = {}): Promise<FixedLaunch & { main: Page }> {
  const env = { ...process.env, ...(opts.env ?? {}) } as Record<string, string>
  delete env.AI_TP_E2E
  delete env.AI_TP_E2E_USERDATA
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${ud}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    env,
    timeout: 60_000
  })
  let main: Page | undefined
  for (let i = 0; i < 80 && !main; i++) {
    for (const w of app.windows()) {
      if (await w.evaluate(() => !!document.querySelector('aside')).catch(() => false)) {
        main = w
        break
      }
    }
    if (!main) await new Promise((r) => setTimeout(r, 250))
  }
  if (!main) {
    await app.close().catch(() => {})
    throw new Error('20 秒內沒有任何視窗渲染出側欄（no main window）')
  }
  const real = await main.evaluate(async () => (await window.api.appInfo()).userDataPath)
  if (real.toLowerCase() !== ud.toLowerCase()) {
    await app.close()
    throw new Error(`userData 不是測試目錄（${real}），為了不污染真實資料而中止`)
  }
  return { app, main, ud }
}
