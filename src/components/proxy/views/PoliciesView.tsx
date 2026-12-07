/*
 * 策略组：
 * - 顶部一排「策略组摘要卡」（px-pg）：每组显示当前选中节点与延迟，点卡片切换「正在操作的组」；
 * - 下方是当前组的「节点网格」（px-node）：搜索 / 地区 pill / 按延迟排序，点节点即热切换。
 *
 * 视觉与交互一比一参考 design/proxy-center-redesign：tactile 卡片、弹簧位移、延迟三色 pill；
 * 节点网格的增删用 framer-motion 的 layout + AnimatePresence 做 FLIP —— 过滤时节点会飞入飞出、
 * 其余节点平滑让位，和参考里手写克隆的 FLIP 效果一致但更稳。
 *
 * 配色全部走语义 token（--cf-*），glass / macaron 两套主题各自成立。
 */
import { useMemo, useState } from 'react'
import { ArrowDownUp, Loader2, Zap } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { iconButtonClass } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore, type NodeLatency } from '../useProxyStore'
import ScrollRow from '../components/ScrollRow'
import ToolbarSearch from '../components/ToolbarSearch'
import { REGION_LABEL, RegionBadge, groupIconOf, isBuiltinTag, regionFromFlag, stripEmoji } from '../components/TagLabel'
import type { PolicyGroup, PolicyGroupType } from '../proxyTypes'

const GROUP_TYPE_LABEL: Record<PolicyGroupType, string> = {
  selector: '手动选择',
  urltest: '自动测速',
  fallback: '故障转移',
}

/** 延迟三档，走语义色：glass 冷蓝 / macaron 低饱和各成体系 */
function latencyClass(latency?: NodeLatency): 'fast' | 'mid' | 'slow' | 'idle' {
  if (!latency || latency.state === 'testing') return 'idle'
  if (latency.state === 'fail') return 'slow'
  const ms = latency.ms ?? 0
  if (ms <= 120) return 'fast'
  if (ms <= 240) return 'mid'
  return 'slow'
}

function latencyText(latency?: NodeLatency): string {
  if (!latency) return '—'
  if (latency.state === 'testing') return '测速…'
  if (latency.state === 'fail') return '超时'
  return `${latency.ms} ms`
}

function nodeRegionCode(name: string, regionCode: string): string {
  return regionCode || regionFromFlag(name)
}

