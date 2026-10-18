import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // Mac 私有擷取排除的編譯期旗標。Mac App Store 建置:AI_TP_DISTRIBUTION=mas → false,
    // 相關動態 import 與私有符號字串整段刪除(scripts/check-mas-build.mjs 會驗證)。
    define: {
      __PRIVATE_CAPTURE_API__: JSON.stringify(process.env.AI_TP_DISTRIBUTION !== 'mas')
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
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    }
  }
})
