/*
 * 星轨总控（代理总览指挥台）：
 * - 第一行左侧：TRAFFIC ORBIT 实时分流星轨（本机入站 -> 星盘路由核心 -> 三条真实出口通道 + 秒切节点条）；
 * - 第一行右侧：代理内核精密仪表盘（36 刻度雕刻表盘 + 动态吞吐弧 + 可点击启停内核 + 三格微指标）；
 * - 第二行左侧：实时速率采样平滑样条曲线（窗口累计 + 实时上下行图例 + 峰值读数）；
 * - 第二行右侧：四项核心开关（系统代理 / TUN 增强 / MITM 抓包 / 登录自启）+ 出口 IP 双路检测与活跃流快照。
 *
 * 所有数据均实时来自 useProxyStore 与主进程 IPC，不丢弃原有概览页的任何能力。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Power, RefreshCw } from 'lucide-react'
import { JadeSwitch } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { platform } from '@/platform'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore, type NodeLatency } from '../useProxyStore'
import TrafficChart from '../components/TrafficChart'
import { formatBytes, formatDuration, formatRate } from '../components/proxyFormat'
import { isBuiltinTag, regionFromFlag, stripEmoji } from '../components/TagLabel'
import type { PolicyGroup, ProxyNode } from '../proxyTypes'

interface IpProbe {
  direct: string | null
  proxy: string | null
  probing: boolean
}

interface OrbitPipe {
  id: string
  d: string
  color: string
  cls: string
}

export interface OverviewViewProps {
  onTogglePower?: () => void
  pendingAction: string
  onToggleTun: (on: boolean) => void
  onJump?: (target: 'matrix' | 'insights', sub?: string) => void
}

const MODE_LABEL = {
  rule: '智能规则',
  global: '全局通道',
  direct: '全部直连',
} as const

const DIAL_TICKS = Array.from({ length: 36 }, (_, i) => ({
  i,
  ang: i * 10,
  major: i % 9 === 0,
}))

/** 把 formatRate 结果拆成数值与单位，方便表盘大号数字展示 */
function splitRate(bytesPerSec: number): { value: string; unit: string } {
  if (bytesPerSec <= 0) return { value: '0.00', unit: 'B/s' }
  const text = formatRate(bytesPerSec)
  const parts = text.split(' ')
  if (parts.length >= 2) return { value: parts[0], unit: parts.slice(1).join(' ') }
  return { value: text, unit: 'B/s' }
}

function formatUptimeClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = String(Math.floor(totalSec / 3600)).padStart(2, '0')
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0')
  const s = String(totalSec % 60).padStart(2, '0')
  return `${h}:${m}:${s}`
}

/** 递归解析策略组当前落地节点名称、地区码与延迟 */
function resolveGroupExit(
  group: PolicyGroup | undefined,
  groupMap: Map<string, PolicyGroup>,
  nodeById: Map<string, ProxyNode>,
  latency: Record<string, NodeLatency>,
): { name: string; flag: string; rtt?: number } {
  if (!group) return { name: '未选择节点', flag: 'AUTO' }
  const visited = new Set<string>([group.tag])
  let cur = group.selected
  while (cur) {
    if (cur === 'DIRECT') return { name: '直连 (DIRECT)', flag: 'DIRECT' }
    if (cur === 'REJECT') return { name: '拦截 (REJECT)', flag: 'BLOCK' }
    const node = nodeById.get(cur)
    if (node) {
      const code = node.regionCode || regionFromFlag(node.name) || node.protocol.toUpperCase()
      const lat = latency[cur]
      return {
        name: stripEmoji(node.name),
        flag: code,
        rtt: lat?.state === 'ok' ? lat.ms : undefined,
      }
    }
    if (visited.has(cur)) break
    visited.add(cur)
    cur = groupMap.get(cur)?.selected
  }
  return {
    name: group.type === 'urltest' ? '自动择优' : stripEmoji(group.tag),
    flag: 'AUTO',
  }
}

