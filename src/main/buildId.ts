/**
 * buildId.ts — 這份建置對應的 git 短雜湊（編譯期由 electron.vite.config.ts 注入 __BUILD_ID__）。
 *
 * 為什麼需要：版本號（0.3.0-rc.1）只告訴我們「哪一輪」，而實機測試期間同一個版本號可能
 * 對應不同的建置。回報問題時帶上建置編號，我們就能對到確切的原始碼，不必猜。
 * 單元測試／直接用 tsx 跑時沒有編譯期注入，回 'dev'。
 */
declare const __BUILD_ID__: string | undefined

export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' && __BUILD_ID__ ? __BUILD_ID__ : 'dev'
