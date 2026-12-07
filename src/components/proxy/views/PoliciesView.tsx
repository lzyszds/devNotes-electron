/*
 * 策略组：每个组一张可折叠卡片，selector 组里点节点即热切换。
 *
 * 测速结果只活在本页 state 里 —— 延迟是瞬时值，没必要进全局 store，
 * 切走再回来重新测更可信。批量测速限并发，几百个节点全量并发会互相拖慢。
 */
import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Search, Zap } from 'lucide-react'
import { Button, ToolEmpty, pillClass } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import type { LatencyResult, PolicyGroup, ProxyNode } from '../proxyTypes'

type Latency = { state: 'testing' | 'ok' | 'fail'; ms?: number }

const REGION_LABEL: Record<string, string> = {
  HK: '香港', TW: '台湾', JP: '日本', SG: '新加坡', KR: '韩国', US: '美国',
  UK: '英国', DE: '德国', MY: '马来', CA: '加拿大', AU: '澳洲', FR: '法国', NL: '荷兰',
}

function latencyTone(latency?: Latency): string {
  if (!latency || latency.state !== 'ok') return 'text-ink-muted'
  const ms = latency.ms ?? 0
  if (ms <= 120) return 'text-jade'
  if (ms <= 240) return 'text-ochre'
  return 'text-danger'
}

