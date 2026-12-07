import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import { installClickRipple } from './utils/clickRipple'
import { loadAiChannel } from './utils/aiChannel'
import { loadTranslateConfig } from './utils/translateConfig'
import { ConfirmDialogHost } from './components/ui/ConfirmDialog'
import { dlog } from './utils/debugLog'
import {
  applyAppTheme,
  DEFAULT_APP_THEME,
  peekStoredAppTheme,
} from './utils/appTheme'
import './index.css'
// 默认毛玻璃主题令牌与光斑（Theme 1）
import './glass.css'
// 马卡龙触感主题覆盖层（Theme 2，严格限定在 html[data-app-theme="macaron"] 下）
import './macaron.css'

/* 把 renderer 的未捕获错误和 unhandled rejection 转发到主进程日志，
 * 这样 WebView 白屏/卡死时，根原因能在主进程控制台里看到。 */
window.addEventListener('error', (e) => {
  dlog('[renderer] uncaught error:', e.message, e.filename, `${e.lineno}:${e.colno}`, e.error?.stack ?? '')
})
window.addEventListener('unhandledrejection', (e) => {
  dlog('[renderer] unhandled rejection:', e.reason?.stack ?? String(e.reason))
})

// 全局按钮点击涟漪：document 级委托装一次就够，所有窗口（主界面/草稿纸/剪贴板）共用这个入口
installClickRipple()

/**
 * 截图框选页、草稿纸小窗、剪贴板面板与主界面共用这个入口。
 *
 * 用 query 参数分流而不是各开一个 html：它们要复用同一套构建与样式，
 * 单独入口会多出几份 Vite 配置，收益不抵。
 */
const params = new URLSearchParams(location.search)
const isCaptureMode = params.has('capture')
const isScratchMode = params.has('scratch')
/*
 * 独立工具窗（?tool=xxx）与「本次运行已经播过启动页」的情况，都直接摘掉遮罩。
 *
 * index.html 的内联脚本只能看见 URL，看不见「这次是第几次加载」；sessionStorage
 * 是同一运行期共享的，所以那条判断放在这里补一刀。必须同步执行且在首帧之前：
 * 遮罩节点此时还在，直接移除不会闪出一帧加载页。
 */
const isToolWindow = params.has('tool')
function removeSplashIfPresent() {
  document.getElementById('app-splash')?.remove()
}
if (isToolWindow) removeSplashIfPresent()
else {
  try {
    if (sessionStorage.getItem('dn-splash-shown') === '1') removeSplashIfPresent()
  } catch {
    /* 存储不可用时照常播放启动页 */
  }
}
const isClipboardMode = params.has('clipboard')

/*
 * 主题必须在任何组件渲染前挂到 <html> 上：React 挂载那一帧就按 data-app-theme
 * 取色，晚一拍就会先画出毛玻璃再跳到马卡龙。uiPrefsStore 的 persist 是异步
 * 水合的，等不到它；peekStoredAppTheme() 会同步读 preload 缓存或 localStorage。
 */
applyAppTheme(peekStoredAppTheme() ?? DEFAULT_APP_THEME)

/*
 * 四种窗口各自按需加载自己的入口。
 *
 * 原先四个入口静态 import 在一起，于是剪贴板面板、草稿纸、截图遮罩这三个
 * 只有几十行界面的小窗，每开一个都要把整个主界面（所有工具的共享依赖）
 * 解析执行一遍 —— 每个小窗多出几十 MB 内存和几百毫秒启动。拆成 lazy 之后
 * 它们只加载自己那一小块。
 */
const App = lazy(() => import('./App'))
const CaptureOverlay = lazy(() => import('./components/capture/CaptureOverlay'))
const ScratchpadApp = lazy(() => import('./components/scratch/ScratchpadApp'))
const ClipboardPanel = lazy(() => import('./components/clipboard/ClipboardPanel'))

// AI 渠道与翻译配置启动时即预加载进内存，打开设置弹窗时可 0ms 秒开渲染。
// 只有主界面用得到，小窗不必为它们各读一遍存储
if (!isCaptureMode && !isScratchMode && !isClipboardMode) {
  void loadAiChannel()
  void loadTranslateConfig()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
    {isCaptureMode ? (
      <CaptureOverlay />
    ) : isScratchMode ? (
      <ScratchpadApp />
    ) : isClipboardMode ? (
      <ClipboardPanel />
    ) : (
      <App />
    )}
    <ConfirmDialogHost />
    </Suspense>
  </React.StrictMode>,
)
