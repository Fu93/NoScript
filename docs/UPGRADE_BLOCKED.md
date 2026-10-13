# 被上游阻塞的依賴升級(2026-10-05 查證,2026-10-07、2026-10-08 複查仍封鎖)

## 為什麼有這份文件

`npm outdated` 每次都會列出這些落後的套件,但那個列表**不含原因** ——
看不出「能不能升」和「為什麼沒升」的差別。本文件記錄查證過的結果,
省下下一次重查的成本,並且寫清楚**什麼條件改變時可以升**。

## 目前的兩筆(都不是本專案的問題)

| 想升的 | 目前 | 目標 | 阻塞者 | 何時可以升 |
|---|---|---|---|---|
| eslint | `^9.39.5` | `^10.12.0` | `eslint-plugin-react@7.37.5`(**最新**)的 peer 是 `^3 \|\| … \|\| ^9.7`,不含 10 | 該套件發新版把 peer 上限提到 `^10` |
| vite | `^7.3.6` | `^8.3.2` | `electron-vite@5.0.0`(**最新**)的 peer 是 `^5 \|\| ^6 \|\| ^7`,不含 8 | electron-vite 支援 vite 8 的版本發布 |

2026-10-07 複查:兩筆的阻塞者**版本與 peer 都沒變**(仍是上述最新版),照舊等上游。
複查順帶記下第三個住戶:`@vitejs/plugin-react@6.1.2` peer 要 `vite: ^8.0.0`,
**它不是獨立的阻塞項** —— vite 一旦解封它就跟著解,不用單獨追。
2026-10-08 複查:兩筆的阻塞者**仍是最新版、peer 也沒變**(逐字重跑下面兩條
`npm view`)—— 照舊等上游。

另外 `eslint-plugin-react-hooks@7.1.1` peer 含 eslint `^9`(與 `^10`),**隨時可升**,
沒有被任何東西擋 —— 2026-10-08 已升(見下方「已完成的升級」與它後面那一段:
套件升了,但**新規則族刻意沒有開**)。

查證方式:

```bash
npm view eslint-plugin-react version peerDependencies
npm view electron-vite version peerDependencies
```

## eslint-plugin-react-hooks 7:套件升了,但新規則族刻意沒開

`^5.2.0 → ^7.1.1` 是這一輪唯一的套件升級(它是唯一一個 peer 隨時相容、
且沒有其他阻塞項的落後套件)。

但**升級套件不等於開新規則**:v6 之後的 `configs.recommended` 多了一族
React Compiler 時代的規則,實測在這個 repo 上當場多出 **91 個 error**:

| 新規則 | 筆數 |
|---|---|
| `react-hooks/refs` | 44 |
| `react-hooks/immutability` | 24 |
| `react-hooks/set-state-in-effect` | 15 |
| `react-hooks/purity` | 7 |
| `react-hooks/preserve-manual-memoization` | 1 |

這不是「一個變數改名」等級的遷移 —— 它要求重新審視 renderer 整個
ref / effect / 可變性慣例。直接開下去就是把這道閘門從「0 problems」變成
「91 個已知紅燈」,而這個專案對那件事的立場很明確(見 lint-baseline.json 檔頭
與「先修、後開門檻」的慣例):**門檻要在修好的狀態下開,否則紅燈會訓練人
忽略紅燈。**

所以 `eslint.config.mjs` 改成**逐條列出** v5 的那兩條
(`react-hooks/rules-of-hooks` / `react-hooks/exhaustive-deps`),行為與升級前
逐字相同(實測 `npx eslint .` 仍 0 problems、`lint:baseline` 0 筆),而那一族
新規則留給專門的一輪。**那一輪的入口就是這張表。**

## 為什麼沒有用 `--force` 硬推

`--force` 會讓 npm 接受一個標記為「可能壞掉」的解析。而這個專案的完整驗證
(e2e 58 支 + 6 支 UI 稽核)**全部需要真 Electron 才能跑** —— 也就是說,
接受一個壞掉的解析之後,唯一能確認它壞沒壞的方法成本很高,而已經升級的
代價(排查 vite 8 / eslint 10 的相容性)遠大於等待的成本。

**這兩筆都是等上游,不是等我們。** 等上游解封的期間,成本是零。

