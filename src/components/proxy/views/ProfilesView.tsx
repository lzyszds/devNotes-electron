/*
 * 订阅与配置：Profile 切换、订阅卡片、手动节点导入。
 *
 * 流量进度用「已用 / 总量」而不是剩余：Subscription-Userinfo 给的就是
 * upload + download 与 total，换算成剩余要多一次减法，还容易和到期时间混淆。
 */
import { useState } from 'react'
import { Check, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { BreathingEmptyState, Button, Input, Select, Switch, Textarea, ToolCard, ToolCardHeader, iconButtonClass } from '@/components/ui'
import { confirmAction } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import ImportDialog from '../components/ImportDialog'
import SectionHeading from '../components/SectionHeading'
import type { SubscriptionSource } from '../proxyTypes'

const AUTO_UPDATE_OPTIONS = [
  { value: 0, label: '仅手动' },
  { value: 6, label: '每 6 小时' },
  { value: 12, label: '每 12 小时' },
  { value: 24, label: '每 24 小时' },
]

/** 流量进度里的「已用 / 总量」只显示 GB 数字，单位跟在后面，所以这里不拼单位 */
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
  const [renamingProfile, setRenamingProfile] = useState(false)
  const [profileRenameDraft, setProfileRenameDraft] = useState('')

  const profile = activeProfileOf(config)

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
    const confirmed = await confirmAction({
      title: '删除订阅',
      description: `确定删除「${sub.name || sub.url}」吗？它带来的节点会一并移除。`,
      confirmText: '删除',
      danger: true,
    })
    if (!confirmed) return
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

  const renameProfile = async () => {
    if (!profile) return
    const name = profileRenameDraft.trim()
    if (!name || name === profile.name) {
      setRenamingProfile(false)
      return
    }
    const ok = await run(() => getProxyWorkbench().updateProfile(profile.id, { name }), `配置已重命名为「${name}」`)
    if (ok) setRenamingProfile(false)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
      <ToolCard fill={false}>
        <ToolCardHeader
          title="配置档"
          meta="一套规则、策略组与订阅的组合"
          actions={
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0"
              onClick={() => setCreating((value) => !value)}
            >
              <Plus size={14} />
              新建
            </Button>
          }
        />
        <div className="space-y-3 p-4">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Select
                value={config.activeProfileId}
                options={config.profiles.map((item) => ({ value: item.id, label: item.name }))}
                onChange={(id) => {
                  setRenamingProfile(false)
                  void run(() => getProxyWorkbench().setActiveProfile(id), '已切换配置')
                }}
                placeholder="选择配置"
                disabled={config.profiles.length === 0}
                size="sm"
              />
            </div>
            {profile && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 px-2.5 text-[12.5px]"
                onClick={() => {
                  setRenamingProfile((open) => !open)
                  setProfileRenameDraft(profile.name)
                }}
              >
                <Pencil size={13} />
                重命名
              </Button>
            )}
          </div>
          {renamingProfile && profile && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void renameProfile()
              }}
              className="flex items-center gap-2"
            >
              <Input
                autoFocus
                value={profileRenameDraft}
                onChange={(event) => setProfileRenameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setRenamingProfile(false)
                }}
                placeholder="输入新的配置档名称"
                className="h-9 text-[13px]"
              />
              <Button
                type="submit"
                size="sm"
                className="h-9 shrink-0 px-3.5 text-[13px]"
                disabled={busy || !profileRenameDraft.trim()}
              >
                保存
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0 px-3 text-[13px]"
                onClick={() => setRenamingProfile(false)}
              >
                取消
              </Button>
            </form>
          )}
          {creating && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void createProfile()
              }}
              className="flex items-center gap-2"
            >
              <Input
                autoFocus
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setCreating(false)
                }}
                placeholder="输入新配置名称"
                className="h-9 text-[13px]"
              />
              <Button
                type="submit"
                size="sm"
                className="h-9 shrink-0 px-3.5 text-[13px]"
                disabled={busy || !draftName.trim()}
              >
                创建
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0 px-3 text-[13px]"
                onClick={() => setCreating(false)}
              >
                取消
              </Button>
            </form>
          )}
          {profile && config.profiles.length > 1 && (
            <button
              type="button"
              onClick={() =>
                void (async () => {
                  const confirmed = await confirmAction({
                    title: '删除配置',
                    description: `确定删除「${profile.name}」吗？至少会保留一个配置。`,
                    confirmText: '删除',
                    danger: true,
                  })
                  if (confirmed) await run(() => getProxyWorkbench().deleteProfile(profile.id), '配置已删除')
                })()
              }
              className="text-[13px] font-medium text-danger underline-offset-4 hover:underline"
            >
              删除当前配置
            </button>
          )}
        </div>
      </ToolCard>

      <section>
        <SectionHeading
          title="订阅源"
          className="mb-3"
          actions={
            <Button variant="outline" size="sm" className="h-9" onClick={() => setImportOpen(true)}>
              <Plus size={14} />
              导入
            </Button>
          }
        />
        {config.subscriptions.length === 0 ? (
          <BreathingEmptyState
            compact
            icon={RefreshCw}
            title="还没有订阅"
            hint="导入机场订阅后，节点、流量和到期时间会显示在这里"
            className="py-2"
            action={
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => setImportOpen(true)}
              >
                <Plus size={14} />
                导入订阅
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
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
                    void run(() => getProxyWorkbench().updateSubscription(sub.id, { name: nextName }), `订阅已重命名为「${nextName}」`)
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

      <p className="text-[13px] text-ink-muted">
        当前配置已启用{' '}
        {
          config.nodes.filter(
            (node) => node.sourceId === 'local' || (profile ? profile.subscriptionIds.includes(node.sourceId) : true),
          ).length
        }{' '}
        个节点 · 本地手动 {config.nodes.filter((node) => node.sourceId === 'local').length} 个 · 全部订阅共 {config.nodes.length} 个
      </p>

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
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(sub.name)
  const [hostsOpen, setHostsOpen] = useState(false)
  const [hostsDraft, setHostsDraft] = useState(sub.hosts ?? '')
  const hostCount = (sub.hosts ?? '').split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#')).length
  const traffic = sub.traffic
  const used = traffic ? traffic.uploadBytes + traffic.downloadBytes : 0
  const percent = traffic && traffic.totalBytes > 0 ? Math.min(100, (used / traffic.totalBytes) * 100) : null
  const expired = traffic?.expireAt ? traffic.expireAt < Date.now() : false

  const commitRename = () => {
    const next = draft.trim()
    setEditing(false)
    if (next && next !== sub.name) onRename(next)
  }

  return (
    <div className={cn('rounded-xl border border-line bg-glass px-4 py-3.5 transition-opacity', !enabled && 'opacity-65')}>
      <div className="flex items-center gap-2">
        <Switch
          checked={enabled}
          onChange={onToggleEnabled}
          aria-label={enabled ? `从当前配置停用 ${sub.name || '订阅'}` : `在当前配置启用 ${sub.name || '订阅'}`}
        />
        {editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              commitRename()
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5"
          >
            <Input
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setEditing(false)
              }}
              placeholder="输入订阅名称"
              className="h-7 flex-1 text-[13px]"
            />
            <button type="submit" aria-label="保存订阅名称" className={iconButtonClass('neutral')}>
              <Check size={14} className="text-jade" />
            </button>
            <button type="button" aria-label="取消重命名" onClick={() => setEditing(false)} className={iconButtonClass('neutral')}>
              <X size={14} />
            </button>
          </form>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-ink">{sub.name || '未命名订阅'}</span>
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
              <Pencil size={13} />
            </button>
          </div>
        )}
        <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{sub.nodeCount} 节点</span>
        <button type="button" aria-label="立即同步" title="立即同步" onClick={onSync} disabled={syncing} className={iconButtonClass('neutral')}>
          {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
        </button>
        <button type="button" aria-label="删除订阅" title="删除订阅" onClick={onRemove} className={iconButtonClass('danger')}>
          <Trash2 size={14} />
        </button>
      </div>
      <p className="mt-1 truncate font-mono text-[12px] text-faint">{sub.url}</p>

      {traffic && (
        <div className="mt-3">
          <div className="flex items-baseline justify-between text-[13px] tabular-nums">
            <span className="text-ink-muted">
              已用 {formatGb(used)} / {formatGb(traffic.totalBytes)} GB
            </span>
            <span className={expired ? 'font-medium text-danger' : 'text-ink-muted'}>
              {expired ? '已到期' : `到期 ${formatDate(traffic.expireAt)}`}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-wash">
            <div className="h-full rounded-full bg-cobalt" style={{ width: `${percent ?? 0}%` }} />
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] text-ink-muted">
            {sub.lastSyncedAt ? `上次同步 ${formatDate(sub.lastSyncedAt)}` : '尚未同步'}
          </span>
          {sub.lastError && (
            <span
              title={sub.lastError}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-wash px-2 py-0.5 text-[11px] font-medium text-ink-muted"
            >
              <span>同步失败</span>
              <button
                type="button"
                aria-label="忽略失败提示"
                title="清除提示"
                onClick={onDismissError}
                className="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-full text-faint transition-colors hover:bg-wash-strong hover:text-ink"
              >
                <X size={10} />
              </button>
            </span>
          )}
        </div>
        <div className="w-32 shrink-0">
          <Select value={sub.autoUpdateHours} options={AUTO_UPDATE_OPTIONS} onChange={onChangeHours} size="sm" />
        </div>
      </div>

      {/*
       * 节点域名重写：默认折叠，只在机场节点域名解析到坏 IP 时才需要展开。
       * 订阅原文自带 [Host] / hosts: 时同步会自动填进来，这里给用户一个手工覆盖的入口。
       */}
      <div className="mt-3 border-t border-line-soft pt-3">
        <button
          type="button"
          onClick={() => {
            setHostsDraft(sub.hosts ?? '')
            setHostsOpen((open) => !open)
          }}
          className="flex w-full cursor-pointer items-center justify-between gap-3 text-left text-[13px] text-ink-muted transition-colors hover:text-ink"
        >
          <span>节点域名重写</span>
          <span className="shrink-0 text-[12px] text-faint tabular-nums">
            {hostCount > 0 ? `${hostCount} 条` : '未设置'}
          </span>
        </button>
        {hostsOpen && (
          <div className="mt-2 space-y-2">
            <Textarea
              value={hostsDraft}
              onChange={(event) => setHostsDraft(event.target.value)}
              rows={4}
              placeholder={'节点域名 目标主机\n例如 c70ac48e-2018.163cdn-agent.net 119.147.195.129'}
              className="min-h-24 resize-none font-mono text-[12px] leading-relaxed"
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12px] leading-relaxed text-ink-muted">
                一行一条：原域名 目标主机（域名或 IP）。只改节点连接的落点，TLS 的 SNI 仍用原域名。
              </p>
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 px-3 text-[12px]"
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
        )}
      </div>
    </div>
  )
}
