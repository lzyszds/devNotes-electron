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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowDownUp, ChevronDown, LayoutGrid, List, Loader2, Square, Zap } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { iconButtonClass, Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import PolicyGroupCard from '@/components/ui/PolicyGroupCard'
import PolicyNodeCard from '@/components/ui/PolicyNodeCard'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore, type NodeLatency } from '../useProxyStore'
import ScrollRow from '../components/ScrollRow'
import MorphSearch from '../motion/MorphSearch'
import FilterChip from '../motion/FilterChip'
import CopySparkButton from '../motion/CopySparkButton'
import { NumericRoll } from '@/components/ui/RollingValue'
import { pushProxyToast } from '../motion/toastBridge'
import { CountryFlag, REGION_LABEL, RegionBadge, builtinIconOf, groupIconOf, isBuiltinTag, regionFromFlag, stripEmoji } from '../components/TagLabel'
import type { PolicyGroup, ProxyNode } from '../proxyTypes'

const GROUP_TYPE_LABEL: Record<PolicyGroup['type'], string> = {
  selector: '手动选择',
  urltest: '自动测速',
  fallback: '故障转移',
}

/** 递归解析策略组当前实际展示名称与落地延迟（对标 Surge：显示选中的子组名，同时透出最终延迟） */
function resolveGroupDisplay(
  group: PolicyGroup,
  groupMap: Map<string, PolicyGroup>,
  nodeById: Map<string, ProxyNode>,
  latency: Record<string, NodeLatency>,
): { label: string; latency?: NodeLatency } {
  const sel = group.selected
  if (!sel) {
    return { label: group.type === 'urltest' ? '自动择优' : '未选择' }
  }
  if (sel === 'DIRECT') return { label: '直连 (DIRECT)' }
  if (sel === 'REJECT') return { label: '拦截 (REJECT)' }
  const directNode = nodeById.get(sel)
  if (directNode) return { label: stripEmoji(directNode.name), latency: latency[sel] }

  // 选中项是另一个策略组：摘要显示子组名，延迟沿着子组往下找到落地节点
  const subGroup = groupMap.get(sel)
  const label = subGroup ? stripEmoji(subGroup.tag) : stripEmoji(sel)
  const visited = new Set<string>([group.tag])
  let cur: string | undefined = sel
  while (cur && !visited.has(cur)) {
    visited.add(cur)
    if (nodeById.has(cur)) return { label, latency: latency[cur] }
    const nextGroup = groupMap.get(cur)
    cur = nextGroup?.selected
  }
  return { label }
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
  if (latency.state === 'fail') return latency.kind === 'tcp' ? 'TCP 失败' : '失败'
  return latency.kind === 'tcp' ? `TCP ${latency.ms} ms` : `${latency.ms} ms`
}

/** 滚翻数字要具体的颜色值，不能用 Tailwind 类 */
function latencyColorOf(latency?: NodeLatency): string {
  const cls = latencyClass(latency)
  if (cls === 'fast') return 'var(--cf-jade)'
  if (cls === 'mid') return 'var(--cf-ochre)'
  if (cls === 'slow') return 'var(--cf-danger)'
  return 'var(--cf-faint)'
}

/** 极简视图里的纯文字延迟色（复用语义色，不画胶囊底） */

type NodeViewMode = 'card' | 'minimal'
const VIEW_MODE_KEY = 'devnotes.proxy.nodeViewMode'

function readInitialViewMode(): NodeViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'minimal' ? 'minimal' : 'card'
  } catch {
    return 'card'
  }
}

interface FlipSnapshot {
  el: HTMLElement
  x: number
  y: number
  width: number
  height: number
}

function nodeRegionCode(name: string, regionCode: string): string {
  return regionCode || regionFromFlag(name)
}

