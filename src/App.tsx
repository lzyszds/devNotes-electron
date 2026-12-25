import { platform } from './platform'
import { useState, useEffect, useRef } from 'react'
import { useUiPrefsStore } from './store/uiPrefsStore'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import DashboardLayout from './components/layout/DashboardLayout'
import { NotesProvider } from './context/NotesContext'
import { TranslateProvider } from './context/TranslateContext'
import { ContextMenuProvider } from './components/ui/ContextMenu'
import { ToastProvider } from './components/ui/Toast'
import { clearTranslateInbox, pushTranslateRequest } from './utils/translateInbox'
import { cancelCurrentOcrRun } from './utils/ocrRunStore'
import { dlog } from './utils/debugLog'
import { TranslateBridge } from './components/bridge/TranslateBridge'
import {
  computerSuiteId,
  computerSuiteLegacyIds,
  jsonToolboxAliases,
  shareApps,
  shareSuiteId,
} from './types'
import { requestJsonToolboxMode } from './utils/jsonToolboxBus'
import { recordEvent } from './utils/usageJournal'
import { setAppSplashProgress } from './utils/splash'
import { applyAppTheme } from './utils/appTheme'
import { isRouteReady, preloadRoute } from './utils/routePreload'

/* 统计页只有从侧栏切过去才用得到，首屏不预载它的图表依赖 */

// 桌面端将 IPC 查询缓存限制在应用会话内，持久化偏好仍由 Zustand 管理。
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

/* 统计页按数字展示：存量里可能有旧版字符串，先把能转成数字的挑出来 */
function normalizeUsageStats(raw: Record<string, unknown> | null | undefined): Record<string, number> {
  const saved: Record<string, number> = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const n = Number(value)
      if (Number.isFinite(n) && n > 0) saved[key] = n
    }
  }
  return saved
}

