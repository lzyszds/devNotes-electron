/*
 * 抓包与改写：MITM 总开关、证书状态、Host 白名单、会话列表 + 详情、三类改写规则。
 *
 * 白名单按「一行一个」编辑再整体回写：hostnames 是有序数组，逐条增删的界面
 * 在通配符和排除规则（-example.com）混排时反而难读。
 */
import { useEffect, useState } from 'react'
import { ChevronRight, Plus, Radar, ShieldCheck, Trash2 } from 'lucide-react'
import {
  Button,
  SplitPane,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToolCard,
  ToolEmpty,
} from '@/components/ui'
import { confirmAction } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import VirtualList from '@/components/ui/VirtualList'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import RequestInspector from '../components/RequestInspector'
import RewriteDialog from '../components/RewriteDialog'
import SectionHeading from '../components/SectionHeading'
import { formatBytes } from '../components/proxyFormat'
import type {
  MitmConfig,
  MitmHeaderRewrite,
  MitmMapLocal,
  MitmSessionDetail,
  MitmSessionSummary,
  MitmStatus,
  MitmUrlRewrite,
} from '../proxyTypes'

type RewriteKind = 'url' | 'header' | 'map'

const ROW_HEIGHT = 36

export default function MitmView() {
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const sessions = useProxyStore((s) => s.mitmSessions)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const clearSessions = useProxyStore((s) => s.clearMitmSessions)
  const { showToast, showErrorToast } = useToast()

  const profile = activeProfileOf(config)
  const mitm = profile?.mitm
  const [status, setStatus] = useState<MitmStatus | null>(null)
  const [hosts, setHosts] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<MitmSessionDetail | null>(null)
  const [dialog, setDialog] = useState<{ kind: RewriteKind; index: number | null } | null>(null)

  useEffect(() => {
    void getProxyWorkbench().getMitmStatus().then(setStatus).catch(() => undefined)
  }, [runtime.mitmActive])

  useEffect(() => {
    setHosts((mitm?.hostnames ?? []).join('\n'))
  }, [mitm])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let cancelled = false
    void getProxyWorkbench()
      .getMitmSession(selectedId)
      .then((next) => {
        if (!cancelled) setDetail(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [selectedId])

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'caTrusted' in result) setStatus(result as MitmStatus)
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const saveMitm = async (patch: Partial<MitmConfig>, success: string) => {
    if (!profile || !mitm) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, { mitm: { ...mitm, ...patch } })
      await refreshConfig()
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const saveHosts = () => {
    const hostnames = hosts.split('\n').map((line) => line.trim()).filter(Boolean)
    void saveMitm({ hostnames }, '白名单已更新')
  }

  const removeRewrite = async (kind: RewriteKind, index: number) => {
    if (!mitm) return
    const confirmed = await confirmAction({ title: '删除改写规则', confirmText: '删除', danger: true })
    if (!confirmed) return
    if (kind === 'url') void saveMitm({ urlRewrites: mitm.urlRewrites.filter((_, i) => i !== index) }, '规则已删除')
    if (kind === 'header') void saveMitm({ headerRewrites: mitm.headerRewrites.filter((_, i) => i !== index) }, '规则已删除')
    if (kind === 'map') void saveMitm({ mapLocals: mitm.mapLocals.filter((_, i) => i !== index) }, '规则已删除')
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 px-5 pt-0.5 pb-3">
        <Switch
          checked={runtime.running && runtime.mitmActive}
          onChange={(on) => void run(() => getProxyWorkbench().setMitmEnabled(on), on ? '抓包已开启' : '抓包已关闭')}
          disabled={runtime.busy || !runtime.running}
          label="MITM 抓包"
          description={runtime.running ? undefined : '代理未运行，启动后才能抓包'}
        />
        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium', status?.caTrusted ? 'bg-jade-wash text-jade' : 'bg-ochre-wash text-ochre')}>
          <ShieldCheck size={14} />
          {status?.caTrusted ? '根证书已信任' : '根证书未信任'}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="outline" size="sm" className="h-7 px-2.5 text-[12px]" onClick={() => void run(() => getProxyWorkbench().generateMitmCa(), '根证书已生成')}>生成</Button>
          <Button variant="outline" size="sm" className="h-7 px-2.5 text-[12px]" onClick={() => void run(() => getProxyWorkbench().trustMitmCa(), '已请求系统信任证书')}>信任</Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-[12px]"
            onClick={() =>
              void run(async () => {
                // 用户在保存对话框里取消时返回 null，不该提示「已导出」
                const path = await getProxyWorkbench().exportMitmCa()
                if (!path) throw new Error('已取消导出')
                return path
              }, '证书已导出')
            }
          >
            导出
          </Button>
          <Button variant="outline" size="sm" className="h-7 border-danger/25 px-2.5 text-[12px] text-danger hover:bg-danger-wash" onClick={() => void run(() => getProxyWorkbench().removeMitmCa(), '证书已移除')}>移除</Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div>
            <SectionHeading
              title="Host 白名单"
              className="mb-2"
              actions={<button type="button" onClick={saveHosts} className="text-[13px] font-medium text-ink underline-offset-4 hover:underline">保存</button>}
            />
            <Textarea
              value={hosts}
              onChange={(event) => setHosts(event.target.value)}
              rows={5}
              placeholder={'*.example.com\n-bank.example.com'}
              className="min-h-28 resize-none font-mono text-[13px] leading-relaxed"
            />
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-muted">
              一行一个，支持通配符；- 开头为排除。未命中的 HTTPS 原样透传，不会被解密。
            </p>
          </div>

          <div className="min-h-[300px]">
            <SplitPane
              storageKey="proxy-mitm-split"
              paneLabels={['请求', '详情']}
              className="h-[360px]"
              left={
                <ToolCard className="h-full overflow-hidden">
                  <div className="flex h-9 shrink-0 items-center justify-between border-b border-line-soft px-3">
                    <span className="text-[13px] font-semibold text-ink">会话 {sessions.length}</span>
                    <button type="button" onClick={clearSessions} className="text-[12px] text-ink-muted hover:text-danger">清空</button>
                  </div>
                  {sessions.length === 0 ? (
                    <ToolEmpty icon={Radar} title="还没有抓到请求" hint="开启抓包并访问白名单内的地址" className="py-6" />
                  ) : (
                    <VirtualList
                      items={[...sessions].reverse()}
                      rowHeight={ROW_HEIGHT}
                      getRowKey={(item) => item.id}
                      className="min-h-0 flex-1"
                      renderRow={(item) => <SessionRow item={item} active={item.id === selectedId} onClick={() => setSelectedId(item.id)} />}
                    />
                  )}
                </ToolCard>
              }
              right={
                <ToolCard className="h-full overflow-hidden">
                  <RequestInspector detail={detail} />
                </ToolCard>
              }
            />
          </div>
        </div>

        {mitm && (
          <div className="pb-0">
            <Tabs defaultValue="url">
              <div className="mb-2.5 flex items-center justify-between">
                <TabsList className="h-9 rounded-lg border border-line bg-wash p-0.5">
                  <TabsTrigger value="url" className="h-8 rounded-md px-3.5 text-[13px] data-[state=active]:bg-sheet data-[state=active]:text-ink">URL 重写</TabsTrigger>
                  <TabsTrigger value="header" className="h-8 rounded-md px-3.5 text-[13px] data-[state=active]:bg-sheet data-[state=active]:text-ink">Header 改写</TabsTrigger>
                  <TabsTrigger value="map" className="h-8 rounded-md px-3.5 text-[13px] data-[state=active]:bg-sheet data-[state=active]:text-ink">Map Local</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="url">
                <RewriteList
                  rows={mitm.urlRewrites.map((item) => ({ enabled: item.enabled, primary: item.pattern, secondary: `${item.action}${item.target ? ` → ${item.target}` : ''}` }))}
                  onAdd={() => setDialog({ kind: 'url', index: null })}
                  onEdit={(index) => setDialog({ kind: 'url', index })}
                  onRemove={(index) => void removeRewrite('url', index)}
                  onToggle={(index, enabled) => void saveMitm({ urlRewrites: mitm.urlRewrites.map((item, i) => (i === index ? { ...item, enabled } : item)) }, '已更新')}
                />
              </TabsContent>
              <TabsContent value="header">
                <RewriteList
                  rows={mitm.headerRewrites.map((item) => ({ enabled: item.enabled, primary: item.urlPattern, secondary: `${item.direction} ${item.op} ${item.name}` }))}
                  onAdd={() => setDialog({ kind: 'header', index: null })}
                  onEdit={(index) => setDialog({ kind: 'header', index })}
                  onRemove={(index) => void removeRewrite('header', index)}
                  onToggle={(index, enabled) => void saveMitm({ headerRewrites: mitm.headerRewrites.map((item, i) => (i === index ? { ...item, enabled } : item)) }, '已更新')}
                />
              </TabsContent>
              <TabsContent value="map">
                <RewriteList
                  rows={mitm.mapLocals.map((item) => ({ enabled: item.enabled, primary: item.urlPattern, secondary: item.localPath || item.mockBody?.slice(0, 40) || '空响应' }))}
                  onAdd={() => setDialog({ kind: 'map', index: null })}
                  onEdit={(index) => setDialog({ kind: 'map', index })}
                  onRemove={(index) => void removeRewrite('map', index)}
                  onToggle={(index, enabled) => void saveMitm({ mapLocals: mitm.mapLocals.map((item, i) => (i === index ? { ...item, enabled } : item)) }, '已更新')}
                />
              </TabsContent>
            </Tabs>
            <p className="mt-2.5 text-[12px] text-ink-muted">单条正文上限 {(mitm.maxBodyBytes / 1024 / 1024).toFixed(0)} MB，超出截断</p>
          </div>
        )}
      </div>

      {dialog && mitm && (
        <RewriteDialog
          open
          kind={dialog.kind}
          initial={initialOf(mitm, dialog.kind, dialog.index)}
          onOpenChange={(open) => { if (!open) setDialog(null) }}
          onSubmit={(draft) => {
            const index = dialog.index
            if (dialog.kind === 'url') {
              const list = [...mitm.urlRewrites]
              const item = draft as MitmUrlRewrite
              if (index == null) list.push(item)
              else list[index] = item
              void saveMitm({ urlRewrites: list }, 'URL 重写已保存')
            } else if (dialog.kind === 'header') {
              const list = [...mitm.headerRewrites]
              const item = draft as MitmHeaderRewrite
              if (index == null) list.push(item)
              else list[index] = item
              void saveMitm({ headerRewrites: list }, 'Header 改写已保存')
            } else {
              const list = [...mitm.mapLocals]
              const item = draft as MitmMapLocal
              if (index == null) list.push(item)
              else list[index] = item
              void saveMitm({ mapLocals: list }, 'Map Local 已保存')
            }
            setDialog(null)
          }}
        />
      )}
    </div>
  )
}

function initialOf(mitm: MitmConfig, kind: RewriteKind, index: number | null) {
  if (index == null) return undefined
  if (kind === 'url') return mitm.urlRewrites[index]
  if (kind === 'header') return mitm.headerRewrites[index]
  return mitm.mapLocals[index]
}

function SessionRow({ item, active, onClick }: { item: MitmSessionSummary; active: boolean; onClick: () => void }) {
  // 去掉 https:// 前缀，让窄分栏下能直接看到路径而不是满屏重复协议头
  const displayUrl = item.url.replace(/^https?:\/\//, '')
  return (
    <button
      type="button"
      onClick={onClick}
      title={item.url}
      className={cn('flex h-full w-full cursor-pointer items-center gap-2 px-3 text-left text-[12.5px] transition-colors', active ? 'bg-wash' : 'hover:bg-wash/60')}
    >
      <span className={cn('w-8 shrink-0 font-mono font-semibold tabular-nums', item.status >= 400 ? 'text-danger' : 'text-jade')}>{item.status || '—'}</span>
      <span className="w-10 shrink-0 font-mono text-[11.5px] text-ink-muted">{item.method}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink">{displayUrl}</span>
      <span className="shrink-0 font-mono text-[11px] text-faint tabular-nums">{item.duration}ms · {formatBytes(item.responseBytes)}</span>
    </button>
  )
}

function RewriteList({
  rows,
  onAdd,
  onEdit,
  onRemove,
  onToggle,
}: {
  rows: Array<{ enabled: boolean; primary: string; secondary: string }>
  onAdd: () => void
  onEdit: (index: number) => void
  onRemove: (index: number) => void
  onToggle: (index: number, enabled: boolean) => void
}) {
  return (
    <div className="space-y-2">
      <Button variant="outline" size="sm" className="h-9 px-3" onClick={onAdd}>
        <Plus size={14} />
        新增
      </Button>
      {rows.length === 0 && <p className="px-1 py-2 text-[13px] text-ink-muted">还没有规则</p>}
      {/* 不用 ToggleListRow：它把主文案和副文案一起塞进一个 button，
          读屏只能听到一行规则、按钮语义却盖住「编辑 / 删除」两个动作。
          这里让标题加箭头是编辑按钮，开关和删除各是独立控件。 */}
      {rows.map((row, index) => (
        <div
          key={index}
          className="flex min-h-11 items-center gap-2.5 rounded-xl border border-line bg-glass px-3.5 py-2 transition-colors hover:border-line-strong/80"
        >
          <Switch checked={row.enabled} onChange={(enabled) => onToggle(index, enabled)} />
          <button
            type="button"
            onClick={() => onEdit(index)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[13px] text-ink">{row.primary}</span>
              <span className="block truncate text-[12px] text-ink-muted">{row.secondary}</span>
            </span>
            <ChevronRight size={14} className="shrink-0 text-faint" />
          </button>
          <button
            type="button"
            aria-label="删除"
            onClick={() => onRemove(index)}
            className="shrink-0 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-danger-wash hover:text-danger"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
