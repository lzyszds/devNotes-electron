/*
 * 概览：实时速率、流量指标、四个快捷开关、出口 IP 连通性。
 *
 * 出口 IP 走主进程的 netInfoPublicIp：'direct' 绕过代理、'proxy' 走代理，
 * 两边对照才能看出流量到底有没有出去。浏览器预览没有这条通道时按钮给提示。
 */
import { useState } from 'react'
import { Activity, ArrowDown, ArrowUp, Globe, Radar, Shield, Timer, Wifi } from 'lucide-react'
import { Button, StatTile, Switch, ToolCard, ToolCardHeader } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { useProxyStore } from '../useProxyStore'
import TrafficChart from '../components/TrafficChart'

function formatRate(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec.toFixed(0)} B/s`
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`
  return `${(bytesPerSec / 1024 / 1024).toFixed(2)} MB/s`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}时${minutes}分`
  if (minutes > 0) return `${minutes}分${seconds}秒`
  return `${seconds}秒`
}

interface IpProbe {
  direct: string | null
  proxy: string | null
  probing: boolean
}

export default function OverviewView() {
  const runtime = useProxyStore((s) => s.runtime)
  const traffic = useProxyStore((s) => s.traffic)
  const connections = useProxyStore((s) => s.connections)
  const { showToast, showErrorToast } = useToast()
  const [probe, setProbe] = useState<IpProbe>({ direct: null, proxy: null, probing: false })

  const latest = traffic[traffic.length - 1]
  const startedAt = traffic[0]?.t ?? 0
  const totals = traffic.reduce(
    (sum, sample) => ({ up: sum.up + sample.up, down: sum.down + sample.down }),
    { up: 0, down: 0 },
  )
  const activeCount = connections.filter((item) => !item.closedAt).length

  const toggle = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action()
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const probeIp = async () => {
    const query = window.electronAPI?.netInfoPublicIp
    if (!query) {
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

  const toggles: Array<{
    key: string
    icon: typeof Wifi
    title: string
    hint: string
    on: boolean
    disabled: boolean
    onChange: (on: boolean) => void
  }> = [
    {
      key: 'system',
      icon: Globe,
      title: '系统代理',
      hint: runtime.systemProxy ? '已接管系统流量' : '随代理启停',
      on: runtime.systemProxy,
      // 系统代理由内核生命周期托管，没有单独的开关接口
      disabled: true,
      onChange: () => undefined,
    },
    {
      key: 'tun',
      icon: Shield,
      title: 'TUN 增强',
      hint: '接管终端与不走系统代理的应用',
      on: runtime.tunActive,
      disabled: runtime.busy,
      onChange: (on) => void toggle(() => getProxyWorkbench().setTunEnabled(on), on ? 'TUN 已开启' : 'TUN 已关闭'),
    },
    {
      key: 'mitm',
      icon: Radar,
      title: 'MITM 抓包',
      hint: '仅解密白名单内的 HTTPS',
      on: runtime.mitmActive,
      disabled: runtime.busy,
      onChange: (on) => void toggle(() => getProxyWorkbench().setMitmEnabled(on), on ? '抓包已开启' : '抓包已关闭'),
    },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-4 [scrollbar-gutter:stable]">
      <ToolCard fill={false}>
        <ToolCardHeader
          title="实时速率"
          icon={Activity}
          meta={
            <span className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-1 text-cobalt">
                <ArrowUp size={11} />
                {formatRate(latest?.up ?? 0)}
              </span>
              <span className="inline-flex items-center gap-1 text-jade">
                <ArrowDown size={11} />
                {formatRate(latest?.down ?? 0)}
              </span>
            </span>
          }
        />
        <div className="px-2 pt-2 pb-1">
          <TrafficChart samples={traffic} />
        </div>
      </ToolCard>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="上行速率" value={formatRate(latest?.up ?? 0)} tone="brand" />
        <StatTile label="下行速率" value={formatRate(latest?.down ?? 0)} tone="emerald" />
        <StatTile label="活跃连接" value={`${activeCount} / ${connections.length}`} />
        <StatTile
          label="运行时长"
          value={
            <span className="inline-flex items-center gap-1.5">
              <Timer size={14} className="text-ink-muted" />
              {runtime.running && startedAt ? formatDuration(Date.now() - startedAt) : '—'}
            </span>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-3 text-[11px] text-ink-muted sm:grid-cols-2">
        <p className="rounded-xl border border-line bg-glass px-3.5 py-2 tabular-nums">
          会话累计 ↑ {formatBytes(totals.up)} · ↓ {formatBytes(totals.down)}
        </p>
        <p className="rounded-xl border border-line bg-glass px-3.5 py-2 font-mono tabular-nums">
          127.0.0.1:{runtime.localPort}
          {runtime.coreVersion ? ` · sing-box ${runtime.coreVersion}` : ''}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {toggles.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-glass px-4 py-3 shadow-tile">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', item.on ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted')}>
                <item.icon size={14} />
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold text-ink">{item.title}</span>
                <span className="block truncate text-[11px] text-ink-muted">{item.hint}</span>
              </span>
            </div>
            <Switch checked={item.on} onChange={item.onChange} disabled={item.disabled} />
          </div>
        ))}
      </div>

      <ToolCard fill={false}>
        <ToolCardHeader
          title="出口连通性"
          icon={Globe}
          actions={
            <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11.5px]" onClick={() => void probeIp()} disabled={probe.probing}>
              {probe.probing ? '检测中…' : '检测出口 IP'}
            </Button>
          }
        />
        <div className="grid grid-cols-2 gap-3 p-3.5">
          <IpCell label="直连出口" ip={probe.direct} />
          <IpCell label="代理出口" ip={probe.proxy} highlight={Boolean(probe.proxy && probe.proxy !== probe.direct)} />
        </div>
      </ToolCard>
    </div>
  )
}

function IpCell({ label, ip, highlight = false }: { label: string; ip: string | null; highlight?: boolean }) {
  return (
    <div className="rounded-xl border border-line-soft bg-white/60 px-3 py-2">
      <p className="text-[11px] text-ink-muted">{label}</p>
      <p className={cn('mt-0.5 font-mono text-[13px] font-semibold tabular-nums', highlight ? 'text-jade' : 'text-ink')}>
        {ip ?? '未检测'}
      </p>
    </div>
  )
}