export default function PoliciesView() {
  const config = useProxyStore((s) => s.config)
  const runtime = useProxyStore((s) => s.runtime)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()
  const [query, setQuery] = useState('')
  const [region, setRegion] = useState('all')
  const [latency, setLatency] = useState<Record<string, Latency>>({})
  const [testingAll, setTestingAll] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const searchRef = useRef<HTMLInputElement>(null)

  const profile = activeProfileOf(config)
  const groups = profile?.policyGroups ?? []
  const nodeById = useMemo(() => new Map(config.nodes.map((node) => [node.id, node])), [config.nodes])

  const regions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const node of config.nodes) {
      if (!node.regionCode) continue
      counts.set(node.regionCode, (counts.get(node.regionCode) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [config.nodes])

  const applyResult = (tag: string, result: LatencyResult | undefined) => {
    setLatency((current) => ({
      ...current,
      [tag]: result?.ok ? { state: 'ok', ms: result.ms } : { state: 'fail' },
    }))
  }

  const testOne = async (tag: string) => {
    setLatency((current) => ({ ...current, [tag]: { state: 'testing' } }))
    try {
      applyResult(tag, await getProxyWorkbench().testLatency(tag))
    } catch {
      applyResult(tag, undefined)
    }
  }

  const testAll = async () => {
    if (testingAll || config.nodes.length === 0) return
    setTestingAll(true)
    const tags = config.nodes.map((node) => node.id)
    setLatency((current) => {
      const next = { ...current }
      for (const tag of tags) next[tag] = { state: 'testing' }
      return next
    })
    try {
      // 主进程有批量接口就一次拿回全部；没有时退回前端限并发
      const batch = await getProxyWorkbench().testLatencyAll()
      for (const [tag, result] of Object.entries(batch)) applyResult(tag, result)
    } catch {
      const queue = [...tags]
      const worker = async () => {
        for (let tag = queue.shift(); tag; tag = queue.shift()) await testOne(tag)
      }
      await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker))
    }
    setTestingAll(false)
    showToast('全部节点测速完成')
  }

  const select = async (group: PolicyGroup, tag: string) => {
    if (group.selected === tag) return
    // 未运行时切不了：Clash API 连不上，直接提示而不是抛技术性报错
    if (!runtime.running) {
      showToast('请先开启代理，再切换节点')
      return
    }
    try {
      await getProxyWorkbench().selectNode(group.tag, tag)
      await refreshConfig()
    } catch (error) {
      showErrorToast(error)
    }
  }

  if (!profile) {
    return <ToolEmpty icon={Zap} title="还没有配置" hint="到「订阅与配置」导入订阅后，这里会生成策略组" />
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-white/70 px-2.5">
          <Search size={13} className="shrink-0 text-faint" />
          <input
            ref={searchRef}
            data-proxy-search
            value={query}
            onChange={(event) => {
              // 受控值只在确实变化时回写：程序化聚焦 / 全选不应冲掉正在输入的内容
              if (event.target.value !== query) setQuery(event.target.value)
            }}
            placeholder="搜索节点…"
            aria-label="搜索节点"
            className="w-full bg-transparent text-[12px] text-ink placeholder:text-faint focus:outline-none"
          />
        </div>
        <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11.5px]" onClick={() => void testAll()} disabled={testingAll || config.nodes.length === 0}>
          {testingAll ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
          全部测速
        </Button>
      </div>
      {regions.length > 0 && (
        <div className="scrollbar-hide flex shrink-0 items-center gap-1 overflow-x-auto px-4 py-2" role="group" aria-label="按地区筛选">
          <button type="button" onClick={() => setRegion('all')} className={pillClass(region === 'all')}>全部</button>
          {regions.map(([code, count]) => (
            <button key={code} type="button" onClick={() => setRegion(code)} className={pillClass(region === code)}>
              {REGION_LABEL[code] ?? code}
              <span className="font-mono text-[10px] tabular-nums opacity-70">{count}</span>
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4 [scrollbar-gutter:stable]">
        {groups.map((group) => (
          <GroupCard
            key={group.id}
            group={group}
            nodeById={nodeById}
            query={query.trim().toLowerCase()}
            region={region}
            latency={latency}
            collapsed={collapsed[group.id] ?? false}
            onToggle={() => setCollapsed((current) => ({ ...current, [group.id]: !current[group.id] }))}
            onSelect={(tag) => void select(group, tag)}
            onTest={(tag) => void testOne(tag)}
          />
        ))}
      </div>
    </div>
  )
}

function GroupCard({
  group,
  nodeById,
  query,
  region,
  latency,
  collapsed,
  onToggle,
  onSelect,
  onTest,
}: {
  group: PolicyGroup
  nodeById: Map<string, ProxyNode>
  query: string
  region: string
  latency: Record<string, Latency>
  collapsed: boolean
  onToggle: () => void
  onSelect: (tag: string) => void
  onTest: (tag: string) => void
}) {
  const members = group.members.filter((tag) => {
    const node = nodeById.get(tag)
    if (node) {
      if (region !== 'all' && node.regionCode !== region) return false
      if (query && !node.name.toLowerCase().includes(query) && !node.server.toLowerCase().includes(query)) return false
    } else if (query && !tag.toLowerCase().includes(query)) {
      return false
    }
    return true
  })

  return (
    <section className="rounded-2xl border border-line bg-glass shadow-tile">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex h-10 w-full cursor-pointer items-center gap-2 px-3.5 text-left"
      >
        <ChevronDown size={14} className={cn('shrink-0 text-ink-muted transition-transform', collapsed && '-rotate-90')} />
        <span className="truncate text-[12.5px] font-semibold text-ink">
          {group.icon ? `${group.icon} ` : ''}{group.tag}
        </span>
        <span className="rounded-md bg-wash px-1.5 py-px font-mono text-[10px] text-ink-muted">{group.type}</span>
        {group.selected && (
          <span className="ml-auto truncate text-[11px] text-cobalt">{group.selected}</span>
        )}
      </button>
      {!collapsed && (
        <div className="grid grid-cols-1 gap-1.5 border-t border-line-soft p-2.5 sm:grid-cols-2">
          {members.length === 0 && (
            <p className="col-span-full px-1 py-2 text-[11.5px] text-ink-muted">没有匹配的成员</p>
          )}
          {members.map((tag) => {
            const node = nodeById.get(tag)
            const selected = group.selected === tag
            const item = latency[tag]
            return (
              <div
                key={tag}
                className={cn(
                  'group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors',
                  selected ? 'border-cobalt/30 bg-cobalt-wash/40' : 'border-line-soft bg-white/60 hover:border-line',
                )}
              >
                <button type="button" onClick={() => onSelect(tag)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
                  {node?.regionCode && (
                    <span className="flex h-6 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-wash font-mono text-[10px] font-semibold text-ink-muted">
                      {node.regionCode}
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="flex items-center gap-1">
                      <span className="truncate text-[12.5px] font-medium text-ink">{node?.name ?? tag}</span>
                      {selected && <Check size={12} className="shrink-0 text-cobalt" />}
                    </span>
                    {node && (
                      <span className="block truncate font-mono text-[10px] text-faint">
                        {node.protocol.toUpperCase()} · {node.server}:{node.port}
                      </span>
                    )}
                  </span>
                </button>
                <span className={cn('shrink-0 font-mono text-[11px] tabular-nums', latencyTone(item))}>
                  {item?.state === 'testing' ? <Loader2 size={12} className="animate-spin" /> : item?.state === 'ok' ? `${item.ms} ms` : item?.state === 'fail' ? '超时' : '—'}
                </span>
                {node && (
                  <button
                    type="button"
                    aria-label={`测试 ${node.name} 延迟`}
                    onClick={() => onTest(tag)}
                    className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-cobalt-wash hover:text-cobalt"
                  >
                    <Zap size={13} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
