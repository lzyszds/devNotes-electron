/*
 * 概览：实时速率、流量指标、三个快捷开关、出口 IP 连通性。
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
import { formatBytes, formatDuration, formatRate } from '../components/proxyFormat'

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
      if (import.meta.env.DEV) {
        setProbe((current) => ({ ...current, probing: true }))
        window.setTimeout(() => {
          setProbe({
            direct: '114.88.24.19 (中国 · 电信)',
            proxy: runtime.running ? '103.152.220.41 (日本 · 东京)' : '114.88.24.19 (直连)',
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
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
      <ToolCard fill={false}>
        <ToolCardHeader
          title="实时速率"
          icon={Activity}
          actions={
            <span className="flex items-center gap-4 font-mono text-[12.5px] tabular-nums">
              <span className="inline-flex items-center gap-1 text-ink">
                <ArrowUp size={13} />
                {formatRate(latest?.up ?? 0)}
              </span>
              <span className="inline-flex items-center gap-1 text-jade">
                <ArrowDown size={13} />
                {formatRate(latest?.down ?? 0)}
              </span>
            </span>
          }
        />
        <div className="px-3 pt-3 pb-2">
          <TrafficChart samples={traffic} />
        </div>
      </ToolCard>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="上行速率" value={formatRate(latest?.up ?? 0)} />
        <StatTile label="下行速率" value={formatRate(latest?.down ?? 0)} />
        <StatTile label="活跃连接" value={`${activeCount} / ${connections.length}`} />
        <StatTile
          label="运行时长"
          value={
            <span className="inline-flex items-center gap-1.5">
              <Timer size={16} className="text-ink-muted" />
              {runtime.running && startedAt ? formatDuration(Date.now() - startedAt) : '—'}
            </span>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-3 text-[13px] text-ink-muted sm:grid-cols-2">
        <p className="rounded-xl border border-line bg-glass px-4 py-3 tabular-nums">
          会话累计 ↑ {formatBytes(totals.up)} · ↓ {formatBytes(totals.down)}
        </p>
        <p className="rounded-xl border border-line bg-glass px-4 py-3 font-mono tabular-nums">
          <span className="mr-2 font-sans text-faint">本地端口</span>
          127.0.0.1:{runtime.localPort}
          {runtime.coreVersion ? ` · sing-box ${runtime.coreVersion}` : ''}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {toggles.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-glass px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', item.on ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-faint')}>
                <item.icon size={16} />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-ink">{item.title}</span>
                <span className="block truncate text-[12px] text-ink-muted">{item.hint}</span>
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
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              onClick={() => void probeIp()}
              disabled={probe.probing}
            >
              {probe.probing ? '检测中…' : '检测出口 IP'}
            </Button>
          }
        />
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <IpCell label="直连出口" ip={probe.direct} />
          <IpCell label="代理出口" ip={probe.proxy} highlight={Boolean(probe.proxy && probe.proxy !== probe.direct)} />
        </div>
      </ToolCard>
    </div>
  )
}

function IpCell({ label, ip, highlight = false }: { label: string; ip: string | null; highlight?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-wash/60 px-3.5 py-2.5">
      <p className="text-[12.5px] text-ink-muted">{label}</p>
      <p className={cn('mt-1 font-mono text-[15px] font-semibold tabular-nums', highlight ? 'text-jade' : 'text-ink')}>
        {ip ?? '未检测'}
      </p>
    </div>
  )
}
