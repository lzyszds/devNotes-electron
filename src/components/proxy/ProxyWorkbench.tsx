/*
 * 代理工作台主容器。
 *
 * 架构参考 design/proxy-center-redesign：顶部横向视图 Tab + 一张常驻 Master 控制条
 * （大号电源开关 / 当前节点 / 延迟 / 实时速率 / 分流模式 / 全部测速），下方是当前视图。
 * 不再用左侧 64px 图标栏 —— 8 个视图做成顶部可横滚的胶囊 Tab，内容区拿满整个宽度。
 *
 * 为什么电源/模式/测速集中到 MasterBar：这三个是「全局控制」，无论停在哪个子视图都要能
 * 一键操作；分散到各页会让用户先切页再操作。导入这类低频动作仍放顶栏。
 */
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  ChartColumn,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Power,
  Radar,
  Server,
  Settings2,
  Waypoints,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger, ToolBadge, ToolShell } from '@/components/ui'
import Tooltip from '@/components/ui/Tooltip'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from './useProxyStore'
import { formatRate } from './components/proxyFormat'
import SpringSegmented from './components/SpringSegmented'
import { RegionBadge, regionFromFlag, stripEmoji } from './components/TagLabel'
import './proxy-v2.css'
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

type ViewId = 'overview' | 'policies' | 'activity' | 'rules' | 'mitm' | 'profiles' | 'traffic' | 'settings'

const NAV: Array<{ id: ViewId; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: '概览', icon: BarChart3 },
  { id: 'policies', label: '策略组', icon: Waypoints },
  { id: 'activity', label: '活动连接', icon: Activity },
  { id: 'rules', label: '规则', icon: FileText },
  { id: 'mitm', label: '抓包改写', icon: Radar },
  { id: 'profiles', label: '订阅配置', icon: Server },
  { id: 'traffic', label: '流量统计', icon: ChartColumn },
  { id: 'settings', label: '设置日志', icon: Settings2 },
]

const ROUTE_OPTIONS: Array<{ value: ProxyRouteMode; label: string }> = [
  { value: 'rule', label: '规则' },
  { value: 'global', label: '全局' },
  { value: 'direct', label: '直连' },
]

/** 这些视图顶部有搜索框，⌘K 落到这里；其余视图退到「策略组」 */
const SEARCHABLE_VIEWS: ViewId[] = ['policies', 'activity', 'rules']