export default function PoliciesView({ latency }: { latency: Record<string, NodeLatency> }) {
  const config = useProxyStore((s) => s.config)
  const runtime = useProxyStore((s) => s.runtime)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const testLatency = useProxyStore((s) => s.testLatency)
  const { showToast, showErrorToast } = useToast()
  const reduceMotion = useReducedMotion()

  const [query, setQuery] = useState('')
  const [region, setRegion] = useState('all')
  const [sortByLatency, setSortByLatency] = useState(false)
  const [activeGroupTag, setActiveGroupTag] = useState<string>('🚀 节点选择')

  const profile = activeProfileOf(config)
  const groups = profile?.policyGroups ?? []
  const activeGroup = groups.find((group) => group.tag === activeGroupTag) ?? groups[0]

  const nodeById = useMemo(() => new Map(config.nodes.map((node) => [`node-${node.id}`, node])), [config.nodes])

  // 地区计数严格按当前策略组成员计算，切组时不会出现「香港 3 但点进去 0 个节点」的错位
  const regions = useMemo(() => {
    if (!activeGroup) return []
    const counts = new Map<string, number>()
    for (const tag of activeGroup.members) {
      if (isBuiltinTag(tag)) continue
      const node = nodeById.get(tag)
      if (!node) continue
      const code = nodeRegionCode(node.name, node.regionCode)
      if (!code) continue
      counts.set(code, (counts.get(code) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [activeGroup, nodeById])

  const effectiveRegion = region === 'all' || regions.some(([code]) => code === region) ? region : 'all'

  const groupNodes = useMemo(() => {
    if (!activeGroup) return []
    const q = query.trim().toLowerCase()
    const list = activeGroup.members
      .filter((tag) => !isBuiltinTag(tag) && nodeById.has(tag))
      .map((tag) => ({ tag, node: nodeById.get(tag)! }))
      .filter(({ node }) => {
        const code = nodeRegionCode(node.name, node.regionCode)
        if (effectiveRegion !== 'all' && code !== effectiveRegion) return false
        if (q && !node.name.toLowerCase().includes(q) && !node.server.toLowerCase().includes(q)) return false
        return true
      })
    if (sortByLatency) {
      list.sort((a, b) => (latency[a.tag]?.ms ?? Number.MAX_SAFE_INTEGER) - (latency[b.tag]?.ms ?? Number.MAX_SAFE_INTEGER))
    }
    return list
  }, [activeGroup, nodeById, query, effectiveRegion, sortByLatency, latency])

  const select = async (group: PolicyGroup, tag: string) => {
    if (group.selected === tag) return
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

  if (!profile || groups.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 text-center text-ink-muted">
        <Zap size={28} className="text-faint" />
        <p className="text-[13px]">还没有配置</p>
        <p className="text-[12px] text-faint">到「订阅配置」导入订阅后，这里会生成策略组</p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
      {/* 策略组摘要卡横排 */}
      <ScrollRow ariaLabel="策略组">
        {groups.map((group) => {
          const Icon = groupIconOf(group.tag, group.icon)
          const selected = group.selected ? nodeById.get(group.selected) : undefined
          const lat = group.selected ? latency[group.selected] : undefined
          const on = group.tag === activeGroup?.tag
          return (
            <button
              key={group.id}
              type="button"
              data-scroll-item
              onClick={() => {
                setActiveGroupTag(group.tag)
                setRegion('all')
              }}
              aria-pressed={on}
              className={cn('px-pg flex snap-start flex-col', on && 'is-on')}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold text-ink">
                  <Icon size={13} className="shrink-0 text-ink-muted" aria-hidden />
                  <span className="truncate">{stripEmoji(group.tag)}</span>
                </span>
                <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                  {GROUP_TYPE_LABEL[group.type] ?? group.type}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[11px] text-ink-muted">{selected ? stripEmoji(selected.name) : '未选择'}</span>
                <span className={cn('px-lat shrink-0', latencyClass(lat))}>{latencyText(lat)}</span>
              </div>
            </button>
          )
        })}
      </ScrollRow>

      {/* 搜索 + 计数 + 排序 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <ToolbarSearch value={query} onChange={setQuery} placeholder="搜索节点名、地区或服务器…" ariaLabel="搜索节点" className="max-w-md" />
        <div className="flex items-center gap-2 text-[11px] text-ink-muted">
          <span className="font-mono font-semibold text-ink">{groupNodes.length} 个节点</span>
          <span>·</span>
          <button
            type="button"
            onClick={() => setSortByLatency((value) => !value)}
            aria-pressed={sortByLatency}
            className={cn(
              'flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors',
              sortByLatency ? 'border-cobalt/30 bg-cobalt-wash text-cobalt' : 'border-line bg-glass text-ink-muted hover:border-line-strong hover:text-ink',
            )}
          >
            <ArrowDownUp size={12} />
            按延迟排序
          </button>
        </div>
      </div>

      {/* 地区筛选 */}
      {regions.length > 0 && (
        <ScrollRow ariaLabel="按地区筛选">
          <button type="button" data-scroll-item onClick={() => setRegion('all')} aria-pressed={effectiveRegion === 'all'} className={cn('px-reg snap-start', effectiveRegion === 'all' && 'is-on')}>
            全部
          </button>
          {regions.map(([code, count]) => (
            <button
              key={code}
              type="button"
              data-scroll-item
              onClick={() => setRegion(code)}
              aria-pressed={effectiveRegion === code}
              className={cn('px-reg snap-start', effectiveRegion === code && 'is-on')}
            >
              {REGION_LABEL[code] ?? code}
              <span className="font-mono text-[10px] opacity-60">{count}</span>
            </button>
          ))}
        </ScrollRow>
      )}

      {/* 节点网格（FLIP：过滤/排序时飞入飞出、邻居让位） */}
      {groupNodes.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-ink-muted">没有匹配的节点</p>
      ) : (
        <motion.div layout className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence initial={false} mode="popLayout">
            {groupNodes.map(({ tag, node }) => {
              const selected = activeGroup?.selected === tag
              const lat = latency[tag]
              const code = nodeRegionCode(node.name, node.regionCode)
              const testing = lat?.state === 'testing'
              return (
                <motion.div
                  key={tag}
                  layout={!reduceMotion}
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.9, y: 10, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.88, y: 8, filter: 'blur(5px)' }}
                  transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.9 }}
                  onClick={() => void select(activeGroup!, tag)}
                  className={cn('px-node group', selected && 'is-sel')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <RegionBadge code={code} />
                      <span className="truncate text-[12.5px] font-bold text-ink" title={node.name}>
                        {stripEmoji(node.name)}
                      </span>
                    </div>
                    <span className={cn('px-lat', latencyClass(lat), testing && 'pop opacity-70')}>{latencyText(lat)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded bg-wash px-1.5 py-0.5 font-mono font-semibold text-ink-muted">{node.protocol.toUpperCase()}</span>
                      <span className="truncate font-mono text-faint">{node.server}:{node.port}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {selected ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-cobalt-wash px-2 py-0.5 text-[10.5px] font-semibold text-cobalt">
                          <span className="h-1.5 w-1.5 rounded-full bg-cobalt" />
                          生效中
                        </span>
                      ) : (
                        <span className="text-[10.5px] font-medium text-faint opacity-0 transition-opacity group-hover:opacity-100">
                          切换
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`测试 ${stripEmoji(node.name)} 延迟`}
                        title="测试节点延迟"
                        onClick={(event) => {
                          event.stopPropagation()
                          void testLatency(tag)
                        }}
                        className={iconButtonClass('neutral', testing ? 'pointer-events-none' : '')}
                      >
                        {testing ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                      </button>
                    </div>
                  </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  )
}
