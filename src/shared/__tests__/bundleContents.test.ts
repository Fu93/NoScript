/**
 * bundleContents.test.ts — 安裝檔「裡面裝了什麼」的回歸釘。
 *
 * 第十二輪量到的真問題:Windows 的 app.asar 是 118 MB,而 out/ 只該佔 ~77 MB。
 * 原因是 electron-builder.yml 的 win.files 只有排除規則(`!node_modules/koffi/**`),
 * 平台層的 files 在這種情況下會補上預設的 `**\/*` —— 整個倉庫(src、e2e、scripts、docs、
 * test-results)都被包進使用者的安裝檔。沒有人看得到這件事:app 照常啟動,只是
 * 安裝檔肥了 40 MB、使用者機器上多一份原始碼。這裡把設定釘住。
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

const root = resolve(__dirname, '../../..')
const yml = readFileSync(resolve(root, 'electron-builder.yml'), 'utf8')

/** 取出頂層或某個平台區塊下 `files:` 的清單(此檔格式固定,不需要完整 YAML 解析) */
function filesUnder(block: 'top' | 'win'): string[] {
  const lines = yml.split('\n')
  let i = 0
  if (block === 'win') {
    i = lines.findIndex((l) => /^win:\s*$/.test(l))
    expect(i).toBeGreaterThanOrEqual(0)
  }
  const indent = block === 'win' ? '  ' : ''
  const start = lines.findIndex((l, n) => n >= i && l === `${indent}files:`)
  expect(start).toBeGreaterThanOrEqual(0)
  const out: string[] = []
  for (let n = start + 1; n < lines.length; n++) {
    const m = new RegExp(`^${indent}  - (.+?)\\s*$`).exec(lines[n])
    if (!m) break
    out.push(m[1].replace(/^'(.*)'$/, '$1'))
  }
  return out
}

describe('安裝檔內容', () => {
  it('頂層 files 只收 out/**', () => {
    expect(filesUnder('top')).toEqual(['out/**'])
  })

  it('win.files 自己也要列 out/**:只有排除規則會讓 electron-builder 補上 **/*,把整個倉庫包進 asar', () => {
    const win = filesUnder('win')
    expect(win).toContain('out/**')
    expect(win.some((p) => !p.startsWith('!') && p !== 'out/**')).toBe(false)
  })

  it('Chromium 語言包只留介面用得到的(55 個 .pak 約 48 MB)', () => {
    const m = /^electronLanguages:\n((?: {2}- .+\n)+)/m.exec(yml)
    expect(m).not.toBeNull()
    const langs = m![1].split('\n').filter(Boolean).map((l) => l.replace(/^ {2}- /, ''))
    expect(langs).toEqual(expect.arrayContaining(['en-US', 'zh-TW']))
    expect(langs.length).toBeLessThanOrEqual(4)
  })

  it('MediaPipe 的 wasm 只放載入器真的會挑的兩種(simd / nosimd);module 版從不會被載入', () => {
    const dir = resolve(root, 'src/renderer/public/mediapipe/wasm')
    expect(existsSync(dir)).toBe(true)
    const names = readdirSync(dir).sort()
    expect(names).toEqual([
      'vision_wasm_internal.js',
      'vision_wasm_internal.wasm',
      'vision_wasm_nosimd_internal.js',
      'vision_wasm_nosimd_internal.wasm'
    ])
    // faceLandmarker 呼叫 FilesetResolver.forVisionTasks(base) —— 沒有第二個參數,
    // 載入器只會在 simd / nosimd 之間選。若有人加了 isModule 參數,這條要跟著紅。
    const src = readFileSync(resolve(root, 'src/renderer/src/lib/faceLandmarker.ts'), 'utf8')
    expect(src).toMatch(/forVisionTasks\(\s*wasmBase\(\)\s*\)/)
  })

  it('倉庫內的 MediaPipe wasm 與 node_modules 裡的 JS 套件同一版(升級套件時要一起更新)', () => {
    // 第十二輪量到:package-lock 已是 tasks-vision 1.1.0,public/ 裡的 wasm 卻還是 1.0.1 ——
    // 套件的 JS 與它要載入的 wasm 是同一次編譯的一對,拆開用沒有任何東西擋(升級時 Dependabot
    // 只會動 node_modules)。這條讓「只升 JS、忘了換 wasm」變成紅燈。
    const pkgDir = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm')
    if (!existsSync(pkgDir)) return // 沒裝依賴的環境(例如只跑部分檢查)
    const sha = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')
    for (const name of readdirSync(resolve(root, 'src/renderer/public/mediapipe/wasm'))) {
      expect(sha(resolve(root, 'src/renderer/public/mediapipe/wasm', name)), name).toBe(sha(resolve(pkgDir, name)))
    }
  })
})