export default function PoliciesView({ latency }: { latency: Record<string, NodeLatency> }) {
  const config = useProxyStore((s) => s.config)
  const runtime = useProxyStore((s) => s.runtime)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const testLatency = useProxyStore((s) => s.testLatency)
  const testAllLatency = useProxyStore((s) => s.testAllLatency)
  const cancelLatencyTest = useProxyStore((s) => s.cancelLatencyTest)
  const testingAll = useProxyStore((s) => s.testingAll)
  const testingProgress = useProxyStore((s) => s.testingProgress)
  const { showToast, showErrorToast } = useToast()
  const reduceMotion = useReducedMotion()

  const [query, setQuery] = useState('')
  const [region, setRegion] = useState('all')
  const [regionsExpanded, setRegionsExpanded] = useState(false)
  const [sortByLatency, setSortByLatency] = useState(false)
  const [viewMode, setViewMode] = useState<NodeViewMode>(readInitialViewMode)
  const [activeGroupTag, setActiveGroupTag] = useState<string>('节点选择')
  const regionWrapRef = useRef<HTMLDivElement>(null)
  const listContainerRef = useRef<HTMLDivElement>(null)
  const flipPrevRef = useRef<Map<string, FlipSnapshot>>(new Map())
  const flipModeRef = useRef<NodeViewMode>(viewMode)
  const flipAnimsRef = useRef<Animation[]>([])

  const changeViewMode = (next: NodeViewMode) => {
    setViewMode(next)
    try {
      localStorage.setItem(VIEW_MODE_KEY, next)
    } catch {
      // 隐私模式下忽略存储失败
    }
  }

  // 悬浮地区卡片展开时，点外部或按 Esc 无感收起
  useEffect(() => {
    if (!regionsExpanded) return
    const onPointerDown = (event: PointerEvent) => {
      if (!regionWrapRef.current?.contains(event.target as Node)) setRegionsExpanded(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRegionsExpanded(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [regionsExpanded])

  const profile = activeProfileOf(config)
  const groups = profile?.policyGroups ?? []
  const nodeById = useMemo(() => new Map(config.nodes.map((node) => [`node-${node.id}`, node])), [config.nodes])
  const groupMap = useMemo(() => new Map(groups.map((group) => [group.tag, group])), [groups])

  // 隐式地区自动组不在顶栏占位（它们会在切换对应地区分类时作为第一个卡片出现）
  const visibleGroups = useMemo(
    () => groups.filter((group) => !group.id.startsWith('grp-region-')),
    [groups],
  )
  const activeGroup = visibleGroups.find((group) => group.tag === activeGroupTag) ?? visibleGroups[0]

  // 策略选项：非节点、非 urltest 的成员（如「节点选择」「DIRECT」「REJECT」），urltest 放到下方分类首位
  const policyOptions = useMemo(() => {
    if (!activeGroup) return []
    const options: Array<{ tag: string; title: string; subtitle: string; subGroup?: PolicyGroup; latency?: NodeLatency }> = []
    for (const tag of activeGroup.members) {
      if (nodeById.has(tag)) continue
      if (tag === 'DIRECT') {
        options.push({ tag, title: '直连 (DIRECT)', subtitle: '不经过代理直接连接' })
        continue
      }
      if (tag === 'REJECT') {
        options.push({ tag, title: '拦截 (REJECT)', subtitle: '拒绝该类网络请求' })
        continue
      }
      const subGroup = groupMap.get(tag)
      if (!subGroup || subGroup.type === 'urltest') continue
      const resolved = resolveGroupDisplay(subGroup, groupMap, nodeById, latency)
      options.push({
        tag,
        title: stripEmoji(subGroup.tag),
        subtitle: `当前: ${resolved.label}`,
        subGroup,
        latency: resolved.latency,
      })
    }
    return options
  }, [activeGroup, groupMap, nodeById, latency])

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

  // 当前分类对应的「自动测速」卡片：切到全部显示全局自动，切到某地区显示该地区自动
  const categoryAuto = useMemo(() => {
    if (!activeGroup || activeGroup.type !== 'selector' || query.trim()) return null
    if (effectiveRegion === 'all') {
      const globalAuto = groups.find((g) => g.type === 'urltest' && !g.id.startsWith('grp-region-') && activeGroup.members.includes(g.tag))
      if (!globalAuto) return null
      return {
        tag: globalAuto.tag,
        title: '自动测速（全部节点）',
        subtitle: '每 15 分钟自动选延迟最低节点，不断开已有连接',
        code: '',
      }
    }
    const regionGroup = groups.find((g) => g.id === `grp-region-${effectiveRegion}` && activeGroup.members.includes(g.tag))
    if (!regionGroup) return null
    const regionName = REGION_LABEL[effectiveRegion] ?? effectiveRegion
    return {
      tag: regionGroup.tag,
      title: `${regionName} · 自动测速`,
      subtitle: `自动选择${regionName}延迟最低节点`,
      code: effectiveRegion,
    }
  }, [activeGroup, effectiveRegion, groups, query])

  const groupNodes = useMemo(() => {
    if (!activeGroup) return []
    const q = query.trim().toLowerCase()
    const list = [...new Set(activeGroup.members)]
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

  const totalGroupNodeCount = useMemo(
    () => (activeGroup ? new Set(activeGroup.members.filter((tag) => !isBuiltinTag(tag) && nodeById.has(tag))).size : 0),
    [activeGroup, nodeById],
  )

  // 原生 DOM FLIP（一比一移植 proxy-center-minimal.html 的 flipRenderNodes：离场克隆下沉淡出 + 留存项纯 GPU 滑位 + 新进项轻浮入）
  const nodeOrderKey = useMemo(() => groupNodes.map((item) => item.tag).join('|'), [groupNodes])

  useLayoutEffect(() => {
    const grid = listContainerRef.current
    if (!grid) return

    const captureCurrent = () => {
      const gRect = grid.getBoundingClientRect()
      const nextMap = new Map<string, FlipSnapshot>()
      const els = grid.querySelectorAll<HTMLElement>(':scope > [data-flip-id]:not(.px-flip-leaving)')
      els.forEach((el) => {
        const id = el.dataset.flipId
        if (!id) return
        const r = el.getBoundingClientRect()
        nextMap.set(id, {
          el,
          x: r.left - gRect.left,
          y: r.top - gRect.top,
          width: r.width,
          height: r.height,
        })
      })
      return nextMap
    }

    // 视图模式切换（卡片 ↔ 极简）或首次挂载 / 开启减少动态时，只记录快照不做跨形态动画
    if (reduceMotion || flipModeRef.current !== viewMode || flipPrevRef.current.size === 0) {
      flipModeRef.current = viewMode
      flipPrevRef.current = captureCurrent()
      return
    }

    const prevMap = flipPrevRef.current
    const curMap = captureCurrent()

    // 取消上一次快速切换未播完的 WAAPI 动画与残留克隆
    flipAnimsRef.current.forEach((anim) => anim.cancel())
    flipAnimsRef.current = []
    grid.querySelectorAll(':scope > .px-flip-leaving').forEach((node) => node.remove())

    // 计算当前滚动可视区在 grid 内的纵向范围，只给看得见的节点做动画，避免百节点场景全量克隆掉帧
    const scroller = grid.closest('.overflow-y-auto') as HTMLElement | null
    const gRect = grid.getBoundingClientRect()
    const sRect = scroller?.getBoundingClientRect()
    const visTop = sRect ? sRect.top - gRect.top - 80 : -80
    const visBottom = sRect ? sRect.bottom - gRect.top + 80 : window.innerHeight + 80
    const inView = (y: number, h: number) => y + h >= visTop && y <= visBottom

    const FLOW = 'cubic-bezier(0.22, 1, 0.36, 1)'

    // 1. 离场项：仅克隆可视区内的节点；可视区离场项少于等于 14 个时保留轻高斯模糊，再多自动退回纯合成层防掉帧
    const visibleLeaving: FlipSnapshot[] = []
    prevMap.forEach((snap, id) => {
      if (!curMap.has(id) && inView(snap.y, snap.height)) visibleLeaving.push(snap)
    })
    const useBlur = visibleLeaving.length <= 14

    visibleLeaving.forEach((snap) => {
      const clone = snap.el.cloneNode(true) as HTMLElement
      clone.removeAttribute('data-flip-id')
      clone.classList.add('px-flip-leaving')
      clone.style.position = 'absolute'
      clone.style.left = `${snap.x}px`
      clone.style.top = `${snap.y}px`
      clone.style.width = `${snap.width}px`
      clone.style.height = `${snap.height}px`
      clone.style.margin = '0'
      clone.style.zIndex = '0'
      clone.style.pointerEvents = 'none'
      clone.style.willChange = 'transform, opacity'
      grid.appendChild(clone)
      const frames: Keyframe[] = useBlur
        ? [
            { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.85, filter: 'blur(0px)' },
            { transform: 'translate3d(0, 3px, 0) scale(0.985)', opacity: 0, filter: 'blur(2.5px)' },
          ]
        : [
            { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.85 },
            { transform: 'translate3d(0, 3px, 0) scale(0.985)', opacity: 0 },
          ]
      const anim = clone.animate(frames, { duration: 170, easing: 'ease-out', fill: 'forwards' })
      anim.onfinish = () => clone.remove()
      anim.oncancel = () => clone.remove()
      flipAnimsRef.current.push(anim)
    })

    // 2. 留存项纯 GPU 滑位 / 新进项轻浮淡入（同样只对可视区相关项执行）
    curMap.forEach((cur, id) => {
      const el = cur.el
      const prev = prevMap.get(id)
      if (prev) {
        if (!inView(prev.y, prev.height) && !inView(cur.y, cur.height)) return
        const dx = prev.x - cur.x
        const dy = prev.y - cur.y
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          const anim = el.animate(
            [
              { transform: `translate3d(${dx}px, ${dy}px, 0)` },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 380, easing: FLOW },
          )
          flipAnimsRef.current.push(anim)
        }
      } else if (inView(cur.y, cur.height)) {
        const anim = el.animate(
          [
            { transform: 'translate3d(0, 6px, 0)', opacity: 0 },
            { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          ],
          { duration: 280, easing: FLOW },
        )
        flipAnimsRef.current.push(anim)
      }
    })

    flipPrevRef.current = curMap
  }, [nodeOrderKey, viewMode, reduceMotion])

  // 仅在窗口尺寸变化时清空旧快照（不再监听网格高度变化，避免切分类动画中途触发强制回流卡顿）
  useEffect(() => {
    const onResize = () => {
      flipPrevRef.current.clear()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const copyNode = async (tag: string) => {
    const node = nodeById.get(tag)
    if (!node) return false
    const ok = await copyText(node.rawUri || `${node.server}:${node.port}`)
    pushProxyToast(ok ? `已复制 ${stripEmoji(node.name)}` : '复制失败', ok ? 'success' : 'error')
    return ok
  }

  const select = async (group: PolicyGroup, tag: string) => {
    if (group.selected === tag) return
    try {
      await getProxyWorkbench().selectNode(group.tag, tag)
      await refreshConfig()
      if (!runtime.running) {
        const picked = nodeById.get(tag)
        showToast(`已预选「${picked ? stripEmoji(picked.name) : stripEmoji(tag)}」，启动代理后生效`)
      }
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

  const renderRegionPills = (closeOnPick: boolean) => (
    <>
      <span data-scroll-item className="snap-start">
        <FilterChip
          label="全部"
          count={totalGroupNodeCount}
          active={effectiveRegion === 'all'}
          onClick={() => {
            setRegion('all')
            if (closeOnPick) setRegionsExpanded(false)
          }}
        />
      </span>
      {regions.map(([code, count]) => (
        <span key={code} data-scroll-item className="snap-start">
          <FilterChip
            label={REGION_LABEL[code] ?? code}
            country={code}
            count={count}
            active={effectiveRegion === code}
            onClick={() => {
              setRegion(code)
              if (closeOnPick) setRegionsExpanded(false)
            }}
          />
        </span>
      ))}
    </>
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
      {/* 策略组摘要卡横排（空地区组自动隐藏，避免占位） */}
      <ScrollRow ariaLabel="策略组">
        {visibleGroups.map((group) => {
          const code = regionFromFlag(group.tag)
          const Icon = groupIconOf(group.tag, group.icon)
          const display = resolveGroupDisplay(group, groupMap, nodeById, latency)
          const on = group.tag === activeGroup?.tag
          return (
            <PolicyGroupCard
              key={group.id}
              name={stripEmoji(group.tag)}
              typeLabel={GROUP_TYPE_LABEL[group.type] ?? group.type}
              selection={display.label}
              latency={display.latency}
              regionCode={code || undefined}
              icon={Icon}
              selected={on}
              onClick={() => {
                setActiveGroupTag(group.tag)
                setRegion('all')
              }}
            />
          )
        })}
      </ScrollRow>

      {/* 策略选项（跟随主组 / 自动测速 / 地区组 / DIRECT / REJECT，对标 Surge 嵌套选项） */}
      {policyOptions.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {policyOptions.map((opt) => {
            const selected = activeGroup?.selected === opt.tag
            const code = regionFromFlag(opt.tag)
            const BuiltinIcon = builtinIconOf(opt.tag)
            const Icon = BuiltinIcon ?? groupIconOf(opt.tag, opt.subGroup?.icon)
            return (
              <div
                key={opt.tag}
                onClick={() => void select(activeGroup!, opt.tag)}
                className={cn('px-node select-none group relative z-[1]', selected && 'is-sel')}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {code ? (
                      <CountryFlag code={code} size={15} />
                    ) : (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-wash text-ink-muted">
                        <Icon size={13} aria-hidden />
                      </span>
                    )}
                    <span className="truncate text-[12.5px] font-bold text-ink" title={opt.tag}>
                      {opt.title}
                    </span>
                  </div>
                  {opt.latency && <span className={cn('px-lat shrink-0', latencyClass(opt.latency))}>{latencyText(opt.latency)}</span>}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="truncate text-ink-muted">{opt.subtitle}</span>
                  {selected ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-cobalt-wash px-2 py-0.5 text-[10.5px] font-semibold text-cobalt">
                      <span className="h-1.5 w-1.5 rounded-full bg-cobalt" />
                      生效中
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10.5px] font-medium text-faint opacity-0 transition-opacity group-hover:opacity-100">
                      切换
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 搜索 + 计数 + 排序（仅当组内存在真实节点时显示） */}
      {totalGroupNodeCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <MorphSearch alwaysOpen value={query} onChange={setQuery} placeholder="搜索节点名、地区或服务器…" ariaLabel="搜索节点" className="max-w-md" />
          <div className="flex items-center select-none gap-2 text-[11px] text-ink-muted">
            <span className="font-mono font-semibold text-ink">{groupNodes.length} 个节点</span>
            <span>·</span>
            <button
              type="button"
              onClick={() => {
                if (testingAll) void cancelLatencyTest()
                else void testAllLatency(groupNodes.map((item) => item.tag)).catch((error) => showErrorToast(error))
              }}
              disabled={!testingAll && groupNodes.length === 0}
              title={testingAll ? '停止当前测速' : '仅测当前筛选出的节点'}
              className={cn(
                'flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                testingAll
                  ? 'border-danger/30 bg-danger/10 text-danger hover:border-danger/50'
                  : 'border-line bg-glass text-ink-muted hover:border-line-strong hover:text-ink',
              )}
            >
              {testingAll ? <Square size={10} className="fill-current" /> : <Zap size={12} />}
              {testingAll
                ? testingProgress
                  ? `停止 ${testingProgress.done}/${testingProgress.total}`
                  : '停止测速'
                : '测当前'}
            </button>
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
            {/* 节点视图切换：卡片视图 / 极简列表视图 */}
            <div className="inline-flex h-7 items-center rounded-lg border border-line bg-wash/70 p-0.5" role="group" aria-label="节点视图模式">
              <button
                type="button"
                onClick={() => changeViewMode('card')}
                aria-pressed={viewMode === 'card'}
                title="卡片视图"
                className={cn(
                  'flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors',
                  viewMode === 'card' ? 'bg-sheet text-ink shadow-2xs' : 'text-ink-muted hover:text-ink',
                )}
              >
                <LayoutGrid size={13} />
              </button>
              <button
                type="button"
                onClick={() => changeViewMode('minimal')}
                aria-pressed={viewMode === 'minimal'}
                title="极简列表视图"
                className={cn(
                  'flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors',
                  viewMode === 'minimal' ? 'bg-sheet text-ink shadow-2xs' : 'text-ink-muted hover:text-ink',
                )}
              >
                <List size={13} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 地区筛选：占位固定单行高度；点击右侧展开时原地浮起无感悬浮卡片，覆盖在节点网格之上且首行像素对齐 */}
      {regions.length > 0 && (
        <div ref={regionWrapRef} className="relative z-20 h-9 shrink-0">
          <div className={cn('flex h-full min-w-0 items-center gap-2', regionsExpanded && 'invisible')}>
            <ScrollRow ariaLabel="按地区筛选" className="min-w-0 flex-1" scrollerClassName="gap-1.5">
              {renderRegionPills(false)}
            </ScrollRow>
            {regions.length > 5 && (
              <button
                type="button"
                onClick={() => setRegionsExpanded(true)}
                aria-expanded={false}
                aria-label="展开全部地区"
                title={`展开全部 ${regions.length} 个地区`}
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line bg-sheet/80 text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <ChevronDown size={14} />
              </button>
            )}
          </div>

          <AnimatePresence initial={false}>
            {regionsExpanded && (
              <motion.div
                initial={reduceMotion ? false : { opacity: 0, scale: 0.99 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.99 }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                className="absolute -inset-x-2.5 -top-1.5 z-30 rounded-2xl border border-line bg-sheet/95 px-2.5 py-2 shadow-lg backdrop-blur-md"
              >
                <div className="flex items-start gap-2">
                  <div className="flex max-h-52 min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto py-0.5">
                    {renderRegionPills(true)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRegionsExpanded(false)}
                    aria-expanded
                    aria-label="收起地区列表"
                    title="收起"
                    className="mt-0.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line bg-wash/80 text-ink transition-colors hover:border-line-strong"
                  >
                    <ChevronDown size={14} className="rotate-180" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 节点列表（原生 DOM FLIP：离场下沉淡出 + 留存项纯 GPU 滑位重排，支持卡片 / 极简双视图） */}
      {totalGroupNodeCount === 0 ? (
        policyOptions.length === 0 ? <p className="py-8 text-center text-[13px] text-ink-muted">该策略组暂无可用选项</p> : null
      ) : groupNodes.length === 0 && !categoryAuto ? (
        <p className="py-8 text-center text-[13px] text-ink-muted">没有匹配的节点</p>
      ) : viewMode === 'minimal' ? (
        <div className="rounded-2xl px-2.5 py-2">
          <div ref={listContainerRef} className="relative grid grid-cols-1 gap-x-5 gap-y-0.5 lg:grid-cols-2">
            {categoryAuto && (() => {
              const selected = activeGroup?.selected === categoryAuto.tag
              return (
                <div
                  key={categoryAuto.tag}
                  data-flip-id={categoryAuto.tag}
                  onClick={() => void select(activeGroup!, categoryAuto.tag)}
                  className={cn('px-node-row group relative z-[1]', selected && 'is-sel')}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full transition-all',
                        selected ? 'bg-cobalt shadow-[0_0_0_3px_color-mix(in_srgb,var(--cf-accent)_22%,transparent)]' : 'bg-transparent',
                      )}
                    />
                    {categoryAuto.code ? <CountryFlag code={categoryAuto.code} size={15} /> : <Zap size={14} className="shrink-0 text-cobalt" aria-hidden />}
                    <span className={cn('truncate text-[13px] text-ink', selected ? 'font-semibold' : 'font-medium')}>
                      {categoryAuto.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-cobalt uppercase">AUTO</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-muted">{selected ? '生效中' : '自动择优'}</span>
                </div>
              )
            })()}
            {groupNodes.map(({ tag, node }) => {
              const selected = activeGroup?.selected === tag
              const lat = latency[tag]
              const code = nodeRegionCode(node.name, node.regionCode)
              const testing = lat?.state === 'testing'
              return (
                <div
                  key={tag}
                  data-flip-id={tag}
                  onClick={() => void select(activeGroup!, tag)}
                  className={cn('px-node-row group relative z-[1]', selected && 'is-sel')}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full transition-all',
                        selected ? 'bg-cobalt shadow-[0_0_0_3px_color-mix(in_srgb,var(--cf-accent)_22%,transparent)]' : 'bg-transparent',
                      )}
                    />
                    {code && <CountryFlag code={code} size={15} />}
                    <span
                      className={cn('truncate text-[13px] text-ink', selected ? 'font-semibold' : 'font-medium')}
                      title={node.name}
                    >
                      {stripEmoji(node.name)}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-faint uppercase">{node.protocol}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <CopySparkButton label={stripEmoji(node.name)} onCopy={() => copyNode(tag)} />
                      <button
                        type="button"
                        aria-label={`测试 ${stripEmoji(node.name)} 延迟`}
                        title="单点测速"
                        onClick={(event) => {
                          event.stopPropagation()
                          void testLatency(tag)
                        }}
                        className={iconButtonClass('neutral', testing ? 'pointer-events-none' : '')}
                      >
                        {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                      </button>
                    </div>
                    {lat?.state === 'fail' && lat.error && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label={`查看 ${stripEmoji(node.name)} 测速错误详情`}
                            title="查看错误详情"
                            onClick={(event) => event.stopPropagation()}
                            className={iconButtonClass('neutral', 'text-danger hover:text-danger')}
                          >
                            <AlertCircle size={12} />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="end"
                          className="w-64 p-3 text-[12px]"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2 font-semibold text-danger">
                            <span>测速失败详情</span>
                            {lat.kind && (
                              <span className="rounded bg-wash px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                                {lat.kind === 'tcp' ? 'TCP 握手' : '真实代理'}
                              </span>
                            )}
                          </div>
                          <p className="break-words font-mono text-[11px] leading-relaxed text-ink-muted">
                            {lat.error}
                          </p>
                        </PopoverContent>
                      </Popover>
                    )}
                    <NumericRoll
                      value={lat?.state === 'ok' ? lat.ms ?? 0 : -1}
                      format={() => latencyText(lat)}
                      color={() => latencyColorOf(lat)}
                      className="px-lat-odo"
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div ref={listContainerRef} className="relative grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {categoryAuto && (() => {
            const selected = activeGroup?.selected === categoryAuto.tag
            return (
              <div
                key={categoryAuto.tag}
                data-flip-id={categoryAuto.tag}
                onClick={() => void select(activeGroup!, categoryAuto.tag)}
                className={cn('px-node select-none group relative z-[1]', selected && 'is-sel')}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {categoryAuto.code ? (
                      <RegionBadge code={categoryAuto.code} />
                    ) : (
                      <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-line bg-wash px-1.5 text-[11px] font-medium text-ink-muted">
                        <Zap size={12} className="text-cobalt" aria-hidden />
                        <span>全局</span>
                      </span>
                    )}
                    <span className="truncate text-[12.5px] font-bold text-ink" title={categoryAuto.title}>
                      {categoryAuto.title}
                    </span>
                  </div>
                  <span className="shrink-0 rounded bg-cobalt-wash px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cobalt">AUTO</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="truncate text-ink-muted">{categoryAuto.subtitle}</span>
                  {selected ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-cobalt-wash px-2 py-0.5 text-[10.5px] font-semibold text-cobalt">
                      <span className="h-1.5 w-1.5 rounded-full bg-cobalt" />
                      生效中
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10.5px] font-medium text-faint opacity-0 transition-opacity group-hover:opacity-100">
                      切换
                    </span>
                  )}
                </div>
              </div>
            )
          })()}
          {groupNodes.map(({ tag, node }) => {
            const selected = activeGroup?.selected === tag
            const lat = latency[tag]
            const code = nodeRegionCode(node.name, node.regionCode)
            const testing = lat?.state === 'testing'
            return (
              <PolicyNodeCard
                key={tag}
                name={stripEmoji(node.name)}
                protocol={node.protocol}
                server={node.server}
                port={node.port}
                latency={lat}
                regionCode={code || undefined}
                selected={selected}
                testing={testing}
                latencyPop={lat?.state === 'ok'}
                onClick={() => void select(activeGroup!, tag)}
                onTest={() => void testLatency(tag)}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
