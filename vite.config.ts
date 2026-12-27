import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'
import path from 'path'

// 移动端(Capacitor)只需要 Web 产物，跳过 Electron 主进程打包
const isCapacitorBuild = process.env.BUILD_TARGET === 'capacitor'

// 原生模块（.node 二进制）不能进打包器，必须保持外部依赖
/*
 * ws 也走 external：主进程的 Clash API 客户端要连 127.0.0.1 的 WebSocket，
 * 打包器把它内联会对 Node 的 net/tls 内建产生兼容噪音，交给 node_modules 直接 require 更稳。
 */
const external = ['electron', 'ws', 'electron-capture-kit', /^@xitanggg\//, /^@arcships\//]

/*
 * 主进程 / preload 只在正式构建时压缩、关掉 sourcemap。
 * 开发态保持可读：主进程崩了要能对上行号。正式包里 main.js 约 1.5MB 未压缩
 * JS，oxc 能收到一半左右，map 也不会被打进安装包。
 *
 * 必须用 oxc 而不是 esbuild：Vite 8 把 transformWithEsbuild 拆出去了，
 * 项目没装 esbuild，minify: 'esbuild' 会在 closeBundle 直接构建失败。
 */
const isDev = process.env.NODE_ENV === 'development'

/*
 * 开发实例与已安装的打包版共用同一个 appId（com.devnotes.app），两边各自 userData，
 * 但都会去改「系统级」的东西（系统代理、全局快捷键、托盘）。主进程根据 VITE_DEV_SERVER_URL
 * 判断自己是不是开发实例（见 electron/main.ts 的 isDevInstance），这里只补一句说明：
 * 该变量由 vite-plugin-electron 注入到子进程环境，不会写进用户环境。
 */

const electronPlugins = [
  electron([
    {
      entry: 'electron/main.ts',
      onstart(options) {
        options.startup()
      },
      vite: {
        build: {
          sourcemap: isDev,
          minify: isDev ? false : 'oxc',
          outDir: 'dist-electron',
          rollupOptions: {
            external
          }
        }
      }
    },
    {
      entry: 'electron/preload.ts',
      onstart(options) {
        options.reload()
      },
      vite: {
        build: {
          sourcemap: isDev,
          minify: isDev ? false : 'oxc',
          outDir: 'dist-electron',
          rollupOptions: {
            external: ['electron']
          }
        }
      }
    }
  ]),
  renderer()
]

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(isCapacitorBuild ? [] : electronPlugins)],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  optimizeDeps: {
    // NotesTool 走 lazy() 边界，预打包可避免首次进入笔记页触发依赖发现 → 整页 reload。
    // shiki 只列用到的那几个子路径：`shiki/langs` 带着 242 个动态 import，
    // 交给预打包代价过大，让它留在按需加载那条路上。
    include: [
      'cherry-markdown',
      '@milkdown/kit',
      '@milkdown/plugin-highlight',
      'shiki/core',
      'shiki/themes',
      'shiki/engine/javascript',
    ]
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    commonjsOptions: {
      include: [/cherry-markdown/, /node_modules/]
    }
  },
  server: {
    proxy: {
      '/api/gtx-translate-html': {
        target: 'https://translate-pa.googleapis.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/gtx-translate-html/, '/v1/translateHtml'),
      },
      '/api/gtx-element-html': {
        target: 'https://translate.google.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/gtx-element-html/, '/translate_a/elementHtml'),
      },
      '/api/gtx-single': {
        target: 'https://translate.googleapis.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/gtx-single/, '/translate_a/single'),
      },
    },
  },
})
