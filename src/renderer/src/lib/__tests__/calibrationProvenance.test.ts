import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * calibrationProvenance.test.ts — 校準結果的**出處**必須是可追的（來源合約）。
 *
 * ## 為什麼需要這條
 *
 * 這一輪加了兩個「記下來給往後用」的欄位（W4 的一次性鏡頭校正、W6 的多段
 * 語速樣本）。它們共同的失敗形狀不是算錯，而是**半邊接起來**：
 *
 *   - 寫進 profile 卻沒有讀（設定頁說不出「這個距離是怎麼來的」），或
 *   - 讀了卻沒有人寫（永遠是 undefined，悄悄走回 65° 假設）。
 *
 * 兩種都不會讓任何行為測試變紅：公式本身的測試（calibration.test.ts）驗的是
 * 純函式，而型別上的選填欄位讓「從來沒被寫過」也是合法的。所以這裡守的是
 * **接線**：寫的人、讀的人、以及兩端用的是同一個名字。
 *
 * 與 calibrationObservability.test.ts 同一族：規則管的是字面，不是渲染結果。
 */
const HERE = dirname(fileURLToPath(import.meta.url))
/** 這裡是 src/renderer/src/lib/__tests__ → 兩層上來是 src/renderer/src */
const RENDERER_SRC = join(HERE, '..', '..')
const pages = join(RENDERER_SRC, 'pages')
const calibrationPage = readFileSync(join(pages, 'Calibration.tsx'), 'utf-8')
const settingsPage = readFileSync(join(pages, 'SettingsPage.tsx'), 'utf-8')
const landmarker = readFileSync(join(RENDERER_SRC, 'lib', 'faceLandmarker.ts'), 'utf-8')
const landmarkerConfig = readFileSync(join(RENDERER_SRC, 'lib', 'faceLandmarkerConfig.ts'), 'utf-8')

describe('W4 一次性鏡頭校正的接線', () => {
  it('距離估算真的把校正餵進 estimateDistanceCm（不然是死參數）', () => {
    expect(calibrationPage, 'estimateDistanceCm 沒有收到 scaleRef → 校正永遠不生效').toContain(
      'scaleRef: scaleRefRef.current ?? undefined'
    )
  })

  it('校正參考只在使用者宣告的已知距離 ＋ 相機正在量時才捕捉', () => {
    // 相機自己算出來的距離不能當校正參考（那是同一條公式的輸出），
    // 所以捕捉的入口只能掛在「用手動距離繼續」那顆按鈕上。
    expect(calibrationPage).toContain('captureScaleRef(d)')
    expect(calibrationPage, '捕捉必須有守門條件:相機開著 + 距離已穩定').toContain(
      'if (!cameraOn || !stable || lastPixelIpdRef.current <= 0) return'
    )
    // 而那個入口是唯一的路：相機那顆「距離 N cm，確認」不得捕捉。
    const cameraConfirm = calibrationPage.slice(
      calibrationPage.indexOf('const confirmCameraDistance'),
      calibrationPage.indexOf('const commitManualDistance')
    )
    expect(cameraConfirm, '相機估計值不能當已知距離（自我循環校正）').not.toContain('captureScaleRef')
  })

  it('校正過的參考對會寫進 profile（兩個欄位成對出現）', () => {
    expect(calibrationPage).toContain('scaleRefDistanceCm: scaleRefRef.current.distanceCm')
    expect(calibrationPage).toContain('scaleRefPixelIpd: scaleRefRef.current.pixelIpd')
  })

  it('有校正時不再宣稱用了 FOV 假設（hfovDeg 誠實化）', () => {
    expect(calibrationPage).toContain(
      'hfovDeg: manualDistance == null && scaleRefRef.current == null ? DEFAULT_HFOV_DEG : 0'
    )
  })

  it('設定頁讀得出來（寫了沒讀 = 使用者無法複驗那個距離）', () => {
    for (const field of ['scaleRefDistanceCm', 'scaleRefPixelIpd']) {
      expect(settingsPage, `設定頁沒有讀 ${field}`).toContain(field)
    }
  })
})

