/*
 * 设置与日志：端口、DNS、TUN、内核日志流。
 *
 * Bypass 绕过列表由主进程按系统代理默认值管理，这里只说明、不开放编辑 ——
 * 没有对应的写入接口，做一个改了不生效的输入框会让人以为保存成功了。
 */
import { useEffect, useRef, useState } from 'react'
import { Copy, FolderPlus, Plus, Trash2, X } from 'lucide-react'
import { Button, Input, Select, SpringSegmented, Switch, ToolCard, ToolCardHeader, ToolTag, iconButtonClass } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import type { CoreLogEntry, DnsConfig, SpeedTestConfig, TunAppMode, TunAppRule } from '../proxyTypes'

const TEST_URL_PRESETS = [
  'http://cp.cloudflare.com/generate_204',
  'http://www.gstatic.com/generate_204',
  'https://www.gstatic.com/generate_204',
  'http://captive.apple.com/hotspot-detect.html',
]

const DEFAULT_SPEED_TEST: SpeedTestConfig = {
  url: 'http://cp.cloudflare.com/generate_204',
  timeoutMs: 2500,
  warmRtt: false,
}

const LEVELS: Array<{ value: CoreLogEntry['level'] | 'all'; label: string }> = [
  { value: 'all', label: '全部级别' },
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' },
]

const LEVEL_TONE: Record<CoreLogEntry['level'], string> = {
  debug: 'text-faint',
  info: 'text-ink-muted',
  warn: 'text-ochre',
  error: 'text-danger',
}

const TUN_STACKS: Array<{ value: 'system' | 'gvisor' | 'mixed'; label: string }> = [
  { value: 'mixed', label: 'mixed（推荐）' },
  { value: 'system', label: 'system' },
  { value: 'gvisor', label: 'gvisor' },
]

const TUN_APP_MODES: ReadonlyArray<{ value: TunAppMode; label: string }> = [
  { value: 'all', label: '全部应用' },
  { value: 'whitelist', label: '仅指定应用' },
]

/** 根据手动输入内容自动判断是应用路径还是进程名，减少用户切换类型的心智负担 */
function parseManualTunApp(raw: string): TunAppRule | null {
  const value = raw.trim()
  if (!value) return null
  const isPath =
    value.startsWith('/') ||
    value.startsWith('~/') ||
    /^[a-zA-Z]:[\\/]/.test(value) ||
    /\.(app|exe)$/i.test(value)
  if (isPath) {
    const cleaned = value.replace(/[\\/]+$/, '')
    const seg = cleaned.split(/[\\/]/).pop() || cleaned
    const name = seg.replace(/\.(app|exe)$/i, '') || seg
    return { name, matchType: 'path', value: cleaned, enabled: true }
  }
  return { name: value, matchType: 'process', value, enabled: true }
}

