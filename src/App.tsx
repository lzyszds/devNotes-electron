import { platform } from './platform'
import { useState, useEffect, useRef } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import DashboardLayout from './components/layout/DashboardLayout'
import Stats from './pages/Stats'
import { NotesProvider } from './context/NotesContext'
import { TranslateProvider } from './context/TranslateContext'
import { ContextMenuProvider } from './components/ui/ContextMenu'
import { ToastProvider } from './components/ui/Toast'
import { pushTranslateRequest } from './utils/translateInbox'
import { dlog } from './utils/debugLog'
import { TranslateBridge } from './components/bridge/TranslateBridge'
import { recordDailyUse, recordToolUse } from './utils/usageLog'
import {
  computerSuiteId,
  computerSuiteLegacyIds,
  jsonToolboxAliases,
} from './types'
import { requestJsonToolboxMode } from './components/tools/JsonToolbox'
import { useUiPrefsStore } from './store/uiPrefsStore'
import { dismissAppSplash, setAppSplashProgress } from './utils/splash'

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

export type ViewMode = 'dashboard' | 'stats'

function normalizeUsageStats(raw: Record<string, unknown> | null | undefined): Record<string, number> {
  const saved: Record<string, number> = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const n = Number(value)
      if (Number.isFinite(n) && n > 0) saved[key] = n
    }
  }
  // 旧 json 三件套的计数合并进工具箱，排行里才不会凭空丢历史
  let legacy = 0
  for (const key of Object.keys(jsonToolboxAliases)) {
    legacy += saved[key] ?? 0
    delete saved[key]
  }
  if (legacy > 0) saved['json-toolbox'] = (saved['json-toolbox'] ?? 0) + legacy
  // 原电脑配置四小工具已成 sys-suite 大模块的子工具：旧计数合并到套件名下
  let sysLegacy = 0
  for (const key of computerSuiteLegacyIds) {
    sysLegacy += saved[key] ?? 0
    delete saved[key]
  }
  if (sysLegacy > 0) {
    saved[computerSuiteId] = (saved[computerSuiteId] ?? 0) + sysLegacy
  }
  return saved
}

function App() {
  const [viewMode, setViewMode] = useState<ViewMode>('dashboard')
  const [activeTabId, setActiveTabId] = useState<string>('markdown-notes')

  const usageStatsRaw = useUiPrefsStore((s) => s.usageStats)
  const setUsageStatsStore = useUiPrefsStore((s) => s.setUsageStats)
  const usageStats = normalizeUsageStats(usageStatsRaw)

  // 固化全局唯一的 Notion 极简暖灰阶工作台，彻底移除 dark 与多主题切换。
  // fehelper-theme 旧 key 由 uiPrefsStore.adoptLegacy 统一 purge，这里不再单独 removeItem。
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('dark')
    root.setAttribute('data-theme', 'notion-warm')
    // 框架就绪后进入笔记模块懒加载阶段；非笔记首页则直接收起遮罩
    if (viewMode === 'dashboard' && activeTabId === 'markdown-notes') {
      setAppSplashProgress(0.36, '正在加载笔记引擎…', 0.68)
    } else {
      dismissAppSplash(true)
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

  const tallyTool = (toolId: string) => {
    const next = {
      ...usageStats,
      [toolId]: (usageStats[toolId] || 0) + 1,
    }
    setUsageStatsStore(next)
    // 统计页的时效性内容（趋势 / 今日用量 / 连续天数 / 最近使用）靠这两笔日志
    recordDailyUse()
    recordToolUse(toolId)
  }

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

    setActiveTabId(toolId)
    setViewMode('dashboard')
  }

  openToolRef.current = openTool

  const navigateToDashboard = () => setViewMode('dashboard')
  const navigateToStats = () => setViewMode('stats')

  const navigateToNotes = () => {
    setActiveTabId('markdown-notes')
    setViewMode('dashboard')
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
                <Stats
                  usageStats={usageStats}
                  onBack={navigateToDashboard}
                  onOpenTool={openTool}
                />
              </div>
            )}

            {viewMode === 'dashboard' && (
              <DashboardLayout
                activeTabId={activeTabId || 'markdown-notes'}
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
