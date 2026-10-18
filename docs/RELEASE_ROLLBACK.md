> **注意(2026-10-18 更新)**:本倉庫已改為私有、不公開發佈:`electron-builder.yml` 的 `publish` 為 `null`,`release.yml` 只建置並上傳 artifacts / 私有 draft Release,不再發佈到 `Fu93/ai-teleprompter`。下文描述的是**舊的公開發佈與自動更新流程**,保留作為「若日後恢復公開發佈,需要先處理的風險」的紀錄。

# 發布與撤回演練(壞版本怎麼退場)

> 這份文件回答一個問題:**「如果我們剛剛發的版本是壞的,現在要做什麼?」**
> 它存在的理由不是流程潔癖 —— 是 P0-2:`autoUpdater.autoDownload = true` +
> `autoInstallOnAppQuit = true`(`src/main/updater.ts:45-46`)意味著使用者
> **啟動 30 秒後就會自己下載,下次退出時就會自己換版本**。中間沒有任何人可以
> 插手的介面。所以「撤回」只能是**在他們還沒檢查之前把更新檔拿掉**,
> 而那件事必須在發現問題後的幾分鐘內做完 —— 那種時刻不適合臨場設計流程。

## 現況的五個事實(先知道這些,後面的動作才有意義)

1. **更新的來源是 GitHub Releases**:`electron-builder.yml` 的 `publish` 是
   `provider: github` / `owner: Fu93` / `repo: ai-teleprompter`。
   使用者端讀的是那個 repo 的 release。
2. **每個使用者的每一次啟動只檢查一次**,在啟動 30 秒後
   (`updater.ts` 的 `CHECK_DELAY_MS = 30_000`,只呼叫一次
   `checkForUpdatesAndNotify()`)。沒有週期性檢查、沒有手動「檢查更新」按鈕。
   → **好消息**:撤回之後,還沒啟動過的人不會拿到它。
   → **壞消息**:已經啟動過的人已經下載完了,而且我們叫不回那個檔案。
3. **下載完的版本會在下次退出時自動安裝**(`autoInstallOnAppQuit = true`),
   使用者只會看到浮層上的一則「重啟以更新」提示 —— 他可以不理它,但退出時還是會裝。
4. **沒有分批、沒有最低版本、沒有頻道**。所有使用者同一天拿到同一版,
   而舊版永遠不會被告知它該升級(它只會「發現有新版就下載」)。
5. **版本號只能往上**。electron-updater 不會降版,所以「回復到上一版」在
   技術上不是選項 —— 唯一的回復是**發一個更高版號的修好的版本**。

## 發現壞版本的那一刻:五分鐘內做完的四件事

依序做完,不要跳:

1. **把壞的 release 標成 pre-release**(GitHub → Releases → 該 release → Edit →
   勾 `Set as a pre-release` → Update release)。
   GitHub provider 預設(`releaseType: 'release'`)讀的是
   `/repos/:owner/:repo/releases/latest`,而那個端點**只回傳非 prerelease、
   非 draft 的 release**。標成 pre-release 之後,它就不再是「最新」,
   還沒檢查過的使用者端就不會看到它。
2. **驗證它真的消失了**(不要相信第 1 步按了就好):
   ```bash
   curl -s https://api.github.com/repos/Fu93/ai-teleprompter/releases/latest \
     | grep -E '"tag_name"|"prerelease"'
   ```
   期望:印出的是**上一個好的 tag**,而不是壞的那個。
3. **確認 CI 沒有在同時建置另一個 tag**(見 `.github/workflows/release.yml`:
   push tag 就會 `npm run dist -- --publish always`)。如果有,先處理它 ——
   否則你撤回的東西會被同一條流程重新貼回來。
4. **發一個修好的更高版號**,而不是留在「已撤回」的狀態:已經下載的人只會在
   下一次啟動時拿到它,而愈早發愈好(見下面的時間軸)。

## 時間軸:撤回之後會發生什麼

| 使用者的狀態 | 撤回後的行為 |
|---|---|
| 還沒啟動過 App | 完全不受影響。啟動時檢查到的是上一個好版本 |
| 已啟動、下載中 | 下載會失敗(asset 不在 latest 裡);`autoUpdater.on('error')` 只寫 WARN 進日誌,使用者不會看到任何東西 |
| 已下載完成、還沒退出 | **會安裝**。這一格是撤回救不到的,只能靠修好的下一版覆蓋 |

也就是說:撤回把「所有人」變成「只有已經在跑的人」,而那群人的數量與你多快
發現問題成正比。**這是你唯一的時間預算**。

## 「修好的版本」怎麼發(不要手打版本號忘了同步)

版本號的唯一出處是 `package.json` 的 `version`(electron-builder 從它取值)。
流程:

```bash
# 1. 從上一個好的 commit 開分支,把修正放進去(或 revert 壞的那個 commit)
git log --oneline -5          # 確認好的那個 commit 是哪一個
git revert <壞的 commit>       # 偏好 revert 而不是 reset:歷史留著,原因可追

# 2. 版號往上跳一號(patch)
#    package.json 的 version
npm run release                # 發布閘門:build → lint → typecheck → unit → 6 支稽核 → e2e
git commit -am "fix: …"

# 3. 打 tag push → CI 建置並發布(需要 GH_TOKEN,見 release.yml)
git tag v0.2.1 && git push origin v0.2.1
```

## 這套流程**做不到**的事(誠實記下,免得下次以為有)

- **叫回已經下載的安裝檔**。沒有這種能力,任何更新機制都沒有。
- **阻止舊版繼續使用**。沒有最低支援版本,所以若壞的是資料格式,
  舊版會繼續寫壞的資料(資料格式的因應見 P1-8)。
- **分批**(先讓 10% 的人拿到)。這需要自己的更新後端或支援 channels 的
  provider,目前沒有。
- **beta 頻道**。`releaseChannel` 設定不存在,所以「自己人先拿」目前只能靠
  prerelease 標記手動做,而且**只有懂的人會去下載 prerelease 的檔案**。

## 這一輪沒有實測的部分

- **`/releases/latest` 排除 prerelease 這件事,我讀的是 GitHub API 與
  electron-updater GitHub provider 的行為,沒有在真實 repo 上標記過一個
  prerelease 然後觀察使用者端**(需要一次真實發佈與一台乾淨的機器)。
  驗證方式就是上面第 1 步的 `curl` —— 它在**做**撤回的時候順便驗證了假設,
  不要把這個假設留到壞版本真的發生時才第一次確認。
- **已下載者的行為**:「下載完 → 退出 → 自動安裝」是 `autoInstallOnAppQuit`
  的文件語意,我沒有走過一次完整的「下載後立刻撤回」情境。