describe('W6 多段語速取樣的接線', () => {
  it('顯示與存檔用的是時間加權的 pooled 值，不是最後一段', () => {
    expect(calibrationPage, '顯示的語速沒有經過 pooling').toContain(
      'charsPerMin: pooledCharsPerMin(samples)'
    )
    expect(calibrationPage, '再測一次應該是累加樣本，不是覆蓋').toContain(
      'const samples = [...rateSamplesRef.current, { chars, secs: Math.max(1, Math.round(spokenSecs)) }]'
    )
  })

  it('樣本會跟著 profile 存下來（否則下次「再測一次」又只剩一段）', () => {
    expect(calibrationPage).toContain('rateSamples: rateSamples.length > 0 ? rateSamples : undefined')
    expect(settingsPage, '設定頁沒有讀 rateSamples → 使用者看不出語速是幾段平均').toContain(
      'rateSamples'
    )
  })

  it('W6 只加顯示，不動按鈕（登記表與稽核才不會靜默縮水）', () => {
    // 稽核的對帳會把「出現在畫面上但沒登記」的控制項報成 no-effect-probe，
    // 所以這一項刻意走顯示路線：「再測一次」已經是按鈕入口，各段單純列出來。
    const chips = calibrationPage.slice(
      calibrationPage.indexOf('{rateSamples.length > 0 && ('),
      calibrationPage.indexOf('<div className="flex gap-2">')
    )
    expect(chips.length, '找不到各段樣本那一塊').toBeGreaterThan(0)
    expect(chips, '各段樣本這一塊不得引入新的可點控制項').not.toContain('<button')
  })

  it('樣本只在這一輪累加（不從 profile 帶回來 → 不會留下清不掉的壞樣本）', () => {
    expect(calibrationPage, '跨次播種會讓壞樣本永久留在平均裡，而未提供清除途徑').not.toContain(
      'profile?.rateSamples'
    )
    expect(calibrationPage, '累加的來源必須是本次記憶體裡的樣本').toContain(
      'const samples = [...rateSamplesRef.current,'
    )
  })

  it('pooled 值經過單獨的純函式，而不是在頁面裡自己手算', () => {
    const calib = readFileSync(join(RENDERER_SRC, 'lib', 'calibration.ts'), 'utf-8')
    expect(calib).toContain('export function pooledCharsPerMin(')
    expect(calibrationPage, '頁面沒有從 lib/calibration 匯入 pooledCharsPerMin').toContain(
      'pooledCharsPerMin,'
    )
  })
})

describe('W3 頭部姿態把關的接線', () => {
  it('姿態矩陣真的有開（關掉它不會報錯,只會讓把關靜默地不發生）', () => {
    expect(landmarkerConfig).toContain('outputFacialTransformationMatrixes: true')
  })

  it('偵測結果真的帶著把關結論出來（算在 landmarker、讀在頁面）', () => {
    expect(landmarker, '沒有把姿態矩陣讀出來 → frontal 永遠是 null').toContain(
      'isFrontalMatrix(poseMatrix?.data)'
    )
    expect(landmarker, '沒有向官方結果取矩陣').toContain('facialTransformationMatrixes')
    // 反向斷言:三態的分支必須**分開**對待。把 null 當成 true 是最容易犯的錯,
    // 而那正好是把守門機制變成安靜的裝飾品。
    expect(calibrationPage, '頁面沒有處理「姿態不合格」').toContain('if (det.frontal === false)')
    expect(calibrationPage, '頁面沒有處理「拿不到姿態」').toContain('if (det.frontal === null)')
  })

  it('拒框的畫格不得留下任何可以變成校正參考的痕跡', () => {
    const branch = calibrationPage.slice(
      calibrationPage.indexOf('if (det.frontal === false)'),
      calibrationPage.indexOf('if (det.frontal === null)')
    )
    expect(branch, '轉頭時量到的那個偏短的値會被 W4 當成參考記下來').toContain(
      'lastPixelIpdRef.current = 0'
    )
    expect(branch, '轉頭的畫格不得參與「距離穩定」的判定').toContain('historyRef.current = []')
  })

  it('拿不到姿態時留一筆痕（不然「這台機器沒把關」在報告裡不存在）', () => {
    expect(calibrationPage).toContain("reportEvent('camera_pose_unavailable'")
    // 「每幀一次」會把日誌洗掉 → 必須是一次的門閂。
    expect(calibrationPage).toContain('if (poseUnavailableNotifiedRef.current) return')
    expect(calibrationPage, '開相機時必須把門閂歸零（新的一次嘗試要能重新留痕）').toContain(
      'poseUnavailableNotifiedRef.current = false'
    )
  })
})

describe('新欄位是選填的（舊設定檔仍然讀得起來）', () => {
  it('PersonalProfile 宣告的三個欄位都是 optional', () => {
    // RENDERER_SRC = src/renderer/src → 兩層上來是 src，shared 就在那裡。
    const types = readFileSync(join(RENDERER_SRC, '..', '..', 'shared', 'types.ts'), 'utf-8')
    for (const field of ['scaleRefDistanceCm?: number', 'scaleRefPixelIpd?: number', 'rateSamples?:']) {
      expect(types, `PersonalProfile 少了選填欄位 ${field}`).toContain(field)
    }
  })
})
