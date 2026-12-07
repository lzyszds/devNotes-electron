/*
 * 代理工作台主容器：40px 细条 + 左侧 208px 导航 + 右侧视图画布。
 *
 * 导航直接复用 WorkspaceTreePanel 的骨架（宽度、底色、发丝线）而不是再包一层
 * ResizablePanel：这里的左栏是固定的「视图切换」，不是可拖拽的文档树，
 * 拖宽一条只有七个入口的导航没有意义，反而多一个要持久化的状态。
 */
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  ChartColumn,
  FileText,
  Loader2,
  Power,
  Radar,
  RefreshCw,
  Search,
  Server,
  Settings2,
  Terminal,
  Waypoints,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Segmented, ToolBadge, ToolShell } from '@/components/ui'
import Tooltip from '@/components/ui/Tooltip'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { WorkspaceSidebar, WorkspaceTreePanel, WorkspaceListPanel } from '@/components/layout/WorkspaceSidebar'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { useProxyStore } from './useProxyStore'
import OverviewView from './views/OverviewView'
import PoliciesView from './views/PoliciesView'
import ActivityView from './views/ActivityView'
import RulesView from './views/RulesView'
import MitmView from './views/MitmView'
import ProfilesView from './views/ProfilesView'
import SettingsView from './views/SettingsView'
import TrafficView from './views/TrafficView'
import ImportDialog from './components/ImportDialog'
import type { ProxyRouteMode, SubscriptionFormat } from './proxyTypes'

type ViewId = 'overview' | 'policies' | 'activity' | 'rules' | 'mitm' | 'profiles' | 'settings' | 'traffic'

const NAV: Array<{ id: ViewId; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: '概览', icon: BarChart3 },
  { id: 'policies', label: '策略组', icon: Waypoints },
  { id: 'activity', label: '活动连接', icon: Activity },
  { id: 'rules', label: '规则', icon: FileText },
  { id: 'mitm', label: '抓包与改写', icon: Radar },
  { id: 'profiles', label: '订阅与配置', icon: Server },
  { id: 'traffic', label: '流量统计', icon: ChartColumn },
  { id: 'settings', label: '设置与日志', icon: Settings2 },
]

const ROUTE_OPTIONS: Array<{ value: ProxyRouteMode; label: string }> = [
  { value: 'rule', label: '规则' },
  { value: 'global', label: '全局' },
  { value: 'direct', label: '直连' },
]

/** 这些视图顶部有搜索框，⌘K 落到这里；其余视图退到导航树顶部的全局搜索 */
const SEARCHABLE_VIEWS: ViewId[] = ['policies', 'activity', 'rules']