export default function OverviewView({
  onTogglePower,
  pendingAction,
  onToggleTun,
  onJump,
}: OverviewViewProps) {
  const runtime = useProxyStore((s) => s.runtime)
  const actionLabel = pendingAction || (runtime.busy ? runtime.busyText || '处理中…' : '')
  const switching = Boolean(actionLabel)
  const config = useProxyStore((s) => s.config)
  const traffic = useProxyStore((s) => s.traffic)
  const connections = useProxyStore((s) => s.connections)
  const latency = useProxyStore((s) => s.latency)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()

  const [probe, setProbe] = useState<IpProbe>({ direct: null, proxy: null, probing: false })
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [pipes, setPipes] = useState<OrbitPipe[]>([])

  const orbitRef = useRef<HTMLDivElement>(null)
  const localRef = useRef<HTMLDivElement>(null)
  const routerRef = useRef<HTMLDivElement>(null)
  const exit1Ref = useRef<HTMLButtonElement>(null)
  const exit2Ref = useRef<HTMLButtonElement>(null)
  const exit3Ref = useRef<HTMLButtonElement>(null)
  const sessionStartRef = useRef<number | null>(null)

  const profile = activeProfileOf(config)
  const online = runtime.running
  const devDisabled = Boolean(runtime.devDisabled)

  // 运行计时器：优先用首个流量采样时间，否则记录本次看到 online 的时刻
  useEffect(() => {
    if (!online) {
      sessionStartRef.current = null
      return
    }
    if (sessionStartRef.current === null) {
      sessionStartRef.current = traffic[0]?.t ?? Date.now()
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [online, traffic])

  const groups = profile?.policyGroups ?? []
  const nodeById = useMemo(
    () => new Map(config.nodes.map((node) => [`node-${node.id}`, node])),
    [config.nodes],
  )
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.tag, g])), [groups])
  const visibleGroups = useMemo(
    () => groups.filter((g) => !g.id.startsWith('grp-region-')),
    [groups],
  )

  const mainGroup = useMemo(
    () =>
      visibleGroups.find(
        (g) => g.id === 'grp-main' || stripEmoji(g.tag) === '节点选择',
      ) ?? visibleGroups[0],
    [visibleGroups],
  )

  const secondaryGroup = useMemo(() => {
    const candidates = visibleGroups.filter((g) => g.id !== mainGroup?.id)
    return (
      candidates.find((g) => /流媒体|AI|媒体|国际/i.test(g.tag)) ??
      candidates.find((g) => g.type === 'selector' && !/广告|拦截|直连/.test(g.tag)) ??
      candidates[0]
    )
  }, [visibleGroups, mainGroup])

  const primaryExit = useMemo(
    () => resolveGroupExit(mainGroup, groupMap, nodeById, latency),
    [mainGroup, groupMap, nodeById, latency],
  )
  const secondaryExit = useMemo(
    () => resolveGroupExit(secondaryGroup, groupMap, nodeById, latency),
    [secondaryGroup, groupMap, nodeById, latency],
  )

  // 秒切节点条：取主策略组内前 6 个真实节点（已测出延迟的靠前）
  const quickNodes = useMemo(() => {
    if (!mainGroup) return []
    const items = [...new Set(mainGroup.members)]
      .filter((tag) => !isBuiltinTag(tag) && nodeById.has(tag))
      .map((tag) => ({ tag, node: nodeById.get(tag)! }))
    items.sort((a, b) => {
      const la = latency[a.tag]?.state === 'ok' ? (latency[a.tag].ms ?? 9999) : 9999
      const lb = latency[b.tag]?.state === 'ok' ? (latency[b.tag].ms ?? 9999) : 9999
      return la - lb
    })
    return items.slice(0, 6)
  }, [mainGroup, nodeById, latency])

  const enabledRuleCount = useMemo(() => {
    const customOn = (profile?.customRules ?? []).filter((r) => r.enabled).length
    const setOn = (profile?.ruleSets ?? []).filter((r) => r.enabled).length
    return customOn + setOn
  }, [profile])

  const latest = traffic[traffic.length - 1]
  const startedAt = online ? (traffic[0]?.t ?? sessionStartRef.current ?? 0) : 0
  const windowSeconds =
    traffic.length > 1 ? Math.max(1, Math.round((latest.t - traffic[0].t) / 1000)) : 0
  const totals = useMemo(
    () =>
      traffic.reduce(
        (sum, sample) => ({ up: sum.up + sample.up, down: sum.down + sample.down }),
        { up: 0, down: 0 },
      ),
    [traffic],
  )
  const peaks = useMemo(
    () =>
      traffic.reduce(
        (acc, sample) => ({
          up: Math.max(acc.up, sample.up),
          down: Math.max(acc.down, sample.down),
        }),
        { up: 0, down: 0 },
      ),
    [traffic],
  )

  const activeConns = useMemo(
    () => (online ? connections.filter((item) => !item.closedAt) : []),
    [online, connections],
  )

  const tunWhitelistMode = profile?.tun?.appMode === 'whitelist'
  const tunWhitelistCount = (profile?.tun?.appWhitelist ?? []).filter(
    (item) => item.enabled !== false,
  ).length

  // 动态计算星轨三条贝塞尔光缆路径
  useLayoutEffect(() => {
    const box = orbitRef.current
    const loc = localRef.current
    const rtr = routerRef.current
    const e1 = exit1Ref.current
    const e2 = exit2Ref.current
    const e3 = exit3Ref.current
    if (!box || !loc || !rtr || !e1 || !e2 || !e3) return

    const recompute = () => {
      const sr = box.getBoundingClientRect()
      if (sr.width < 340) {
        setPipes([])
        return
      }
      const pt = (el: HTMLElement, side: 'l' | 'r') => {
        const r = el.getBoundingClientRect()
        return {
          x: (side === 'l' ? r.left : r.right) - sr.left,
          y: r.top + r.height / 2 - sr.top,
        }
      }
      const makeCurve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const mx = (a.x + b.x) / 2
        return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${mx.toFixed(1)} ${a.y.toFixed(1)}, ${mx.toFixed(1)} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
      }
      setPipes([
        { id: 'in', d: makeCurve(pt(loc, 'r'), pt(rtr, 'l')), color: 'var(--px-jade)', cls: 'px-pipe-jade' },
        { id: 'e1', d: makeCurve(pt(rtr, 'r'), pt(e1, 'l')), color: 'var(--px-jade)', cls: 'px-pipe-jade' },
        { id: 'e2', d: makeCurve(pt(rtr, 'r'), pt(e2, 'l')), color: 'var(--px-gold)', cls: 'px-pipe-gold' },
        { id: 'e3', d: makeCurve(pt(rtr, 'r'), pt(e3, 'l')), color: 'var(--cf-faint)', cls: 'px-pipe-gold' },
      ])
    }

    recompute()
    const observer = new ResizeObserver(recompute)
    observer.observe(box)
    return () => observer.disconnect()
  }, [primaryExit.name, secondaryExit.name, online])

  const toggle = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action()
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const quickSelectNode = async (tag: string, name: string) => {
    if (!mainGroup || mainGroup.selected === tag) return
    try {
      await getProxyWorkbench().selectNode(mainGroup.tag, tag)
      await refreshConfig()
      showToast(online ? `已切换至 ${stripEmoji(name)}` : `已预选 ${stripEmoji(name)}，启动代理后生效`)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const probeIp = async () => {
    const query = window.electronAPI?.netInfoPublicIp
    if (!query) {
      if (import.meta.env.DEV) {
        setProbe((current) => ({ ...current, probing: true }))
        window.setTimeout(() => {
          setProbe({
            direct: '114.88.24.19 (CN)',
            proxy: runtime.running ? '103.152.220.41 (JP)' : '114.88.24.19 (直连)',
            probing: false,
          })
        }, 320)
        return
      }
      showToast('当前环境不支持出口 IP 检测', 'error')
      return
    }
    setProbe((current) => ({ ...current, probing: true }))
    try {
      const [direct, proxied] = await Promise.all([query('direct'), query('proxy')])
      setProbe({ direct: direct.ip, proxy: proxied.ip, probing: false })
    } catch (error) {
      setProbe((current) => ({ ...current, probing: false }))
      showErrorToast(error)
    }
  }

  const downNow = online ? (latest?.down ?? 0) : 0
  const upNow = online ? (latest?.up ?? 0) : 0
  const downSplit = splitRate(downNow)
  // 表盘吞吐弧：按当前下行速率相对窗口峰值（下限 2 MB/s）映射弧长
  const dialRatio = online ? Math.max(0.14, Math.min(0.92, downNow / Math.max(peaks.down, 2 * 1024 * 1024))) : 0
  const dialDashOffset = Math.round(421 - dialRatio * 340)

  const kernelStatusBadge = devDisabled
    ? 'DISABLED'
    : switching
      ? 'SYNCING'
      : online
        ? 'RUNNING'
        : 'STANDBY'

  const coreSwitches = [
    {
      key: 'system',
      label: '系统代理',
      sub: runtime.systemProxy ? '已接管 HTTP/SOCKS' : '随内核启停托管',
      on: runtime.systemProxy,
      disabled: true,
      onChange: () => undefined,
    },
    {
      key: 'tun',
      label: 'TUN 增强',
      sub: !online
        ? platform.kind === 'mobile' ? '随 VPN 启动' : profile?.tun.enabled ? '下次启动时生效' : '可预选，下次生效'
        : tunWhitelistMode
          ? tunWhitelistCount > 0
            ? `白名单 ${tunWhitelistCount} 个应用`
            : '白名单（未添加）'
          : '虚拟网卡全流量',
      on: platform.kind === 'mobile' ? runtime.tunActive : Boolean(profile?.tun.enabled),
      disabled: platform.kind === 'mobile' || devDisabled || switching || !profile,
      onChange: onToggleTun,
    },
    {
      key: 'mitm',
      label: 'MITM 抓包',
      sub: online ? 'HTTPS 解密改写' : '先启动代理切换',
      on: online && runtime.mitmActive,
      disabled: runtime.busy || !online,
      onChange: (on: boolean) =>
        void toggle(() => getProxyWorkbench().setMitmEnabled(on), on ? '抓包已开启' : '抓包已关闭'),
    },
    {
      key: 'auto-start',
      label: '登录自启',
      sub: runtime.autoStart ? '开机静默拉起' : '手动启停内核',
      on: runtime.autoStart,
      disabled: devDisabled,
      onChange: (on: boolean) =>
        void toggle(
          () => getProxyWorkbench().setAutoStart(on),
          on ? '下次登录时将自动开启代理' : '已关闭登录时自动开启代理',
        ),
    },
  ]

  return (
    /* 底部留足 pb-20，防止悬浮星轨控制坞（px-dock）遮挡右下角「出口 IP 与活跃流」卡片 */
    <div className="px-view-in flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-4 pt-0.5 pb-20 md:px-5 [scrollbar-gutter:stable]">
      {/* ROW 1: TRAFFIC ORBIT (7 cols) + 代理内核仪表盘 (5 cols) */}
      <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-12">
        {/* LIVE TRAFFIC ORBIT */}
        <div
          data-us-cap="butter"
          className={cn(
            'us-card px-deck-panel px-deck-panel-gold relative flex min-h-[264px] flex-col justify-between overflow-hidden rounded-[20px] p-4 lg:col-span-7',
            online && 'is-linked',
          )}
        >
          <span aria-hidden="true" className="us-corner us-c-tl" />
          <span aria-hidden="true" className="us-corner us-c-tr" />
          <span aria-hidden="true" className="us-corner us-c-bl" />
          <span aria-hidden="true" className="us-corner us-c-br" />
          <div
            className="pointer-events-none absolute inset-0"
            style={{ background: 'var(--px-nebula)' }}
          />

          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  background: online ? 'var(--px-jade)' : 'var(--cf-faint)',
                  boxShadow: online ? '0 0 8px var(--px-jade)' : 'none',
                }}
              />
              <span
                className="font-mono text-[11.5px] font-semibold tracking-wider"
                style={{ color: 'var(--px-gold)' }}
              >
                TRAFFIC ORBIT
              </span>
              <span className="text-[11px] text-ink-muted">实时分流星轨</span>
            </div>
            <span className="px-deck-well rounded-md px-2 py-0.5 font-mono text-[10.5px] text-ink-muted tabular-nums">
              {online ? '已接管系统流量' : '内核已挂起'} · 规则 {enabledRuleCount} 条
            </span>
          </div>

          {/* 3-Stage Topology */}
          <div
            ref={orbitRef}
            className="relative my-3 flex flex-1 items-center justify-between gap-2"
          >
            <svg
              aria-hidden
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            >
              {pipes.map((pipe) => (
                <g key={pipe.id}>
                  <path
                    d={pipe.d}
                    fill="none"
                    stroke={pipe.color}
                    strokeOpacity="0.18"
                    strokeWidth="2.5"
                  />
                  {online && (
                    <path
                      d={pipe.d}
                      fill="none"
                      stroke={pipe.color}
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      className={pipe.cls}
                    />
                  )}
                </g>
              ))}
            </svg>

            {/* Local Inbound */}
            <div
              ref={localRef}
              className="px-deck-card relative z-10 w-[120px] rounded-[14px] p-2.5 sm:w-[138px]"
            >
              <div className="font-mono text-[9.5px] tracking-wider text-faint">LOCAL INBOUND</div>
              <div className="mt-0.5 text-[13px] font-bold text-ink">本机流量</div>
              <div
                className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px]"
                style={{ color: 'var(--px-jade-ink)' }}
              >
                <span>:{runtime.localPort}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[9.5px]"
                  style={{ background: 'var(--px-jade-soft)' }}
                >
                  {online && runtime.tunActive ? 'TUN' : 'HTTP'}
                </span>
              </div>
            </div>

            {/* Central Astrolabe Router */}
            <div
              ref={routerRef}
              className="relative z-10 flex h-[108px] w-[108px] shrink-0 flex-col items-center justify-center rounded-full text-center"
              style={{
                background: 'var(--px-dial-face)',
                border: `1px solid ${online ? 'var(--px-border-jade)' : 'var(--px-border-strong)'}`,
                boxShadow: '0 10px 26px -10px rgba(0,0,0,0.45), var(--px-specular)',
              }}
            >
              <svg
                aria-hidden
                className="px-spin-slow pointer-events-none absolute -inset-[10px] h-[128px] w-[128px]"
                viewBox="0 0 160 160"
                fill="none"
              >
                <circle
                  cx="80"
                  cy="80"
                  r="74"
                  stroke="var(--px-astro)"
                  strokeWidth="1"
                  strokeDasharray="4 8"
                />
                <circle cx="80" cy="80" r="66" stroke="var(--px-border-strong)" strokeWidth="0.75" />
              </svg>
              <span
                className="font-mono text-[9px] tracking-widest"
                style={{ color: 'var(--px-jade-ink)' }}
              >
                ROUTER
              </span>
              <span className="mt-0.5 text-[12px] font-bold text-ink">
                {MODE_LABEL[runtime.routeMode]}
              </span>
              <span className="mt-0.5 font-mono text-[9.5px] text-faint">
                {runtime.routeMode.toUpperCase()}
              </span>
            </div>

            {/* 3 Clean Exit Channels */}
            <div className="relative z-10 flex w-[160px] flex-col gap-2 sm:w-[192px]">
              <button
                ref={exit1Ref}
                type="button"
                onClick={() => onJump?.('matrix', 'nodes')}
                className="px-deck-card px-tactile cursor-pointer rounded-[13px] px-3 py-2 text-left"
                style={{ borderColor: 'var(--px-border-jade)' }}
              >
                <div className="flex justify-between font-mono text-[10px]">
                  <span style={{ color: 'var(--px-jade-ink)' }}>
                    {mainGroup ? stripEmoji(mainGroup.tag) : '主力通道'}
                  </span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--px-jade)' }}>
                    {primaryExit.rtt != null ? `${primaryExit.rtt} ms` : '—'}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11.5px] font-semibold text-ink">
                  {primaryExit.flag} · {primaryExit.name}
                </div>
              </button>

              <button
                ref={exit2Ref}
                type="button"
                onClick={() => onJump?.('matrix', 'nodes')}
                className="px-deck-card px-tactile cursor-pointer rounded-[13px] px-3 py-2 text-left"
              >
                <div className="flex justify-between font-mono text-[10px]">
                  <span style={{ color: 'var(--px-gold)' }}>
                    {secondaryGroup ? stripEmoji(secondaryGroup.tag) : '分流策略'}
                  </span>
                  <span className="text-ink-muted tabular-nums">
                    {secondaryExit.rtt != null ? `${secondaryExit.rtt} ms` : '—'}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11.5px] font-medium text-ink">
                  {secondaryExit.flag} · {secondaryExit.name}
                </div>
              </button>

              <button
                ref={exit3Ref}
                type="button"
                onClick={() => onJump?.('matrix', 'rules')}
                className="px-deck-card px-tactile cursor-pointer rounded-[13px] px-3 py-2 text-left"
              >
                <div className="flex justify-between font-mono text-[10px]">
                  <span className="text-faint">国内直连</span>
                  <span className="text-ink-muted tabular-nums">DIRECT</span>
                </div>
                <div className="mt-0.5 truncate text-[11.5px] font-medium text-ink">
                  {probe.direct ? `DIRECT · ${probe.direct}` : 'DIRECT · 本地直连出站'}
                </div>
              </button>
            </div>
          </div>

          {/* Quick Node Swap Ribbon：允许换行避免窄屏右侧节点标签被截断 */}
          <div
            className="relative z-10 flex flex-wrap items-center gap-1.5 pt-2.5"
            style={{ borderTop: '1px dashed var(--px-border)' }}
          >
            <span className="shrink-0 font-mono text-[10.5px] text-faint">秒切节点</span>
            {quickNodes.length === 0 ? (
              <span className="text-[11px] text-faint">导入订阅后可在此一键切换节点</span>
            ) : (
              quickNodes.map(({ tag, node }) => {
                const isSelected = mainGroup?.selected === tag
                const code = node.regionCode || regionFromFlag(node.name) || node.protocol.toUpperCase()
                const lat = latency[tag]
                const cleanName = stripEmoji(node.name).replace(/^(日用|高级)\s*专线\s*/, '')
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => void quickSelectNode(tag, node.name)}
                    className="px-tactile shrink-0 cursor-pointer rounded-full px-2.5 py-0.5 font-mono text-[10.5px] tabular-nums"
                    style={{
                      background: isSelected ? 'var(--px-jade-soft)' : 'var(--px-well-bg)',
                      border: `1px solid ${isSelected ? 'var(--px-border-jade)' : 'var(--px-border)'}`,
                      color: isSelected ? 'var(--px-jade-ink)' : 'var(--cf-muted)',
                    }}
                  >
                    {code} {cleanName.slice(0, 14)}
                    {lat?.state === 'ok' && lat.ms != null ? ` ${lat.ms}ms` : ''}
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* 代理内核仪表盘 (SCULPTURAL CELESTIAL INSTRUMENT) */}
        <div
          data-us-cap="mint"
          className={cn(
            'us-card px-deck-panel flex flex-col justify-between rounded-[20px] p-4 lg:col-span-5',
            online && 'px-deck-panel-jade is-linked',
          )}
        >
          <span aria-hidden="true" className="us-corner us-c-tl" />
          <span aria-hidden="true" className="us-corner us-c-tr" />
          <span aria-hidden="true" className="us-corner us-c-bl" />
          <span aria-hidden="true" className="us-corner us-c-br" />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-semibold text-ink">代理内核</span>
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-medium"
                style={{
                  background: online ? 'var(--px-jade-soft)' : 'var(--px-well-bg)',
                  color: online ? 'var(--px-jade-ink)' : 'var(--cf-faint)',
                }}
              >
                {kernelStatusBadge}
              </span>
            </div>
            <span className="font-mono text-[11px] text-faint tabular-nums">
              {online && startedAt ? formatUptimeClock(nowMs - startedAt) : '00:00:00'}
            </span>
          </div>

          {/* Concentric Engraved Instrument Dial */}
          <div className="relative my-2 flex items-center justify-center">
            <button
              type="button"
              disabled={devDisabled || switching}
              aria-label={actionLabel || (online ? '停止代理' : '启动代理')}
              aria-busy={switching}
              onClick={() => onTogglePower?.()}
              title={
                devDisabled
                  ? '开发模式已禁用代理'
                  : online
                    ? '点击停止代理内核'
                    : '点击启动代理内核'
              }
              className={cn(
                'px-tactile group relative flex h-[158px] w-[158px] items-center justify-center rounded-full',
                devDisabled || switching ? 'cursor-not-allowed opacity-70' : 'cursor-pointer',
              )}
            >
              <svg
                aria-hidden
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox="0 0 180 180"
              >
                <g>
                  {DIAL_TICKS.map((t) => {
                    const r1 = t.major ? 76 : 79
                    const r2 = 84
                    return (
                      <line
                        key={t.i}
                        x1="90"
                        y1={90 - r1}
                        x2="90"
                        y2={90 - r2}
                        stroke={t.major ? 'var(--px-gold)' : 'var(--cf-faint)'}
                        strokeOpacity={t.major ? 0.65 : 0.32}
                        strokeWidth={t.major ? 1.6 : 1}
                        transform={`rotate(${t.ang} 90 90)`}
                      />
                    )
                  })}
                </g>
                <circle
                  cx="90"
                  cy="90"
                  r="67"
                  fill="none"
                  stroke="var(--px-border-strong)"
                  strokeWidth="4"
                  strokeOpacity="0.5"
                />
                <circle
                  cx="90"
                  cy="90"
                  r="67"
                  fill="none"
                  stroke={online ? 'var(--px-jade)' : 'var(--cf-faint)'}
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray="421"
                  strokeDashoffset={online ? dialDashOffset : 421}
                  transform="rotate(-90 90 90)"
                  style={{
                    transition: 'stroke-dashoffset 0.55s var(--px-ease)',
                    filter: online ? 'drop-shadow(0 0 6px rgba(var(--px-jade-rgb), 0.5))' : 'none',
                  }}
                />
              </svg>

              {/* Inner Brushed Glass Disc */}
              <div
                className="relative z-10 flex h-[106px] w-[106px] flex-col items-center justify-center rounded-full text-center"
                style={{
                  background: 'var(--px-dial-face)',
                  border: '1px solid var(--px-border-strong)',
                  boxShadow:
                    'inset 0 1px 1px rgba(255,255,255,0.14), 0 10px 24px -8px rgba(0,0,0,0.38)',
                }}
              >
                <Power
                  size={14}
                  className="mb-0.5 transition-colors"
                  style={{ color: online ? 'var(--px-jade)' : 'var(--cf-faint)' }}
                />
                {switching ? (
                  <span className="mt-1 text-[11px] font-semibold text-ochre">
                    {actionLabel}
                  </span>
                ) : (
                  <>
                    <div className="font-mono text-[21px] leading-tight font-bold text-ink tabular-nums">
                      {downSplit.value}
                    </div>
                    <div className="font-mono text-[9.5px] text-ink-muted">{downSplit.unit} 下行</div>
                    <div className="mt-0.5 font-mono text-[9.5px] tabular-nums" style={{ color: 'var(--px-gold)' }}>
                      ↑ {formatRate(upNow)}
                    </div>
                  </>
                )}
              </div>
            </button>
          </div>

          {/* 3-Cell Kernel Micro-Metrics Bar */}
          <div
            className="grid grid-cols-3 gap-2 pt-2.5"
            style={{ borderTop: '1px solid var(--px-border)' }}
          >
            <div className="px-deck-well rounded-[11px] px-2.5 py-1.5 text-center">
              <div className="text-[9.5px] text-faint">主力延迟</div>
              <div
                className="mt-0.5 font-mono text-[12px] font-semibold tabular-nums"
                style={{ color: 'var(--px-jade-ink)' }}
              >
                {primaryExit.rtt != null ? `${primaryExit.rtt} ms` : '—'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onJump?.('insights', 'live')}
              className="px-deck-well px-tactile cursor-pointer rounded-[11px] px-2.5 py-1.5 text-center"
            >
              <div className="text-[9.5px] text-faint">活跃连接</div>
              <div className="mt-0.5 font-mono text-[12px] font-semibold text-ink tabular-nums">
                {activeConns.length} / {online ? connections.length : 0}
              </div>
            </button>
            <div className="px-deck-well rounded-[11px] px-2.5 py-1.5 text-center">
              <div className="text-[9.5px] text-faint">采集窗口</div>
              <div className="mt-0.5 font-mono text-[12px] font-semibold text-ink tabular-nums">
                {online && startedAt ? formatDuration(nowMs - startedAt) : '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ROW 2: 实时速率采样曲线 (7 cols) + 核心开关 & 出口 IP 与活跃流 (5 cols) */}
      <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-12">
        {/* Smooth Spline Telemetry Chart */}
        <div
          data-us-cap="blue"
          className="us-card px-deck-panel flex flex-col justify-between rounded-[20px] p-4 lg:col-span-7"
        >
          <span aria-hidden="true" className="us-corner us-c-tl" />
          <span aria-hidden="true" className="us-corner us-c-tr" />
          <span aria-hidden="true" className="us-corner us-c-bl" />
          <span aria-hidden="true" className="us-corner us-c-br" />
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-[12.5px] font-semibold text-ink">实时速率采样曲线</span>
              <span className="px-deck-well rounded-md px-2 py-0.5 font-mono text-[10.5px] text-ink-muted tabular-nums">
                {online && windowSeconds > 0 ? `近 ${windowSeconds}s` : '窗口'} ↑{' '}
                {formatBytes(totals.up)} · ↓ {formatBytes(totals.down)}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
              <span className="flex items-center gap-1.5" style={{ color: 'var(--px-jade-ink)' }}>
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--px-jade)' }} />
                下行 <strong>{formatRate(downNow)}</strong>
              </span>
              <span className="flex items-center gap-1.5" style={{ color: 'var(--px-gold)' }}>
                <span className="h-2 w-2 rounded-full" style={{ background: 'var(--px-gold)' }} />
                上行 <strong>{formatRate(upNow)}</strong>
              </span>
            </div>
          </div>

          <TrafficChart samples={traffic} running={online} height={138} />

          <div className="mt-2.5 flex items-center justify-between font-mono text-[10.5px] text-faint">
            <span>采样周期 1s · 平滑样条插值</span>
            <span className="tabular-nums">
              峰值 ↓ {formatRate(peaks.down)} · ↑ {formatRate(peaks.up)}
            </span>
          </div>
        </div>

        {/* Right Lower Stack: 4 Switches + Exit IP & Top Active Streams */}
        <div className="flex flex-col gap-3.5 lg:col-span-5">
          {/* 4 Core Switches */}
          <div className="px-deck-panel grid grid-cols-2 gap-2 rounded-[18px] p-3">
            {coreSwitches.map((s) => (
              <div
                key={s.key}
                className="px-deck-well flex items-center justify-between gap-2 rounded-[13px] px-3 py-2"
                style={{
                  borderColor: s.on ? 'var(--px-border-jade)' : 'var(--px-border)',
                }}
              >
                <div className="min-w-0">
                  <div className="truncate text-[11.5px] font-semibold text-ink">{s.label}</div>
                  <div className="truncate text-[9.5px] text-faint">{s.sub}</div>
                </div>
                <JadeSwitch
                  size="sm"
                  checked={s.on}
                  disabled={s.disabled}
                  ariaLabel={s.label}
                  onChange={s.onChange}
                />
              </div>
            ))}
          </div>

          {/* Dual Exit IP + Live Active Streams Snapshot */}
          <div
            data-us-cap="blush"
            className="us-card us-card-compact px-deck-panel flex flex-1 flex-col justify-between gap-2.5 rounded-[18px] p-3.5"
          >
            <span aria-hidden="true" className="us-corner us-c-tl" />
            <span aria-hidden="true" className="us-corner us-c-tr" />
            <span aria-hidden="true" className="us-corner us-c-bl" />
            <span aria-hidden="true" className="us-corner us-c-br" />
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-ink">出口 IP 与活跃流</span>
              <button
                type="button"
                disabled={probe.probing}
                onClick={() => void probeIp()}
                className="px-deck-well px-tactile inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] disabled:opacity-60"
                style={{
                  color: 'var(--px-jade-ink)',
                  borderColor: 'var(--px-border-jade)',
                }}
              >
                <span>{probe.probing ? '检测中' : '检测出口'}</span>
                <RefreshCw size={10} className={cn(probe.probing && 'animate-spin')} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono text-[10.5px]">
              <div className="px-deck-well rounded-[10px] px-2.5 py-1.5">
                <div className="text-faint">直连出口</div>
                <div className="mt-0.5 truncate font-semibold text-ink tabular-nums">
                  {probe.direct ?? '未检测'}
                </div>
              </div>
              <div
                className="px-deck-well rounded-[10px] px-2.5 py-1.5"
                style={{ borderColor: 'var(--px-border-jade)' }}
              >
                <div style={{ color: 'var(--px-jade-ink)' }}>代理出口</div>
                <div className="mt-0.5 truncate font-semibold text-ink tabular-nums">
                  {probe.proxy ?? '未检测'}
                </div>
              </div>
            </div>

            <div
              className="flex flex-col gap-1.5 pt-2"
              style={{ borderTop: '1px dashed var(--px-border)' }}
            >
              {activeConns.length === 0 ? (
                <div className="text-[11px] text-faint">
                  {online ? '当前暂无活跃连接' : '启动代理后在此显示实时连接'}
                </div>
              ) : (
                activeConns.slice(0, 2).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 font-mono text-[10.5px]"
                  >
                    <span className="truncate text-ink-muted">
                      <span
                        className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full"
                        style={{ background: 'var(--px-jade)' }}
                      />
                      {c.host}
                    </span>
                    <span className="shrink-0 text-faint tabular-nums">
                      ↓{formatBytes(c.download)}
                    </span>
                  </div>
                ))
              )}
              <button
                type="button"
                onClick={() => onJump?.('insights', 'live')}
                className="px-tactile mt-0.5 inline-flex cursor-pointer items-center gap-1 self-start text-[10.5px] font-medium"
                style={{ color: 'var(--px-jade-ink)' }}
              >
                <span>查看全部 {activeConns.length} 条活跃连接</span>
                <ArrowRight size={11} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
