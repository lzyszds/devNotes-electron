/*
 * 代理工作台主容器（凌霄星轨代理指挥台布局）：
 * - 顶部精简控制条：内核版本与端口徽章 + 可随时启停的状态胶囊 + 配置档下拉/导入合并胶囊 + 分流模式分段器 + 全部测速；
 * - 中间工作区：收拢为四大主视图，零功能遗失地承载原有全部 8 个子页面：
 *   1. 星轨总控（OverviewView：实时分流星轨、内核表盘、平滑速率曲线、核心开关与出口 IP）
 *   2. 策略 · 规则 · 订阅（PoliciesView / RulesView / ProfilesView）
 *   3. 连接 · 抓包 · 统计（ActivityView / MitmView / TrafficView）
 *   4. 设置与日志（SettingsView）
 * - 底部独立悬浮星轨控制坞（零遮挡专用栏），负责四大视图切换。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Check,
  ChevronDown,
  Crosshair,
  Download,
  Layers,
  ListFilter,
  Pencil,
  Settings2,
  SlidersHorizontal,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SpringSegmented,
  StatusShimmerPill,
} from '@/components/ui'
import { UnifiedStageShell } from '@/components/ui/unified'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { platform } from '@/platform'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from './useProxyStore'
import { pushProxyToast, useToastBridge } from './motion/toastBridge'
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

type PrimaryView = 'cockpit' | 'matrix' | 'insights' | 'kernel'
type MatrixSub = 'nodes' | 'rules' | 'subs'
type InsightSub = 'live' | 'mitm' | 'stats'

const DOCK_TABS: Array<{ id: PrimaryView; label: string; icon: LucideIcon }> = [
  { id: 'cockpit', label: '星轨总控', icon: Crosshair },
  { id: 'matrix', label: '策略 · 规则 · 订阅', icon: ListFilter },
  { id: 'insights', label: '连接 · 抓包 · 统计', icon: Activity },
  { id: 'kernel', label: '设置与日志', icon: Settings2 },
]

const ROUTE_OPTIONS: Array<{ value: ProxyRouteMode; label: string }> = [
  { value: 'rule', label: '规则' },
  { value: 'global', label: '全局' },
  { value: 'direct', label: '直连' },
]

export default function ProxyWorkbench() {
  const startSubscription = useProxyStore((s) => s.startSubscription)
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const connections = useProxyStore((s) => s.connections)
  const latency = useProxyStore((s) => s.latency)
  const testingAll = useProxyStore((s) => s.testingAll)
  const testingScope = useProxyStore((s) => s.testingScope)
  const testingProgress = useProxyStore((s) => s.testingProgress)
  const lastBatchSummary = useProxyStore((s) => s.lastBatchSummary)
  const refresh = useProxyStore((s) => s.refresh)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const testAllLatency = useProxyStore((s) => s.testAllLatency)
  const cancelLatencyTest = useProxyStore((s) => s.cancelLatencyTest)
  const { showToast, showErrorToast } = useToast()

  const [view, setView] = useState<PrimaryView>('cockpit')
  const [matrixSub, setMatrixSub] = useState<MatrixSub>('nodes')
  const [insightSub, setInsightSub] = useState<InsightSub>('live')
  const [pendingAction, setPendingAction] = useState('')
  const switching = Boolean(pendingAction)
  const actionInFlight = useRef(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  // 页面常驻保活（切走只是隐藏），订阅只在挂载时挂一次，卸载时断开
  useEffect(() => startSubscription(), [startSubscription])

  /*
   * 可见性通知：本页保活在 DOM 里（切走 display:none），同时主窗口也会被收进托盘。
   * 联合 IntersectionObserver 与 document.visibilitychange 向主进程汇报真实可见态，
   * 不可见时主进程会延迟断开 /connections /logs /traffic 实时流，避免后台空转。
   */
  useEffect(() => {
    const el = rootRef.current
    const bridge = window.electronAPI?.proxySetVisible
    if (!el || !bridge) return
    let intersecting = false
    let lastSent: boolean | null = null
    const emit = () => {
      const next = intersecting && !document.hidden
      if (next === lastSent) return
      lastSent = next
      void bridge(next)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        intersecting = entries.some((entry) => entry.isIntersecting)
        emit()
      },
      { threshold: 0.2 },
    )
    observer.observe(el)
    document.addEventListener('visibilitychange', emit)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', emit)
      if (lastSent !== false) void bridge(false)
    }
  }, [])

  // ⌘K：聚焦当前视图搜索框；没有搜索框时切到「策略组与节点」再聚焦
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current
      if (!root || root.offsetParent === null) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        const hasSearch =
          (view === 'matrix' && (matrixSub === 'nodes' || matrixSub === 'rules')) ||
          (view === 'insights' && insightSub === 'live')
        if (!hasSearch) {
          setView('matrix')
          setMatrixSub('nodes')
        }
        window.setTimeout(() => {
          root.querySelector<HTMLInputElement>('[data-proxy-search] input')?.focus()
        }, 0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, matrixSub, insightSub])

  const routeMode = runtime.routeMode
  const proxyOn = runtime.running
  const profile = activeProfileOf(config)
  const mainGroup = profile?.policyGroups.find(
    (group) => group.id === 'grp-main' || stripEmoji(group.tag) === '节点选择',
  )
  const selectedTag = mainGroup?.selected
  const selectedNode = config.nodes.find((node) => `node-${node.id}` === selectedTag)
  const selectedLatency = selectedTag ? latency[selectedTag] : undefined
  const selectedRegion = selectedNode
    ? selectedNode.regionCode || regionFromFlag(selectedNode.name)
    : ''

  const profileNodeCount = useMemo(() => {
    if (!profile) return config.nodes.length
    return config.nodes.filter(
      (n) => n.sourceId === 'local' || profile.subscriptionIds.includes(n.sourceId),
    ).length
  }, [profile, config.nodes])

  const ruleCount = (profile?.customRules.length ?? 0) + (profile?.ruleSets.length ?? 0)
  const activeConnCount = proxyOn ? connections.filter((c) => !c.closedAt).length : 0

  const devDisabled = Boolean(runtime.devDisabled)
  const runSwitch = async (label: string, action: () => Promise<void>) => {
    if (devDisabled || actionInFlight.current || runtime.busy) return
    actionInFlight.current = true
    setPendingAction(label)
    try {
      await action()
    } catch (error) {
      showErrorToast(error)
      await refresh().catch(() => undefined)
    } finally {
      actionInFlight.current = false
      setPendingAction('')
    }
  }

  const togglePower = () => runSwitch(proxyOn ? '正在停止代理' : '正在启动代理', async () => {
    const api = getProxyWorkbench()
    if (!proxyOn && routeMode === 'direct') await api.setRouteMode('rule')
    const state = proxyOn ? await api.stop() : await api.start()
    if (platform.kind === 'mobile') await refresh()
    else useProxyStore.setState({ runtime: state })
    if (state.running === proxyOn) throw new Error(state.error || '代理状态未改变')
    showToast(state.running ? '代理已启动' : '代理已停止')
  })

  const toggleTun = (enabled: boolean) => runSwitch(proxyOn ? '正在切换 TUN' : '正在保存 TUN 设置', async () => {
    const state = await getProxyWorkbench().setTunEnabled(enabled)
    if (!state.running) showToast(enabled ? '已预选 TUN，下次启动代理时生效' : '已取消预选 TUN')
    else showToast(state.tunActive ? 'TUN 已开启' : 'TUN 已关闭')
  })

  const changeMode = async (mode: ProxyRouteMode) => {
    if (mode === routeMode) return
    try {
      await getProxyWorkbench().setRouteMode(mode)
      await refresh()
    } catch (error) {
      showErrorToast(error)
    }
  }

  const commitProfileRename = async (id: string) => {
    const nextName = renameDraft.trim()
    setRenamingId(null)
    if (!nextName) return
    const target = config.profiles.find((p) => p.id === id)
    if (!target || target.name === nextName) return
    try {
      await getProxyWorkbench().updateProfile(id, { name: nextName })
      await refreshConfig()
      showToast(`配置档已重命名为「${nextName}」`)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const handleJump = (target: 'matrix' | 'insights', sub?: string) => {
    setView(target)
    if (target === 'matrix' && (sub === 'nodes' || sub === 'rules' || sub === 'subs')) {
      setMatrixSub(sub)
    }
    if (target === 'insights' && (sub === 'live' || sub === 'mitm' || sub === 'stats')) {
      setInsightSub(sub)
    }
  }

  /* 全部测速完成后的汇总提示 */
  const shownBatchSeqRef = useRef(0)
  useEffect(() => {
    if (!lastBatchSummary || lastBatchSummary.seq === shownBatchSeqRef.current) return
    shownBatchSeqRef.current = lastBatchSummary.seq
    const scopeText = lastBatchSummary.scope === 'group' ? '当前分组测速' : '全部测速'
    const kindText = lastBatchSummary.kind === 'tcp' ? '（TCP 握手）' : ''
    if (lastBatchSummary.cancelled) {
      pushProxyToast(
        `${scopeText}已停止（已完成 ${lastBatchSummary.done}/${lastBatchSummary.total}）`,
        'info',
      )
    } else if (lastBatchSummary.bestTag && lastBatchSummary.bestMs != null) {
      const node = config.nodes.find((n) => `node-${n.id}` === lastBatchSummary.bestTag)
      const label = node ? stripEmoji(node.name) : lastBatchSummary.bestTag
      pushProxyToast(`${scopeText}完成${kindText}，最快 ${label} ${lastBatchSummary.bestMs} ms`, 'success')
    } else {
      pushProxyToast(`${scopeText}完成${kindText}，${lastBatchSummary.fail} 个节点失败`, 'error')
    }
  }, [lastBatchSummary, config.nodes])

  /* 节点行的复制 / 测速反馈统一交给顶部 Toast */
  const bridgeToast = useToastBridge((s) => s.last)
  const shownSeqRef = useRef(0)
  useEffect(() => {
    if (!bridgeToast || bridgeToast.seq === shownSeqRef.current) return
    shownSeqRef.current = bridgeToast.seq
    if (bridgeToast.kind === 'error') showErrorToast(bridgeToast.message)
    else showToast(bridgeToast.message)
  }, [bridgeToast, showToast, showErrorToast])

  const powerStatus = proxyOn ? '运行中' : routeMode === 'direct' ? '直连模式' : '已停止'
  const statusLabel = devDisabled
    ? '开发模式已禁用'
    : pendingAction || (runtime.busy ? runtime.busyText || '处理中…' : powerStatus)

  return (
    <div
      ref={rootRef}
      className="proxy-v2 relative isolate flex h-full min-h-0 flex-col overflow-hidden"
    >
      <UnifiedStageShell
        showGrid
        intensity="subtle"
        className="h-full min-h-0 flex-1"
      >
      {/* 顶部精简控制条：状态胶囊 + 纯净内核信息 | 轻量配置档 + 无边框模式分段 + 测速 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-2 md:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <StatusShimmerPill
            text={statusLabel}
            color={
              runtime.error && !switching && !runtime.busy
                ? 'var(--cf-danger)'
                : switching || runtime.busy
                  ? 'var(--cf-ochre)'
                  : proxyOn
                    ? 'var(--cf-jade)'
                    : 'var(--cf-faint)'
            }
            busy={switching || runtime.busy || proxyOn}
            disabled={devDisabled || switching || runtime.busy}
            title={
              devDisabled
                ? '开发模式已禁用代理，避免影响生产实例'
                : proxyOn
                  ? '点击停止代理'
                  : '点击启动代理'
            }
            onClick={() => void togglePower()}
          />

          <span className="hidden items-center font-mono text-[11px] text-faint tabular-nums md:inline-flex">
            sing-box {runtime.coreVersion || 'core'} · :{runtime.localPort}
          </span>

          {view !== 'cockpit' && selectedNode && (
            <button
              type="button"
              onClick={() => handleJump('matrix', 'nodes')}
              className="px-tactile hidden min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] text-ink-muted transition-colors hover:bg-wash/70 hover:text-ink xl:inline-flex"
              title="当前主力节点"
            >
              {selectedRegion && <RegionBadge code={selectedRegion} />}
              <span className="max-w-[140px] truncate font-medium text-ink">
                {stripEmoji(selectedNode.name)}
              </span>
              {selectedLatency?.state === 'ok' && selectedLatency.ms != null && (
                <span
                  className="font-mono text-[10.5px] tabular-nums"
                  style={{ color: 'var(--px-jade-ink)' }}
                >
                  {selectedLatency.ms}ms
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 轻量配置档切换 + 导入 */}
          <div className="flex items-center gap-0.5">
            <Popover
              open={profileMenuOpen}
              onOpenChange={(open) => {
                setProfileMenuOpen(open)
                if (!open) setRenamingId(null)
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="px-tactile flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-wash/80"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: proxyOn ? 'var(--px-jade)' : 'var(--cf-accent)' }}
                  />
                  <span className="max-w-[120px] truncate">{profile?.name ?? '未配置'}</span>
                  <span className="font-mono text-[10.5px] text-faint tabular-nums">
                    {profileNodeCount}
                  </span>
                  <ChevronDown
                    size={12}
                    className={cn(
                      'text-faint transition-transform duration-150',
                      profileMenuOpen && 'rotate-180',
                    )}
                  />
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="w-72 overflow-hidden rounded-2xl border-line bg-sheet/95 p-0 shadow-lg backdrop-blur-md"
              >
                <div className="flex items-center justify-between border-b border-line-soft px-3.5 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <Layers size={13} className="text-ink-muted" />
                    <span className="text-[12px] font-semibold text-ink">配置档</span>
                    <span className="font-mono text-[11px] text-faint">
                      ({config.profiles.length})
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-faint">
                    共 {config.nodes.length} 节点
                  </span>
                </div>

                <div className="max-h-56 overflow-y-auto p-1.5">
                  {config.profiles.length === 0 ? (
                    <p className="px-2.5 py-4 text-center text-[12px] text-faint">
                      暂无配置档，请先导入订阅
                    </p>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {config.profiles.map((item) => {
                        const on = item.id === config.activeProfileId
                        const isRenaming = renamingId === item.id
                        if (isRenaming) {
                          return (
                            <form
                              key={item.id}
                              onSubmit={(event) => {
                                event.preventDefault()
                                void commitProfileRename(item.id)
                              }}
                              className="flex items-center gap-1 rounded-xl bg-wash/70 px-2 py-1"
                            >
                              <Input
                                autoFocus
                                value={renameDraft}
                                onChange={(event) => setRenameDraft(event.target.value)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Escape') setRenamingId(null)
                                }}
                                inputSize="xs"
                                className="flex-1"
                                placeholder="配置档名称"
                              />
                              <button
                                type="submit"
                                aria-label="保存名称"
                                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-jade hover:bg-jade-wash"
                              >
                                <Check size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label="取消重命名"
                                onClick={() => setRenamingId(null)}
                                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted hover:bg-wash-strong"
                              >
                                <X size={12} />
                              </button>
                            </form>
                          )
                        }
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              'group flex items-center gap-1.5 rounded-xl px-2.5 py-2 transition-colors',
                              on ? 'bg-cobalt-wash/60 text-ink' : 'hover:bg-wash',
                            )}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                void (async () => {
                                  setProfileMenuOpen(false)
                                  if (on) return
                                  try {
                                    await getProxyWorkbench().setActiveProfile(item.id)
                                    await Promise.all([refreshConfig(), refresh()])
                                    showToast(`已切换配置：${item.name}`)
                                  } catch (error) {
                                    showErrorToast(error)
                                  }
                                })()
                              }
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                            >
                              <span
                                className={cn(
                                  'flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
                                  on ? 'bg-cobalt text-white' : 'border border-line-strong/60',
                                )}
                              >
                                {on && <Check size={10} strokeWidth={3} />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-[13px] font-medium text-ink">
                                  {item.name}
                                </p>
                                <p className="truncate text-[11px] text-faint">
                                  {item.policyGroups.length} 策略组 · {item.customRules.length}{' '}
                                  自定义规则
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              aria-label={`重命名 ${item.name}`}
                              title="重命名"
                              onClick={(event) => {
                                event.stopPropagation()
                                setRenamingId(item.id)
                                setRenameDraft(item.name)
                              }}
                              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint opacity-0 transition hover:bg-wash-strong hover:text-ink group-hover:opacity-100"
                            >
                              <Pencil size={12} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 border-t border-line-soft bg-wash/40 p-2">
                  <Button
                    variant="outline"
                    size="xs"
                    className="w-full"
                    onClick={() => {
                      setProfileMenuOpen(false)
                      setImportOpen(true)
                    }}
                  >
                    <Download size={12} />
                    导入订阅
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    className="w-full"
                    onClick={() => {
                      setProfileMenuOpen(false)
                      handleJump('matrix', 'subs')
                    }}
                  >
                    <SlidersHorizontal size={12} />
                    管理配置
                  </Button>
                </div>
              </PopoverContent>
            </Popover>

            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="px-tactile hidden h-7 cursor-pointer items-center rounded-lg px-2 text-[11.5px] text-ink-muted transition-colors hover:bg-wash/80 hover:text-ink sm:inline-flex"
            >
              导入
            </button>
          </div>

          <span className="h-3.5 w-px bg-line-soft" />

          {/* 分流模式胶囊滑块组件 */}
          <SpringSegmented
            size="sm"
            value={routeMode}
            options={ROUTE_OPTIONS}
            onChange={(mode) => void changeMode(mode)}
            ariaLabel="分流模式"
          />

          {/* 单一主操作：全部测速 / 停止测速 */}
          {testingAll ? (
            <button
              type="button"
              onClick={() => void cancelLatencyTest()}
              aria-label="停止测速"
              className="px-tactile inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium"
              style={{
                background: 'var(--px-gold-soft)',
                color: 'var(--px-gold)',
              }}
            >
              <Zap size={12} />
              <span className="tabular-nums">
                {testingProgress
                  ? `停止 ${testingProgress.done}/${testingProgress.total}`
                  : testingScope === 'group'
                    ? '停止分组测速'
                    : '停止测速'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={config.nodes.length === 0}
              onClick={() => void testAllLatency().catch((error) => showErrorToast(error))}
              className="px-tactile inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                background: 'var(--px-jade-soft)',
                color: 'var(--px-jade-ink)',
              }}
            >
              <Zap size={12} />
              <span>全部测速</span>
            </button>
          )}
        </div>
      </div>

      {/* 主视图工作区 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-proxy-search>
        {view === 'cockpit' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-2.5">
            <OverviewView
              onTogglePower={() => void togglePower()}
              pendingAction={pendingAction}
              onToggleTun={toggleTun}
              onJump={handleJump}
            />
          </div>
        )}

        {view === 'matrix' && (
          <div className="px-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center px-4 pt-2.5 pb-2 md:px-5">
              <SpringSegmented
                size="sm"
                value={matrixSub}
                onChange={setMatrixSub}
                ariaLabel="策略与规则视图切换"
                options={[
                  { value: 'nodes', label: `策略组与节点 · ${profileNodeCount}` },
                  { value: 'rules', label: `分流规则 · ${ruleCount}` },
                  { value: 'subs', label: `订阅与配置档 · ${config.subscriptions.length}` },
                ]}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {matrixSub === 'nodes' && <PoliciesView latency={latency} />}
              {matrixSub === 'rules' && <RulesView />}
              {matrixSub === 'subs' && <ProfilesView />}
            </div>
          </div>
        )}

        {view === 'insights' && (
          <div className="px-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center px-4 pt-2.5 pb-2 md:px-5">
              <SpringSegmented
                size="sm"
                value={insightSub}
                onChange={setInsightSub}
                ariaLabel="连接与统计视图切换"
                options={[
                  { value: 'live', label: `活动连接 · ${activeConnCount}` },
                  { value: 'mitm', label: '抓包改写 (MITM)' },
                  { value: 'stats', label: '流量统计' },
                ]}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {insightSub === 'live' && <ActivityView />}
              {insightSub === 'mitm' && <MitmView />}
              {insightSub === 'stats' && <TrafficView />}
            </div>
          </div>
        )}

        {view === 'kernel' && (
          <div className="px-view-in min-h-0 flex-1 overflow-hidden pt-2.5">
            <SettingsView onToggleTun={toggleTun} switching={switching} />
          </div>
        )}
      </div>

      </UnifiedStageShell>

      {/* 底部真正悬浮的星轨控制坞（不独占底部布局高度） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3">
        <nav
          aria-label="代理中心主导航"
          className="px-dock pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1 scrollbar-hide"
        >
          {DOCK_TABS.map((tab) => {
            const on = tab.id === view
            const Icon = tab.icon
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => setView(tab.id)}
                className="px-tactile flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11.5px] whitespace-nowrap"
                style={{
                  background: on ? 'var(--px-jade-soft)' : 'transparent',
                  color: on ? 'var(--px-jade-ink)' : 'var(--cf-muted)',
                  border: on ? '1px solid var(--px-border-jade)' : '1px solid transparent',
                  fontWeight: on ? 600 : 400,
                }}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </nav>
      </div>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        busy={importBusy}
        onAddSubscription={async (input: {
          url: string
          name: string
          format: SubscriptionFormat
        }) => {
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
