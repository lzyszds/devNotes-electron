/*
 * 策略组：每个组一张可折叠卡片，selector 组里点节点即热切换。
 *
 * 测速结果只活在本页 state 里 —— 延迟是瞬时值，没必要进全局 store，
 * 切走再回来重新测更可信。批量测速限并发，几百个节点全量并发会互相拖慢。
 */
import { useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Search, Zap } from 'lucide-react'
import { Button, ToolEmpty } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import ScrollRow from '../components/ScrollRow'
import { REGION_LABEL, RegionBadge, TagLabel, groupIconOf, isBuiltinTag, regionFromFlag, stripEmoji } from '../components/TagLabel'
import type { LatencyResult, PolicyGroup, PolicyGroupType, ProxyNode } from '../proxyTypes'

type Latency = { state: 'testing' | 'ok' | 'fail'; ms?: number }

/** 组类型给中文名：内核里的 selector / urltest 是给配置看的，界面上说人话 */
const GROUP_TYPE_LABEL: Record<PolicyGroupType, string> = {
  selector: '手动选择',
  urltest: '自动测速',
  fallback: '故障转移',
}

function latencyTone(latency?: Latency): string {
  if (!latency || latency.state !== 'ok') return 'text-notion-muted'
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
      // 解析层认不出地区时用节点名里的国旗兜底，否则这些节点在筛选条里永远点不到
      const code = node.regionCode || regionFromFlag(node.name)
      if (!code) continue
      counts.set(code, (counts.get(code) ?? 0) + 1)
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
      <div className="flex shrink-0 items-center gap-2.5 border-b border-notion-200 px-5 py-3">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-notion-200 bg-white px-3">
          <Search size={15} className="shrink-0 text-notion-faint" />
          <input
            ref={searchRef}
            data-proxy-search
            value={query}
            onChange={(event) => {
              // 受控值只在确实变化时回写：程序化聚焦 / 全选不应冲掉正在输入的内容
              if (event.target.value !== query) setQuery(event.target.value)
            }}
            placeholder="搜索节点名或服务器…"
            aria-label="搜索节点"
            className="w-full bg-transparent text-[13px] text-notion-ink placeholder:text-notion-faint focus:outline-none"
          />
        </div>
        <span className="hidden shrink-0 text-[12px] text-notion-muted tabular-nums sm:inline">{config.nodes.length} 个节点</span>
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 border-notion-200 px-3 text-[13px] text-notion-ink hover:bg-notion-150"
          onClick={() => void testAll()}
          disabled={testingAll || config.nodes.length === 0}
        >
          {testingAll ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
          全部测速
        </Button>
      </div>

      {regions.length > 0 && (
        <div className="shrink-0 border-b border-notion-200 px-5 py-1.5">
          <ScrollRow ariaLabel="按地区筛选">
            <button
              type="button"
              data-scroll-item
              onClick={() => setRegion('all')}
              aria-pressed={region === 'all'}
              className={cn(
                'inline-flex h-8 shrink-0 snap-start items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors',
                region === 'all'
                  ? 'bg-notion-char font-semibold text-white'
                  : 'text-notion-muted hover:bg-notion-150 hover:text-notion-ink',
              )}
            >
              全部
            </button>
            {regions.map(([code, count]) => (
              <button
                key={code}
                type="button"
                data-scroll-item
                onClick={() => setRegion(code)}
                aria-pressed={region === code}
                className={cn(
                  'inline-flex h-8 shrink-0 snap-start items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors',
                  region === code
                    ? 'bg-notion-char font-semibold text-white'
                    : 'text-notion-muted hover:bg-notion-150 hover:text-notion-ink',
                )}
              >
                {REGION_LABEL[code] ?? code}
                <span className={cn('text-[11px] tabular-nums', region === code ? 'text-white/70' : 'text-notion-faint')}>{count}</span>
              </button>
            ))}
          </ScrollRow>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5 [scrollbar-gutter:stable]">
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
  const Icon = groupIconOf(group.tag, group.icon)
  const members = group.members.filter((tag) => {
    const node = nodeById.get(tag)
    if (node) {
      const code = node.regionCode || regionFromFlag(node.name)
      if (region !== 'all' && code !== region) return false
      if (query && !node.name.toLowerCase().includes(query) && !node.server.toLowerCase().includes(query)) return false
    } else if (query && !tag.toLowerCase().includes(query)) {
      return false
    }
    return true
  })

  return (
    <section className="rounded-xl border border-notion-200 bg-white">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 px-4 py-2.5 text-left"
      >
        <ChevronDown size={15} className={cn('shrink-0 text-notion-muted transition-transform', collapsed && '-rotate-90')} />
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-notion-100 text-notion-ink">
          <Icon size={15} aria-hidden />
        </span>
        {/* min-w-0 必须给到截断的那一层：flex 项默认不缩到内容宽度以下，不给就会顶出卡片 */}
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-notion-ink" title={group.tag}>
          {stripEmoji(group.tag)}
        </span>
        <span className="shrink-0 rounded-md bg-notion-100 px-1.5 py-0.5 text-[11px] text-notion-muted" title={group.type}>
          {GROUP_TYPE_LABEL[group.type] ?? group.type}
        </span>
        <span className="shrink-0 text-[12px] text-notion-muted">{group.members.length} 项</span>
      </button>

      {!collapsed && (
        <div className="grid grid-cols-1 gap-2 border-t border-notion-200 p-3 sm:grid-cols-2 2xl:grid-cols-3">
          {members.length === 0 && (
            <p className="col-span-full px-1 py-2 text-[13px] text-notion-muted">没有匹配的成员</p>
          )}
          {members.map((tag) => {
            const node = nodeById.get(tag)
            const selected = group.selected === tag
            const item = latency[tag]
            const regionCode = node ? node.regionCode || regionFromFlag(node.name) : ''
            return (
              <div
                key={tag}
                className={cn(
                  'flex min-h-[52px] items-center gap-2 rounded-lg border px-3 py-2 transition-colors',
                  selected ? 'border-notion-char bg-notion-100' : 'border-notion-200 bg-white hover:border-notion-300',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(tag)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                >
                  {node ? (
                    <>
                      <RegionBadge code={regionCode} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium text-notion-ink" title={node.name}>
                          {stripEmoji(node.name)}
                        </span>
                        <span className="block truncate font-mono text-[11.5px] text-notion-faint">
                          {node.protocol.toUpperCase()} · {node.server}:{node.port}
                        </span>
                      </span>
                    </>
                  ) : (
                    <TagLabel
                      tag={tag}
                      size={15}
                      className="min-w-0 flex-1"
                      textClassName={cn('text-[13.5px] font-medium', isBuiltinTag(tag) ? 'text-notion-muted' : 'text-notion-ink')}
                    />
                  )}
                  {selected && <Check size={14} className="shrink-0 text-notion-ink" aria-label="当前选中" />}
                </button>
                <span className={cn('shrink-0 font-mono text-[12px] tabular-nums', latencyTone(item))}>
                  {item?.state === 'testing' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : item?.state === 'ok' ? (
                    `${item.ms} ms`
                  ) : item?.state === 'fail' ? (
                    '超时'
                  ) : (
                    '—'
                  )}
                </span>
                {node && (
                  // 测速按钮常驻：原来只在 hover 时显形，触屏上根本点不到
                  <button
                    type="button"
                    aria-label={`测试 ${stripEmoji(node.name)} 延迟`}
                    onClick={() => onTest(tag)}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-notion-muted transition-colors hover:bg-notion-150 hover:text-notion-ink"
                  >
                    <Zap size={14} />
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
