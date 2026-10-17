# 校準功能審查(2026-10-17)

範圍:`Calibration.tsx`、`facePose.ts`、`faceLandmarker*.ts`、`calibration.ts`、`shared/scrollPace.ts`、`promptPace.ts`、`docs/plan-calibration-accuracy.md`,以及設定被消費的位置(OverlayApp、Scripts)。
**方法:純讀程式碼 + 單元測試。沒有攝影機/麥克風實機,所有「實測」字樣皆標「未實測」。**

## 結論總表

| 問題 | 結論 | 證據 |
|---|---|---|
| 眼距是否由攝影機臉部關鍵點算出? | **是,真實量測**。MediaPipe 478 點模型的虹膜中心(468/473)→ 像素瞳距 `hypot(dx·W, dy·H)` | `faceLandmarker.ts:121-141`、`faceLandmarkerConfig.ts:28-29` |
| 像素→距離換算是否合理? | 是。針孔模型 `d = f_px·IPD_mm / pixelIPD`,`f_px = (W/2)/tan(HFOV/2)`,HFOV 預設 65°;使用者可用「已知距離」一次性校正吸收 FOV 與瞳距假設 | `calibration.ts` `estimateDistanceCm`(約 50-73 行) |
| 有無範圍檢查? | 有。「穩定」要求連續 ≥20 格、極差 <3 cm、且 20 < 距離 < 130 cm;手動距離夾在 25–150 cm;瞳距輸入夾在 50–80 mm;頭部 yaw/pitch 超過 15° 的畫格直接拒收 | `Calibration.tsx:481-514`、`calibration.ts` `clampViewingDistanceCm/clampIpdMm`、`facePose.ts:70,137` |
| 語速是否由朗讀計時算出字/分? | **是**,`字數 / 秒數 × 60`(多段以時間加權 pooled);字數來自真實轉錄,<20 字拒收,<5 秒拒收 | `Calibration.tsx` stopReading、`calibration.ts` `pooledCharsPerMin` |
| 結果是否寫入 settings 並被使用? | 是。`finish()` 寫 `personal.profile` 與 `overlay.fontSize/paceCpm`;浮層用 `o.fontSize` 繪字、用 `paceCpm`+版面推 px/s、講稿頁用 `paceCpm`/`charsPerMin` 估時 | `Calibration.tsx:895-900`、`OverlayApp.tsx:225,230,738`、`Scripts.tsx:898-904` |
| 有無假資料/寫死數值? | 有幾處**已標示的假設**:瞳距預設 63 mm、HFOV 65°、字級係數 0.58 px/cm、跳過語速時 240 字/分(畫面有 `cpmSource` 標示 measured/previous/assumed)。無隨機/假造量測值。`?? 60` 的距離備援在正常流程到不了(進入步驟 2 前必須有確認距離) | `calibration.ts` 常數、`Calibration.tsx:805,823-828` |

## 發現的缺陷與處置

### D1(已修)逐句/逐詞模式把「字/分」當「詞/分」用 → 校準後推進快約 1.8 倍
- 位置:`calibration.ts` `effectiveEngineRate`;呼叫端 `OverlayApp.tsx:207-213`、`DebugPanel.tsx:318`。
- 舊行為:`rate × 個人字/分 ÷ 120`。引擎 1× 是 120 **詞**/分(Intl.Segmenter 切詞,實測樣本 1.71 字/詞),所以個人 240 字/分 → 倍率 2×,實際 ≈ 432 字/分。連 `promptPace.ts` 的註解都承認「已記錄待實測確認」。舊測試把 `(1, 240) → 2` 釘成預期(測試釘住了 bug)。
- 修法:個人字/分先 ÷ `CHARS_PER_ENGINE_WORD`(1.8)換成詞/分;並先夾在 60–480(離群值不再把引擎拉到 0.3× 下限)。
- 限制:1.8 是用一份短樣本稿估的平均;不同稿件(英文夾雜、專有名詞多)會偏離,**未實測不同稿件**。

### D2(已修)語速分母含開頭/結尾靜音 → 低估語速
- 位置:`Calibration.tsx` stopReading(舊:`secs = 牆鐘`)。
- 修法:新增 `trimmedReadingSecs`(`calibration.ts`),只剪錄音兩端的靜音(RMS 門檻 0.01、每端留 0.3 秒),段內停頓保留;全程靜音或底噪一直過門檻時退回牆鐘(最壞=舊行為)。
- **未用真實麥克風實測**:門檻 0.01 沿用跟讀 VAD 的設定,實際麥克風增益/底噪不同時可能退回牆鐘(安全但無改善)。

## 已知但未處理(誠實列出)

1. **字級換算假設 96 dpi/系統縮放**:`visualAngleDeg`、`FONT_SIZE_PER_CM` 都假設 1 CSS px ≈ 0.2646 mm;不同螢幕 dpi 下實際視角會偏離。計畫文件 W5(實體尺校正)明確標「未開始」。**未實測**。
2. **距離精度**:無已知距離校正時,誤差主要來自 65° HFOV 與 63 mm 瞳距假設(文件估計數個到十幾 %)。有校正時才吸收。**未實測任何真實攝影機**。
3. **頭部姿態矩陣 storage 順序**無法在無真臉環境驗證(facePose.ts 以兩種讀法都算來規避)。**未實測**。
4. **語速合理性只提示、不阻擋**:`isPlausibleRate` 僅在結果卡顯示「建議再測一次」,套用鈕不會被擋;但現在 `paceCpm` 會吸附/夾限到 60–480,`effectiveEngineRate` 也會夾限,離群值不會直接造成極端速度。`profile.charsPerMin` 仍保存原始量測值。
5. **uncalibrated 逐句基準**:未校準時 120 詞/分 ≈ 216 字/分,而 `promptPace` 的 `PHRASE_BASELINE_CHARS_PER_MIN` 仍寫 240(差約 10%,僅影響估時顯示)。
6. Whisper 對朗讀的字數是**辨識字數**,辨識錯誤/幻聽會影響字/分;以「<20 字拒收」與多段 pooled 緩解,無法消除。