export default function ProxyWorkbench() {
  const startSubscription = useProxyStore((s) => s.startSubscription)
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const traffic = useProxyStore((s) => s.traffic)
  const latency = useProxyStore((s) => s.latency)
  const testingAll = useProxyStore((s) => s.testingAll)
  const refresh = useProxyStore((s) => s.refresh)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const testAllLatency = useProxyStore((s) => s.testAllLatency)
  const { showToast, showErrorToast } = useToast()

  const [view, setView] = useState<ViewId>('policies')
  const [switching, setSwitching] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)

  // 页面常驻保活（切走只是隐藏），订阅只在挂载时挂一次，卸载时断开
  useEffect(() => startSubscription(), [startSubscription])

  /*
   * 可见性通知：本页保活在 DOM 里（切走 display:none），用 IntersectionObserver
   * 告诉主进程当前是否在前台（后台降频推送），不再强制重置用户停留在哪个子视图。
   */
  useEffect(() => {
    const el = rootRef.current
    const bridge = window.electronAPI?.proxySetVisible
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting)
        void bridge?.(visible)
      },
      { threshold: 0.2 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // ⌘K：聚焦当前视图搜索框；没有就切到策略组再聚焦
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current
      if (!root || root.offsetParent === null) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!SEARCHABLE_VIEWS.includes(view)) setView('policies')
        window.setTimeout(() => {
          root.querySelector<HTMLInputElement>('[data-proxy-search] input')?.focus()
        }, 0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view])

  // 切 Tab 时把激活项滚进可视区（8 个 Tab 在窄窗口会横向溢出）
  useEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>(`[data-seg="${view}"]`)
    el?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
  }, [view])

  const routeMode = runtime.routeMode
  const proxyOn = runtime.running
  const profile = activeProfileOf(config)
  const mainGroup = profile?.policyGroups.find((group) => group.id === 'grp-main' || group.tag === '🚀 节点选择')
  const selectedTag = mainGroup?.selected
  const selectedNode = config.nodes.find((node) => `node-${node.id}` === selectedTag)
  const selectedLatency = selectedTag ? latency[selectedTag] : undefined
  const selectedRegion = selectedNode ? selectedNode.regionCode || regionFromFlag(selectedNode.name) : ''
  const latest = proxyOn ? traffic[traffic.length - 1] : undefined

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

  const statusTone = switching || runtime.busy ? 'amber' : proxyOn ? 'emerald' : 'brand'
  const statusLabel = runtime.busy
    ? runtime.busyText || '处理中…'
    : switching
      ? '切换中…'
      : proxyOn
        ? '运行中'
        : routeMode === 'direct'
          ? '直连模式'
          : '已停止'

  return (
    <div ref={rootRef} className="h-full min-h-0">
      <ToolShell
        icon={proxyOn ? Zap : Server}
        iconTone={proxyOn ? 'brand' : 'muted'}
        title="网络代理"
        scroll={false}
        headerClassName="bg-glass-fill"
        noActionsReserve
        badge={
          <div className="flex min-w-0 items-center gap-1.5">
            <ToolBadge tone={statusTone} pulse={proxyOn && !switching}>
              {statusLabel}
            </ToolBadge>
            {proxyOn && runtime.tunActive && <ToolBadge tone="amber" className="hidden sm:inline-flex">TUN</ToolBadge>}
            {proxyOn && runtime.mitmActive && <ToolBadge tone="brand" className="hidden sm:inline-flex">MITM</ToolBadge>}
          </div>
        }
        actions={
          <Button variant="outline" size="sm" className="h-8 px-3 text-[13px]" onClick={() => setImportOpen(true)}>
            <Download size={14} />
            导入
          </Button>
        }
      >
        <div className="proxy-v2 flex h-full min-h-0 flex-col">
          {/* 视图 Tab 行 + 订阅快速切换 */}
          <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-2.5 pb-2">
            <div ref={tabsRef} className="flex min-w-0 flex-1 items-center overflow-x-auto scrollbar-hide">
              <SpringSegmented
                value={view}
                options={NAV.map((item) => ({ value: item.id, label: item.label, icon: item.icon }))}
                onChange={setView}
              />
            </div>

            {/* 订阅 / 配置档 快速切换 */}
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="px-card flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 text-[12.5px] font-semibold text-ink transition hover:border-line-strong active:scale-95"
                >
                  <span className="h-2 w-2 rounded-full bg-cobalt" />
                  <span className="max-w-[140px] truncate">{profile?.name ?? '未配置'}</span>
                  <span className="font-mono text-[11px] text-faint">{config.nodes.length} 节点</span>
                  <ChevronDown size={13} className="text-faint" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-1.5">
                <p className="px-2 py-1.5 text-[10.5px] font-bold tracking-wider text-faint">切换配置档</p>
                <div className="flex flex-col gap-0.5">
                  {config.profiles.map((item) => {
                    const on = item.id === config.activeProfileId
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          void (async () => {
                            await getProxyWorkbench().setActiveProfile(item.id)
                            await refreshConfig()
                            showToast(`已切换配置：${item.name}`)
                          })()
                        }
                        className="flex items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-wash"
                      >
                        <span className="truncate font-medium text-ink">{item.name}</span>
                        {on && <span className="text-[13px] font-bold text-jade">✓</span>}
                      </button>
                    )
                  })}
                </div>
                <div className="my-1.5 border-t border-line-soft" />
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="h-8 w-full cursor-pointer rounded-lg bg-wash text-[12px] font-semibold text-ink hover:bg-wash-strong"
                >
                  导入订阅 / 节点
                </button>
              </PopoverContent>
            </Popover>
          </div>

          {/* Master 控制条：电源 + 当前节点 + 速率 + 模式 + 全部测速 */}
          <div className="shrink-0 px-5 pb-3">
            <div className="px-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-3.5">
                <Tooltip content={proxyOn ? '停止代理' : '启动代理'}>
                  <button
                    type="button"
                    onClick={() => void togglePower()}
                    disabled={switching || runtime.busy}
                    aria-pressed={proxyOn}
                    aria-label={proxyOn ? '停止代理' : '启动代理'}
                    className={cn('px-power px-well disabled:cursor-not-allowed disabled:opacity-60', proxyOn && 'is-on')}
                  >
                    <span className="px-power-knob">
                      {switching || runtime.busy ? (
                        <Loader2 size={12} className="animate-spin text-ink-muted" />
                      ) : (
                        <Power size={12} className={proxyOn ? 'text-jade' : 'text-faint'} />
                      )}
                    </span>
                  </button>
                </Tooltip>
                <button
                  type="button"
                  onClick={() => {
                    if (view !== 'policies') setView('policies')
                  }}
                  className={cn(
                    'min-w-0 rounded-lg px-1.5 py-0.5 -mx-1.5 text-left transition-colors',
                    view !== 'policies' ? 'cursor-pointer hover:bg-wash/70' : 'cursor-default',
                  )}
                  title={view !== 'policies' ? '点击前往策略组切换节点' : undefined}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {selectedRegion && <RegionBadge code={selectedRegion} />}
                    <span className="truncate text-[13.5px] font-bold text-ink">
                      {selectedNode ? stripEmoji(selectedNode.name) : proxyOn ? '未选择节点' : '代理未运行'}
                    </span>
                    {selectedLatency && selectedLatency.state === 'ok' && (
                      <span
                        className={cn(
                          'px-lat',
                          (selectedLatency.ms ?? 0) <= 120 ? 'fast' : (selectedLatency.ms ?? 0) <= 240 ? 'mid' : 'slow',
                        )}
                      >
                        {selectedLatency.ms} ms
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-3 truncate font-mono text-[11px] text-faint">
                    <span className="truncate">{mainGroup ? stripEmoji(mainGroup.tag) : '—'}</span>
                    <span className="shrink-0 tabular-nums">
                      ↓ {formatRate(latest?.down ?? 0)} · ↑ {formatRate(latest?.up ?? 0)}
                    </span>
                  </div>
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <SpringSegmented value={routeMode} options={ROUTE_OPTIONS} onChange={(mode) => void changeMode(mode)} />
                <Button
                  size="sm"
                  className="h-8 px-3.5 text-[12.5px]"
                  onClick={() => void testAllLatency()}
                  disabled={testingAll || config.nodes.length === 0}
                >
                  {testingAll ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                  全部测速
                </Button>
              </div>
            </div>
          </div>

          {/* 视图本体：外层不套二次滚动与多余内边距，让每个子视图左右边缘与 MasterBar 严格对齐 */}
          <div className="min-h-0 flex-1 overflow-hidden" data-proxy-search>
            <div className="flex h-full min-h-0 flex-col">
              {view === 'overview' && <OverviewView />}
              {view === 'policies' && <PoliciesView latency={latency} />}
              {view === 'activity' && <ActivityView />}
              {view === 'rules' && <RulesView />}
              {view === 'mitm' && <MitmView />}
              {view === 'profiles' && <ProfilesView />}
              {view === 'traffic' && <TrafficView />}
              {view === 'settings' && <SettingsView />}
            </div>
          </div>
        </div>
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
