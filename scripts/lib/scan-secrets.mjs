// 機敏資訊掃描(純函式,可單元測試)。只回報「檔案:行號:類型」,**絕不回傳或印出命中的值**。
export const PATTERNS = [
  { type: 'openai-style-key', re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { type: 'groq-key', re: /\bgsk_[A-Za-z0-9]{20,}/ },
  { type: 'github-token', re: /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/ },
  { type: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { type: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { type: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { type: 'private-key-block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { type: 'bearer-literal', re: /Bearer [A-Za-z0-9._-]{30,}/ },
  // 寫死的個人家目錄(Windows);示範用的使用者名稱不算
  {
    type: 'personal-windows-path',
    re: /[A-Za-z]:[\\/]+Users[\\/]+(?!someone\b|user\b|username\b|you\b|name\b|Public\b|Default\b|%|\$|\{|<)[A-Za-z0-9_.-]+/i
  }
]

// 這些檔案本來就是「遮罩 / 防護」的測試資料或偵測規則,內含刻意的假金鑰。
export const ALLOWLIST = [
  'src/main/__tests__/observability.test.ts',
  'src/main/__tests__/outboundFetchGuard.test.ts',
  'src/shared/observability.ts',
  'e2e/settings-persistence.spec.ts',
  // 診斷包的隱私測試：刻意放假金鑰與假的使用者路徑，驗證它們不會出現在匯出的 zip 裡
  'src/main/__tests__/diagnosticsBundle.test.ts',
  'e2e/diagnostics-bundle.spec.ts',
  'scripts/lib/scan-secrets.mjs',
  'scripts/lib/__tests__/scan-secrets.test.mjs'
]

const SKIP_EXT = /\.(png|jpe?g|gif|ico|icns|wasm|task|zip|woff2?|ttf|wav|mp3|mp4|webm|lock)$/i

export function scanText(text) {
  const hits = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    for (const { type, re } of PATTERNS) {
      if (re.test(lines[i])) hits.push({ line: i + 1, type })
    }
  }
  return hits
}

export function shouldScan(file) {
  const f = file.replace(/\\/g, '/')
  if (SKIP_EXT.test(f) || f === 'package-lock.json') return false
  return !ALLOWLIST.includes(f)
}