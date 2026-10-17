# 實作計畫:校準精度強化(對齊現有架構)

> 依據 [CALIBRATION_ACCURACY_RESEARCH.md](CALIBRATION_ACCURACY_RESEARCH.md) 的 P0/P1/P2 結論,研究「在**現有**程式碼上怎麼落地」。原本這份是**計畫**;實作進度與**偏離計畫的地方**現在記在最後的〈§5 實作狀態〉裡 —— 那裡的每一條偏離都有理由,而計畫本文保持原樣作為當初的判準。

## 5. 實作狀態(2026-10-16 更新)

| 工作項 | 狀態 | 備註 |
|---|---|---|
| W1 虹膜左右標反 | **完成** | — |
| W2 GPU→CPU 退回 | **完成** | 新增事件 `camera_delegate_fallback` |
| W3 頭部姿態把關 | **完成** | 見下方三條偏離 |
| W4 一次性已知距離校正 | **完成** | 見下方兩條偏離 |
| W6 多段語速 pooled | **完成** | 只加顯示,未動按鈕 |
| W6b 讀數的可信度(語速散布 + 可讀帶) | **完成** | 計畫外的後續;不改公式,只補上「這個值有多可信」的顯示,見研究文件 §16 |
| W5 實體尺密度校正 | **未開始** | 刻意不先做純層,理由見下 |
| W7 濾波升級 | 未開始 | — |
| W8 貼鏡目標角 | 未開始 | 需先決策 |

### 實作後的偏離(每一條都是刻意)

1. **W4 沒有新增失敗點。** 計畫預期「校正儲存」會把 `event: 'calibration_failed'` 由 4 推到 5。實作改成不新增失敗點:捕捉校正參考是同步的記憶體動作,持久化沿用既有的 `step: 'save'` 路徑。所以 §0.1 那張表一個數字都沒動。
2. **W4 沒有新增按鈕。** 計畫的「校正鏡頭」按鈕改成以既有的「用手動距離繼續」為入口,條件(相機開著、距離已穩定、使用者宣告了一個他量過的距離)在按下**之前**就顯示在畫面上。少一顆按鈕就少一筆 effect-inventory 登記 + 一筆 audit-effects 探針,而那個檔當時正在被另一條工作線大改。
3. **W4 的稽核探針未實作。** 假相機沒有臉 → `lastPixelIpdRef` 永遠是 0 → 探針只會得到 unreachable。要真的量到得先有 `__auditForce` 注入合成 pixelIpd 的機制。
4. **W6 只加顯示。** 與計畫一致,但連帶決定是:樣本**只在這一輪校準內**累加,不從 profile 帶回來 —— 因為沒有「清除取樣」控制項的話,跨次帶回來的壞樣本會永久留在平均裡而無法移除。
5. **W3 不做 roll 把關。** 計畫寫 roll ±15°。但距離用的是 `hypot(dx, dy)`,對影像平面內的旋轉**天生不變** —— 拿 roll 擋人是擋了一個不影響結果的量。`facePose.test.ts` 把這條釘住(歪頭 30° 不改變判定)。
6. **W3 的把關走 `isFrontalMatrix` 而不是單一讀法。** 官方沒規定矩陣的 storage 順序,而實測(facePose.test.ts 的網格)發現兩種讀法在 yaw=±15°/pitch=±15° 的四個角落上結論**相反**。所以對外把關把兩種讀法都算一次、都合格才放行:讓「接受」在構造上與 layout 無關。代價是邊界帶收緊約 1–2°。
7. **W3 順手修掉一個真實的閉包脆弱點。** `startCamera` 是 `useCallback([], …)` 卻直接呼叫 `loop()`,也就是它永遠用第一個 render 的閉包;加了姿態分支之後 `exhaustive-deps` 開始如實回報(`missing dependency: 'loop'`)。修法是透過 `loopRef` 呼叫 —— 依賴列真的變空,而且跑的一定是最新那個閉包。

### 為什麼 W5 的純層刻意不先做

