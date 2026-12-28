/*
 * 抓包与改写（MITM — 极简清透三工位）：
 * - 顶部单行极简控制条（直接落画布，无套娃胶囊）：MITM 开关 + 证书状态文本 + 证书操作按钮；
 * - 轻量下划线标签切换三大专注工位（实时抓包 / Host 白名单 / 改写规则），实时抓包占满剩余视口高度。
 */
import { useEffect, useMemo, useState } from 'react'
import {
  ChevronRight,
  Download,
  FileCode2,
  KeyRound,
  Plus,
  Radar,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import {
  Button,
  InlineConfirm,
  JadeSwitch,
  SplitPane,
  SpringSegmented,
  Textarea,
  ToolEmpty,
  iconButtonClass,
} from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import VirtualList from '@/components/ui/VirtualList'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import RequestInspector from '../components/RequestInspector'
import RewriteDialog from '../components/RewriteDialog'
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

type MitmTab = 'sessions' | 'hosts' | 'rewrites'
type RewriteKind = 'url' | 'header' | 'map'

const ROW_HEIGHT = 38

export default function MitmView() {
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const sessions = useProxyStore((s) => s.mitmSessions)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const clearSessions = useProxyStore((s) => s.clearMitmSessions)
  const { showToast, showErrorToast } = useToast()

  const profile = activeProfileOf(config)
  const mitm = profile?.mitm
  const [tab, setTab] = useState<MitmTab>('sessions')
  const [rewriteKind, setRewriteKind] = useState<RewriteKind>('url')
  const [sessionQuery, setSessionQuery] = useState('')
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

  const hostCount = mitm?.hostnames.length ?? 0
  const rewriteCount =
    (mitm?.urlRewrites.length ?? 0) + (mitm?.headerRewrites.length ?? 0) + (mitm?.mapLocals.length ?? 0)

  const filteredSessions = useMemo(() => {
    const reversed = [...sessions].reverse()
    const q = sessionQuery.trim().toLowerCase()
    if (!q) return reversed
    return reversed.filter(
      (item) =>
        item.url.toLowerCase().includes(q) ||
        item.method.toLowerCase().includes(q) ||
        String(item.status).includes(q),
    )
  }, [sessions, sessionQuery])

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
    const hostnames = hosts
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    void saveMitm({ hostnames }, '白名单已更新')
  }

  const removeRewrite = (kind: RewriteKind, index: number) => {
    if (!mitm) return
    if (kind === 'url') void saveMitm({ urlRewrites: mitm.urlRewrites.filter((_, i) => i !== index) }, '规则已删除')
    if (kind === 'header') void saveMitm({ headerRewrites: mitm.headerRewrites.filter((_, i) => i !== index) }, '规则已删除')
    if (kind === 'map') void saveMitm({ mapLocals: mitm.mapLocals.filter((_, i) => i !== index) }, '规则已删除')
  }

  const mitmOn = runtime.running && runtime.mitmActive
  const hostsDirty = hosts.trim() !== (mitm?.hostnames ?? []).join('\n').trim()

  return (
    <div className="px-view-in flex h-full min-h-0 flex-col gap-3 px-5 pt-1 pb-0">
      {/* 顶部极简控制条：直接落画布 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none">
            <JadeSwitch
              size="sm"
              checked={mitmOn}
              disabled={runtime.busy || !runtime.running}
              ariaLabel="启用 MITM 抓包"
              onChange={(on) =>
                void run(() => getProxyWorkbench().setMitmEnabled(on), on ? '抓包已开启' : '抓包已关闭')
              }
            />
            <span className="text-[12.5px] font-semibold text-ink">MITM 解密</span>
            {!runtime.running && <span className="text-[11.5px] text-faint">（需先启动代理）</span>}
          </label>

          <span
            className={cn(
              'inline-flex items-center gap-1.5 text-[12px] font-medium',
              status?.caTrusted ? 'text-jade' : 'text-ochre',
            )}
          >
            {status?.caTrusted ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
            <span>{status?.caTrusted ? '根证书已信任' : '根证书未信任'}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            onClick={() => void run(() => getProxyWorkbench().generateMitmCa(), '根证书已生成')}
          >
            <KeyRound size={12} />
            生成
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() => void run(() => getProxyWorkbench().trustMitmCa(), '已请求系统信任证书')}
          >
            <ShieldCheck size={12} />
            信任
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() =>
              void run(async () => {
                const path = await getProxyWorkbench().exportMitmCa()
                if (!path) throw new Error('已取消导出')
                return path
              }, '证书已导出')
            }
          >
            <Download size={12} />
            导出
          </Button>
          <InlineConfirm
            size="xs"
            label="移除"
            confirmLabel="确认移除"
            onConfirm={() => void run(() => getProxyWorkbench().removeMitmCa(), '证书已移除')}
          />
        </div>
      </div>

      {/* 胶囊滑块工位切换条 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <SpringSegmented
          size="sm"
          value={tab}
          onChange={setTab}
          ariaLabel="MITM 工作区切换"
          options={[
            { value: 'sessions', label: `实时抓包 · ${sessions.length}` },
            { value: 'hosts', label: `Host 白名单 · ${hostCount}` },
            { value: 'rewrites', label: `改写规则 · ${rewriteCount}` },
          ]}
        />
        {mitm && (
          <span className="font-mono text-[11px] text-faint tabular-nums">
            单条正文上限 {(mitm.maxBodyBytes / 1024 / 1024).toFixed(0)} MB
          </span>
        )}
      </div>

      {/* 工位 1：满屏实时抓包 SplitPane */}
      {tab === 'sessions' && (
        <div className="min-h-0 flex-1 pb-3">
          <SplitPane
            storageKey="proxy-mitm-split"
            paneLabels={['请求流', '报文详情']}
            className="h-full"
            left={
              <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-sheet/88 shadow-tile">
                <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3 py-2">
                  <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-sheet px-2.5">
                    <Search size={12} className="shrink-0 text-faint" />
                    <input
                      value={sessionQuery}
                      onChange={(event) => setSessionQuery(event.target.value)}
                      placeholder="过滤 URL、方法或状态码…"
                      aria-label="过滤抓包会话"
                      className="w-full min-w-0 bg-transparent font-mono text-[11.5px] text-ink placeholder:font-sans placeholder:text-faint focus:outline-none"
                    />
                    {sessionQuery && (
                      <button
                        type="button"
                        aria-label="清空过滤"
                        onClick={() => setSessionQuery('')}
                        className="cursor-pointer text-faint hover:text-ink"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="清空会话"
                    title="清空抓包会话"
                    disabled={sessions.length === 0}
                    onClick={clearSessions}
                    className={iconButtonClass('danger')}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                {filteredSessions.length === 0 ? (
                  <div className="flex min-h-0 flex-1 items-center justify-center p-4">
                    <ToolEmpty
                      icon={Radar}
                      title={sessions.length === 0 ? '还没有抓到请求' : '没有匹配的请求'}
                      hint="开启 MITM 并访问白名单内的域名即可在此查看解密报文"
                    />
                  </div>
                ) : (
                  <VirtualList
                    items={filteredSessions}
                    rowHeight={ROW_HEIGHT}
                    getRowKey={(item) => item.id}
                    className="min-h-0 flex-1"
                    renderRow={(item) => (
                      <SessionRow item={item} active={item.id === selectedId} onClick={() => setSelectedId(item.id)} />
                    )}
                  />
                )}
              </div>
            }
            right={
              <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-sheet/88 shadow-tile">
                <RequestInspector detail={detail} />
              </div>
            }
          />
        </div>
      )}

      {/* 工位 2：Host 白名单双栏编辑 */}
      {tab === 'hosts' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 items-start gap-5 overflow-y-auto pt-1 pb-20 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">解密域名白名单</span>
              <Button variant="outline" size="xs" disabled={!hostsDirty} onClick={saveHosts}>
                保存白名单
              </Button>
            </div>
            <Textarea
              value={hosts}
              onChange={(event) => setHosts(event.target.value)}
              rows={12}
              placeholder={'*.example.com\n-bank.example.com'}
              className="min-h-[260px] resize-none font-mono text-[12.5px] leading-relaxed"
            />
          </div>

          <div className="space-y-3 rounded-2xl border border-line bg-sheet/85 p-4 text-[12px] leading-relaxed text-ink-muted shadow-tile">
            <h3 className="text-[13px] font-semibold text-ink">规则说明</h3>
            <div className="space-y-2.5">
              <div>
                <p className="font-mono text-[11.5px] font-semibold text-ink">*.example.com</p>
                <p className="mt-0.5 text-[11.5px] text-faint">一行一个主机名，支持通配符匹配子域名。</p>
              </div>
              <div className="border-t border-line-soft pt-2.5">
                <p className="font-mono text-[11.5px] font-semibold text-ink">-bank.example.com</p>
                <p className="mt-0.5 text-[11.5px] text-faint">以减号开头表示排除规则，优先跳过解密。</p>
              </div>
              <div className="border-t border-line-soft pt-2.5">
                <p className="text-[11.5px] font-semibold text-jade">默认原样透传</p>
                <p className="mt-0.5 text-[11.5px] text-faint">
                  未命中白名单的 HTTPS 流量将原样透传，不会被解密。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 工位 3：改写规则管理 */}
      {tab === 'rewrites' && mitm && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 pt-0.5">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <SpringSegmented
              size="sm"
              value={rewriteKind}
              onChange={setRewriteKind}
              ariaLabel="改写规则类型"
              options={[
                { value: 'url', label: `URL 重写 · ${mitm.urlRewrites.length}` },
                { value: 'header', label: `Header 改写 · ${mitm.headerRewrites.length}` },
                { value: 'map', label: `Map Local · ${mitm.mapLocals.length}` },
              ]}
            />
            <Button variant="outline" size="sm" onClick={() => setDialog({ kind: rewriteKind, index: null })}>
              <Plus size={13} />
              新增规则
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pb-20 [scrollbar-gutter:stable]">
            {rewriteKind === 'url' && (
              <RewriteList
                rows={mitm.urlRewrites.map((item) => ({
                  enabled: item.enabled,
                  primary: item.pattern,
                  secondary: `${item.action}${item.target ? ` → ${item.target}` : ''}`,
                }))}
                onEdit={(index) => setDialog({ kind: 'url', index })}
                onRemove={(index) => removeRewrite('url', index)}
                onToggle={(index, enabled) =>
                  void saveMitm(
                    { urlRewrites: mitm.urlRewrites.map((item, i) => (i === index ? { ...item, enabled } : item)) },
                    '已更新',
                  )
                }
              />
            )}
            {rewriteKind === 'header' && (
              <RewriteList
                rows={mitm.headerRewrites.map((item) => ({
                  enabled: item.enabled,
                  primary: item.urlPattern,
                  secondary: `${item.direction} · ${item.op} · ${item.name}`,
                }))}
                onEdit={(index) => setDialog({ kind: 'header', index })}
                onRemove={(index) => removeRewrite('header', index)}
                onToggle={(index, enabled) =>
                  void saveMitm(
                    {
                      headerRewrites: mitm.headerRewrites.map((item, i) =>
                        i === index ? { ...item, enabled } : item,
                      ),
                    },
                    '已更新',
                  )
                }
              />
            )}
            {rewriteKind === 'map' && (
              <RewriteList
                rows={mitm.mapLocals.map((item) => ({
                  enabled: item.enabled,
                  primary: item.urlPattern,
                  secondary: item.localPath || item.mockBody?.slice(0, 60) || '空响应',
                }))}
                onEdit={(index) => setDialog({ kind: 'map', index })}
                onRemove={(index) => removeRewrite('map', index)}
                onToggle={(index, enabled) =>
                  void saveMitm(
                    { mapLocals: mitm.mapLocals.map((item, i) => (i === index ? { ...item, enabled } : item)) },
                    '已更新',
                  )
                }
              />
            )}
          </div>
        </div>
      )}

      {dialog && mitm && (
        <RewriteDialog
          open
          kind={dialog.kind}
          initial={initialOf(mitm, dialog.kind, dialog.index)}
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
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
  const displayUrl = item.url.replace(/^https?:\/\//, '')
  const isError = item.status >= 400
  return (
    <button
      type="button"
      onClick={onClick}
      title={item.url}
      className={cn(
        'flex h-full w-full cursor-pointer items-center gap-2 border-b border-line-soft/65 px-3 text-left text-[12px] transition-colors',
        active ? 'bg-cobalt-wash/55' : 'hover:bg-wash/60',
      )}
    >
      <span className={cn('w-8 shrink-0 font-mono font-semibold tabular-nums', isError ? 'text-danger' : 'text-jade')}>
        {item.status || '—'}
      </span>
      <span className="w-10 shrink-0 font-mono text-[11px] font-medium text-ink-muted">{item.method}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink">{displayUrl}</span>
      <span className="shrink-0 font-mono text-[10.5px] text-faint tabular-nums">
        {item.duration}ms · {formatBytes(item.responseBytes)}
      </span>
    </button>
  )
}

function RewriteList({
  rows,
  onEdit,
  onRemove,
  onToggle,
}: {
  rows: Array<{ enabled: boolean; primary: string; secondary: string }>
  onEdit: (index: number) => void
  onRemove: (index: number) => void
  onToggle: (index: number, enabled: boolean) => void
}) {
  if (rows.length === 0) {
    return (
      <ToolEmpty
        icon={FileCode2}
        title="还没有改写规则"
        hint="点击右上角「新增规则」添加匹配表达式与目标动作"
        className="py-12"
      />
    )
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-sheet/85 shadow-tile">
      <div className="divide-y divide-line-soft">
        {rows.map((row, index) => (
          <div
            key={index}
            className={cn(
              'flex min-h-12 items-center gap-3 px-3.5 py-2 transition-colors hover:bg-wash/60',
              !row.enabled && 'opacity-55',
            )}
          >
            <JadeSwitch
              size="sm"
              checked={row.enabled}
              onChange={(enabled) => onToggle(index, enabled)}
              ariaLabel={`启用规则 ${row.primary}`}
            />
            <button
              type="button"
              onClick={() => onEdit(index)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-[12.5px] font-medium text-ink">{row.primary}</span>
                <span className="block truncate font-mono text-[11.5px] text-faint">{row.secondary}</span>
              </span>
              <ChevronRight size={14} className="shrink-0 text-faint" />
            </button>
            <InlineConfirm size="xs" label="删除" confirmLabel="确认" onConfirm={() => onRemove(index)} />
          </div>
        ))}
      </div>
    </div>
  )
}
