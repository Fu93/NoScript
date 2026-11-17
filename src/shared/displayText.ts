/**
 * displayText.ts — 顯示前一律剝掉的「看不見、但會騙人或畫成方框」的控制字元（第十二輪 P3-8）。
 *
 * 第十二輪實測：
 *   - U+202E（RLO，由右至左覆寫）讓浮層上的「evil」顯示成「live」——台上念稿的人讀到的字
 *     跟稿子裡存的字不一樣；
 *   - BEL（U+0007）等 C0 控制字元在浮層畫成方框。
 * 貼上與匯入早就會清零寬字元與方向控制（lib/scriptText.ts），但**直接輸入**
 * （Windows 文字欄位右鍵「插入 Unicode 控制字元」）、**還原備份**進來的稿子沒有經過那條路。
 * 所以浮層入口（main 的 OverlayShow／OverlaySync）也再剝一次：只影響顯示，不改存檔內容。
 *
 * 保留：\t \n \r（版面用）、U+200D／U+200C（emoji 組合與部分文字系統要用）。
 * 純 RTL 文字（阿拉伯文、希伯來文）的靠右對齊：非主要對象，未處理（見 CHANGELOG）。
 */
const BIDI = '\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069'
const HAZARDS = new RegExp(`[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F${BIDI}]`, 'g')

export function stripDisplayHazards(text: string): string {
  return text.replace(HAZARDS, '')
}