W5 的價值來自「使用者真的拿尺量一下」。只做 `displayScale.ts` + 密度參數而不做設定頁的標尺校正,會留下一條**沒有入口的程式碼路徑** —— 那正是這一輪在 W4/W6 特別用 `calibrationProvenance.test.ts` 去防的形狀(欄位寫了沒人讀 / 讀了沒人寫)。而標尺校正需要一顆新控制項 → 必須登記進 effect-inventory 並補 audit-effects 探針,而 [SettingsPage.tsx](../src/renderer/src/pages/SettingsPage.tsx) 與 [audit-effects.mjs](../scripts/audit-effects.mjs) 當時都在另一條工作線手上(1428+/1673− 與 347+/1839−)。所以它應該等那個改動落地後一次做完。

## 0. 前提:三條不可繞過的連動

改校準不是改一個檔。以下三條是這個 repo 特有的「改了 A 就會紅在 B」,先把接縫畫出來,後面的工作項才不會低估成本。

### 0.1 校準頁有一條**來源合約測試**,它數的是字面出現次數

[calibrationObservability.test.ts](../src/renderer/src/lib/__tests__/calibrationObservability.test.ts) 直接讀 `Calibration.tsx` 的原始碼並斷言:

| 字面 | 期望次數 |
|---|---:|
| `toast.error(` | **2**(只准 fail-fast 與「朗讀時間太短」) |
| `event: 'calibration_failed'` | **4** |
| `reportEvent('calibration_failed'` | **1** |
| `reportEvent('calibration_started'` | **2** |
| `reportEvent('calibration_succeeded'` | **1** |
| `quiet: true` | **1** |

並且逐項檢查 `step: 'camera' | 'reading' | 'transcribe' | 'save'` 都存在。**任何在 `Calibration.tsx` 新增/刪除失敗點或事件的改動,都必須同一個 commit 內更新這張表**,否則紅。這是刻意的(防「下一個人又繞回 bare toast」),所以計畫要把它列為必改項而非意外。

### 0.2 稽核是「宣告狀態 × 探針」的對帳,少一邊就紅

- 狀態表:[effect-inventory.mjs](../scripts/lib/effect-inventory.mjs) 宣告 `calibration/step0 | step1 | step1-rated | step2`(第 138–147 行),控制項登記表另有 `再測一次`(302)、`套用個人化設定`(308)。
- 到達方式:[audit-states.mjs](../scripts/audit-states.mjs) 用 `calibration.step` + `calibration.branchState`(`camera-error` / `model-progress` / `rate-implausible`)強制推進;[audit-effects.mjs](../scripts/audit-effects.mjs) 另有 seeds `calStep1` / `calStep1Rated` / `calStep2` 與 `rate-plausible`。
- 基線:[release-gate.mjs](../scripts/release-gate.mjs) 釘住 `audit:ui ≥4`、`audit:deep ≥43`、`audit:states ≥48`、`audit:edge ≥9`、`audit:journey ≥8`、**`audit:effects ≥149`**。新增一個宣告狀態而 probe 也量到 → 量測數上升,這條通常不會紅;但**刪掉/改壞到達路徑會直接低於基線**(第 88 行的註解就是在記這件事:145 → 148 → 149)。
- **新增控制項**必須同時進 `effect-inventory.mjs` 的登記表,否則「列舉到但沒登記」會紅。

### 0.3 設定沒有 schema 版本,靠 deepMerge 的向後相容

[settings.ts](../src/main/settings.ts) 的 `mergeLoadedSettings` = `deepMerge(structuredClone(DEFAULT_SETTINGS), parsed)`。沒有 `schemaVersion`、沒有 `migrate(from→to)` 分派點(`migrateLegacyKeys` 只處理 `secureKeys`,見 [secureKeys.ts:86](../src/main/secureKeys.ts))。

**推論**:對 `PersonalProfile` 新增**選填**欄位是安全的(舊 `settings.json` 缺該鍵 → `undefined`),但**程式碼必須 `??` 容忍 undefined**,不能假設它存在。[settingsSetApply.test.ts](../src/main/__tests__/settingsSetApply.test.ts) 證明 `{ personal: {...} }` 這種 patch 本來就不進原生視窗套用路徑(回 `false`),所以新增 personal 欄位不會動到那條閘。

