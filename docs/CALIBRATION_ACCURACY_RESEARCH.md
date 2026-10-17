# 個人化校準與監測:精度研究(vs 最佳實踐)

> 兩輪子代理研究(2026-10-15)。主題:距離估算與相機內參、MediaPipe 生產實務、度量參考(虹膜／瞳距／臉寬)、時序濾波、CJK 排版、Electron DPI、語速量測、凝視角與貼鏡擺位。
> 本文件只留**可執行結論**,並逐條標明**已查證／未查證**。與 [DESIGN_RESEARCH.md](DESIGN_RESEARCH.md) 的分工:那份定產品方向,這份定量測的可信度與誤差。

## 0. 一句話

監測是真的(真相機 + 本地 MediaPipe 模型 + 真 Whisper),客製化也真的由校準推導 —— **但決定「換一台筆電就不準」的系統性誤差,目前沒有任何一層在擋**:硬編的 65° HFOV、沒有頭部姿態把關、以及 px→cm 的 96dpi 假設。隨機誤差可靠平均與濾波壓下去,系統性誤差不會。

## 1. 現況快照(實作常數,單一出處)

| 項目 | 現值 | 出處 |
|---|---|---|
| 相機水平視場角假設 | `DEFAULT_HFOV_DEG = 65` | [calibration.ts](../src/renderer/src/lib/calibration.ts) |
| 距離公式 | `Z = f_px·IPD_mm / pixelIPD`,`f_px = (W/2)/tan(HFOV/2)` | `estimateDistanceCm` |
| 瞳距輸入 | 預設 63mm,夾限 50–80mm(族群數據與替代尺度見 §15) | `clampIpdMm` |
| 手動視距 | 夾限 25–150cm,未填回 `null` | `clampViewingDistanceCm` |
| 目標視角 | `TARGET_VISUAL_ANGLE_DEG = 0.9` | `calibration.ts` |
| 字級係數 | `FONT_SIZE_PER_CM = 0.58`,夾限 16–72px | `fontSizeFromDistance` |
| px→cm 假設 | `MM_PER_PX_96DPI = 25.4/96`(37.8 CSS px/cm) | `pxToCm96dpi` |
| 滾動速度 | `px/s = 字/分 ÷ 60 ÷ 每行字數 × 行高`(2026-10-16 修正) | [scrollPace.ts](../src/shared/scrollPace.ts) |
| 語速基準 | 240 字/分(未校準),引擎 120 WPM | `promptPace.ts`／`constants.ts` |
| 語速計時 | 含停頓(chars ÷ 總錄音秒數) | `Calibration.tsx` |
| 平滑 | `Ema(0.12)` + 25 樣本穩定窗(<3cm) | `Calibration.tsx` |
| 相機請求 | `640×480`, `facingMode:'user'` | `Calibration.tsx` |
| 模型 | `numFaces:1`, `VIDEO`, `delegate:'GPU'`,未開姿態矩陣 | [faceLandmarker.ts](../src/renderer/src/lib/faceLandmarker.ts) |
| 貼鏡幾何 | `LENS_SIZE 640×170`, `LENS_BAND_TOP_PX 65` | [overlayShapes.ts](../src/shared/overlayShapes.ts)、[gaze.ts](../src/main/gaze.ts) |
| 顯示 DPI | `display.scaleFactor` 已可取得,但只用於除錯面板 | [ipc.ts](../src/main/ipc.ts)、[api.ts](../src/shared/api.ts) |

## 2. 誤差預算:距離估算

`Z = f_x·B / p`,相對誤差在獨立隨機項下約以平方和合成:

```
σZ/Z ≈ √[ (σ_f/f_x)² + (σ_B/B)² + (σ_p/p)² ]
```

