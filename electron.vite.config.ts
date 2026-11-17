import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execFileSync } from 'child_process'

// 建置編號：CI 可用 AI_TP_BUILD_ID 指定；否則取 git 短雜湊（工作樹有未提交修改時加 -dirty）；都沒有 → 'dev'。
function buildId(): string {
  const fromEnv = process.env.AI_TP_BUILD_ID?.trim()
  if (fromEnv) return fromEnv.slice(0, 40)
  try {
    const sha = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (!/^[0-9a-f]{7,}$/.test(sha)) return 'dev'
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // Mac 私有擷取排除的編譯期旗標。Mac App Store 建置:AI_TP_DISTRIBUTION=mas → false,
    // 相關動態 import 與私有符號字串整段刪除(scripts/check-mas-build.mjs 會驗證)。
    define: {
      __PRIVATE_CAPTURE_API__: JSON.stringify(process.env.AI_TP_DISTRIBUTION !== 'mas'),
      __BUILD_ID__: JSON.stringify(buildId())
    },
    resolve: {
      alias: {
        '@main': resolve(__dirname, 'src/main'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [
      react(),
      tailwindcss(),
      // 只在 dev server:HMR 需要 ws/http localhost;正式建置的 CSP 不含這些
      {
        name: 'dev-csp-connect-src',
        apply: 'serve',
        transformIndexHtml: (html: string) => html.replace('connect-src ', 'connect-src ws://localhost:* http://localhost:* ')
      }
    ],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    }
  }
})