## 1. 工作項

每項:目的 → 變更檔案 → 介面 → 測試/稽核連動 → 風險 → 驗收。

### W1 · 修掉虹膜 landmark 左右標反(零風險,先做)

- **目的**:[faceLandmarker.ts](../src/renderer/src/lib/faceLandmarker.ts) 把 `468` 註成「受測者左眼」、`473` 註成右眼;官方連接定義是 **468 = 模型右虹膜、473 = 左虹膜**。距離用 `hypot` 對稱,無功能影響,但註解會誤導。
- **變更檔案**:`faceLandmarker.ts`(改名 + 註解,含 index 出處連結)。
- **介面**:無。
- **測試連動**:無測試引用 `LEFT_IRIS_CENTER` / `RIGHT_IRIS_CENTER`,安全。
- **驗收**:`npm run typecheck`、`npm test`。

### W2 · GPU delegate 明確退回 CPU,並回報走了哪條路(P0)

- **目的**:目前只請求 `delegate: 'GPU'`(第 47 行),失敗後 `landmarkerPromise` 重設為 `null` 只是「可以重試」,**重試仍然要 GPU**。官方不保證 web task 自動退回。
- **變更檔案**:`faceLandmarker.ts`(主要)。
- **介面設計**(刻意做成可單測的形狀,對齊 repo 既有的 deps 注入慣例,如 `createTurnYieldGate` / `createSettingsThrottle`):
  ```
  type Delegate = 'GPU' | 'CPU'
  export function landmarkerOptions(delegate: Delegate, modelUrl: string): FaceLandmarkerOptions
  export function createLandmarkerLoader(deps: {
    fileset: () => Promise<FilesetResolver>
    create: (opts) => Promise<FaceLandmarker>
  }): { load(): Promise<{ landmarker: FaceLandmarker; delegate: Delegate }> }
  export function getActiveDelegate(): Delegate | null
  ```
  `landmarkerOptions` 是純函式(config 形狀可斷言);`createLandmarkerLoader` 的順序(GPU 失敗 → CPU → 都失敗才 throw)用假 `create` 單測。
- **測試連動**:新增 `faceLandmarker.test.ts`(純函式 + 注入的 fallback 順序、兩者皆失敗要 throw 不吞)。若新增事件名(例如 `camera_delegate_fallback`)必須進 [observability.ts](../src/shared/observability.ts) 的事件 union,並確認 `eventNames.test.ts` 的登記規則。
- **稽核/e2e**:[app-origin.spec.ts](../e2e/app-origin.spec.ts) 已聲明「不要求 FaceLandmarker 真的建起來(GPU 在部分環境會退回 CPU)」→ 不需改,但可順手讓註解指向新行為。
- **風險**:低。**驗收**:單元測試綠;`npm run typecheck:web`。

### W3 · 頭部姿態把關(P1)

- **目的**:目前完全不判姿態;yaw 20° 忽略 → 高估 6.4%,30° → 15.5%。
- **變更檔案**:
  - 新增純模組 `src/renderer/src/lib/facePose.ts`:`eulerFromMatrix(data: number[]) → {yawDeg,pitchDeg,rollDeg}`、`isFrontalPose(pose, gate) → boolean`(gate 預設 yaw/roll ±15°、pitch ±10–15°)。
  - `faceLandmarker.ts`:`outputFacialTransformationMatrixes: true`;偵測結果帶出矩陣(或新增 `detectFace()` 回 `{ iris, pose }`,`detectIris` 保留為薄殼以降低擴散)。
  - `Calibration.tsx` 的 `loop()`:姿態不合格 → **不餵 EMA、視同沒有量測**(與 `!det` 同一條路),並顯示「請正面對鏡頭」提示。
