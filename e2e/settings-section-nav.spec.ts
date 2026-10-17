/**
 * settings-section-nav.spec.ts — 「去設定改」的**帶區塊導航**(捲到那一區,而不是頁首)。
 *
 * 這裡原本有兩條 e2e(總覽摘要列導航 + 「前往設定」捲動),但它們驅動的是
 * **準備度/preflight 卡**(`[data-preflight="compact"]`、`[data-preflight-item]`)。
 * preflight 功能已整套移除(PreflightCard.tsx / preflight.ts 皆不存在,全碼無
 * `data-preflight`),測試隨之一併刪除 —— 這不是「略過」,是被測物已不在,
 * 修復後仍會掛在不存在的選擇器上。
 *
 * 區塊導航本身仍是活功能:接線在 App.tsx 的 focusSection(見該處「帶著區塊的
 * 同頁導航不是 no-op」的註解)。要用**活的**觸發點(側欄熱鍵衝突鈕、錯誤 toast
 * 的「去設定」)重寫這組測試時,原本的 sectionOffset / currentSection /
 * tocChipBackground 三個 helper 可從 git 歷史找回(它們只因沒有測試引用而成了
 * no-unused-vars 死碼,故一併移除)。
 */
