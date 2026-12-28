/*
 * 活动连接（极简通透布局）：
 * - 顶部轻量控制条直接落于画布：MorphSearch + 仅看活跃开关 + 精简实时统计文本 + 长按断开全部 HoldPill；
 * - 主体单层通透表格容器包裹虚拟滚动连接流，窄窗口横向滚动不压扁列宽；空状态直接落画布，无套娃边框。
 */
import { useMemo, useState } from 'react'
import { ArrowRight, Radio } from 'lucide-react'
import { JadeSwitch, Popover, PopoverContent, PopoverTrigger, ToolEmpty } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import VirtualList from '@/components/ui/VirtualList'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import { TagLabel, isBuiltinTag, stripEmoji } from '../components/TagLabel'
import { formatBytes, formatTime } from '../components/proxyFormat'
import MorphSearch from '../motion/MorphSearch'
import HoldPill from '../motion/HoldPill'
import { pushProxyToast } from '../motion/toastBridge'
import type { ProxyConnection, ProxyRule, RuleType } from '../proxyTypes'

const ROW_HEIGHT = 40

const COLUMNS =
  'grid-cols-[72px_62px_118px_minmax(0,1.25fr)_52px_minmax(0,1.15fr)_minmax(0,1.55fr)_78px_78px]'

function newRuleId(): string {
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export default function ActivityView() {
  const connections = useProxyStore((s) => s.connections)
  const config = useProxyStore((s) => s.config)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()
  const [query, setQuery] = useState('')
  const [activeOnly, setActiveOnly] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)

  const activeProfile = activeProfileOf(config)

  const groupTags = useMemo(
    () => new Set((activeProfile?.policyGroups ?? []).map((group) => group.tag)),
    [activeProfile],
  )

  const quickTargets = useMemo(() => {
    const mainGroupTag =
      activeProfile?.policyGroups.find((g) => g.id === 'grp-main' || stripEmoji(g.tag) === '节点选择')?.tag ??
      activeProfile?.policyGroups[0]?.tag ??
      '🚀 节点选择'
    return [
      { label: '直连', target: 'DIRECT' },
      { label: '代理', target: mainGroupTag },
      { label: '拒绝', target: 'REJECT' },
    ]
  }, [activeProfile])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return connections.filter((item) => {
      if (activeOnly && item.closedAt) return false
      if (!keyword) return true
      return (
        item.host.toLowerCase().includes(keyword) ||
        (item.process ?? '').toLowerCase().includes(keyword) ||
        item.rule.toLowerCase().includes(keyword) ||
        item.chains.join(' ').toLowerCase().includes(keyword)
      )
    })
  }, [connections, query, activeOnly])

  const stats = useMemo(() => {
    let active = 0
    let up = 0
    let down = 0
    for (const item of connections) {
      if (item.closedAt) continue
      active += 1
      up += item.upload
      down += item.download
    }
    return { active, up, down }
  }, [connections])

  const disconnectAll = async () => {
    const count = connections.filter((item) => !item.closedAt).length
    if (count === 0) return
    try {
      const ok = await getProxyWorkbench().closeAllConnections()
      pushProxyToast(ok ? `已断开 ${count} 条活跃连接` : '断开失败：代理未运行', ok ? 'success' : 'error')
    } catch (error) {
      showErrorToast(error)
    }
  }

  const addRule = async (connection: ProxyConnection, target: string, byProcess: boolean) => {
    const profile = activeProfileOf(config)
    if (!profile) {
      showToast('还没有配置，无法添加规则', 'error')
      return
    }
    const type: RuleType = byProcess ? 'PROCESS-NAME' : 'DOMAIN-SUFFIX'
    const value = byProcess ? connection.process ?? '' : connection.host
    if (!value) {
      showToast(byProcess ? '这条连接没有进程名' : '这条连接没有目标域名', 'error')
      return
    }
    setPendingId(null)
    try {
      const api = getProxyWorkbench()
      const latest = activeProfileOf(await api.getConfig())
      const rule: ProxyRule = { id: newRuleId(), enabled: true, type, value, target }
      await api.updateProfile(profile.id, { customRules: [rule, ...(latest?.customRules ?? [])] })
      await refreshConfig()
      showToast(`已添加规则：${value} → ${stripEmoji(target)}`)
    } catch (error) {
      showErrorToast(error)
    }
  }

  return (
    <div className="px-view-in flex h-full min-h-0 flex-col gap-3 px-5 pt-1 pb-3">
      {/* 顶部极简控制条：直接落画布，零胶囊套框 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <MorphSearch
            alwaysOpen
            value={query}
            onChange={setQuery}
            placeholder="搜索域名、进程、规则或出口…"
            ariaLabel="搜索连接"
            className="w-60 sm:w-72"
          />

          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-ink-muted select-none">
            <JadeSwitch size="sm" checked={activeOnly} onChange={setActiveOnly} ariaLabel="仅看活跃连接" />
            <span>仅看活跃</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3.5 font-mono text-[11.5px] text-ink-muted tabular-nums">
            <span>
              活跃 <strong className="font-semibold text-ink">{stats.active}</strong>
            </span>
            <span>
              下行 <strong className="font-semibold text-ink">{formatBytes(stats.down)}</strong>
            </span>
            <span>
              上行 <strong className="font-semibold text-ink">{formatBytes(stats.up)}</strong>
            </span>
          </div>
          <HoldPill empty={stats.active === 0} onComplete={() => void disconnectAll()} />
        </div>
      </div>

      {/* 主体：空状态直接落画布，有数据时展示单层清透表格 */}
      {filtered.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <ToolEmpty
            icon={Radio}
            title={connections.length === 0 ? '还没有连接记录' : '没有匹配的连接'}
            hint="代理运行后，这里会实时显示每个应用的网络流向，点击任意行可一键添加分流规则"
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-sheet/88 shadow-tile">
          <div className="flex h-full min-h-0 flex-1 overflow-x-auto overflow-y-hidden">
            <div className="flex h-full min-h-0 min-w-[940px] flex-1 flex-col">
              <div
                className={cn(
                  'grid h-9 shrink-0 items-center gap-2 border-b border-line-soft px-4 text-[11.5px] font-medium text-ink-muted',
                  COLUMNS,
                )}
              >
                <span>时间</span>
                <span>状态</span>
                <span>进程</span>
                <span>目标主机</span>
                <span>协议</span>
                <span>命中规则</span>
                <span>出口链路</span>
                <span className="text-right">上传</span>
                <span className="text-right">下载</span>
              </div>

              <VirtualList
                items={filtered}
                rowHeight={ROW_HEIGHT}
                getRowKey={(item) => item.id}
                className="min-h-0 flex-1"
                renderRow={(item) => (
                  <Popover open={pendingId === item.id} onOpenChange={(open) => setPendingId(open ? item.id : null)}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={cn(
                          'grid h-full w-full cursor-pointer items-center gap-2 border-b border-line-soft/65 px-4 text-left text-[12.5px] transition-colors hover:bg-wash/60',
                          item.closedAt && 'opacity-60',
                          COLUMNS,
                        )}
                      >
                        <span className="font-mono text-[11.5px] text-faint tabular-nums">
                          {formatTime(item.start)}
                        </span>

                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 text-[11.5px]',
                            item.closedAt ? 'text-faint' : 'text-jade',
                          )}
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              item.closedAt ? 'bg-line-strong' : 'bg-jade',
                            )}
                          />
                          {item.closedAt ? '关闭' : '活跃'}
                        </span>

                        <span className="truncate font-medium text-ink" title={item.process || undefined}>
                          {item.process || '—'}
                        </span>

                        <span className="truncate font-mono text-[12px] text-ink" title={item.destination}>
                          {item.destination}
                        </span>

                        <span className="font-mono text-[11px] text-faint uppercase">{item.network}</span>

                        <span
                          className="truncate font-mono text-[11.5px] text-ink-muted"
                          title={`${item.rule} ${item.rulePayload}`}
                        >
                          {item.rule}
                          {item.rulePayload ? ` · ${item.rulePayload}` : ''}
                        </span>

                        <span className="flex min-w-0 items-center gap-1 overflow-hidden" title={item.chains.join(' → ')}>
                          {item.chains.length === 0 && <span className="text-faint">—</span>}
                          {item.chains.map((chain, index) => (
                            <span key={`${chain}-${index}`} className="flex min-w-0 items-center gap-1">
                              {index > 0 && <ArrowRight size={10} className="shrink-0 text-faint" />}
                              {groupTags.has(chain) || isBuiltinTag(chain) ? (
                                <TagLabel
                                  tag={chain}
                                  size={12}
                                  className="min-w-0"
                                  textClassName="text-[12px] text-ink"
                                />
                              ) : (
                                <span className="min-w-0 truncate text-[12px] text-ink" title={chain}>
                                  {stripEmoji(chain)}
                                </span>
                              )}
                            </span>
                          ))}
                        </span>

                        <span className="text-right font-mono text-[11.5px] text-ink-muted tabular-nums">
                          {formatBytes(item.upload)}
                        </span>

                        <span className="text-right font-mono text-[11.5px] text-ink tabular-nums">
                          {formatBytes(item.download)}
                        </span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-64 rounded-2xl border-line bg-sheet/95 p-1.5 shadow-lg backdrop-blur-md">
                      <p className="truncate px-2.5 py-1.5 font-mono text-[11px] font-semibold text-ink-muted">
                        一键加规则 · {item.host}
                      </p>
                      <div className="space-y-0.5">
                        {quickTargets.map((option) => (
                          <button
                            key={option.target}
                            type="button"
                            onClick={() => void addRule(item, option.target, false)}
                            className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[12.5px] text-ink transition-colors hover:bg-wash"
                          >
                            <span>此域名走{option.label}</span>
                            <span className="truncate font-mono text-[11px] text-faint">
                              {stripEmoji(option.target)}
                            </span>
                          </button>
                        ))}
                        {item.process && (
                          <button
                            type="button"
                            onClick={() => void addRule(item, 'DIRECT', true)}
                            className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-t border-line-soft px-2.5 text-left text-[12.5px] text-ink transition-colors hover:bg-wash"
                          >
                            <span className="truncate">进程 {item.process} 直连</span>
                            <span className="shrink-0 font-mono text-[11px] text-faint">DIRECT</span>
                          </button>
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-line-soft px-4 py-1.5 font-mono text-[10.5px] text-faint">
            <span>共 {filtered.length} / {connections.length} 条连接</span>
            <span>点击任意行可快速添加域名或进程规则</span>
          </div>
        </div>
      )}
    </div>
  )
}