- **測試連動**:
  - 新增 `facePose.test.ts`:單位矩陣 → 全 0°;已知旋轉矩陣 → 期望角度(±容差);門檻兩側。
  - 稽核:`calibration.branchState` 新增一個參數(如 `pose-offangle`)強制顯示該提示 —— headless 假相機永遠正面,這是唯一能到達的方式;`calibration.step` 不動。同步進 [effect-inventory.mjs](../scripts/lib/effect-inventory.mjs) 的 branchState 對應與 [audit-states.mjs](../scripts/audit-states.mjs) 的步驟(若要新的宣告狀態)。
  - `calibrationObservability.test.ts`:**若姿態拒框只顯示提示而不記事件,計數不變** —— 建議先不記事件,避免動那張表。
- **風險**:中。姿態估計的正負號/座標系容易搞反 → 用合成矩陣把方向釘死;真機需目視確認。
- **驗收**:`facePose.test.ts` 綠;手動/真機把頭轉向確認不再累積錯誤距離。

### W4 · 一次性已知距離校正(P0,最大一項)

- **目的**:消除兩個系統性誤差(硬編 65° HFOV 與族群均值瞳距)。原理:`f_x·IPD` 在**同一台相機、同一個人**上是常數 → 在已知距離 `Z0` 量到 `p0` 後,`Z = Z0 · p0 / p`。
- **變更檔案**:
  - `src/shared/types.ts` 的 `PersonalProfile` 新增兩個**選填**欄位:
    ```
    /** 一次性校正的參考:已知距離(cm)與當時量到的瞳孔像素距離(px)。
     *  有值時 estimateDistanceCm 走 Z = refDistanceCm·refPixelIpd/pixelIpd,
     *  不再依賴 hfovDeg 與 ipdMm。 */
    scaleRefDistanceCm?: number
    scaleRefPixelIpd?: number
    ```
  - `calibration.ts`:`DistanceEstimateInput` 新增選填 `scaleRef?: { distanceCm: number; pixelIpd: number }`;`estimateDistanceCm` 在 `scaleRef` 存在時走新分支(維持既有簽名向後相容)。
  - `Calibration.tsx` step 0:新增「以已知距離校正鏡頭」流程(用**已輸入的**手動距離當已知距離;相機開著且 `stable` 時可按)。需要保存最近一次的 `pixelIpd`(新增一個 ref,由 `loop()` 寫入)。
  - `finish()`:把 `scaleRefDistanceCm` / `scaleRefPixelIpd` 寫進 profile;有校正時 `hfovDeg` 記 0(與手動距離同一語意:不依賴 FOV 假設)。
  - `SettingsPage.tsx` 的「個人化校準」區:顯示**這份 profile 用了哪種方法**(相機校正 / 硬編 65° / 手動距離),而不是只印 `hfovDeg`。
- **測試連動**:
  - `calibration.test.ts`:新增「有 scaleRef 時兩個不同 `pixelIpd` 的比值等於距離反比」、「scaleRef 與 hfovDeg 同時存在時以 scaleRef 為準」、「scaleRef 數值不合法(0/NaN/負)時安全退回原公式」。
  - `calibrationObservability.test.ts`:**新增一個失敗點(校正儲存)就會把 `event: 'calibration_failed'` 由 4 → 5**;必須同 commit 更新,並把 `step: 'calibrate'` 加進迴圈清單。
  - 稽核:新按鈕要進 [effect-inventory.mjs](../scripts/lib/effect-inventory.mjs) 登記表;`audit-effects.mjs` 的 `stepCalibration` 要加探針(按下 → `personal.profile.scaleRefPixelIpd` 真的有值)。
  - e2e:[blindspot.spec.ts](../e2e/blindspot.spec.ts) 已在斷言 `viewingDistanceCm`;新增校正後可加一條斷言 `scaleRefPixelIpd` 有值。fake camera 無臉 → 走不到相機校正,所以 e2e 只能驗「按鈕存在且不壞」,真正的資料驗證留在 `audit-effects`(它用**假相機**,同樣無臉 —— 因此這條要靠 `__auditForce` 注入一個合成 `pixelIpd`,與 `branchState` 同一模式)。
- **風險**:高(觸及型別、公式、UI、來源合約、稽核、e2e)。建議獨立一個 PR。
- **驗收**:`npm run typecheck`、`npm test`、`npm run lint`、`npm run audit:effects`(探針真的量到)、`npm run test:e2e`(先 `npm run build`)。