function App() {
  // 移动端首屏直接落到「代理」（移动端底部四项顺序：代理 / 翻译 / 互传 / 笔记）；
  // 桌面端首屏落在「概览」，打开先看今天和最近在做什么
  const [activeTabId, setActiveTabId] = useState<string>(() => {
    const isNarrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
    const requested = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tool') : null
    const initialRoute = requested === 'git-graph' ? 'git-workbench' : requested
    return initialRoute || (platform.kind === 'mobile' || isNarrow ? 'network-proxy' : 'overview')
  })

  /*
   * 外观主题由 uiPrefsStore 持久化（两套：毛玻璃 glass / 马卡龙 macaron）。
   * main.tsx 已在挂载前用同步缓存挂过一次，这里负责水合完成后的
   * 真实来源与之后的即时切换。fehelper-theme 旧 key 由 adoptLegacy 统一 purge。
   */
  const appTheme = useUiPrefsStore((s) => s.appTheme)
  useEffect(() => {
    applyAppTheme(appTheme)
  }, [appTheme])

  useEffect(() => {
    // 普通页面用节点动画入场即可，不需要遮罩；概览首屏启动页由 index.html 的
    // 引擎自检自己走完最短停留，别在这里强行撤掉它
    if (activeTabId === 'markdown-notes') {
      setAppSplashProgress(0.36, '正在加载笔记引擎…', 0.68)
    }
  }, [activeTabId])

  const openToolRef = useRef<(toolId: string, onCommitted?: () => void) => void>(() => {})
  // 递增导航序号：连点多个冷路由时只提交最后一次请求，避免旧 Promise 晚到反写覆盖
  const navSeqRef = useRef(0)
  useEffect(() => {
    const api = platform.native
    if (!api?.onToolOpenRequest) return
    return api.onToolOpenRequest((toolId, options) => {
      // 电脑配置这类「大模块里的某个子工具」：先把子工具选择落进 uiPrefs（DashboardLayout 据此挂载），
      // 再切到模块页 —— 托盘「电脑配置检测」直达就靠这条
      if (options?.suiteSubTool) {
        useUiPrefsStore.getState().setSuiteSubTool(options.suiteSubTool as never)
      }
      // 共享大模块同理：托盘/外部指令可指定直接落到互传或键鼠子应用
      if (options?.shareApp) {
        const match = shareApps.find((app) => app.id === options.shareApp)
        if (match) {
          useUiPrefsStore.getState().setShareApp(match.id)
          toolId = shareSuiteId
        }
      }
      openToolRef.current(toolId)
    })
  }, [])

  /*
   * 截图结果的唯一入口。
   *
   * 主进程只在「渲染层没在听」时才暂存截图；监听一挂好就发 ready 信号，
   * 主进程据此补推暂存的那张，并从此改成直推、不再留缓存。
   * 所以这里只剩一件事：把收到的图放进 translateInbox 队列。翻译页在不在、
   * 加载没加载，这里完全不管 —— 队列是唯一事实源。
   *
   * ⚠️ 不要再加「挂载时主动拉一次」。那一版会让每次刷新页面都把主进程里
   * 残留的上一次截图重新识别一遍（详见 electron/main.ts 的 pendingCapture）。
   */
  useEffect(() => {
    const api = platform.native
    if (!api) return

    const accept = (dataUrl: string, via: string) => {
      if (!dataUrl) return
      dlog(`[app] 收到截图结果（${via}），${Math.round(dataUrl.length / 1024)}KB`)
      pushTranslateRequest({ kind: 'ocr', dataUrl })
    }

    dlog('[app] 订阅 capture:ocr-request')
    const off = api.onCaptureOcrRequest?.((dataUrl) => accept(dataUrl, '推送')) ?? (() => {})
    const offCancelled = api.onCaptureCancelled?.(() => {
      clearTranslateInbox('ocr')
      cancelCurrentOcrRun()
      dlog('[app] 截图已取消，清理 OCR 队列')
    }) ?? (() => {})

    /*
     * 监听挂好之后再告诉主进程。必须是同步的 send：invoke 回来的那张图会
     * 走上面这条推送路，不需要额外的返回值通道。
     */
    api.notifyCaptureOcrReady?.()

    return () => {
      off()
      offCancelled()
    }
  }, [])

  const openTool = (toolId: string, onCommitted?: () => void) => {
    dlog('[app] 切页 →', toolId)
    // 旧 json 三件套的 id 解析成工具箱子模式：快捷键、⌘K、旧数据里的深链接都还能用
    const aliasMode = jsonToolboxAliases[toolId]
    if (aliasMode) {
      requestJsonToolboxMode(aliasMode)
      toolId = 'json-toolbox'
    }
    if (toolId === 'git-graph') toolId = 'git-workbench'
    // 电脑配置四小工具的旧 id 统一落到 sys-suite 大模块：外部深链接不再落空白页
    if (computerSuiteLegacyIds.includes(toolId)) {
      toolId = computerSuiteId
    }
    // 互传 / 键鼠旧 id：先记住要进哪个子应用，再统一落到 share 大模块
    const legacyShareApp = shareApps.find((app) => app.id === toolId)
    if (legacyShareApp) {
      useUiPrefsStore.getState().setShareApp(legacyShareApp.id)
      toolId = shareSuiteId
    }

    const seq = ++navSeqRef.current
    const commitNavigation = () => {
      if (navSeqRef.current !== seq) return
      tallyTool(toolId)
      // 操作流水：记一笔「打开了某模块」，与画布内的点击动作一起构成完整使用轨迹
      recordEvent(toolId, 'open')
      setActiveTabId(toolId)
      onCommitted?.()
    }

    /*
     * 先就绪、再原子切页：
     * - 目标路由（含其嵌套默认子模块）已解析进 EagerLazy 缓存时，0ms 同步提交，
     *   当帧直接渲染真实 DOM 并触发统一的焦散对焦转场；
     * - 首次冷加载尚未预取完成时，保持当前页面与侧栏完整可见（零空白帧），
     *   await preloadRoute 完成后再同帧原子切过去。
     */
    if (isRouteReady(toolId)) {
      commitNavigation()
      return
    }

    void preloadRoute(toolId).then(commitNavigation)
  }

  openToolRef.current = openTool

  const usageStats = normalizeUsageStats(useUiPrefsStore((s) => s.usageStats))
  const setUsageStatsStore = useUiPrefsStore((s) => s.setUsageStats)
  const tallyTool = (toolId: string) => {
    setUsageStatsStore({ ...usageStats, [toolId]: (usageStats[toolId] || 0) + 1 })
  }

  const navigateToNotes = () => {
    openTool('markdown-notes')
  }

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        {/*
        总线消费者常驻在根部：翻译页是 lazy 的，没进过一次就不存在，
        截图结果不能指望它来订阅（见 components/bridge/TranslateBridge）。
      */}
      <TranslateBridge onOpenTool={(toolId) => openToolRef.current(toolId)} />
        <ContextMenuProvider>
          <NotesProvider onFileOpenNavigate={navigateToNotes}>
          <TranslateProvider>
            <DashboardLayout
              activeTabId={activeTabId || 'overview'}
              onOpenTool={openTool}
              onTallyTool={tallyTool}
            />
            </TranslateProvider>
          </NotesProvider>
        </ContextMenuProvider>
      </ToastProvider>
    </QueryClientProvider>
  )
}

export default App
