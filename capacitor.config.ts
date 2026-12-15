import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.devnotes.app',
  appName: 'devNotes',
  webDir: 'dist',
  android: {
    // 允许用 chrome://inspect 调试 WebView
    webContentsDebuggingEnabled: true,
    // 保留默认 https://localhost 安全上下文（供相机扫一扫 getUserMedia 使用），同时放行访问局域网 http://192.168.x.x 电脑端服务
    allowMixedContent: true,
  },
}

export default config