### W5 · px→cm 用真實密度,取代 96dpi 假設(P1)

- **目的**:`MM_PER_PX_96DPI` / `FONT_SIZE_PER_CM` 把 CSS px 當 1/96 吋;高 DPI 面板實際 CSS px/cm 可差到 +46%。而**真實面板 PPI 從 Electron/web API 取不到**(`scaleFactor` 只是邏輯 DPI)。
- **做法**:不猜 PPI,改用**實體尺校正** —— 畫面上出一把 10cm 標尺,使用者拿真尺對齊 → 得到實測 `cssPxPerCm`。這正是最佳實踐說的「用實體量測驗證渲染字元」。
- **變更檔案**:
  - 新增純模組 `src/renderer/src/lib/displayScale.ts`:`cssPxPerCmFromRuler(measuredCm, cssPx)`、`visualAngleDegAt(distanceCm, fontSizePx, cssPxPerCm)`(缺 `cssPxPerCm` 時回退現行 96dpi 版本)。
  - `types.ts`:`PersonalProfile` 新增選填 `cssPxPerCm?: number`。
  - `calibration.ts`:`visualAngleDeg` / `gazeOffsetDeg` 增加選填密度參數,**預設路徑與現值完全相同**(否則 `calibration.test.ts` 的「60cm → 35px」「65px@50cm ≈ 1.97°」會漂移)。
  - `SettingsPage.tsx`:放標尺校正(放在「個人化校準」區,可重設)。
- **測試連動**:`displayScale.test.ts`(純函式);`calibration.test.ts` 需證明「未提供密度時輸出與舊值位元相同」。
- **風險**:中(新 UI + 影響字級/視線角兩處顯示)。**不需新 IPC** —— `window.devicePixelRatio` 在 renderer 直接可得([DebugHud.tsx:100](../src/renderer/src/overlay/DebugHud.tsx)、[DebugPanel.tsx:347](../src/renderer/src/components/DebugPanel.tsx)),所以不動 preload/typecheck 三份的 IPC 面。
- **驗收**:單元測試綠;真機把標尺對齊後,「視角」讀數在預期範圍。

### W6 · 語速改多次取樣、回報 pooled rate(P1,小)

- **目的**:單段 ~50 秒不代表個人速率;建議 3–5 段各 60–120 秒,用 pooled 值。
- **變更檔案**:
  - `calibration.ts`:新增純函式 `pooledCharsPerMin(samples: {chars:number;secs:number}[])`。
  - `types.ts`:`PersonalProfile` 新增選填 `rateSamples?: Array<{ chars: number; secs: number }>`(現有 `sampleSeconds`/`sampleChars` 改成「總和」)。
  - `Calibration.tsx` step 1:允許連續多段(現有「再測一次」已經是自然入口),列出各段與 pooled 值。
- **測試連動**:`pooledCharsPerMin` 單元測試(空陣列 → 0、單段等於原值、多段以總時間加權);`cpmSource` 邏輯不變(仍看 `sampleSeconds > 0`)。
- **稽核**:若只加「顯示」不動按鈕,登記表不需改(「再測一次」已登記);**不要**為每一段多送一個事件,否則動到 0.1 那張表。
- **風險**:低。**驗收**:`npm test`。

### W7 · 濾波升級(One-Euro / gate-then-smooth)(P2)

- **目的**:距離是慢純量(建議 1–2Hz),現行 `Ema(0.12)` 大致已在該區間;升級主要在移動情境與「先過濾後平滑」的明確化。
- **變更檔案**:新增 `src/renderer/src/lib/oneEuro.ts`(或把 `Ema` 收進 `lib/filters.ts`);`Calibration.tsx` 只用於**距離訊號**。
- **測試連動**:`oneEuro.test.ts`(靜止 → 抖動下降;步階 → 收斂;超過 gap → 重置)。
- **風險**:低。**驗收**:單元測試 + 真機目視「數字不再跳」。

### W8 · 貼鏡目標角壓到 ≤3°(**需要決策,不預設實作**)

