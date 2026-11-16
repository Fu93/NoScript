import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

/**
 * 打包設定的靜態契約(階段4)。不跑 electron-builder,只守住「少了就會在使用者機器上才發現」的項目:
 * - macOS 缺 NSMicrophoneUsageDescription / entitlements → 系統直接殺掉或靜默拿到空音訊
 * - 缺 tray-icon.png → Mac/Linux 匣圖示載不到
 */
const root = join(__dirname, '..', '..', '..')
const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf-8')
const read = (p: string): string => readFileSync(join(root, p), 'utf-8')

describe('electron-builder.yml', () => {
  it('Windows:nsis 與 portable 兩種目標', () => {
    expect(yml).toMatch(/win:[\s\S]*?target:[\s\S]*?-\s*target:\s*nsis/)
    expect(yml).toMatch(/-\s*target:\s*portable/)
  })
  it('macOS:dmg,arm64 + x64 兩種架構', () => {
    expect(yml).toMatch(/mac:[\s\S]*?-\s*target:\s*dmg[\s\S]*?arch:[\s\S]*?arm64[\s\S]*?x64/)
  })
  it('macOS:hardenedRuntime 開、entitlements 指向存在的檔案', () => {
    expect(yml).toMatch(/hardenedRuntime:\s*true/)
    const m = [...yml.matchAll(/entitlements(?:Inherit)?:\s*(\S+)/g)].map((x) => x[1])
    expect(m.length).toBe(2)
    for (const p of m) expect(existsSync(join(root, p))).toBe(true)
  })
  it('macOS:Info.plist 有麥克風與相機用途說明(非空、中文)', () => {
    expect(yml).toMatch(/NSMicrophoneUsageDescription:\s*\S/)
    expect(yml).toMatch(/NSCameraUsageDescription:\s*\S/)
  })
  it('簽章/公證不寫死:未設 secrets 時不得強制', () => {
    expect(yml).not.toMatch(/identity:\s*(?!null)\S+/)
    expect(yml).toMatch(/notarize:\s*false/)
  })
  it('mac 圖示指向 .icns 且 macOS Template 匣圖示隨包', () => {
    expect(yml).toMatch(/icon:\s*build\/icon\.icns/)
    expect(yml).toContain('resources/trayTemplate.png')
    expect(yml).toContain('resources/trayTemplate@2x.png')
  })
  it('extraResources 帶 tray-icon.png(@2x 也要)', () => {
    expect(yml).toContain('resources/tray-icon.png')
    expect(yml).toContain('resources/tray-icon@2x.png')
    expect(existsSync(join(root, 'resources/tray-icon.png'))).toBe(true)
    expect(existsSync(join(root, 'resources/tray-icon@2x.png'))).toBe(true)
  })
})

describe('macOS entitlements', () => {
  it('主程序:JIT、麥克風、相機', () => {
    const p = read('build/entitlements.mac.plist')
    for (const k of [
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.device.audio-input',
      'com.apple.security.device.camera'
    ]) {
      expect(p).toContain(k)
    }
  })
  it('子程序 inherit 版也有 JIT', () => {
    expect(read('build/entitlements.mac.inherit.plist')).toContain('com.apple.security.cs.allow-jit')
  })
})

describe('CI 工作流', () => {
  const wf = read('.github/workflows/build.yml')
  const releaseWf = read('.github/workflows/release.yml')
  it('windows-latest 與 macos-latest 都建置並上傳 artifact', () => {
    expect(wf).toContain('windows-latest')
    expect(wf).toContain('macos-latest')
    expect(wf).toContain('actions/upload-artifact')
    expect(wf).toContain('npm test')
  })
  it('單元測試是兩個平台的閘門:Unit tests 步驟沒有 continue-on-error', () => {
    expect(wf).not.toMatch(/name: Unit tests\n\s+run: npm test\n\s+continue-on-error/)
    expect(wf).toContain('unit-macos-intel')
  })
  it('macOS 有靜態 bundle 驗證閘門;GUI 啟動冒煙維持 advisory', () => {
    expect(wf).toMatch(/Verify macOS bundle[\s\S]*?bash scripts\/verify-mac-bundle\.sh/)
    expect(wf).toMatch(/Smoke launch macOS[^\n]*\n\s+if:[^\n]*\n\s+continue-on-error: true/)
  })
  it('真機清單與相容性矩陣文件存在', () => {
    expect(read('docs/MAC_VERIFICATION_CHECKLIST.md')).toContain('預期')
    expect(read('docs/CAPTURE_COMPATIBILITY.md')).toContain('未驗證')
    expect(read('docs/research/polish-best-practices.md')).toContain('https://')
  })
  it('簽章與公證用 secrets 佔位,未設定時跳過並註明', () => {
    for (const s of ['CSC_LINK', 'APPLE_ID', 'APPLE_TEAM_ID', 'APPLE_APP_SPECIFIC_PASSWORD']) {
      expect(wf).toContain(s)
    }
    expect(wf).toMatch(/跳過/)
  })

  it('tag 安裝檔只從 release 品質閘門產出，Intel Mac 檢查仍在閘門內', () => {
    expect(wf).not.toMatch(/^\s*tags:/m)
    expect(releaseWf).toContain("tags:\n      - 'v*'")
    expect(releaseWf).toContain('needs: [secrets-scan, quality-gate, unit-macos-intel]')
    expect(releaseWf).toContain('run: npm run test:e2e')
    expect(releaseWf).toContain('run: npm run audit')
  })
  it('Windows 安裝包在上傳前必須完成安裝版冒煙，檢查項目不含已移除的 packs', () => {
    expect(releaseWf).toMatch(/name: Package \(Windows\)[\s\S]*?name: Smoke installed Windows package before upload[\s\S]*?run: npm run smoke:installer[\s\S]*?actions\/upload-artifact/)
    const smoke = read('scripts/smoke-installer.mjs')
    expect(smoke).not.toContain("'resources/packs'")
    expect(smoke).toContain("log(existsSync(un), '安裝包包含解除安裝程式')")
  })
})