export default function ProxyWorkbench() {
  const startSubscription = useProxyStore((s) => s.startSubscription)
  const runtime = useProxyStore((s) => s.runtime)
  const refresh = useProxyStore((s) => s.refresh)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()

  const [view, setView] = useState<ViewId>('overview')
  const [switching, setSwitching] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [navQuery, setNavQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // 页面常驻保活（切走只是隐藏），订阅只在挂载时挂一次，卸载时断开
  useEffect(() => startSubscription(), [startSubscription])

  /*
   * 可见性通知 + 回到概览。
   *
   * 本页被保活在 DOM 里（切走只是 display:none），不会卸载，所以不能用挂载/卸载判断。
   * 用 IntersectionObserver 观察根节点的可见性：
   * - 切走（不可见）→ 告诉主进程别再推高频 connections/traffic；
   * - 切回（重新可见）→ 不仅打开推送，还把子视图重置回「概览」。
   *   否则从笔记等页切回来会停在上次的策略组/规则页，感觉像「找不到概览入口」。
   */
  useEffect(() => {
    const el = rootRef.current
    const bridge = window.electronAPI?.proxySetVisible
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting)
        void bridge?.(visible)
        if (visible) setView('overview')
      },
      // 需要几乎整块可见才算「进了代理页」，避免切换瞬间的临界闪烁触发重置
      { threshold: 0.2 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 快捷键必须确认本页可见：在写笔记时按 ⌘K 不该把焦点抢到代理搜索框
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current
      if (!root || root.offsetParent === null) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        // 有搜索框的视图先切内容区搜索；没有就聚焦导航树搜索
        if (!SEARCHABLE_VIEWS.includes(view)) setView('policies')
        window.setTimeout(() => {
          const target = root.querySelector<HTMLInputElement>('[data-proxy-search] input')
          const input = target ?? searchRef.current
          input?.focus()
          input?.select()
        }, 0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view])

  const routeMode = runtime.routeMode
  const proxyOn = runtime.running

  const togglePower = async () => {
    if (switching || runtime.busy) return
    setSwitching(true)
    try {
      const api = getProxyWorkbench()
      if (proxyOn) {
        await api.stop()
        showToast('代理已停止，系统网络恢复直连')
      } else {
        if (routeMode === 'direct') await api.setRouteMode('rule')
        await api.start()
        showToast('代理已启动')
      }
    } catch (error) {
      showErrorToast(error)
    } finally {
      setSwitching(false)
      await refresh().catch(() => undefined)
    }
  }

  const changeMode = async (mode: ProxyRouteMode) => {
    if (mode === routeMode) return
    try {
      await getProxyWorkbench().setRouteMode(mode)
      await refresh()
    } catch (error) {
      showErrorToast(error)
    }
  }

  const copyTerminal = async () => {
    const port = runtime.localPort
    const text = `export https_proxy=http://127.0.0.1:${port} http_proxy=http://127.0.0.1:${port} all_proxy=socks5://127.0.0.1:${port}`
    const ok = await copyText(text)
    showToast(ok ? `已复制终端代理命令（HTTP / SOCKS5 :${port}）` : '复制失败', ok ? 'default' : 'error')
  }

  const statusTone = switching || runtime.busy ? 'amber' : proxyOn ? 'emerald' : 'brand'
  const statusLabel = runtime.busy
    ? runtime.busyText || '处理中…'
    : switching
      ? '切换中…'
      : proxyOn
        ? `运行中 · :${runtime.localPort}`
        : routeMode === 'direct'
          ? '直连模式'
          : '已停止'

  // 概览不受搜索过滤影响：它是本页的「首页 / 返回入口」，任何时候都得能点回去
  const navItems = NAV.filter(
    (item) => item.id === 'overview' || !navQuery.trim() || item.label.includes(navQuery.trim()),
  )
  const active = NAV.find((item) => item.id === view) ?? NAV[0]

  return (
    <div ref={rootRef} className="h-full min-h-0">
      <ToolShell
        icon={proxyOn ? Zap : Server}
        iconTone={proxyOn ? 'brand' : 'muted'}
        title="网络代理"
        scroll={false}
        /* 顶栏铺一层与右侧内容面板同色的底，消除「顶栏偏灰、内容偏白」的色差；
           同时去掉给窗口按钮预留的 200px，让操作按钮贴右 */
        headerClassName="bg-white/55"
        noActionsReserve
        badge={
          <div className="flex min-w-0 items-center gap-1.5">
            <ToolBadge tone={statusTone} pulse={proxyOn && !switching}>
              {statusLabel}
            </ToolBadge>
            {runtime.tunActive && <ToolBadge tone="amber" className="hidden sm:inline-flex">TUN</ToolBadge>}
            {runtime.mitmActive && <ToolBadge tone="brand" className="hidden sm:inline-flex">MITM</ToolBadge>}
          </div>
        }
        actions={
          <>
            <Segmented value={routeMode} options={ROUTE_OPTIONS} onChange={(mode) => void changeMode(mode)} />
            <Tooltip content={proxyOn ? '停止代理' : '启动代理'}>
              <button
                type="button"
                onClick={() => void togglePower()}
                disabled={switching || runtime.busy}
                aria-pressed={proxyOn}
                aria-label={proxyOn ? '停止代理' : '启动代理'}
                className={cn(
                  'flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                  proxyOn
                    ? 'border-jade/30 bg-jade-wash text-jade hover:brightness-[0.97]'
                    : 'border-notion-200 bg-white text-notion-muted hover:text-notion-ink',
                )}
              >
                {switching || runtime.busy ? <Loader2 size={15} className="animate-spin" /> : <Power size={15} />}
              </button>
            </Tooltip>
            <Tooltip content="复制终端代理命令">
              <button type="button" onClick={() => void copyTerminal()} aria-label="复制终端代理命令" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-notion-muted hover:bg-notion-150 hover:text-notion-ink">
                <Terminal size={15} />
              </button>
            </Tooltip>
            <Tooltip content="导入订阅或节点">
              <button type="button" onClick={() => setImportOpen(true)} aria-label="导入" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-notion-muted hover:bg-notion-150 hover:text-notion-ink">
                <RefreshCw size={15} />
              </button>
            </Tooltip>
          </>
        }
      >
        {/*
         * 与代码片段 / 笔记页保持同一套骨架：WorkspaceSidebar 自身不带边框圆角，
         * 侧栏与内容区直接平铺在 ToolShell 里（不再自绘一张「卡片套画布」的外壳），
         * 右侧用 WorkspaceListPanel 的 h-11 列表头，视觉上才和别的模块一致。
         */}
        <WorkspaceSidebar>
          <WorkspaceTreePanel
            open
            title="代理工作台"
            action={
              <span className="font-mono text-[11px] text-notion-faint tabular-nums">{proxyOn ? 'ON' : 'OFF'}</span>
            }
          >
            <div className="relative mb-2 flex items-center">
              <Search size={14} className="pointer-events-none absolute left-2.5 text-notion-faint" />
              <input
                ref={searchRef}
                value={navQuery}
                onChange={(event) => setNavQuery(event.target.value)}
                placeholder="搜索视图 · ⌘K"
                aria-label="搜索视图"
                className="h-8 w-full rounded-lg border border-notion-200 bg-white pr-2 pl-8 text-[13px] text-notion-ink outline-none placeholder:text-notion-faint focus:ring-2 focus:ring-notion-300"
              />
            </div>
            <nav aria-label="代理工作台视图" className="space-y-0.5">
              {navItems.map((item) => {
                const selected = item.id === view
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setView(item.id)
                      // 点导航即视为「离开搜索」：清掉搜索词，免得切视图后别的项还被过滤藏着
                      setNavQuery('')
                    }}
                    aria-current={selected ? 'page' : undefined}
                    className={cn(
                      'flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] transition-colors',
                      selected
                        ? 'bg-notion-150 font-semibold text-notion-ink'
                        : 'font-medium text-notion-muted hover:bg-notion-100 hover:text-notion-ink',
                    )}
                  >
                    <item.icon size={15} className={selected ? 'text-notion-ink' : 'text-notion-faint'} />
                    {item.label}
                  </button>
                )
              })}
            </nav>
            {runtime.error && (
              <p className="mt-2 rounded-md bg-danger-wash px-2 py-1.5 text-[11.5px] leading-relaxed break-all text-danger">
                {runtime.error}
              </p>
            )}
          </WorkspaceTreePanel>

          <WorkspaceListPanel
            // 每个视图根容器自带内边距与滚动，这里清掉列表默认内边距，避免双重留白把内容挤窄
            bodyClassName="p-0 space-y-0 overflow-hidden"
            header={
              <div className="flex min-w-0 items-center gap-2">
                <active.icon size={15} className="shrink-0 text-notion-muted" />
                <span className="truncate text-[14px] font-semibold text-notion-ink">{active.label}</span>
              </div>
            }
          >
            <div className="proxy-view flex h-full min-h-0 flex-col" data-proxy-search>
              {view === 'overview' && <OverviewView />}
              {view === 'policies' && <PoliciesView />}
              {view === 'activity' && <ActivityView />}
              {view === 'rules' && <RulesView />}
              {view === 'mitm' && <MitmView />}
              {view === 'profiles' && <ProfilesView />}
              {view === 'traffic' && <TrafficView />}
              {view === 'settings' && <SettingsView />}
            </div>
          </WorkspaceListPanel>
        </WorkspaceSidebar>
      </ToolShell>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        busy={importBusy}
        onAddSubscription={async (input: { url: string; name: string; format: SubscriptionFormat }) => {
          setImportBusy(true)
          try {
            await getProxyWorkbench().addSubscription({
              url: input.url,
              name: input.name || undefined,
              format: input.format,
            })
            await refreshConfig()
            showToast('订阅已添加')
            return true
          } catch (error) {
            showErrorToast(error)
            return false
          } finally {
            setImportBusy(false)
          }
        }}
        onAddNodes={async (links) => {
          setImportBusy(true)
          try {
            await getProxyWorkbench().addNodes(links)
            await refreshConfig()
            showToast('节点已添加')
            return true
          } catch (error) {
            showErrorToast(error)
            return false
          } finally {
            setImportBusy(false)
          }
        }}
      />
    </div>
  )
}