- 現況 `LENS_BAND_TOP_PX = 65`([overlayShapes.ts:269](../src/shared/overlayShapes.ts)) → 50cm 下約 1.97°,落在 3° 內,**其實已達標**;但 [DESIGN_RESEARCH.md](DESIGN_RESEARCH.md) 自己算的「文字帶距鏡頭 4cm、臉距 50cm ≈ 4.6°」在最壞擺位會進臨界區。
- 若要動 `LENS_BAND_TOP_PX`,**必須一起改三處**(repo 已用測試把「兩處要一起改」釘住):[gaze.test.ts:95](../src/main/__tests__/gaze.test.ts)(`100 + LENS_BAND_TOP_PX`)、[calibration.test.ts](../src/renderer/src/lib/__tests__/calibration.test.ts) 的 `gazeOffsetDeg(65,50)≈1.97` 與 `gazeOffsetDeg(42,50)≈1.27`,以及稽核的貼鏡狀態尺寸。
- **決策點**:是否接受「文字帶上移、可讀行數變少」換取更自然的眼神。建議**先不預設**,由使用者決定。

## 2. 建議的 PR 切片

| PR | 內容 | 觸及的閘門 | 風險 |
|---|---|---|---|
| PR-1 | W1 + W2(GPU→CPU 退回、回報 delegate) | 單元、typecheck:web | 低 |
| PR-2 | W4(一次性距離校正) | 型別、公式、`calibrationObservability` 計數、effect-inventory、audit-effects、e2e、release-gate 基線 | **高** |
| PR-3 | W3(姿態把關) | 新純模組、faceLandmarker 選項、branchState、audit-states | 中 |
| PR-4 | W6(pooled 語速) | 純函式 + step 1 UI | 低 |
| PR-5 | W5(實體尺密度校正) | 新純模組 + SettingsPage + 兩處顯示 | 中 |
| PR-6 | W7(濾波) | 新純模組 | 低 |
| — | W8 | 需先決策 | — |

切片原則與 repo 一致:**每一片都要能單獨綠燈**。W4 與 W3 都動 `Calibration.tsx`,若同時開會撞在一起 → 序列化(不同時)。

## 3. 明確不做

- **不引入新的電子/原生依賴**(不為了取 PPI 加 native addon):面板 PPI 用實體尺校正取代,成本低且更誠實。
- ~~**不改 `speedFromRate` 的行高係數**~~:**已於 2026-10-16 單獨一片做完**(見研究文件 §14)。當時的判斷只對了一半:確實要動 `scripts-empty-draft` 與 `promptPace` 的斷言,但幅度被低估了 —— 不只是少了行高係數(1.7×),而是少了**每行字數**,真實版面上差 **13 倍**(實測:預設 60 px/s = 1553 字/分,舊公式說 120)。修法不是補係數,而是把座標換成使用者的語速(字/分),px/s 改為推導值(`shared/scrollPace.ts`)。這一片證明了「另開評估」是對的:它一行動就同時要動型別、兩頁 UI、工具列、三個測試檔與兩支 e2e。
- **不動 `TARGET_VISUAL_ANGLE_DEG = 0.9`**:對 CJK 而言 0.9° 字面是合理值(見研究 §7),沒有改的證據基礎。

## 4. 完整驗收指令(每一片都跑)

```bash
npm run typecheck        # node + web + e2e 三份
npm test                 # vitest 單元
npm run lint             # ESLint(0 error)
npm run lint:baseline    # warning 不超 baseline
npm run build            # e2e 前置
npm run test:e2e         # 封鎖套件(先 build)
npm run audit:effects    # 需要假相機/假麥克風;W2/W3/W4 的探針靠它
npm run audit:states     # 宣告狀態與基線對帳(W3/W4 若新增宣告狀態)
npm run release          # 最後:發布閘門全跑
```

> 這份計畫的所有「會紅在哪」都是從**現有測試/腳本的字面**讀出來的,不是推測:計數來自 `calibrationObservability.test.ts`,基線來自 `release-gate.mjs`,宣告狀態來自 `effect-inventory.mjs`。實作時若發現某條連動不在這裡,那是計畫的缺口,不是連動不存在。
