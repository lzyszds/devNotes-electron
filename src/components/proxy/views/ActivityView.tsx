/*
 * 活动连接：虚拟滚动的实时连接表 + 一键加规则。
 *
 * 断开连接（DELETE /connections/:id）目前没有对应的 IPC 方法，
 * 所以行操作里不放「断开」——放一个点了没反应的按钮比没有更糟。
 * 一键加规则插到自定义规则最前面：自定义规则优先级本就高于规则集，
 * 插在顶部才能保证立刻盖过已有规则。
 *
 * 表格整体放进横向滚动容器并给一个最小宽度：列宽原来全靠 minmax(0,1fr) 压缩，
 * 窗口一窄「出口链路 / 命中规则」被压到只剩一两个字，右侧的上下行流量列直接
 * 掉出可视区且滚不到 —— 现在窄了就横滚，列宽始终保持可读。
 */
import { useMemo, useRef, useState } from 'react'
import { Radio, Search } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger, Switch, ToolEmpty } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import VirtualList from '@/components/ui/VirtualList'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import { TagLabel, isBuiltinTag, stripEmoji } from '../components/TagLabel'
import type { ProxyConnection, ProxyRule, RuleType } from '../proxyTypes'

const ROW_HEIGHT = 40

/** target 是要写进规则的出站 tag，必须与配置里的字符串一字不差；label 只是给人看的 */
const QUICK_TARGETS: Array<{ label: string; target: string }> = [
  { label: '直连', target: 'DIRECT' },
  { label: '代理', target: '🚀 节点选择' },
  { label: '拒绝', target: 'REJECT' },
]

const COLUMNS = 'grid-cols-[76px_64px_140px_minmax(0,1.6fr)_56px_minmax(0,1fr)_minmax(0,1.1fr)_84px_84px]'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} K`
  return `${(bytes / 1024 / 1024).toFixed(1)} M`
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
}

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
  const searchRef = useRef<HTMLInputElement>(null)

  /*
   * 链路里的每一跳可能是策略组、内置出站或具体节点。只有前两者才配图标 ——
   * 给节点名也套一个「节点选择」的图标会误导人以为那是个组。
   */
  const groupTags = useMemo(
    () => new Set((activeProfileOf(config)?.policyGroups ?? []).map((group) => group.tag)),
    [config],
  )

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
    // 先同步收起气泡：双击时第二下点不到已消失的按钮，不会连加两条
    setPendingId(null)
    try {
      const api = getProxyWorkbench()
      // 以磁盘上的最新规则为底再插：setPendingId 到下一次 config 刷新之间，
      // 页面里的 config 可能已经过期，直接用它会覆盖掉刚加的规则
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
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-notion-200 px-5 py-3">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-notion-200 bg-white px-3">
          <Search size={15} className="shrink-0 text-notion-faint" />
          <input
            ref={searchRef}
            data-proxy-search
            value={query}
            onChange={(event) => {
              if (event.target.value !== query) setQuery(event.target.value)
            }}
            placeholder="搜索域名、进程、规则或出口…"
            aria-label="搜索连接"
            className="w-full bg-transparent text-[13px] text-notion-ink placeholder:text-notion-faint focus:outline-none"
          />
        </div>
        <Switch checked={activeOnly} onChange={setActiveOnly} label="仅看活跃" />
        <span className="shrink-0 text-[12px] text-notion-muted tabular-nums">{filtered.length} 条</span>
      </div>

      {filtered.length === 0 ? (
        <ToolEmpty icon={Radio} title={connections.length === 0 ? '还没有连接' : '没有匹配的连接'} hint="代理运行后，这里实时显示每个应用的连接" />
      ) : (
        <div className="min-h-0 flex-1 overflow-x-auto">
          {/* 表头和行共用同一套列宽；窄窗口下整张表横滚，而不是把列压扁 */}
          <div className="flex h-full min-h-0 min-w-[960px] flex-col">
            <div className={cn('grid h-9 shrink-0 items-center gap-2 border-b border-notion-200 px-5 text-[12px] font-medium text-notion-muted', COLUMNS)}>
              <span>时间</span><span>状态</span><span>进程</span><span>目标</span><span>网络</span>
              <span>命中规则</span><span>出口链路</span><span className="text-right">上传</span><span className="text-right">下载</span>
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
                      className={cn('grid h-full w-full cursor-pointer items-center gap-2 px-5 text-left text-[13px] hover:bg-notion-100', COLUMNS)}
                    >
                      <span className="font-mono text-[12px] text-notion-muted tabular-nums">{formatTime(item.start)}</span>
                      <span className={cn('inline-flex items-center gap-1.5 text-[12px]', item.closedAt ? 'text-notion-faint' : 'text-jade')}>
                        <span className={cn('h-1.5 w-1.5 rounded-full', item.closedAt ? 'bg-notion-300' : 'bg-jade')} />
                        {item.closedAt ? '关闭' : '活跃'}
                      </span>
                      <span className="truncate text-notion-ink">{item.process || '—'}</span>
                      <span className="truncate font-mono text-[12.5px] text-notion-ink">{item.destination}</span>
                      <span className="font-mono text-[11.5px] text-notion-muted uppercase">{item.network}</span>
                      <span className="truncate text-notion-muted" title={`${item.rule} ${item.rulePayload}`}>
                        {item.rule}
                        {item.rulePayload ? ` ${item.rulePayload}` : ''}
                      </span>
                      <span className="flex min-w-0 items-center gap-1 overflow-hidden" title={item.chains.join(' → ')}>
                        {item.chains.length === 0 && <span className="text-notion-faint">—</span>}
                        {item.chains.map((chain, index) => (
                          <span key={`${chain}-${index}`} className="flex min-w-0 items-center gap-1">
                            {index > 0 && <span className="shrink-0 text-notion-faint">→</span>}
                            {groupTags.has(chain) || isBuiltinTag(chain) ? (
                              <TagLabel tag={chain} size={13} className="min-w-0" textClassName="text-[12.5px] text-notion-ink" />
                            ) : (
                              <span className="min-w-0 truncate text-[12.5px] text-notion-ink" title={chain}>
                                {stripEmoji(chain)}
                              </span>
                            )}
                          </span>
                        ))}
                      </span>
                      <span className="text-right font-mono text-[12px] text-notion-muted tabular-nums">{formatBytes(item.upload)}</span>
                      <span className="text-right font-mono text-[12px] text-notion-muted tabular-nums">{formatBytes(item.download)}</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-64 p-1.5">
                    <p className="px-2 py-1.5 text-[12px] font-medium text-notion-muted">一键加规则 · {item.host}</p>
                    {QUICK_TARGETS.map((option) => (
                      <button
                        key={option.target}
                        type="button"
                        onClick={() => void addRule(item, option.target, false)}
                        className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 text-left text-[13px] text-notion-ink hover:bg-notion-100"
                      >
                        <span>此域名走{option.label}</span>
                        <span className="truncate text-[11.5px] text-notion-faint">{stripEmoji(option.target)}</span>
                      </button>
                    ))}
                    {item.process && (
                      <button
                        type="button"
                        onClick={() => void addRule(item, 'DIRECT', true)}
                        className="flex h-8 w-full cursor-pointer items-center rounded-md px-2 text-left text-[13px] text-notion-ink hover:bg-notion-100"
                      >
                        进程 {item.process} 直连
                      </button>
                    )}
                  </PopoverContent>
                </Popover>
              )}
            />
          </div>
        </div>
      )}
    </div>
  )
}
