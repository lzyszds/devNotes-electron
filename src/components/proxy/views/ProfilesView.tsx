/*
 * 订阅与配置：Profile 切换、订阅卡片、手动节点导入。
 *
 * 流量进度用「已用 / 总量」而不是剩余：Subscription-Userinfo 给的就是
 * upload + download 与 total，换算成剩余要多一次减法，还容易和到期时间混淆。
 */
import { useState } from 'react'
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { BreathingEmptyState, Button, Input, Select, ToolCard, ToolCardHeader, iconButtonClass } from '@/components/ui'
import { confirmAction } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import ImportDialog from '../components/ImportDialog'
import type { SubscriptionSource } from '../proxyTypes'

const AUTO_UPDATE_OPTIONS = [
  { value: 0, label: '仅手动' },
  { value: 6, label: '每 6 小时' },
  { value: 12, label: '每 12 小时' },
  { value: 24, label: '每 24 小时' },
]

function formatBytes(bytes: number): string {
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

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 [scrollbar-gutter:stable]">
      <ToolCard fill={false}>
        <ToolCardHeader
          title="配置档"
          meta="一套规则、策略组与订阅的组合"
          actions={
            <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11.5px]" onClick={() => setCreating((value) => !value)}>
              <Plus size={13} />
              新建
            </Button>
          }
        />
        <div className="space-y-2.5 p-3.5">
          <Select
            value={config.activeProfileId}
            options={config.profiles.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(id) => void run(() => getProxyWorkbench().setActiveProfile(id), '已切换配置')}
            placeholder="选择配置"
            disabled={config.profiles.length === 0}
            size="sm"
          />
          {creating && (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void createProfile()
              }}
              className="flex items-center gap-2"
            >
              <Input value={draftName} onChange={(event) => setDraftName(event.target.value)} placeholder="新配置名称" className="h-7 text-[12px]" />
              <Button type="submit" size="sm" className="h-7 px-2.5 text-[11.5px]" disabled={busy || !draftName.trim()}>
                创建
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
              className="text-[11.5px] font-medium text-danger hover:underline"
            >
              删除当前配置
            </button>
          )}
        </div>
      </ToolCard>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[12px] font-semibold text-ink">订阅源</h3>
          <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11.5px]" onClick={() => setImportOpen(true)}>
            <Plus size={13} />
            导入
          </Button>
        </div>
        {config.subscriptions.length === 0 ? (
          <BreathingEmptyState
            compact
            icon={RefreshCw}
            title="还没有订阅"
            hint="导入机场订阅后，节点、流量和到期时间会显示在这里"
            className="py-2"
            action={
              <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11.5px]" onClick={() => setImportOpen(true)}>
                <Plus size={13} />
                导入订阅
              </Button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {config.subscriptions.map((sub) => (
              <SubscriptionCard
                key={sub.id}
                sub={sub}
                syncing={syncingId === sub.id}
                onSync={() => void sync(sub)}
                onRemove={() => void removeSubscription(sub)}
                onChangeHours={(hours) =>
                  void run(
                    () => getProxyWorkbench().updateSubscription(sub.id, { autoUpdateHours: hours }),
                    '自动更新周期已修改',
                  )
                }
              />
            ))}
          </div>
        )}
      </section>

      <p className="text-[11px] text-ink-muted">
        本地手动节点 {config.nodes.filter((node) => node.sourceId === 'local').length} 个 · 全部节点 {config.nodes.length} 个
      </p>

      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        busy={busy}
        onAddSubscription={(input) =>
          run(
            () => getProxyWorkbench().addSubscription({ url: input.url, name: input.name || undefined, format: input.format }),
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
  syncing,
  onSync,
  onRemove,
  onChangeHours,
}: {
  sub: SubscriptionSource
  syncing: boolean
  onSync: () => void
  onRemove: () => void
  onChangeHours: (hours: number) => void
}) {
  const traffic = sub.traffic
  const used = traffic ? traffic.uploadBytes + traffic.downloadBytes : 0
  const percent = traffic && traffic.totalBytes > 0 ? Math.min(100, (used / traffic.totalBytes) * 100) : null
  const expired = traffic?.expireAt ? traffic.expireAt < Date.now() : false

  return (
    <div className="rounded-2xl border border-line bg-glass px-3.5 py-3 shadow-tile">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">{sub.name || '未命名订阅'}</span>
        <span className="shrink-0 font-mono text-[10.5px] text-ink-muted tabular-nums">{sub.nodeCount} 节点</span>
        <button type="button" aria-label="立即同步" onClick={onSync} disabled={syncing} className={iconButtonClass('neutral')}>
          {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        </button>
        <button type="button" aria-label="删除订阅" onClick={onRemove} className={iconButtonClass('danger')}>
          <Trash2 size={13} />
        </button>
      </div>
      <p className="mt-0.5 truncate font-mono text-[10.5px] text-faint">{sub.url}</p>

      {traffic && (
        <div className="mt-2.5">
          <div className="flex items-baseline justify-between text-[11px] tabular-nums">
            <span className="text-ink-muted">
              已用 {formatBytes(used)} / {formatBytes(traffic.totalBytes)} GB
            </span>
            <span className={expired ? 'font-medium text-danger' : 'text-ink-muted'}>
              {expired ? '已到期' : `到期 ${formatDate(traffic.expireAt)}`}
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-notion-200">
            <div className="h-full rounded-full bg-gradient-to-r from-ink-2 to-cobalt" style={{ width: `${percent ?? 0}%` }} />
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-muted">
          {sub.lastSyncedAt ? `上次同步 ${formatDate(sub.lastSyncedAt)}` : '尚未同步'}
        </span>
        <div className="w-28">
          <Select value={sub.autoUpdateHours} options={AUTO_UPDATE_OPTIONS} onChange={onChangeHours} size="sm" />
        </div>
      </div>
      {sub.lastError && <p className="mt-1.5 truncate text-[11px] text-danger">{sub.lastError}</p>}
    </div>
  )
}
