/**
 * 去掉開頭的 UTF-8 BOM（U+FEFF）。
 *
 * Windows 上的記事本（舊版）、PowerShell 5 的 `Out-File -Encoding utf8` 都會在檔頭寫 BOM；
 * `JSON.parse` 遇到它會直接丟 "Unexpected token"，結果是「手改過的 settings.json 整份被當成壞檔」、
 * 「用記事本打開再存回去的備份檔匯入失敗」（第十二輪 P3-3）。
 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}
