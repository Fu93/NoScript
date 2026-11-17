/**
 * scriptText.ts — 貼上 / 匯入講稿時,把「看不見但會搞壞提詞」的字元清掉。
 *
 * 為什麼需要(2026-11-16 第十二輪,從網頁與 Word 複製的真實形狀實測):
 *   - U+200B 零寬空格(Notion、Google Docs、各種網站的複製都會夾帶):
 *     卡拉 OK 模式會多出一個**看不見的字**,游標在上面停一拍;
 *     "hello‹ZWSP›world" 被當成同一個字,斷詞與停頓位置都錯。
 *   - U+00A0 不換行空格(Word、網頁 &nbsp;):與一般空格長得一樣,但英文斷詞與換行規則不同。
 *   - U+2028 / U+2029 行與段落分隔符(Word、PDF 複製):textarea 不當作換行,
 *     浮層上整段黏成一行。
 *   - U+FEFF(BOM)、U+00AD 軟連字號、U+2060 詞連接符、方向控制字元:全部是不可見垃圾。
 *
 * 只清這些;不動 U+200D / U+200C(emoji 組合與部分文字系統要用)、全形空格 U+3000(中文縮排)。
 * 不改變可見文字,所以也不會改變「字數」的使用者感受。
 */
// 用跳脫碼寫而不是字面字元:原始碼裡的不可見字元看不出來,也會被編輯器悄悄吃掉
import { stripDisplayHazards } from '@shared/displayText'

const INVISIBLE = /[\u200B\u2060\uFEFF\u00AD\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
const ODD_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F]/g
const LINE_SEPARATORS = /[\u2028\u2029]/g

export function cleanScriptText(text: string): string {
  return stripDisplayHazards(text)
    .replace(/\r\n?/g, '\n')
    .replace(LINE_SEPARATORS, '\n')
    .replace(INVISIBLE, '')
    .replace(ODD_SPACES, ' ')
}