export default function SettingsView() {
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const logs = useProxyStore((s) => s.logs)
  const clearLogs = useProxyStore((s) => s.clearLogs)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()

  const profile = activeProfileOf(config)
  const [port, setPort] = useState(String(runtime.localPort))
  const [level, setLevel] = useState<CoreLogEntry['level'] | 'all'>('all')
  const [autoScroll, setAutoScroll] = useState(true)
  const [tunAppDraft, setTunAppDraft] = useState('')
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => setPort(String(runtime.localPort)), [runtime.localPort])

  useEffect(() => {
    if (!autoScroll) return
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logs, autoScroll])

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action()
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const savePort = () => {
    const next = Number(port)
    if (!Number.isInteger(next) || next < 1024 || next > 65535) {
      showToast('端口需要是 1024~65535 之间的整数', 'error')
      return
    }
    void run(() => getProxyWorkbench().setLocalPort(next), `本地端口已改为 ${next}`)
  }

  const toggleAutoStart = async (enabled: boolean) => {
    try {
      await getProxyWorkbench().setAutoStart(enabled)
      // 状态由主进程推回来，这里只负责提示；是否在下次启动生效说清楚，避免用户以为立刻切换
      showToast(enabled ? '下次登录时将自动开启代理' : '已关闭登录时自动开启代理')
    } catch (error) {
      showErrorToast(error)
    }
  }

  const saveDns = async (patch: Partial<DnsConfig>) => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, { dns: { ...profile.dns, ...patch } })
      await refreshConfig()
      showToast('DNS 配置已更新')
    } catch (error) {
      showErrorToast(error)
    }
  }

  const speedTest: SpeedTestConfig = { ...DEFAULT_SPEED_TEST, ...(profile?.speedTest ?? {}) }

  const saveSpeedTest = async (patch: Partial<SpeedTestConfig>) => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, {
        speedTest: { ...speedTest, ...patch },
      })
      await refreshConfig()
      showToast('测速配置已更新')
    } catch (error) {
      showErrorToast(error)
    }
  }

  const saveTun = async (patch: Partial<typeof profile.tun>, toastText?: string) => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, { tun: { ...profile.tun, ...patch } })
      await refreshConfig()
      if (toastText) showToast(toastText)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const tunAppMode: TunAppMode = profile?.tun.appMode ?? 'all'
  const tunWhitelist: TunAppRule[] = profile?.tun.appWhitelist ?? []
  const enabledWhitelistCount = tunWhitelist.filter((item) => item.enabled !== false).length

  const mergeTunWhitelist = async (incoming: TunAppRule[], toastLabel: string) => {
    if (!incoming.length) return
    const existing = tunWhitelist
    const seen = new Set(existing.map((item) => `${item.matchType}:${item.value.toLowerCase()}`))
    const added = incoming.filter((item) => !seen.has(`${item.matchType}:${item.value.toLowerCase()}`))
    if (!added.length) {
      showToast('该应用已在白名单中')
      return
    }
    await saveTun({ appMode: 'whitelist', appWhitelist: [...existing, ...added] }, toastLabel)
  }

  const pickTunApp = async () => {
    try {
      const picked = await getProxyWorkbench().pickTunApp()
      if (!picked.length) return
      await mergeTunWhitelist(
        picked,
        picked.length === 1 ? `已添加 ${picked[0].name} 到 TUN 白名单` : `已添加 ${picked.length} 个应用到 TUN 白名单`,
      )
    } catch (error) {
      showErrorToast(error)
    }
  }

  const addManualTunApp = async () => {
    const parsed = parseManualTunApp(tunAppDraft)
    if (!parsed) return
    setTunAppDraft('')
    await mergeTunWhitelist([parsed], `已添加 ${parsed.name} 到 TUN 白名单`)
  }

  const toggleTunApp = (index: number, enabled: boolean) => {
    const next = tunWhitelist.map((item, idx) => (idx === index ? { ...item, enabled } : item))
    void saveTun({ appWhitelist: next })
  }

  const removeTunApp = (index: number) => {
    const next = tunWhitelist.filter((_, idx) => idx !== index)
    void saveTun({ appWhitelist: next }, '已从 TUN 白名单移除')
  }

  const visibleLogs = logs.filter((entry) => level === 'all' || entry.level === level)

  const copyLogs = async () => {
    const text = visibleLogs
      .map((entry) => `${new Date(entry.t).toISOString()} [${entry.level}] ${entry.message}`)
      .join('\n')
    const ok = await copyText(text)
    showToast(ok ? '日志已复制' : '复制失败', ok ? 'default' : 'error')
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-y-auto px-5 pt-0.5 pb-6 [scrollbar-gutter:stable]">
      <ToolCard fill={false}>
        <ToolCardHeader title="本地端口" meta="SOCKS5 与 HTTP 共用，运行中修改会重启核心" />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            savePort()
          }}
          className="flex flex-wrap items-center gap-2.5 p-4"
        >
          <Input
            inputMode="numeric"
            value={port}
            onChange={(event) => setPort(event.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
            aria-label="本地代理端口"
            className="h-9 w-28 font-mono text-[13.5px]"
          />
          {[7891, 7890, 1080, 20171].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setPort(String(preset))}
              className={cn(
                'h-9 cursor-pointer rounded-lg border px-3 font-mono text-[13px] transition-colors',
                port === String(preset)
                  ? 'border-cobalt/30 bg-cobalt-wash text-cobalt'
                  : 'border-line bg-glass text-ink-muted hover:bg-wash hover:text-ink',
              )}
            >
              {preset}
            </button>
          ))}
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className="ml-auto h-9 border-cobalt/30 bg-cobalt text-white px-4 text-[13px] hover:brightness-[0.97]"
            disabled={Number(port) === runtime.localPort}
          >
            保存
          </Button>
        </form>
      </ToolCard>

      <ToolCard fill={false}>
        <ToolCardHeader title="启动行为" meta="登录或启动 devNotes 时自动拉起代理" />
        <div className="p-4">
          <Switch
            checked={runtime.autoStart}
            disabled={Boolean(runtime.devDisabled)}
            onChange={(enabled) => void toggleAutoStart(enabled)}
            label="登录时自动开启代理"
            description="开启后，devNotes 随系统启动时会自动拉起内核并接管系统代理；不依赖于上次退出时代理是否开着"
          />
        </div>
      </ToolCard>

      {profile && (
        <ToolCard fill={false}>
          <ToolCardHeader title="节点测速" meta="默认 HTTP 204 去 TLS 冷握手，贴近 Surge 真实 RTT" />
          <div className="space-y-4 p-4">
            <div className="space-y-2">
              <DnsField
                label="测速 URL"
                value={speedTest.url}
                onCommit={(url) => void saveSpeedTest({ url: url.trim() || DEFAULT_SPEED_TEST.url })}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {TEST_URL_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => void saveSpeedTest({ url: preset })}
                    className={cn(
                      'h-7 cursor-pointer rounded-md border px-2 font-mono text-[11px] transition-colors',
                      speedTest.url === preset
                        ? 'border-cobalt/30 bg-cobalt-wash text-cobalt'
                        : 'border-line bg-glass text-ink-muted hover:bg-wash hover:text-ink',
                    )}
                  >
                    {preset.replace(/^https?:\/\//, '')}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
              <DnsField
                label="单次超时（ms）"
                value={String(speedTest.timeoutMs)}
                onCommit={(raw) => {
                  const n = Math.min(10000, Math.max(1000, Math.round(Number(raw) || 2500)))
                  void saveSpeedTest({ timeoutMs: n })
                }}
              />
              <div className="flex items-center">
                <Switch
                  checked={speedTest.warmRtt}
                  onChange={(warmRtt) => void saveSpeedTest({ warmRtt })}
                  label="双次热测（去冷启动）"
                  description="开启后每个节点连测两次取小值，耗时约翻倍；默认关闭以快速出结果"
                />
              </div>
            </div>
          </div>
        </ToolCard>
      )}

      {profile && (
        <ToolCard fill={false}>
          <ToolCardHeader title="DNS 分流" meta="国内直连解析，境外走代理出口" />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            <DnsField label="国内 DNS" value={profile.dns.domestic} onCommit={(domestic) => void saveDns({ domestic })} />
            <DnsField label="境外 DNS" value={profile.dns.foreign} onCommit={(foreign) => void saveDns({ foreign })} />
            <DnsField label="FakeIP 网段" value={profile.dns.fakeIpRange} onCommit={(fakeIpRange) => void saveDns({ fakeIpRange })} />
            <div className="flex items-center">
              <Switch
                checked={profile.dns.useRuleSet}
                onChange={(useRuleSet) => void saveDns({ useRuleSet })}
                label="按 geosite-cn 分流"
                description="关闭后全部走国内 DNS"
              />
            </div>
          </div>
        </ToolCard>
      )}

      {profile && (
        <ToolCard fill={false}>
          <ToolCardHeader
            title="TUN 增强模式"
            meta={
              runtime.tunActive
                ? tunAppMode === 'whitelist'
                  ? `虚拟网卡已接管（仅 ${enabledWhitelistCount} 个白名单应用）`
                  : '虚拟网卡已接管'
                : '未启用'
            }
          />
          <div className="space-y-4 p-4">
            <Switch
              checked={runtime.tunActive}
              onChange={(on) => void run(() => getProxyWorkbench().setTunEnabled(on), on ? 'TUN 已开启' : 'TUN 已关闭')}
              disabled={Boolean(runtime.devDisabled) || runtime.busy}
              label="启用 TUN"
              description="首次开启需要系统授权；接管终端、UDP 与不支持系统代理的应用"
            />
            <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-[13px] font-medium text-ink">网络栈</span>
                <Select value={profile.tun.stack} options={TUN_STACKS} onChange={(stack) => void saveTun({ stack })} size="sm" />
              </div>
              <Switch
                checked={profile.tun.strictRoute}
                onChange={(strictRoute) => void saveTun({ strictRoute })}
                label="严格路由（strict route）"
                description="拦截不符合规则的流量，Windows 上需要管理员权限"
              />
            </div>

            <div className="space-y-3 border-t border-line-soft pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="block text-[13px] font-medium text-ink">TUN 作用范围</span>
                  <span className="block text-[12px] text-ink-muted">
                    {tunAppMode === 'whitelist'
                      ? '仅下方启用的应用通过 TUN 走代理规则，其余应用的 TUN 流量直连放行（同时自动关闭 FakeIP）；浏览器走系统代理不受影响'
                      : '全部不走系统代理的流量均通过 TUN 按分流规则处理'}
                  </span>
                </div>
                <SpringSegmented
                  value={tunAppMode}
                  options={TUN_APP_MODES}
                  onChange={(appMode) =>
                    void saveTun(
                      { appMode },
                      appMode === 'whitelist' ? '已切换为仅指定应用模式' : '已切换为全部应用模式',
                    )
                  }
                  size="sm"
                  ariaLabel="TUN 作用范围"
                />
              </div>

              {tunAppMode === 'whitelist' && (
                <div className="space-y-2.5">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      void addManualTunApp()
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <Button type="button" variant="outline" size="sm" onClick={() => void pickTunApp()}>
                      <FolderPlus size={14} />
                      选择应用
                    </Button>
                    <Input
                      inputSize="sm"
                      value={tunAppDraft}
                      onChange={(event) => setTunAppDraft(event.target.value)}
                      placeholder="或输入进程名 / 路径（如 Gemini、curl）"
                      aria-label="添加 TUN 白名单应用"
                      className="min-w-[200px] flex-1 font-mono"
                    />
                    <Button type="submit" variant="outline" size="sm" disabled={!tunAppDraft.trim()}>
                      <Plus size={14} />
                      添加
                    </Button>
                  </form>

                  <div className="divide-y divide-line-soft rounded-[11px] border border-line-soft bg-wash/50">
                    {tunWhitelist.length === 0 ? (
                      <p className="px-3.5 py-3 text-[12.5px] text-ink-muted">
                        尚未添加应用：当前 TUN 通道不会代理任何应用，点击「选择应用」挑选 Gemini 等程序即可。
                      </p>
                    ) : (
                      tunWhitelist.map((item, index) => (
                        <div key={`${item.matchType}:${item.value}`} className="flex items-center gap-3 px-3.5 py-2">
                          <Switch
                            size="xs"
                            checked={item.enabled !== false}
                            onChange={(enabled) => toggleTunApp(index, enabled)}
                            aria-label={`启用 ${item.name}`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-ink">{item.name}</span>
                              <ToolTag tone={item.matchType === 'path' ? 'brand' : 'slate'}>
                                {item.matchType === 'path' ? '应用路径' : '进程名'}
                              </ToolTag>
                            </div>
                            <p className="truncate font-mono text-[11.5px] text-ink-muted" title={item.value}>
                              {item.value}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`移除 ${item.name}`}
                            onClick={() => removeTunApp(index)}
                          >
                            <X size={13} />
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </ToolCard>
      )}

      <ToolCard fill={false}>
        <ToolCardHeader title="绕过列表" meta="系统代理默认绕过局域网、.local 与本机回环，由主进程维护" />
      </ToolCard>

      <ToolCard fill={false}>
        <ToolCardHeader
          title="内核日志"
          meta={`${visibleLogs.length} 条`}
          actions={
            <>
              <div className="w-28">
                <Select value={level} options={LEVELS} onChange={setLevel} size="sm" />
              </div>
              <button type="button" aria-label="复制日志" onClick={() => void copyLogs()} className={iconButtonClass('neutral')}>
                <Copy size={14} />
              </button>
              <button type="button" aria-label="清空日志" onClick={clearLogs} className={iconButtonClass('neutral')}>
                <Trash2 size={14} />
              </button>
            </>
          }
        />
        <div ref={logRef} className="max-h-[360px] min-h-[180px] overflow-y-auto bg-wash/60 px-4 py-3 font-mono text-[12.5px] leading-relaxed">
          {visibleLogs.length === 0 && <p className="text-ink-muted">暂无日志</p>}
          {visibleLogs.map((entry, index) => (
            <p key={`${entry.t}-${index}`} className="break-all whitespace-pre-wrap">
              <span className="text-faint">{new Date(entry.t).toLocaleTimeString()}</span>{' '}
              <span className={cn('font-semibold', LEVEL_TONE[entry.level])}>{entry.level}</span>{' '}
              <span className="text-ink">{entry.message}</span>
            </p>
          ))}
        </div>
        <div className="flex items-center justify-end border-t border-line-soft px-4 py-2">
          <Switch checked={autoScroll} onChange={setAutoScroll} label="自动滚动" />
        </div>
      </ToolCard>
    </div>
  )
}

/** 失焦时才提交：DNS 地址每敲一个字符都重载内核没有意义 */
function DnsField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="space-y-1.5">
      <label className="block text-[13px] font-medium text-ink">{label}</label>
      <Input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() !== value) onCommit(draft.trim())
        }}
        className="h-9 font-mono text-[13px]"
      />
    </div>
  )
}
