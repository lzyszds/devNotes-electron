/*
 * 订阅与配置档（极简通透布局）：
 * - 顶部精简单行配置档条：横向轻量配置档选项 + 行内新建/重命名 + 右侧节点统计与导入主操作，彻底消除空洞大白框；
 * - 主区域直接落于画布：空状态直接展示 BreathingEmptyState 呼吸插画（零套娃边框），有订阅时呈双列单层质感卡片。
 *
 * 流量进度保持「已用 / 总量」语义，与 Subscription-Userinfo 原始字段对齐。
 */
import { useMemo, useState } from 'react'
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import {
  BreathingEmptyState,
  Button,
  InlineConfirm,
  Input,
  JadeSwitch,
  Select,
  Textarea,
  iconButtonClass,
} from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import ImportDialog from '../components/ImportDialog'
import type { SubscriptionSource } from '../proxyTypes'

const AUTO_UPDATE_OPTIONS = [
  { value: 0, label: '仅手动更新' },
  { value: 6, label: '每 6 小时' },
  { value: 12, label: '每 12 小时' },
  { value: 24, label: '每 24 小时' },
]

function formatGb(bytes: number): string {
  if (bytes <= 0) return '0'
  const gb = bytes / 1024 / 1024 / 1024
  return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)
}

function formatDate(timestamp?: number): string {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export default function ProfilesView() {
  const config = useProxyStore((s) => s.config)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()
  const [importOpen, setImportOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [profileRenameDraft, setProfileRenameDraft] = useState('')

  const profile = activeProfileOf(config)

  const inventory = useMemo(() => {
    const enabledNodes = config.nodes.filter(
      (node) => node.sourceId === 'local' || (profile ? profile.subscriptionIds.includes(node.sourceId) : true),
    ).length
    const localNodes = config.nodes.filter((node) => node.sourceId === 'local').length
    return {
      enabledNodes,
      localNodes,
      totalNodes: config.nodes.length,
    }
  }, [config.nodes, profile])

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    setBusy(true)
    try {
      await action()
      await refreshConfig()
      showToast(success)
      return true
    } catch (error) {
      showErrorToast(error)
      return false
    } finally {
      setBusy(false)
    }
  }

  const removeSubscription = async (sub: SubscriptionSource) => {
    await run(() => getProxyWorkbench().removeSubscription(sub.id), '订阅已删除')
  }

  const sync = async (sub: SubscriptionSource) => {
    setSyncingId(sub.id)
    try {
      await getProxyWorkbench().syncSubscription(sub.id)
      await refreshConfig()
      showToast(`${sub.name || '订阅'}已同步`)
    } catch (error) {
      showErrorToast(error)
    } finally {
      setSyncingId(null)
    }
  }

  const createProfile = async () => {
    const name = draftName.trim()
    if (!name) return
    const ok = await run(() => getProxyWorkbench().createProfile(name), `已创建配置「${name}」`)
    if (ok) {
      setDraftName('')
      setCreating(false)
    }
  }

  const commitRenameProfile = async (id: string) => {
    const name = profileRenameDraft.trim()
    const target = config.profiles.find((p) => p.id === id)
    if (!target || !name || name === target.name) {
      setRenamingId(null)
      return
    }
    const ok = await run(() => getProxyWorkbench().updateProfile(id, { name }), `配置已重命名为「${name}」`)
    if (ok) setRenamingId(null)
  }

  return (
    <div className="px-view-in flex h-full min-h-0 flex-col gap-5 overflow-y-auto px-5 pt-1 pb-16 [scrollbar-gutter:stable]">
      {/* 配置档区：紧凑轻量单层条，绝不人为拉高留白 */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold text-ink">配置档</h2>
            <span className="text-[11.5px] text-faint">每套配置独立保存规则、策略组与启用的订阅</span>
          </div>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setCreating((v) => !v)
              setRenamingId(null)
            }}
          >
            <Plus size={12} />
            新建配置
          </Button>
        </div>

        {creating && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void createProfile()
            }}
            className="flex max-w-md items-center gap-2"
          >
            <Input
              autoFocus
              inputSize="sm"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setCreating(false)
              }}
              placeholder="输入新配置档名称…"
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={busy || !draftName.trim()}>
              创建
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setCreating(false)}>
              取消
            </Button>
          </form>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {config.profiles.map((item) => {
            const isActive = item.id === config.activeProfileId
            const isRenaming = renamingId === item.id
            if (isRenaming) {
              return (
                <form
                  key={item.id}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void commitRenameProfile(item.id)
                  }}
                  className="flex items-center gap-1 rounded-xl border border-line bg-sheet px-2 py-1"
                >
                  <Input
                    autoFocus
                    inputSize="xs"
                    value={profileRenameDraft}
                    onChange={(event) => setProfileRenameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setRenamingId(null)
                    }}
                    className="w-36"
                  />
                  <button type="submit" aria-label="保存" className={iconButtonClass('neutral')}>
                    <Check size={13} className="text-jade" />
                  </button>
                  <button
                    type="button"
                    aria-label="取消"
                    onClick={() => setRenamingId(null)}
                    className={iconButtonClass('neutral')}
                  >
                    <X size={13} />
                  </button>
                </form>
              )
            }

            return (
              <div
                key={item.id}
                className={cn(
                  'group flex items-center gap-2.5 rounded-xl border px-3.5 py-2 transition-colors',
                  isActive
                    ? 'border-line-strong bg-sheet shadow-2xs'
                    : 'border-line-soft bg-sheet/55 hover:border-line hover:bg-sheet/85',
                )}
                style={isActive ? { borderColor: 'var(--px-border-jade)' } : undefined}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isActive) return
                    void run(() => getProxyWorkbench().setActiveProfile(item.id), `已切换配置：${item.name}`)
                  }}
                  className="flex cursor-pointer items-center gap-2 text-left"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      background: isActive ? 'var(--px-jade)' : 'var(--cf-line-strong)',
                    }}
                  />
                  <div>
                    <p className="text-[12.5px] font-semibold leading-tight text-ink">{item.name}</p>
                    <p className="mt-0.5 font-mono text-[10.5px] text-faint tabular-nums">
                      {item.policyGroups.length} 组 · {item.customRules.length} 规则 · {item.subscriptionIds.length} 订阅
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 pl-1">
                  <button
                    type="button"
                    aria-label={`重命名 ${item.name}`}
                    title="重命名"
                    onClick={() => {
                      setRenamingId(item.id)
                      setProfileRenameDraft(item.name)
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-faint opacity-0 transition hover:bg-wash hover:text-ink group-hover:opacity-100"
                  >
                    <Pencil size={12} />
                  </button>
                  {config.profiles.length > 1 && (
                    <InlineConfirm
                      size="xs"
                      label="删"
                      confirmLabel="确认"
                      onConfirm={() => void run(() => getProxyWorkbench().deleteProfile(item.id), '配置已删除')}
                    />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* 订阅源主区域：直接落于画布，零双层套框 */}
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[13px] font-semibold text-ink">订阅源</h2>
            <span className="font-mono text-[11px] text-faint tabular-nums">
              {config.subscriptions.length} 个订阅 · 已启用 {inventory.enabledNodes} 节点
              {inventory.localNodes > 0 ? `（含手动 ${inventory.localNodes}）` : ''}
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
            <Plus size={13} />
            导入订阅 / 节点
          </Button>
        </div>

        {config.subscriptions.length === 0 ? (
          <div className="flex flex-1 items-center justify-center py-6">
            <BreathingEmptyState
              icon={RefreshCw}
              title="还没有订阅"
              hint="支持 Clash、Sing-box、Base64 订阅链接或单条节点链接，导入后自动同步节点与流量信息"
              action={
                <Button variant="default" size="sm" onClick={() => setImportOpen(true)}>
                  <Plus size={14} />
                  导入订阅或节点
                </Button>
              }
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
            {config.subscriptions.map((sub) => {
              const enabled = profile ? profile.subscriptionIds.includes(sub.id) : true
              return (
                <SubscriptionCard
                  key={sub.id}
                  sub={sub}
                  enabled={enabled}
                  syncing={syncingId === sub.id}
                  onToggleEnabled={(checked) => {
                    if (!profile) return
                    const nextIds = checked
                      ? Array.from(new Set([...profile.subscriptionIds, sub.id]))
                      : profile.subscriptionIds.filter((id) => id !== sub.id)
                    void run(
                      () => getProxyWorkbench().updateProfile(profile.id, { subscriptionIds: nextIds }),
                      checked ? `已为「${profile.name}」启用订阅` : `已从「${profile.name}」停用订阅`,
                    )
                  }}
                  onSync={() => void sync(sub)}
                  onRemove={() => void removeSubscription(sub)}
                  onRename={(nextName) =>
                    void run(
                      () => getProxyWorkbench().updateSubscription(sub.id, { name: nextName }),
                      `订阅已重命名为「${nextName}」`,
                    )
                  }
                  onSaveHosts={(hosts) =>
                    void run(() => getProxyWorkbench().updateSubscription(sub.id, { hosts }), '节点域名重写已保存')
                  }
                  onChangeHours={(hours) =>
                    void run(
                      () => getProxyWorkbench().updateSubscription(sub.id, { autoUpdateHours: hours }),
                      '自动更新周期已修改',
                    )
                  }
                  onDismissError={() =>
                    void getProxyWorkbench()
                      .updateSubscription(sub.id, { lastError: '' })
                      .then(() => refreshConfig())
                      .catch(() => undefined)
                  }
                />
              )
            })}
          </div>
        )}
      </section>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        busy={busy}
        onAddSubscription={(input) =>
          run(
            () =>
              getProxyWorkbench().addSubscription({
                url: input.url,
                name: input.name || undefined,
                format: input.format,
                autoUpdateHours: input.autoUpdateHours,
              }),
            '订阅已添加',
          )
        }
        onAddNodes={(links) => run(() => getProxyWorkbench().addNodes(links), '节点已添加')}
      />
    </div>
  )
}

function SubscriptionCard({
  sub,
  enabled,
  syncing,
  onToggleEnabled,
  onSync,
  onRemove,
  onRename,
  onChangeHours,
  onDismissError,
  onSaveHosts,
}: {
  sub: SubscriptionSource
  enabled: boolean
  syncing: boolean
  onToggleEnabled: (enabled: boolean) => void
  onSync: () => void
  onRemove: () => void
  onRename: (name: string) => void
  onChangeHours: (hours: number) => void
  onDismissError: () => void
  onSaveHosts: (hosts: string) => void
}) {
  const { showToast } = useToast()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(sub.name)
  const [hostsOpen, setHostsOpen] = useState(false)
  const [hostsDraft, setHostsDraft] = useState(sub.hosts ?? '')

  const hostCount = (sub.hosts ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith('#')).length
  const traffic = sub.traffic
  const used = traffic ? traffic.uploadBytes + traffic.downloadBytes : 0
  const percent = traffic && traffic.totalBytes > 0 ? Math.min(100, (used / traffic.totalBytes) * 100) : null
  const expired = traffic?.expireAt ? traffic.expireAt < Date.now() : false

  const quotaColor =
    expired || (percent != null && percent >= 90)
      ? 'var(--cf-danger)'
      : percent != null && percent >= 70
        ? 'var(--px-gold)'
        : 'var(--px-jade)'

  const commitRename = () => {
    const next = draft.trim()
    setEditing(false)
    if (next && next !== sub.name) onRename(next)
  }

  const copyUrl = async () => {
    const ok = await copyText(sub.url)
    showToast(ok ? '订阅链接已复制' : '复制失败', ok ? 'default' : 'error')
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-2xl border border-line bg-sheet/90 p-4 shadow-tile transition-opacity',
        !enabled && 'opacity-60',
      )}
    >
      <div className="flex items-center gap-2.5">
        <JadeSwitch
          size="sm"
          checked={enabled}
          onChange={onToggleEnabled}
          ariaLabel={enabled ? `从当前配置停用 ${sub.name || '订阅'}` : `在当前配置启用 ${sub.name || '订阅'}`}
        />
        {editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              commitRename()
            }}
            className="flex min-w-0 flex-1 items-center gap-1"
          >
            <Input
              autoFocus
              inputSize="xs"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setEditing(false)
              }}
              placeholder="输入订阅名称"
              className="flex-1"
            />
            <button type="submit" aria-label="保存订阅名称" className={iconButtonClass('neutral')}>
              <Check size={13} className="text-jade" />
            </button>
            <button
              type="button"
              aria-label="取消重命名"
              onClick={() => setEditing(false)}
              className={iconButtonClass('neutral')}
            >
              <X size={13} />
            </button>
          </form>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-ink">{sub.name || '未命名订阅'}</span>
            <button
              type="button"
              aria-label={`重命名 ${sub.name || '订阅'}`}
              title="重命名订阅"
              onClick={() => {
                setDraft(sub.name)
                setEditing(true)
              }}
              className={iconButtonClass('neutral')}
            >
              <Pencil size={12} />
            </button>
          </div>
        )}

        <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">{sub.nodeCount} 节点</span>

        <button
          type="button"
          aria-label="立即同步"
          title="立即同步"
          onClick={onSync}
          disabled={syncing}
          className={iconButtonClass('neutral')}
        >
          {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
        </button>

        <InlineConfirm size="xs" label="删除" confirmLabel="确认" onConfirm={onRemove} />
      </div>

      {/* 订阅链接（轻量无框，仅底色微区分） */}
      <div className="flex items-center gap-2 rounded-lg border border-line-soft bg-sheet/75 px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-faint" title={sub.url}>
          {sub.url}
        </span>
        <button
          type="button"
          aria-label="复制订阅链接"
          title="复制订阅链接"
          onClick={() => void copyUrl()}
          className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-faint hover:bg-sheet hover:text-ink"
        >
          <Copy size={11} />
        </button>
      </div>

      {/* 流量进度条 */}
      {traffic && (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
            <span className="font-mono font-medium text-ink">
              已用 {formatGb(used)} / {formatGb(traffic.totalBytes)} GB
              {percent != null && <span className="ml-1.5 text-[11px] text-faint">{percent.toFixed(0)}%</span>}
            </span>
            <span className={cn('font-mono text-[11.5px]', expired ? 'font-semibold text-danger' : 'text-ink-muted')}>
              {expired ? '已到期' : `到期 ${formatDate(traffic.expireAt)}`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-wash-strong">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${percent ?? 0}%`, background: quotaColor }}
            />
          </div>
        </div>
      )}

      {/* 底部元信息 + 自动更新周期 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11.5px] text-faint tabular-nums">
            {sub.lastSyncedAt ? `同步于 ${formatDate(sub.lastSyncedAt)}` : '尚未同步'}
          </span>
          {sub.lastError && (
            <span
              title={sub.lastError}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger-wash px-2 py-0.5 text-[11px] font-medium text-danger"
            >
              <span>同步失败</span>
              <button
                type="button"
                aria-label="忽略失败提示"
                title="清除提示"
                onClick={onDismissError}
                className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-full hover:bg-danger/15"
              >
                <X size={10} />
              </button>
            </span>
          )}
        </div>
        <div className="w-32 shrink-0">
          <Select value={sub.autoUpdateHours} options={AUTO_UPDATE_OPTIONS} onChange={onChangeHours} size="xs" />
        </div>
      </div>

      {/* 零抖动折叠：节点域名重写 */}
      <div className="border-t border-line-soft pt-2.5">
        <button
          type="button"
          onClick={() => {
            setHostsDraft(sub.hosts ?? '')
            setHostsOpen((open) => !open)
          }}
          className="flex w-full cursor-pointer items-center justify-between gap-3 text-left text-[12px] text-ink-muted transition-colors hover:text-ink"
        >
          <span>节点域名重写</span>
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-faint tabular-nums">
            <span>{hostCount > 0 ? `${hostCount} 条` : '未设置'}</span>
            <ChevronDown size={13} className={cn('transition-transform duration-200', hostsOpen && 'rotate-180')} />
          </span>
        </button>

        <div className="px-collapse-grid" data-open={hostsOpen ? 'true' : 'false'}>
          <div className="px-collapse-inner">
            <div className="mt-2.5 space-y-2">
              <Textarea
                value={hostsDraft}
                onChange={(event) => setHostsDraft(event.target.value)}
                rows={4}
                placeholder={'节点域名 目标主机\n例如 c70ac48e-2018.163cdn-agent.net 119.147.195.129'}
                className="min-h-24 resize-none font-mono text-[12px] leading-relaxed"
              />
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11.5px] leading-relaxed text-faint">
                  一行一条：原域名 目标主机。只改连接落点，TLS 的 SNI 仍保持原域名。
                </p>
                <Button
                  variant="outline"
                  size="xs"
                  className="shrink-0"
                  onClick={() => {
                    if (hostsDraft.trim() === (sub.hosts ?? '').trim()) {
                      setHostsOpen(false)
                      return
                    }
                    onSaveHosts(hostsDraft)
                  }}
                >
                  保存
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