曾經有第三筆(electron,被 `EBUSY` 阻塞),而它與前兩筆性質不同 —— 那是**環境**問題
(上一輪驗證沒關掉 Electron),不是上游沒做。升級完成後已移到「已完成的升級」。
這一筆值得留下來的原因:`EBUSY` 這個字在「套件升級失敗」裡看起來像依賴問題,
實際上是自己的上一輪沒收拾乾淨。**先確認是誰鎖住檔案,再懷疑 npm。**

## TypeScript 7:刻意不排入這個清單

`typescript@7.0.2` 是大版本,而且 `typescript-eslint@8.71.0` 的 peer 是
`typescript: '>=4.8.4 <6.1.0'` —— **TS 7 會直接撞上它的 peer 上限**。

但這筆與上面三筆性質不同:

- 上面三筆是「上游沒做」,等就好。
- 這筆是「升了之後,型別層的驗證工具鏈(typescript-eslint)會不支援」,
  而 typecheck 正是這個專案三道閘門之一。風險在本專案這邊,不在上游。

而且效能收益有限:這個專案的 `npm run typecheck` 三個 tsconfig 跑完只要幾秒。
**收益小於風險,不建議升。** 真的需要新語法特性時再說。

## 已完成的升級(留個對照)

| 套件 | 升級 | 原因 |
|---|---|---|
| `lucide-react` | 1.48 → 1.52 | patch,無風險 |
| `vitest` | 5.0.2 → 5.0.3 | patch,無風險 |
| `http-cache-semantics` | 4.2.0 → 4.2.1 | 用 `overrides` 強制。`npm audit` 從 1 個 high 降到 0 |
| `electron` | 44.4.5 → 44.5.1 | 前兩次 `EBUSY` 的真因**不是** npm 或防毒軟體,是被中止的稽核留在背景的 Electron 實例鎖住 `node_modules/electron/dist`。實例清空後一次就成功 |
| `electron` | 44.5.1 → 44.7.0 | 2026-10-07 輪:`npm update`,lockfile only |
| `vite` | 7.3.6 → 7.3.7 | 同上(7.x 內 patch,不是那筆被封的 8) |
| `@playwright/test` | 1.63.0 → 1.64.0 | 同上 |
| `@huggingface/transformers` | 4.3.0 → 4.3.1 | 同上 |
| `@mediapipe/tasks-vision` | 1.0.1 → 1.1.0 | 同上 |
| `typescript-eslint` | 8.71.0 → 8.71.1 | 同上(peer 仍 `typescript <6.1.0`,與 TS 7 的判定不變) |
| `@types/node` | 24.19.0 → 24.19.1 | 同上(26.x 是 major,沒動) |
| `sharp` | <0.35.5 → 修 | 2026-10-07:`npm audit fix`(非 `--force`),CVE-2026-96889,high → 0 |
| `source-map-js` | 1.0.0–1.2.1 → 修 | 同上,GHSA-68fv-2mgg-jv7q,high → 0 |
| `eslint-plugin-react-hooks` | 5.2.0 → 7.1.1 | 2026-10-08:peer 一直相容(它是這一輪唯一沒有阻塞項的落後套件)。規則集合刻意維持 v5 的那兩條 —— 見上一段那 91 筆 |
| `electron-builder` | 26.15.3 → 26.17.0 | 同上由 `npm audit fix` 帶入(moderate 鏈上),範圍 `^26.15.3` 內;**moderate 數沒變**,那條鏈仍要 `--force`。registry `latest` tag 仍停在 26.15.3(26.17.0 在 `v26` tag),所以 `npm outdated` 會顯示 Current > Wanted —— 不是樹壞了 |

## 建議:加一個每週檢查

上面兩筆 peer 上限是可以用 `npm view` 查到的,值得放成一個 CI 排程步驟
(或 Dependabot 的 `peer` 支援),讓「上游解封了」變成一則通知而不是一次記憶。
腳本 gist(概念):

```bash
for p in eslint-plugin-react electron-vite; do
  echo "=== $p"
  npm view "$p" version peerDependencies
done
# 與 docs/UPGRADE_BLOCKED.md 的表比對,不一致就提醒更新
```
