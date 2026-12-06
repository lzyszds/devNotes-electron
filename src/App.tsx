import { platform } from './platform'
import { Suspense, lazy, startTransition, useState, useEffect, useRef } from 'react'
import { useUiPrefsStore } from './store/uiPrefsStore'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import DashboardLayout from './components/layout/DashboardLayout'
import { NotesProvider } from './context/NotesContext'
import { TranslateProvider } from './context/TranslateContext'
import { ContextMenuProvider } from './components/ui/ContextMenu'
import { ToastProvider } from './components/ui/Toast'
import { pushTranslateRequest } from './utils/translateInbox'
import { dlog } from './utils/debugLog'
import { TranslateBridge } from './components/bridge/TranslateBridge'
import {
  computerSuiteId,
  computerSuiteLegacyIds,
  jsonToolboxAliases,
} from './types'
import { requestJsonToolboxMode } from './utils/jsonToolboxBus'
import { setAppSplashProgress } from './utils/splash'

/* 统计页只有从侧栏切过去才用得到，首屏不预载它的图表依赖 */
const Stats = lazy(() => import('./pages/Stats'))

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
  const [viewMode, setViewMode] = useState<'dashboard' | 'stats'>('dashboard')
  // 首屏落在「概览」而不是直接进笔记：打开应用先看到今天和最近在做什么，再决定去哪
  const [activeTabId, setActiveTabId] = useState<string>('overview')

  // 固化全局唯一的 Notion 极简暖灰阶工作台，彻底移除 dark 与多主题切换。
  // fehelper-theme 旧 key 由 uiPrefsStore.adoptLegacy 统一 purge，这里不再单独 removeItem。
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('dark')
    root.setAttribute('data-theme', 'notion-warm')
    // 普通页面用节点动画入场即可，不需要遮罩；概览首屏启动页由 index.html 的
    // 引擎自检自己走完最短停留，别在这里强行撤掉它
    if (viewMode === 'dashboard' && activeTabId === 'markdown-notes') {
      setAppSplashProgress(0.36, '正在加载笔记引擎…', 0.68)
    }
  }, [viewMode, activeTabId])

  const openToolRef = useRef<(toolId: string) => void>(() => {})
  useEffect(() => {
    const api = platform.native
    if (!api?.onToolOpenRequest) return
    return api.onToolOpenRequest((toolId) => openToolRef.current(toolId))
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

    /*
     * 监听挂好之后再告诉主进程。必须是同步的 send：invoke 回来的那张图会
     * 走上面这条推送路，不需要额外的返回值通道。
     */
    api.notifyCaptureOcrReady?.()

    return off
  }, [])

  const openTool = (toolId: string) => {
    dlog('[app] 切页 →', toolId)
    // 旧 json 三件套的 id 解析成工具箱子模式：快捷键、⌘K、旧数据里的深链接都还能用
    const aliasMode = jsonToolboxAliases[toolId]
    if (aliasMode) {
      requestJsonToolboxMode(aliasMode)
      toolId = 'json-toolbox'
    }
    // 电脑配置四小工具的旧 id 统一落到 sys-suite 大模块：外部深链接不再落空白页
    if (computerSuiteLegacyIds.includes(toolId)) {
      toolId = computerSuiteId
    }

    tallyTool(toolId)
    /*
     * 路由切换必须走 transition。
     *
     * 目标页是 lazy 的：冷缓存（第一次进这个模块）时它会在渲染中挂起。
     * 普通更新下 React 会立刻提交新树、把 Suspense 的占位（白底）铺上来，
     * 这就是「第一次切过去先白一下」。放进 startTransition 后，React 在
     * chunk 加载期间保留当前这一页，加载完成才整屏换过去，中间没有空白帧。
     */
    startTransition(() => {
      setActiveTabId(toolId)
      setViewMode('dashboard')
    })
  }

  openToolRef.current = openTool

  // 统计页入口仍在侧栏；用量记账沿用 uiPrefsStore，这里只负责切视图
  /*
   * 统计页仍是 lazy，但不能套 transition。
   *
   * 过渡更新在等待 chunk 时会保留旧的 DashboardLayout 继续显示，用户点了「统计」
   * 却停在原页面；chunk 到了画布还挂着一层过渡入场（淡入 + 轻微位移），观感不像
   * 换页，像卡了一下。这里要的就是「点下去立刻换页」：瞬间切走，占位与统计页同为
   * 暖灰底，chunk 加载期间是整页纯色而不是白屏。
   */
  const navigateToStats = () => setViewMode('stats')
  const navigateToDashboard = () => setViewMode('dashboard')
  const usageStats = normalizeUsageStats(useUiPrefsStore((s) => s.usageStats))
  const setUsageStatsStore = useUiPrefsStore((s) => s.setUsageStats)
  const tallyTool = (toolId: string) => {
    setUsageStatsStore({ ...usageStats, [toolId]: (usageStats[toolId] || 0) + 1 })
  }

  const navigateToNotes = () => {
    startTransition(() => {
      setActiveTabId('markdown-notes')
      setViewMode('dashboard')
    })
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
            {viewMode === 'stats' && (
              <div className="route-view-enter h-full w-full">
                {/*
                 * 统计页只在「还没被加载过」时才会走到这里（切到它之后 DashboardLayout
                 * 已经卸载、画布空白）。占位不能再是纯白：用统计页自己的暖灰底，
                 * 标题栏位置留一条同色细条，chunk 到达后接上去不跳色。
                 */}
                <Suspense
                  fallback={
                    <div className="h-full w-full bg-notion-150">
                      <div className="h-11" />
                    </div>
                  }
                >
                  <Stats
                    usageStats={usageStats}
                    onBack={navigateToDashboard}
                    onOpenTool={openTool}
                  />
                </Suspense>
              </div>
            )}

            {viewMode === 'dashboard' && (
              <DashboardLayout
                activeTabId={activeTabId || 'overview'}
                onOpenTool={openTool}
                onOpenStats={navigateToStats}
                onTallyTool={tallyTool}
              />
            )}
            </TranslateProvider>
          </NotesProvider>
        </ContextMenuProvider>
      </ToastProvider>
    </QueryClientProvider>
  )
}

export default App