- **σ_f(systematic,最大)**:HFOV 假設錯 → 直接偏。1280px 寬下,70° 當 60° 用,`f_x` 差約 17.5%,距離就偏低約 17.5%。([OpenCV 校正](https://docs.opencv.org/4.13.0/d9/d0c/group__calib3d.html)、[Logitech webcam FOV](https://www.logitech.com/en-us/business/resource-center/article/webcams-versus-laptop-cameras.html))
- **σ_B(systematic,可移除)**:用族群均值 63mm,成人 IPD 實測 62.1 ± 3.7mm(947 人),個體差約 6% SD。自己量過就接近移除。([IPD 研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC3520592/))
- **σ_p(random,可平均掉)**:像素量測雜訊。跨度越小越敏感(見 §4)。
- **姿態(systematic)**:`p ≈ f·B·cosθ/Z`;忽略 yaw 的誤差 ≈ `1/cosθ`。

| yaw | 忽略後的高估 |
|---:|---:|
| 10° | 1.5% |
| 15° | 3.5% |
| 20° | 6.4% |
| 30° | 15.5% |

**結論**:先修系統性項(§3、§5),再談濾波(§6)。只調濾波或改 EMA 參數,對這三項一點幫助都沒有。

## 3. 相機內參與 HFOV:取不到就必須校正

**已查證(標準 web API 取不到內參)**:
- `MediaStreamTrack.getSettings()` 有 `width`/`height`/`aspectRatio`/`frameRate`,以及（若支援）`zoom`/`focusDistance`;`getCapabilities()` 有各路範圍。
- **兩者都沒有 `focalLength`、HFOV、感測器尺寸或校正矩陣**,`ImageCapture` 也沒有。W3C Media Capture 與 Image Capture 規格未定義焦距欄位。([MDN getSettings](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getSettings)、[MDN getCapabilities](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getCapabilities)、[W3C Image Capture](https://www.w3.org/TR/image-capture/))
- Windows 原生層有 `MFStreamExtension_PinholeCameraIntrinsics`(UVC 擴充),但**沒有標準 Chromium JS 路徑把它帶到 renderer**。([Microsoft UVC 擴充](https://learn.microsoft.com/en-us/windows-hardware/drivers/stream/uvc-extensions-1-5))

**已查證(FOV 會被悄悄改動)**:
- `resizeMode: 'crop-and-scale'` 允許瀏覽器裁切/縮放 → 改變有效 FOV。([MDN getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)、[W3C #584](https://github.com/w3c/mediacapture-main/issues/584))
- Windows Studio Effects 的 Automatic Framing 會在**相機層**裁切/縮放,而 web track settings 可能沒有任何 `zoom` 值反映它。([Microsoft: Windows Studio Effects](https://support.microsoft.com/en-us/windows/ai/ai-features/windows-studio-effects))

**可執行結論**:
1. 既然取不到,就把 `f_x` 當**要校正的量**,而不是能從解析度推出來的量。
2. 三條校正路,優先序:
   - **一次性已知距離校正(最實用)**:在已知距離 `Z0` 記下正面的 `p0`,之後 `Z ≈ Z0·p0/p`。它同時把 `f_x·B` 這個乘積吸收掉,**不必知道 HFOV、也不必知道 IPD** —— 一次校正同時修 §2 的 σ_f 與 σ_B。
   - **已知尺寸物**:ISO ID-1 卡片 85.60 × 53.98mm 或 A4 210 × 297mm,正對鏡頭置於與臉同深度,`f_x ≈ Z·p/L`。([ISO/IEC 7810](https://www.iso.org/standard/31432.html))
   - checkerboard 多視角估 intrinsics + 畸變(最準,成本最高)。([OpenCV 校正](https://docs.opencv.org/4.13.0/dc/dbb/tutorial_py_calibration.html))
3. 請求固定尺寸並讀回結果;監看 settings 變化與 `video` 的 `resize` 事件。**尺寸沒變不代表 FOV 沒變** —— 必要時用畫面中固定特徵的像素尺度變化來偵測隱形裁切。

## 4. 度量參考:虹膜 vs 瞳距 vs 臉寬

MediaPipe Iris 官方用**可見虹膜水平直徑 11.7 ± 0.5mm** 當尺度參考,回報**平均相對誤差 4.3%(SD 2.4%)**;戴眼鏡 4.8%(SD 3.1%);舊文件寫「<10%」。這是**他們評估條件下的端到端結果**,不是每台 webcam 的保證。([Google Research MediaPipe Iris](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/))

像素雜訊的比較(`f_x = 800px`,兩端各 1px SD → 跨度雜訊 ≈ √2 px):

| 參考 | 物理尺寸 | 60cm 跨度 | 60cm 像素誤差 | 1m 跨度 | 1m 像素誤差 | 用族群均值的偏差 |
|---|---:|---:|---:|---:|---:|---:|
| 虹膜直徑 | 11.7mm | ~15.6px | 9.1% | ~9px | 15% | ±4.3% |
| 成人瞳距 | 62–63mm | ~83px | 1.7% | ~50px | 2.8% | ~6% SD |
| 臉寬(bizygomatic) | ~140mm | ~187px | 0.8% | ~112px | 1.3% | 4.2–4.4% SD |

([臉寬研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC9554718/))

**可執行結論**:
- 若能**自己量瞳距**,它是最實用的參考(基線長、landmark 好找、消掉族群假設)。目前專案已讓使用者輸入瞳距,方向正確。
- **虹膜直徑可省掉使用者輸入**,且在 MediaPipe 自家管線上表現好;但跨度小、在一般視距對雜訊敏感,不建議手刻虹膜寬。
- **不要用瞳孔直徑**(會隨光線與調節變動:動態光照下變化 2.80 ± 0.75mm)。([瞳孔研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC9518590/))
- 臉寬理論像素雜訊最低,但「bizygomatic」的 landmark 較不標準化,且側臉會透視壓縮。

## 5. 姿態與框的把關(目前完全沒有)

**已查證**:yaw 是瞳距寬度的主要敵人(§2 表)。純平面 roll **不**改變影像歐氏距離 —— 專案用 `hypot(dx,dy)` 已正確避開;若改用 `|Δu|` 才會被 roll 縮短。pitch 沒有簡單的 cos 修正,但會影響眼睛可見度與 landmark 品質。

**建議起點(工程閘門,非普世門檻)**:yaw ≤ ±15°、roll ≤ ±15°、pitch ≤ ±10–15°,再依實測放寬/收緊。做法是開 `outputFacialTransformationMatrixes`(目前為 `false`)取姿態,或由 landmark 幾何自行推估;被拒的框**不要**餵進濾波器。

## 6. 時序濾波:先過濾,後平滑

**已查證**:順序必須是「驗證/信心 → 合理性 → 才更新平滑器」。把被拒的框、0 或眨眼污染值餵進濾波器,等於把一個壞框放大成好幾個壞輸出。([眼睛追蹤濾波比較](https://pmc.ncbi.nlm.nih.gov/articles/PMC7881889/))

**EMA 用時距感知係數** `α = 1 − exp(−2π·f_c·Δt)`(固定 α 從 30fps 搬到 60fps 會改變等效時間常數):

| 截止頻率 | α @30fps | α @60fps | 典型用途 |
|---:|---:|---:|---|
| 1 Hz | 0.189 | 0.100 | 慢純量(距離) |
| 2 Hz | 0.343 | 0.189 | 強穩定 landmark／距離 |
| 3 Hz | 0.467 | 0.270 | 一般臉／頭 landmark |
| 6 Hz | 0.715 | 0.467 | 反應型 gaze |

現值 `Ema(0.12)` 大致對應 2Hz@60fps / 1Hz@30fps 的區間 —— 對距離這種慢訊號合適。

**建議**:距離用 1–2Hz;gaze 類特徵 4–6Hz。**不要把 landmark 重濾後又把其推導的距離重濾**(延遲會疊加)。移動情境可用 One-Euro(`min_cutoff` 0.7–1.5Hz、`d_cutoff` 1Hz、`beta` 依單位調;MediaPipe Pose graph 用 `min_cutoff 0.05`/`beta 80` 可作參考點)。([1€ filter](https://gery.casiez.net/1euro/))

**眨眼／遮蔽／失臉**:短期(約 100–200ms、30fps 下 3–6 格)可保持或預測,並標記為**預測/失效**而非新的量測;超過約 250–500ms 就**重置**濾波器,別讓舊狀態拖出「追趕」假影。

## 7. 字級與視角:CJK 讓 0.9° 這個定義站得住

**關鍵釐清(修正一個容易誤判的點)**:[calibration.ts](../src/renderer/src/lib/calibration.ts) 的 `visualAngleDeg` 把**整個 CSS font-size 當字高**。對拉丁字母那是 em 盒角、不是 x-height(Noto 的 OS/2 x-height = 536/1000 = 53.6% em,是**拉丁小寫**的度量)。但提詞正文是中文:漢字設計在約 **1em 的方形字面**裡([W3C clreq](https://www.w3.org/TR/clreq/)),所以**對 CJK 而言,font-size ≈ 字元高度是合理的近似** —— 這是專案用 0.9° em 角的一條正當理由,但註解應寫清楚「量的是 CJK 字面框」。

**角度對照(已查證的參考值)**:
- 持續閱讀(拉丁 x-height):甜蜜點 **0.30–0.40°(18–24 arcmin)**;0.20°(12′)是下限。([Legge & Bigelow](https://pmc.ncbi.nlm.nih.gov/articles/PMC3428264/))
- 掃視/標題:車載 HMI 指南給 16′ 靜態、20′ 動態、30′ 標題;低於 18′ 開始下降。([FHWA](https://www.fhwa.dot.gov/publications/research/safety/98057/ch03.cfm))
- 專案目標 0.9° em ≈ **54 arcmin** 的字元高度 → 對「掃一眼」的提詞屬於**偏寬鬆但安全**的一端,合理。

**DPI 假設是真正的工作項**。CSS px ≠ 1/96 吋([W3C CSS Values](https://www.w3.org/TR/css-values-3/))。實際換算:

```
CSS px/cm ≈ panelPPI / (2.54 × devicePixelRatio)
```

| 面板 | DPR(Windows 縮放) | 實際 CSS px/cm | 與 37.8 的落差 |
|---|---:|---:|---:|
| 96 PPI | 1.0(100%) | 37.8 | 0% |
| 96 PPI | 1.25(125%) | 30.2 | −20% |
| 96 PPI | 1.5(150%) | 25.2 | −33% |
| 144 PPI | 1.5(150%) | 37.8 | 0% |
| ~210 PPI | 1.5(150%) | ~55 | **+46%** |

高 DPI 面板上,同樣的 35px 實體上更小,實際視角會**低於** 0.9°(約 0.62°),也就是字比預期的小。`FONT_SIZE_PER_CM = 0.58` 只折入了約 2% 的常見縮放補償,擋不住這個量級。

**可執行結論**:Windows 縮放 DPI = `96 × (縮放%/100)`(125%→120、150%→144、175%→168),這是**邏輯** DPI,不等於面板 PPI([Microsoft DPI](https://learn.microsoft.com/en-us/windows/win32/learnwin32/dpi-and-device-independent-pixels))。真正的面板 PPI 需要原生解析度 + 物理尺寸(`PPI ≈ √(W²+H²)/D`),EDID 可能缺或錯([DisplayMonitor.PhysicalSizeInInches 可為 null](https://learn.microsoft.com/en-us/uwp/api/windows.devices.display.displaymonitor.physicalsizeininches))。Electron 端已有 `display.scaleFactor` 與 `getDisplayMatching`([Electron screen](https://www.electronjs.org/docs/latest/api/screen)),renderer 端有 `window.devicePixelRatio`;至少要**用實際值取代 96dpi 常數**,並在拿不到真實 PPI 時**標明不確定**,而不是假裝精確。

## 8. 中文排版(CJK):把「甜蜜點」寫成常數

| 項目 | 建議 | 依據／限制 |
|---|---|---|
| 每行字數(掃視) | **16–24 字**;文字大且可舒適掃視時 24–36 字 | 設計建議,非標準。clreq 橫排本文給 10 字下限／48 字上限;Morisawa 泛用 15–40;Netflix 繁中字幕 ≤16 字/行 |
| 行高 | **1.5–1.7×**,至多 2× | Morisawa 行距 150–200%;Typotheque 建議 CJK ~1.7×。專案 `LINE_HEIGHT: 1.7` ✅ |
| 標點/換行 | 開括號不落行尾;收括號、逗號、句號不落行首;全形標點計入字數 | clreq;台灣/香港標點居中,大陸偏角 |
| 字重 | 避免 Thin/Light;起點 Noto Sans CJK **Medium**,不足再 Bold;注意筆畫不可糊掉字腔 | WCAG 註明細線反鋸齒後更淡 |
| 對比 | 一般文字 **4.5:1**,大字 3:1;深底用亮字 | [WCAG](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、BBC 字幕指導 |
| 陰影 | 次要;**對比才是主**。不要用陰影去救一張雜亂亮底的畫面,用穩定深色底/遮罩 | 查不到 text-shadow 對中文可讀性的受控證據 |

([clreq](https://www.w3.org/TR/clreq/)、[Morisawa](https://www.morisawa-usa.com/post/simplified-chinese-typography-basics)、[Typotheque CJK](https://www.typotheque.com/articles/typesetting-cjk-text))

現況:貼鏡 `(LENS_SIZE.w − padding)/19 ≈ 32 字/行`([overlayShapes.test.ts](../src/renderer/src/lib/__tests__/overlayShapes.test.ts) 有守住),逐句斷行目標 32–42 字 —— 落在「大字可掃視」的 24–36 帶,合理。

## 9. 語速量測:單次取樣不足以代表

**已查證的參數**:
- 英文會話 ~150 WPM;**簡報建議 120–150 WPM**,通常比聊天慢。([NCVS](https://ncvs.org/tutorials/voice-qualities/)、[Baruch](https://tfcs.baruch.cuny.edu/speaking-rate/))
- 中文普遍以**字/分(CPM)**量;常被引用的口語朗讀 ~255 CPM(SD 29)屬**朗讀基準**,且研究員無法取得原文 → 視為 tentative。口語對話的 207 tokens/min **不可**直接當 CPM。([IReST](https://iovs.arvojournals.org/article.aspx?articleid=2166061)、[CS-Dialogue](https://arxiv.org/html/2502.18913v2))
- 累積語速估計的穩定時間平均 **12.1 秒**(多數 7.9–16.2 秒)—— 那是「該樣本內」的收斂,不是跨情境保證。([Arantes 2018](https://www.isca-archive.org/speechprosody_2018/arantes18_speechprosody.html))

**可執行結論**:
1. 建議 **3–5 段、各 60–120 秒**,用 **pooled rate**(總字數 ÷ 總時間)當主設定,並顯示樣本間離散度。目前是單段(約 50 秒)。
2. 用 **overall/effective rate(含停頓)**,不要用 articulation rate — 後者會把固定捲動設太快。**目前專案已正確**(chars ÷ 總秒數)。
3. 單位一致性:中文逐字(不含標點空白)✅;「英文單字計 1」是粗略等價(英文詞平均 ~1.4 音節),跨語言若求一致應改用**音節**。
4. 基準 240 字/分 vs 朗讀 ~255 CPM → **240 合理**。
5. 捲動速度:研究式為 `px/s = (units/min ÷ units/line) × lineHeight / 60`;專案現式 `charsPerMin/60 × fontSize` 少了行高係數(專案 `LINE_HEIGHT = 1.7`)。屬已知近似,若要更貼實際可納入行高。

## 10. 凝視角與貼鏡擺位:這條與最佳實踐一致

**已查證**:眼睛相對鏡頭的視線偏角 `θ ≈ arctan(Δy / D)`。感知研究:Gao et al. 2025 的最佳注視點在鏡頭下方約 **1.76°**,到約 **3°** 仍被評為良好;更早研究給的「失去眼神接觸」門檻約上 4.5°／下 5.5°,但那是**門檻不是目標**。([Gao 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12439499/)、[Horstmann & Linke 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC9307695/))

**實務換算**:51–61cm 視距下,**讀者當行**距鏡頭約 **2cm ≈ 2°**;3cm ≈ 3°。

**現況對照**:`gazeOffsetDeg` 的 65px@50cm ≈ **1.97°**,與宣稱「鏡頭下方 ~2°」一致;測試釘住 1.97°／1.27°([calibration.test.ts](../src/renderer/src/lib/__tests__/calibration.test.ts))。**這條沒有 gap。**

**唯一提醒**:[DESIGN_RESEARCH.md](DESIGN_RESEARCH.md) 自己算過「文字帶距鏡頭 4cm、臉距 50cm ≈ 4.6° — 剛好安全」;但 4.5° 已在部分研究的臨界區,若要保守,目標應壓到 **≤3°**(即 50cm 下 ≤2.6cm)。另外視線角與字級都走 96dpi 近似,受 §7 的 DPI 問題連帶影響。

## 11. 差距與建議優先序

| 優先 | 項目 | 現況 → 目標 | 為什麼值得 |
|---|---|---|---|
| **P0** | 一次性已知距離校正(`Z ≈ Z0·p0/p`) | 硬編 65° → 可校正,吸收 `f_x·B` | 同時消掉最大兩個系統性誤差,且不需知道 HFOV／IPD |
| **P0** | GPU→CPU 明確退回 | 只請求 GPU → catch 後重建 CPU 並回報路徑 | 不保證自動退回,部分機器直接量不到 |
| **P1** | 姿態把關 | 無 → 開姿態矩陣、拒 yaw>15° | 側頭即錯,現在毫無防護 |
| **P1** | 用實際 DPI 修正 px→cm | 固定 96dpi → `panelPPI/(2.54×DPR)` | 高 DPI 可達 +46% 偏差,字級與視線角兩處一起受益 |
| **P1** | `detectForVideo` 移 worker | 主執行緒 rAF 同步 → worker | 官方建議;避免量測期卡 UI |
| **P2** | 語速多次取樣 | 單段 → 3–5 段 pooled + 離散度 | 單次取樣不代表個人速率 |
| **P2** | 濾波策略 | EMA(0.12) → 距離 1–2Hz、gate-then-smooth | 移動情境與眨眼/失臉更穩 |
| **P2** | 度量參考 | 只用瞳距 → 評估虹膜直徑替代 | 可省使用者輸入(MediaPipe 自家 4.3%) |
| **P2** | 貼鏡目標角 | ~4.6° 極限 → ≤3° | 進到部分研究的感知臨界區 |
| — | 註解修正 | `LEFT_IRIS_CENTER=468`／`RIGHT=473` 左右標反 → 對齊規格 | 無功能影響,但會誤導下一個人 |

## 12. 未查證 / 限制(研究員明確標示)

- **web task 的官方 GPU→CPU 自動退回保證**:查不到,故建議自行實作明確退回。
- **`@mediapipe/tasks-vision` 於 640×480 的現行 CPU/GPU 效能基準**:查不到可信的當前數字;須在目標機實測。
- **特定眼鏡／低光的量化失效率**:查不到統一數字。
- **中文口語對話的權威 CPM 基準**:常引用的 255 CPM 是朗讀基準且原文未取得;207 tokens/min 不可當 CPM。
- **統一的提詞每行字數標準**:16–24 是實務綜合,非 clreq 規則或實測門檻。
- **text-shadow 對中文可讀性的受控證據**:查不到;對比才是主要依據。
- **本專案的實機距離誤差**:本次未開真相機量測,§2 的可信度來自文獻與公式,不是本機基準。

## 13. 來源

**距離／內參**:[OpenCV 校正](https://docs.opencv.org/4.13.0/d9/d0c/group__calib3d.html)、[OpenCV 教學](https://docs.opencv.org/4.13.0/dc/dbb/tutorial_py_calibration.html)、[Logitech webcam FOV](https://www.logitech.com/en-us/business/resource-center/article/webcams-versus-laptop-cameras.html)、[MDN getSettings](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getSettings)、[MDN getCapabilities](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/getCapabilities)、[W3C Image Capture](https://www.w3.org/TR/image-capture/)、[W3C Media Capture](https://www.w3.org/TR/mediacapture-streams/)、[W3C #584 resizeMode](https://github.com/w3c/mediacapture-main/issues/584)、[Microsoft UVC 擴充](https://learn.microsoft.com/en-us/windows-hardware/drivers/stream/uvc-extensions-1-5)、[Windows Studio Effects](https://support.microsoft.com/en-us/windows/ai/ai-features/windows-studio-effects)、[ISO/IEC 7810](https://www.iso.org/standard/31432.html)

**度量參考與模型**:[Google Research MediaPipe Iris](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/)、[MediaPipe Iris 文件](https://github.com/google-ai-edge/mediapipe/blob/master/docs/solutions/iris.md)、[Face Landmarker 指南](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)、[Web 指南](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js)、[landmark 連接定義](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/web/vision/face_landmarker/face_landmarks_connections.ts)、[IPD 研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC3520592/)、[臉寬研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC9554718/)、[瞳孔研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC9518590/)、[GPU delegate 討論](https://github.com/google-ai-edge/mediapipe/issues/4711)

**濾波**:[1€ filter](https://gery.casiez.net/1euro/)、[One-Euro 解說](https://jaantollander.com/post/noise-filtering-using-one-euro-filter/)、[眼睛追蹤濾波比較](https://pmc.ncbi.nlm.nih.gov/articles/PMC7881889/)、[Kalman 說明](https://kalmanfilter.net/kalman1d.html)、[MediaPipe Pose 濾波 graph](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/pose_landmark/pose_landmark_filtering.pbtxt)、[WebGazer API](https://github.com/brownhci/WebGazer/wiki/Top-Level-API)

**可讀性／排版**:[Legge & Bigelow](https://pmc.ncbi.nlm.nih.gov/articles/PMC3428264/)、[FHWA 指南](https://www.fhwa.dot.gov/publications/research/safety/98057/ch03.cfm)、[W3C clreq](https://www.w3.org/TR/clreq/)、[Morisawa](https://www.morisawa-usa.com/post/simplified-chinese-typography-basics)、[Typotheque CJK](https://www.typotheque.com/articles/typesetting-cjk-text)、[Noto 度量](https://notofonts.github.io/noto-docs/technical/Noto-Weight-Width-Style-Specification/)、[WCAG 對比](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[BBC 字幕](https://www.bbc.co.uk/accessibility/forproducts/guides/subtitles/)

**語速**:[NCVS](https://ncvs.org/tutorials/voice-qualities/)、[Baruch](https://tfcs.baruch.cuny.edu/speaking-rate/)、[Arantes 2018](https://www.isca-archive.org/speechprosody_2018/arantes18_speechprosody.html)、[Sawyer et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC2621061/)、[IReST](https://iovs.arvojournals.org/article.aspx?articleid=2166061)

**凝視／擺位**:[Gao 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12439499/)、[Horstmann & Linke 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC9307695/)、[Prompter People](https://prompterpeople.com/choosing-a-teleprompter/)、[Autocue](https://www.autocue.com/education/tutorials/what-size-of-prompter-do-i-need/)、[OSHA 螢幕](https://www.osha.gov/etools/computer-workstations/components/monitors)

**DPI**:[Electron screen](https://www.electronjs.org/docs/latest/api/screen)、[Electron Display](https://www.electronjs.org/docs/latest/api/structures/display)、[MDN devicePixelRatio](https://developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio)、[Microsoft DPI](https://learn.microsoft.com/en-us/windows/win32/learnwin32/dpi-and-device-independent-pixels)、[GetDpiForWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getdpiforwindow)、[W3C CSS Values](https://www.w3.org/TR/css-values-3/)

## 14. 修正記錄:捲動速度(2026-10-16)

§1 的舊式 `speed = charsPerMin/60 × fontSize` **已廢除**。它在真實版面上差約 13 倍,
而這是本文件在 §9 只寫「少了行高係數」時低估的幅度 —— 除了行高,它還少了**每行字數**。

**實測**(真 Electron、真引擎、預設浮層 720×260、字級 30、設定 60 px/s、1221 字稿):

| | 值 |
|---|---:|
| scrollTop 實際前進 | 60.06 px/s |
| 正文幾何 | 664px 寬;每行 22 字(未取整 22.13);行高 51px |
| 實際字速 | **1553 字/分** |
| 舊公式的答案 | 120 字/分 |
| 倍率 | **≈13×(= 每行字數 ÷ 行高倍率 = 22 ÷ 1.7)** |

**正確實作**(shared/scrollPace.ts):`px/s = 字/分 ÷ 60 ÷ 每行字數 × 行高`;
每行字數 = `floor(內容寬 ÷ 字級)`(中文一字 1em 字面框,W3C clreq)。

**目標語速與合理帶的出處**:

- 中文朗讀 **255 字/分(SD 29)** —— IReST 中文文本,每語言約 25 人、18–35 歲。逐語言表格為二手轉錄(原論文表格未取得):[IReST 研究設計](https://pure.johnshopkins.edu/en/publications/standardized-assessment-of-reading-performance-the-new-internatio/)。
- 移動文字的上限更低:**205–225 字/分**(日文水平捲動,字元 0.6°–1.0° 為最佳尺寸)—— [Teramoto et al., 2016](https://pmc.ncbi.nlm.nih.gov/articles/PMC4754429/)。
- 中文 RSVP:**171–350 字/分**表現較好、430 最差 —— [Chen & Chien, 2007](https://www.ijdesign.org/index.php/IJDesign/article/view/36/8)。
- 因此預設 **240**(落在 IReST 的 1 SD 內、移動文字上限附近),設定帶 **60–480**
  (上界沿用本專案 `isPlausibleRate` 的 480),步進 **20 字/分**。
- 個人語速量測的抽樣依據:6 段標準化短文可達 ICC3k .96([Brysbaert & Vantieghem 2023](https://psychologicabelgica.com/articles/10.5334/pb.1189));IReST 的變異 11.5% 在讀者內、88.5% 在讀者間 —— 所以「多段 pooled」是對的方向,而單段樣本是一個使用者層級的噪音來源。

**驗收**:設定 240 字/分 → 量到 9.26 px/s(理論 9.27)、實際字速 240 字/分(誤差 −0.2%)。

**已知的殘留**:px/s 現在完全由版面推導,所以「同一份稿在兩台不同字級/視窗寬的機器上」會有不同的 px/s —— 那是正確的(字速才是使用者選的值),但舊的 `overlay.speed` 值因此一律被忽略(升級後回到預設 240)。

## 15. 眼距(IPD)與替代尺度:本次查證(2026-10-16)

§1 的瞳距預設 63mm 與夾限 50–80mm **站得住**,而且比原本記載的更有依據:

| 項目 | 數字 | 出處 |
|---|---|---|
| 成人整體 | **62.5 ± 4.1mm**(n=756,19–89 歲,範圍 49–76) | [Yildirim et al., 2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4529256/) |
| 性別 | 女 **61.4 ± 3.7**(n=417)、男 **63.9 ± 4.4**(n=339);男−女 2.5mm | 同上 |
| 年齡 | 20–30 歲 60.3 ± 3.7 → 51–70 歲 63.8 ± 4.1;71 歲後略降 | 同上 |
| 跨族群統合 | 243 篇、128,100 人;東亞 62.8mm、歐美 62.3–62.5mm;性別差 2.0–3.3mm | [Zehra et al., 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13199723/) |

**推論**:預設 63 對任何族群/性別的平均值只差 0.2–0.7mm(用族群均值反推距離,
誤差 ≈ 該差 ÷ 真值 ≈ 1%);真正會偏的是**個體**離均值 1 SD(4.1mm)的那一端,
而那一端的誤差(~6.5%)與 65° HFOV 同一個數量級,並且**兩者一起被 W4 的
一次性已知距離校正吸收**(校正後 `ipdMm` 根本不參與計算)。

**可替代自量尺度的方案(供後續評估)**:

- 虹膜水平直徑(HVID)人體參考 **11.7 ± 0.5mm**;MediaPipe Iris 以單張影像估距離
  的相對誤差 **4.3% ± 2.4%**(戴眼鏡 4.8% ± 3.1%,200+ 人)——[Google Research](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/)。
  好處:不必問使用者;代價:虹膜直徑在人與人之間也有 0.32–0.5mm 的變異
  ([Challa et al., 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11282901/) 引用的 11.74 ± 0.32mm),
  換算成距離同樣是百分之幾的系統性誤差 —— 與其換參考,不如用 W4 直接消掉乘積。
- 臉寬(bizygomatic)**138.4 ± 6.9mm(男)、132.8 ± 5.3mm(女)**(n=200)——
  [Choudhary et al., 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13399996/);
  像素雜訊最小,但 landmark 定義不標準化、側臉會被透視壓縮(§4 已記)。
- 相機 HFOV:**軟體拿不到**(W3C Image Capture 無焦距欄位);Windows 的
  `MFStreamExtension_PinholeCameraIntrinsics` 有,但不是每一條 stream 都提供
  ([Microsoft](https://learn.microsoft.com/en-us/windows/win32/medfound/stream-attributes))。
  若拿得到,`HFOV = 2·atan(W / (2·fx))` 可讓 65° 假設變成實測值 —— 這是把
  §2 最大系統性誤差直接消掉的另一條路,但**目前沒有 renderer 端路徑**,所以本輪
  沒有動它。

## 16. 讀數的可信度:語速散布與移動文字可讀帶(2026-10-17)

這一節記的是兩條**不改公式、只改旁邊那句話**的決定。它們的共同點是:前面幾節
把「值」算對了,但畫面上那個值從來沒有說出自己有多可信。

### 16.1 語速:pooled 值是平均,而平均不告訴你它有多準

§9 已經結論「單次取樣不足以代表」,所以 W6 改成多段 pooled(時間加權)。剩下的缺口
在**顯示**:兩段 260/280 與兩段 120/430 的 pooled **都是 274**,而第二個數字不是
任何一次真實朗讀的描述 —— 使用者只會看到那個 274。

| 決定 | 值 | 依據 |
|---|---|---|
| 段數下限 | `MIN_STABLE_RATE_SEGMENTS = 3` | **工程下限,不是文獻值**。一段取樣連散布都算不出來;兩段的「一致」可能只是運氣 |
| 不穩門檻 | `RATE_CV_UNSTABLE = 0.15` | **可複驗推導**:IReST 中文 255 字/分、SD 29 → 一群人**彼此之間**的 CV ≈ **0.11**;逐段 CV 超過它,表示散布主要來自這一次朗讀(咳嗽、看稿、換氣、斷句),不是他的語速。取 0.15 ≈ 跨人 CV 的 1.3 倍,留一點給逐段長度不同的取樣噪音 |
| 單段的 sd | `null`(不是 0) | 0 會被讀成「很穩定」,而真正的意思是「無從判斷」。`stable` 在段數不足時一律 false,呼叫端才有辦法說「再測一段」 |

實作:`rateDispersion()` 在 [calibration.ts](../src/renderer/src/lib/calibration.ts),
校準頁把段數/樣本標準差(n−1)/變異係數顯示在 pooled 值旁邊(唯讀,不加控制項 ——
「再測一次」已經是加入下一段的入口)。

**限制**:門檻是「散布大到不像同一個人」的啟發式,不是診斷工具;它不會告訴你哪一段
壞掉了(壞樣本仍留在 pooled 裡,這是 W6 刻意接受的成本,見 plan §5 的偏離 4)。

### 16.2 移動文字:350 以上文獻已經說有代價

滑桿的合理帶是 **60–480 字/分**,而 480 是 `isPlausibleRate` 的上界 —— 它回答的是
「這個值還像不像人的語速」,不是「這個速度還跟不跟得上」。兩者不是同一件事:

| 區間 | 文獻 | 畫面 |
|---|---|---|
| ≤ 350 | 中文 RSVP 171–350 表現良好;移動文字上限約 205–225(日文水平捲動,字元 0.6°–1.0°) | 帶內(綠色區段「實證可讀帶 ≤ 350」) |
| 350–430 | 沒有證據說可行 | 「已超出實證可讀範圍」 |
| > 430 | **文獻中最差的一格** | 「超過文獻中最差的一格(430 字/分)」 |

**決定:畫帶,不夾限。** 硬把滑桿停在 350 是拿掉一個使用者可能真的需要的功能
(有人就是把字級調很小在看);讓他一無所知地走進去是另一種不誠實。所以帶畫在軌道上、
值照樣能拉,越帶時設定頁與**浮層讀數**都轉 warn 並說出那句話 —— 浮層是他在台上
發現跟不上時唯一看得到的地方。

**限制**:205–225 來自**日文水平捲動**實驗(Teramoto 2016),不是中文;中文那一側
只有 RSVP(Chen & Chien 2007,逐字呈現、不是捲動)。所以 350 是「保守的最後一格」,
不是精確的中文捲動門檻 —— 本專案沒有自己量過捲動可讀性。
