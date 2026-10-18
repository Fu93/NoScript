# 顯示模式競品與最佳實踐對照(2026-10-18)

> 範圍:我們的「顯示模式」四項——**連續捲動、逐句短語、重點要點、逐詞高亮**(`OverlayDisplayMode = 'scroll' | 'phrase' | 'karaoke' | 'bullet'`,設定頁「提詞浮層 → 顯示模式」),加上與它們互動的形態(藥丸、貼鏡)與周邊設定(鏡像、字級、行距、倒數、速度)。
> 方法:2026-10-18 以網路搜尋取得各產品官方說明/App Store 頁/GitHub README,**只記錄來源頁面明說的內容**;沒查到的標「未查證」。不含各產品的實測。

## 1. 競品與來源所述功能

| 產品 | 顯示/捲動方式 | 其他與顯示相關的設定 | 來源 |
|---|---|---|---|
| Teleprompter Pro(原 Teleprompter Premium) | **Continuous** 連續捲動(預設)與 **Paging** 分頁(一次前進一整頁,像換投影片);**Timed Scrolling** 指定「從頭到尾要花多久」自動算速度,手動改速度即關閉定時 | 水平/垂直鏡像(含「編輯時保持鏡像」);倒數最長 30 秒;點一下開始/停止;捲動時隱藏控制列;拖曳文字是否打斷捲動;提示點(cue points);可調 cue marker 當閱讀線;Mac 有透明視窗與浮動視窗 | [官方設定說明](https://guide.teleprompterpro.com/teleprompter/settings/)、[鏡像說明](https://www.teleprompterpremium.app/features/mirror-mode)、[App Store](https://apps.apple.com/us/app/teleprompter-pro/id941070561) |
| Teleprompter.com(VoiceGlide) | **語音驅動捲動**:跟著說話速度、停頓即停、回到稿子從原位繼續;**Smooth Scrolling** 開=連續滑動,關=唸到的字「跳」到畫面頂端(離散) | 錄影前倒數(App 可設,網頁版固定 3 秒);頁面稱可離線(同頁另有一處標示不一致,**未查證**) | [VoiceGlide](https://www.teleprompter.com/features/voice-scrolling)、[FAQ](https://www.teleprompter.com/faq) |
| PromptSmart(VoiceTrack) | 語音辨識捲動,停頓/即興時停住等你回到稿子;也可固定速度;**Selfie Mode** 把文字固定在前鏡頭旁/下方 | 反相(鏡面)、**縮窄左右邊界**以減少視線左右移動(並建議同時縮小字級讓更多字進畫面,免得追不上);可選麥克風音量表;稿件寫法建議(數字寫成口語、避免錯字) | [How it works](https://promptsmart.com/products/how-it-works.html)、[Help](https://promptsmart.com/help.html)、[App Store](https://apps.apple.com/us/app/promptsmart/id1526733375)、[VoiceTrack 優化](https://www.tumblr.com/promptsmart/640842049756790784/voicetrack-optimization-in-promptsmart) |
| Parrot Teleprompter | 單一連續捲動;速度 100 檔;可跳前/跳後、**循環播放** | **切換式標記線(toggle marker)** 聚焦特定行;字級 100 檔;邊界;鏡像;重設到開頭;前景/背景色 | [Google Play](https://play.google.com/store/apps/details?hl=en&id=com.parrotteleprompter.app)、[使用手冊](https://m.media-amazon.com/images/I/91dC3xM1buL.pdf)、[Padcaster](https://padcaster.com/pages/parrot-free-teleprompter-app) |
| OBS 提詞外掛(merkrahq/obs-teleprompter) | 連續捲動 | **倒數(0/3/5/10 秒)→ 自動開始錄影 → 開始捲動**,停止時一起停;字級/速度/行高/鏡像即時可調;可選**置中引導線**;預估閱讀時間;快捷鍵(空白鍵暫停) | [GitHub](https://github.com/merkrahq/obs-teleprompter) |
| OBS 本身 | 沒有內建提詞;OBS 的「隱藏 OBS 視窗不被擷取」使用 `WDA_EXCLUDEFROMCAPTURE`(Win10 2004+),**浮動 dock 可能出現黑框**(已知問題) | — | [PR #5698](https://github.com/obsproject/obs-studio/pull/5698)、[Issue #11678](https://github.com/obsproject/obs-studio/issues/11678)、[設定方式比較](https://sharespeak.co/obs-teleprompter)(廠商文章,有利益關係) |

「簡報備忘稿」類工具(PowerPoint 簡報者檢視等)與 macOS/Windows 浮動便箋:本輪**未查到可引用的官方設計資料**,不列。

## 2. 最佳實踐(來源為產品/指南文章,屬經驗法則,非同儕審查研究)

- **字級依實際閱讀距離**:多數創作者落在 36–52pt,離螢幕越遠越大;距離換算的經驗式為「字級 px ≈ 距離(英尺)× 12」。[Teleprompter.com 設定指南](https://www.teleprompter.com/blog/teleprompter-app-settings-guide-for-perfect-video-recording)、[teleprompter.wtf](https://www.teleprompter.wtf/guides/teleprompter-camera-distance-and-font-size)
- **行距**:建議 0.5–1(以 0.8 起調);太緊眼睛會「找下一行」造成視線飄移。[同上指南]
- **窄欄**:每行約 5–8 個詞(英文;約 30–45 字元),避免「網球賽式」左右掃視。[teleprompter.wtf](https://www.teleprompter.wtf/guides/teleprompter-camera-distance-and-font-size)、[Questro](https://questro.live/use-cases/online-teleprompter)(中文一行字數需自行驗證,來源是英文)
- **閱讀線在上三分之一**(距上緣 25–35%),且文字區盡量靠近鏡頭;與鏡頭夾角 5–10° 幾乎看不出,20–30° 明顯。[teleprompter.wtf](https://www.teleprompter.wtf/guides/teleprompter-camera-distance-and-font-size)、[teleprompter.works](https://teleprompter.works/faq/how-do-i-position-the-text-area/)
- **只顯示 2–3 行**可把視線集中在鏡頭附近。[teleprompter.works](https://teleprompter.works/faq/how-do-i-position-the-text-area/)
- **深色底淺色字**減少眩光;**倒數 3–5 秒**;錄影前先做 5–30 秒測試片段檢查視線、瞇眼、左右飄移。[Teleprompter.com 指南](https://www.teleprompter.com/blog/teleprompter-app-settings-guide-for-perfect-video-recording)、[teleprompter.wtf](https://www.teleprompter.wtf/guides/teleprompter-camera-distance-and-font-size)
- **鏡像**:實體分光玻璃用水平鏡像;軟體提詞在螢幕旁不需要。[Teleprompter.com 指南]
- **語音跟讀的前提**:清楚近距離收音、安靜環境、稿件口語化無錯字;回音會讓辨識以為有兩個說話者。[PromptSmart 優化](https://www.tumblr.com/promptsmart/640842049756790784/voicetrack-optimization-in-promptsmart)

## 3. 對照我們現況

| 面向 | 業界常見 | 我們(依程式碼) | 判斷 |
|---|---|---|---|
| 連續捲動 | 全部都有 | 有;速度以「字/分」為旋鈕(60–480,步進 20) | ✅ |
| 分頁/逐段 | Teleprompter Pro Paging | **逐句短語、重點要點**即離散前進(且不是依「畫面一頁」而是依語意) | ✅ 較細;缺「整頁分頁」的連續稿版本(低優先) |
| 語音跟讀 | Teleprompter.com、PromptSmart | 有,**僅連續捲動**可用;切到其他模式會停止 | ⚠️ 見 4-1(已補提示) |
| 逐詞高亮 | 競品清單中**未見**此類模式(未查證) | 有 | 差異化,但需驗證中文詞切分品質 |
| 鏡像 | 水平 + 垂直 | 單一 `mirror` 旗標 | ⚠️ 缺垂直鏡像(低優先,多數人只需水平) |
| 行距 / 字級 / 不透明度 | 有 | 有(`lineHeight`、`fontSize`、`opacity`) | ✅ 預設值與 0.8 建議的對照需另驗 |
| 窄欄 / 邊界 | PromptSmart、teleprompter.works 都強調 | 只能靠改浮層寬度,**沒有獨立的欄寬/邊界設定,也沒有「每行字數」提示** | ❌ 缺口(中) |
| 閱讀線/焦點線 | Parrot toggle marker、OBS 外掛 center guide、Teleprompter Pro cue marker | 連續捲動**沒有可調閱讀線**(貼鏡有凝視錨點,是另一回事) | ❌ 缺口(中高) |
| 倒數 | 3–30 秒可調;OBS 外掛倒數→錄影→捲動連動 | 只有錄影前 3-2-1(可勾不再顯示);**浮層開始播放沒有倒數** | ⚠️ 缺口(中) |
| 定時捲動 | Teleprompter Pro Timed Scrolling | 無「目標總時長 → 自動速度」(有預估時長顯示) | ❌ 缺口(中高,對有時限的錄影很實用) |
| 循環 | Parrot loop | 無 | 低優先 |
| 切換模式保留位置 | 未查證各家行為 | 修正前**回到開頭**;修正後按全稿比例換算 | ✅ 本輪修 |
| 隱藏於擷取 | OBS 用 `WDA_EXCLUDEFROMCAPTURE` | 同一 API,並有「擷取保護測試」 | ✅;注意 OBS 也有「黑框」類邊界案例,值得在自檢卡說明 |

## 4. 本輪審查發現與處理

1. **語音跟讀只支援連續捲動,切模式時悄悄被停掉** → 已改為顯示提示「語音跟讀只支援『連續捲動』,已為你停止跟讀;切回連續捲動可再開啟」。
2. **錄影/播放中途切換模式會回到稿子開頭**(`setDisplayMode` 把所有游標歸零)→ 改為依「全稿位置比例」換算新模式的游標(近似,不是逐字對位;尚未開始時仍從頭);單元測試覆蓋四模式往返。
3. **模式名稱不一致**:浮層叫「逐詞卡拉OK」、設定頁叫「逐詞高亮」→ 統一為「逐詞高亮」(含量測/稽核腳本的比對字串)。
4. **設定頁熱鍵說明與行為不符**:寫「連續捲動 ±10 px/s(10–600)」,實際是 ±20 字/分(60–480)→ 改為取自常數的文字,並補貼鏡下連續捲動改走逐句、按 ±0.1×;單元測試防止回退。
5. **錄影前自檢卡的「顯示浮層」鈕不會變「關閉浮層」** → 浮層開著且位置正常時顯示「關閉浮層」,並在浮層實際開關改變(含熱鍵)時自動重跑檢查。
6. 真滑鼠(`measure-overlay-interaction --os`)量測:28 顆按鈕全部收到 pointerdown;四個模式切換、播放、字級、鏡像、貼鏡、穿透、藥丸收合皆有狀態變化。唯一未見 DOM 變化的是「連續捲動」鈕(本來就在連續捲動)、「速度 −」(已在下限)與「關閉」(關閉視窗),屬量測假陽性,非缺陷。

## 5. 缺口與建議(依價值排序,**尚未實作**)

1. **閱讀線(焦點線)**:連續捲動加一條可開關、可調高度(預設在上 25–35%)的細線與上下淡出,對應 Parrot/OBS 外掛/Teleprompter Pro 的共同功能。
2. **定時捲動**:輸入目標時長 → 由字數反推語速(我們已有字數與字/分換算,實作成本低)。
3. **獨立的欄寬設定 + 每行字數提示**:中文以實測為準(來源多為英文經驗值),搭配貼鏡/窄視窗。
4. **播放倒數**(1–5 秒,浮層開始播放時):與錄影倒數共用一個偏好。
5. 垂直鏡像、整頁分頁、循環:低優先。
6. 在自檢卡/說明加上「擷取排除在某些視窗類型可能出現黑框」的註記(OBS 已知案例),並以實機驗證我們浮層的狀況。
