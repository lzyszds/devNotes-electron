/*
 * 设置与内核日志（极简清透双页签）：
 * - 顶部干净的下划线标签切换「参数配置」与「内核日志」；
 * - 参数配置采用 2 列清透设置卡（类似 macOS 系统设置，卡内用发丝线分隔条目，零套娃内框与英文装饰）；
 * - 内核日志占满剩余高度，提供级别筛选、关键字搜索、自动滚动、一键复制与 InlineConfirm 清空。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, FolderPlus, Plus, Search, X } from 'lucide-react'
import {
  Button,
  InlineConfirm,
  Input,
  Textarea,
  JadeSwitch,
  Select,
  SpringSegmented,
  ToolTag,
  iconButtonClass,
} from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { platform } from '@/platform'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import type { CoreLogEntry, DnsConfig, NetBirdConfig, SpeedTestConfig, TunAppMode, TunAppRule } from '../proxyTypes'

type SettingsTab = 'config' | 'logs'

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
  { value: 'all', label: '全部' },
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

export default function SettingsView({ onToggleTun, switching }: { onToggleTun: (on: boolean) => void; switching: boolean }) {
  const runtime = useProxyStore((s) => s.runtime)
  const config = useProxyStore((s) => s.config)
  const logs = useProxyStore((s) => s.logs)
  const clearLogs = useProxyStore((s) => s.clearLogs)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()

  const profile = activeProfileOf(config)
  const [tab, setTab] = useState<SettingsTab>('config')
  const [port, setPort] = useState(String(runtime.localPort))
  const [level, setLevel] = useState<CoreLogEntry['level'] | 'all'>('all')
  const [logQuery, setLogQuery] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [tunAppDraft, setTunAppDraft] = useState('')
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => setPort(String(runtime.localPort)), [runtime.localPort])

  const visibleLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase()
    return logs.filter((entry) => {
      if (level !== 'all' && entry.level !== level) return false
      if (q && !entry.message.toLowerCase().includes(q)) return false
      return true
    })
  }, [logs, level, logQuery])

  useEffect(() => {
    if (tab !== 'logs' || !autoScroll) return
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [visibleLogs, autoScroll, tab])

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

  const saveNetBird = async (patch: Partial<NetBirdConfig>, toastText = 'NetBird 旁路配置已更新') => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, { netbird: { ...profile.netbird, ...patch } })
      await refreshConfig()
      showToast(toastText)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const rawNetBird = profile?.netbird
  const netBird: NetBirdConfig = {
    enabled: rawNetBird?.enabled ?? true,
    cidrs: rawNetBird?.cidrs ?? [],
    domains: rawNetBird?.domains ?? [],
    dnsServers: rawNetBird?.dnsServers ?? [],
    appWhitelist: rawNetBird?.appWhitelist ?? [],
  }
  const netBirdApps = netBird.appWhitelist ?? []
  const addNetBirdApp = async () => {
    const parsed = parseManualTunApp(tunAppDraft)
    if (!parsed) return
    setTunAppDraft('')
    const exists = netBirdApps.some((item) => item.matchType === parsed.matchType && item.value.toLowerCase() === parsed.value.toLowerCase())
    if (exists) {
      showToast('该应用已在 NetBird 旁路列表中')
      return
    }
    await saveNetBird({ appWhitelist: [...netBirdApps, parsed] }, `已添加 ${parsed.name} 到 NetBird 旁路`)
  }

  const pickNetBirdApp = async () => {
    try {
      const picked = await getProxyWorkbench().pickTunApp()
      const existing = new Set(netBirdApps.map((item) => `${item.matchType}:${item.value.toLowerCase()}`))
      const added = picked.filter((item) => !existing.has(`${item.matchType}:${item.value.toLowerCase()}`))
      if (!added.length) {
        if (picked.length) showToast('所选应用已在 NetBird 旁路列表中')
        return
      }
      await saveNetBird({ appWhitelist: [...netBirdApps, ...added] }, `已添加 ${added.length} 个应用到 NetBird 旁路`)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const removeNetBirdApp = (index: number) => {
    void saveNetBird({ appWhitelist: netBirdApps.filter((_, itemIndex) => itemIndex !== index) }, '已从 NetBird 旁路移除')
  }

  const toggleNetBirdApp = (index: number, enabled: boolean) => {
    void saveNetBird({ appWhitelist: netBirdApps.map((item, itemIndex) => (itemIndex === index ? { ...item, enabled } : item)) })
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

  const copyLogs = async () => {
    const text = visibleLogs
      .map((entry) => `${new Date(entry.t).toISOString()} [${entry.level}] ${entry.message}`)
      .join('\n')
    const ok = await copyText(text)
    showToast(ok ? '日志已复制' : '复制失败', ok ? 'default' : 'error')
  }

  return (
    <div className="px-view-in flex h-full min-h-0 flex-col gap-3.5 px-5 pt-0.5 pb-0">
      {/* 顶部胶囊滑块切换 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <SpringSegmented
          size="sm"
          value={tab}
          onChange={setTab}
          ariaLabel="设置与日志切换"
          options={[
            { value: 'config', label: '参数配置' },
            { value: 'logs', label: `内核日志 · ${logs.length}` },
          ]}
        />
        <span className="font-mono text-[11px] text-faint tabular-nums">
          sing-box {runtime.coreVersion || 'core'} · :{runtime.localPort}
        </span>
      </div>

      {/* 工位 1：双列清透设置卡（内容直抵底边，底部留白给悬浮导航坞） */}
      {tab === 'config' && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-20 [scrollbar-gutter:stable]">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            {/* 左列：基础端口/启动 + DNS 分流 */}
            <div className="space-y-4">
              <section className="rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile">
                <h3 className="text-[13px] font-semibold text-ink">端口与启动</h3>
                <div className="mt-3 divide-y divide-line-soft">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      savePort()
                    }}
                    className="space-y-2.5 pb-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[12.5px] font-medium text-ink">本地混合端口</p>
                        <p className="text-[11.5px] text-faint">HTTP 与 SOCKS5 共用，运行中修改会重启核心</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Input
                          inputSize="sm"
                          inputMode="numeric"
                          value={port}
                          onChange={(event) => setPort(event.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
                          aria-label="本地代理端口"
                          className="w-24 font-mono"
                        />
                        <Button type="submit" variant="outline" size="sm" disabled={Number(port) === runtime.localPort}>
                          保存
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[7891, 7890, 1080, 20171].map((preset) => {
                        const on = port === String(preset)
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setPort(String(preset))}
                            className={cn(
                              'cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors',
                              on
                                ? 'border-cobalt/30 bg-cobalt-wash text-cobalt'
                                : 'border-line-soft bg-sheet/80 text-ink-muted hover:border-line-strong hover:text-ink',
                            )}
                          >
                            {preset}
                          </button>
                        )
                      })}
                    </div>
                  </form>

                  <div className="flex items-center justify-between gap-3 py-3.5">
                    <div>
                      <p className="text-[12.5px] font-medium text-ink">登录时自动开启代理</p>
                      <p className="text-[11.5px] text-faint">随系统启动时自动拉起内核并接管系统代理</p>
                    </div>
                    <JadeSwitch
                      size="sm"
                      checked={runtime.autoStart}
                      disabled={Boolean(runtime.devDisabled)}
                      ariaLabel="登录时自动开启代理"
                      onChange={(enabled) => void toggleAutoStart(enabled)}
                    />
                  </div>

                  <div className="pt-3 text-[11.5px] text-faint">
                    系统代理默认自动绕过局域网、.local 与本机回环地址，由主进程维护。
                  </div>
                </div>
              </section>

              {profile && (
                <section className="rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-ink">DNS 分流</h3>
                    <span className="text-[11.5px] text-faint">国内直连解析，境外走代理出口</span>
                  </div>
                  <div className="mt-3 space-y-3">
                    <SettingField
                      label="国内 DNS"
                      value={profile.dns.domestic}
                      onCommit={(domestic) => void saveDns({ domestic })}
                    />
                    <SettingField
                      label="境外 DNS"
                      value={profile.dns.foreign}
                      onCommit={(foreign) => void saveDns({ foreign })}
                    />
                    <SettingField
                      label="FakeIP 网段"
                      value={profile.dns.fakeIpRange}
                      onCommit={(fakeIpRange) => void saveDns({ fakeIpRange })}
                    />
                    <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-3">
                      <div>
                        <p className="text-[12.5px] font-medium text-ink">按 geosite-cn 分流</p>
                        <p className="text-[11.5px] text-faint">关闭后全部域名走国内 DNS</p>
                      </div>
                      <JadeSwitch
                        size="sm"
                        checked={profile.dns.useRuleSet}
                        ariaLabel="按 geosite-cn 分流"
                        onChange={(useRuleSet) => void saveDns({ useRuleSet })}
                      />
                    </div>
                  </div>
                </section>
              )}

              {profile && (
                <section className="rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[13px] font-semibold text-ink">NetBird 旁路</h3>
                      <p className="mt-1 text-[11.5px] text-faint">自动发现结果与下面的手动配置合并；每行填写一个值</p>
                    </div>
                    <JadeSwitch
                      size="sm"
                      checked={netBird.enabled}
                      ariaLabel="启用 NetBird 旁路"
                      onChange={(enabled) => void saveNetBird({ enabled })}
                    />
                  </div>
                  <div className="mt-3 space-y-3">
                    <MultilineSettingField
                      id="netbird-cidrs"
                      label="直连网段"
                      hint="例如 100.97.0.0/16；支持 IPv4 / IPv6 CIDR"
                      value={netBird.cidrs.join('\n')}
                      onCommit={(value) => void saveNetBird({ cidrs: listLines(value) })}
                    />
                    <MultilineSettingField
                      id="netbird-domains"
                      label="内部域名"
                      hint="例如 admin.example.com；按域名后缀直连"
                      value={netBird.domains.join('\n')}
                      onCommit={(value) => void saveNetBird({ domains: listLines(value) })}
                    />
                    <MultilineSettingField
                      id="netbird-dns"
                      label="内部 DNS"
                      hint="例如 100.97.255.254；留空则使用自动发现的 DNS"
                      value={netBird.dnsServers.join('\n')}
                      onCommit={(value) => void saveNetBird({ dnsServers: listLines(value) })}
                    />
                    <div className="border-t border-line-soft pt-3">
                      <p className="text-[12.5px] font-medium text-ink">旁路应用（仅 TUN 白名单模式）</p>
                      <p className="mt-1 text-[11.5px] text-faint">这些应用允许进入 TUN，访问上面的 NetBird 网段</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => void pickNetBirdApp()}>
                          <FolderPlus size={13} />
                          选择应用
                        </Button>
                        <Input
                          inputSize="sm"
                          value={tunAppDraft}
                          onChange={(event) => setTunAppDraft(event.target.value)}
                          placeholder="进程名或应用路径"
                          aria-label="添加 NetBird 旁路应用"
                          className="min-w-[160px] flex-1 font-mono"
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              void addNetBirdApp()
                            }
                          }}
                        />
                        <Button type="button" variant="outline" size="sm" disabled={!tunAppDraft.trim()} onClick={() => void addNetBirdApp()}>
                          <Plus size={13} />
                          添加
                        </Button>
                      </div>
                      {netBirdApps.length > 0 && (
                        <div className="mt-2 divide-y divide-line-soft rounded-xl border border-line-soft bg-sheet/75">
                          {netBirdApps.map((item, index) => (
                            <div key={`${item.matchType}:${item.value}`} className="flex items-center gap-2.5 px-3 py-2">
                              <JadeSwitch
                                size="sm"
                                checked={item.enabled !== false}
                                ariaLabel={`启用 NetBird 旁路应用 ${item.name}`}
                                onChange={(enabled) => toggleNetBirdApp(index, enabled)}
                              />
                              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink" title={item.value}>{item.value}</span>
                              <Button type="button" variant="ghost" size="icon-xs" aria-label={`移除 NetBird 旁路应用 ${item.name}`} onClick={() => removeNetBirdApp(index)}>
                                <X size={13} />
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* 右列：节点测速 + TUN 增强模式 */}
            {profile && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-ink">节点测速</h3>
                    <span className="text-[11.5px] text-faint">默认 HTTP 204 去 TLS 冷握手</span>
                  </div>
                  <div className="mt-3 space-y-3">
                    <div className="space-y-2">
                      <SettingField
                        label="测速端点 URL"
                        value={speedTest.url}
                        onCommit={(url) => void saveSpeedTest({ url: url.trim() || DEFAULT_SPEED_TEST.url })}
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        {TEST_URL_PRESETS.map((preset) => {
                          const on = speedTest.url === preset
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => void saveSpeedTest({ url: preset })}
                              className={cn(
                                'cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition-colors',
                                on
                                  ? 'border-cobalt/30 bg-cobalt-wash text-cobalt'
                                  : 'border-line-soft bg-sheet/80 text-ink-muted hover:border-line-strong hover:text-ink',
                              )}
                            >
                              {preset.replace(/^https?:\/\//, '')}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 items-center gap-3 border-t border-line-soft pt-3 sm:grid-cols-2">
                      <SettingField
                        label="单次超时（ms）"
                        value={String(speedTest.timeoutMs)}
                        onCommit={(raw) => {
                          const n = Math.min(10000, Math.max(1000, Math.round(Number(raw) || 2500)))
                          void saveSpeedTest({ timeoutMs: n })
                        }}
                      />
                      <div className="flex items-center justify-between gap-2 pt-3 sm:pt-4">
                        <div>
                          <p className="text-[12.5px] font-medium text-ink">双次热测</p>
                          <p className="text-[11px] text-faint">连测两次取小值</p>
                        </div>
                        <JadeSwitch
                          size="sm"
                          checked={speedTest.warmRtt}
                          ariaLabel="双次热测"
                          onChange={(warmRtt) => void saveSpeedTest({ warmRtt })}
                        />
                      </div>
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl border border-line bg-sheet/88 p-4 shadow-tile">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-ink">TUN 增强模式</h3>
                    <span className={cn('font-mono text-[11px]', runtime.tunActive ? 'text-jade' : 'text-faint')}>
                      {runtime.tunActive
                        ? tunAppMode === 'whitelist'
                          ? `白名单接管 (${enabledWhitelistCount})`
                          : '全流量已接管'
                        : platform.kind === 'mobile' ? '随 VPN 启动' : profile.tun.enabled ? '下次启动代理时生效' : '未启用'}
                    </span>
                  </div>

                  <div className="mt-3 divide-y divide-line-soft">
                    <div className="flex items-center justify-between gap-3 pb-3">
                      <div>
                        <p className="text-[12.5px] font-medium text-ink">启用 TUN</p>
                        <p className="text-[11.5px] text-faint">首次开启需系统授权；接管终端与 UDP 流量</p>
                      </div>
                      <JadeSwitch
                        size="sm"
                        checked={platform.kind === 'mobile' ? runtime.tunActive : profile.tun.enabled}
                        disabled={platform.kind === 'mobile' || Boolean(runtime.devDisabled) || switching || runtime.busy}
                        ariaLabel="启用 TUN 模式"
                        onChange={onToggleTun}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-[12.5px] font-medium text-ink">网络栈</p>
                        <p className="text-[11.5px] text-faint">建议使用 mixed 兼顾性能与兼容性</p>
                      </div>
                      <div className="w-36 shrink-0">
                        <Select
                          value={profile.tun.stack}
                          options={TUN_STACKS}
                          onChange={(stack) => void saveTun({ stack })}
                          size="xs"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <p className="text-[12.5px] font-medium text-ink">严格路由（strict route）</p>
                        <p className="text-[11.5px] text-faint">拦截未匹配规则的流量，Windows 需管理员权限</p>
                      </div>
                      <JadeSwitch
                        size="sm"
                        checked={profile.tun.strictRoute}
                        ariaLabel="严格路由"
                        onChange={(strictRoute) => void saveTun({ strictRoute })}
                      />
                    </div>

                    <div className="space-y-3 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[12.5px] font-medium text-ink">TUN 作用范围</p>
                          <p className="text-[11.5px] text-faint">
                            {tunAppMode === 'whitelist'
                              ? '仅下方启用的应用经 TUN 走规则，其余直连放行'
                              : '全部不走系统代理的流量均经 TUN 分流'}
                          </p>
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
                        <div className="space-y-2">
                          <form
                            onSubmit={(event) => {
                              event.preventDefault()
                              void addManualTunApp()
                            }}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <Button type="button" variant="outline" size="sm" onClick={() => void pickTunApp()}>
                              <FolderPlus size={13} />
                              选择应用
                            </Button>
                            <Input
                              inputSize="sm"
                              value={tunAppDraft}
                              onChange={(event) => setTunAppDraft(event.target.value)}
                              placeholder="或输入进程名 / 路径（如 curl）"
                              aria-label="添加 TUN 白名单应用"
                              className="min-w-[160px] flex-1 font-mono"
                            />
                            <Button type="submit" variant="outline" size="sm" disabled={!tunAppDraft.trim()}>
                              <Plus size={13} />
                              添加
                            </Button>
                          </form>

                          <div className="divide-y divide-line-soft rounded-xl border border-line-soft bg-sheet/75">
                            {tunWhitelist.length === 0 ? (
                              <p className="px-3 py-2.5 text-[12px] text-faint">
                                尚未添加应用：点击「选择应用」添加需要经 TUN 代理的程序。
                              </p>
                            ) : (
                              tunWhitelist.map((item, index) => (
                                <div key={`${item.matchType}:${item.value}`} className="flex items-center gap-2.5 px-3 py-2">
                                  <JadeSwitch
                                    size="sm"
                                    checked={item.enabled !== false}
                                    onChange={(enabled) => toggleTunApp(index, enabled)}
                                    ariaLabel={`启用 ${item.name}`}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span className="truncate text-[12.5px] font-medium text-ink">{item.name}</span>
                                      <ToolTag tone={item.matchType === 'path' ? 'brand' : 'slate'}>
                                        {item.matchType === 'path' ? '路径' : '进程'}
                                      </ToolTag>
                                    </div>
                                    <p className="truncate font-mono text-[11px] text-faint" title={item.value}>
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
                </section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 工位 2：满屏内核日志 */}
      {tab === 'logs' && (
        <section className="mb-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-sheet/88 shadow-tile">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-soft px-3.5 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-28">
                <Select value={level} options={LEVELS} onChange={setLevel} size="xs" />
              </div>

              <div className="flex h-6 w-48 items-center gap-1.5 rounded-md border border-line bg-sheet px-2">
                <Search size={12} className="shrink-0 text-faint" />
                <input
                  value={logQuery}
                  onChange={(event) => setLogQuery(event.target.value)}
                  placeholder="搜索日志关键字…"
                  aria-label="搜索内核日志"
                  className="w-full min-w-0 bg-transparent font-mono text-[11.5px] text-ink placeholder:font-sans placeholder:text-faint focus:outline-none"
                />
                {logQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setLogQuery('')}
                    className="cursor-pointer text-faint hover:text-ink"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-ink-muted select-none">
                <JadeSwitch size="sm" checked={autoScroll} onChange={setAutoScroll} ariaLabel="自动滚动日志" />
                <span>自动滚动</span>
              </label>
              <button
                type="button"
                aria-label="复制日志"
                title="复制当前日志"
                onClick={() => void copyLogs()}
                className={iconButtonClass('neutral')}
              >
                <Copy size={13} />
              </button>
              <InlineConfirm size="xs" label="清空" confirmLabel="确认清空" onConfirm={clearLogs} />
            </div>
          </div>

          <div
            ref={logRef}
            className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-16 font-mono text-[12px] leading-relaxed [scrollbar-gutter:stable]"
          >
            {visibleLogs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[12.5px] text-faint">
                {logs.length === 0 ? '暂无内核日志输出' : '没有符合条件的日志条目'}
              </div>
            ) : (
              visibleLogs.map((entry, index) => (
                <p
                  key={`${entry.t}-${index}`}
                  className="rounded px-1.5 py-0.5 break-all whitespace-pre-wrap hover:bg-wash/50"
                >
                  <span className="text-faint tabular-nums">{new Date(entry.t).toLocaleTimeString()}</span>{' '}
                  <span className={cn('inline-block w-12 font-semibold uppercase', LEVEL_TONE[entry.level])}>
                    [{entry.level}]
                  </span>{' '}
                  <span className="text-ink">{entry.message}</span>
                </p>
              ))
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-line-soft px-4 py-1.5 font-mono text-[10.5px] text-faint tabular-nums">
            <span>显示 {visibleLogs.length} / {logs.length} 条日志</span>
            <span>实时内核输出流</span>
          </div>
        </section>
      )}
    </div>
  )
}

function listLines(value: string): string[] {
  return [...new Set(value.split(/\r?\n|[,;]+/).map((item) => item.trim()).filter(Boolean))]
}

function MultilineSettingField({
  id,
  label,
  hint,
  value,
  onCommit,
}: {
  id: string
  label: string
  hint: string
  value: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const hintId = `${id}-hint`
  useEffect(() => setDraft(value), [value])
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[11.5px] font-medium text-ink-muted">{label}</label>
      <p id={hintId} className="text-[11px] text-faint">{hint}</p>
      <Textarea
        id={id}
        name={id}
        rows={3}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const normalized = listLines(draft).join('\n')
          if (normalized !== value) onCommit(normalized)
        }}
        aria-describedby={hintId}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className="min-h-[72px] resize-y font-mono text-[12px] leading-relaxed"
      />
    </div>
  )
}

function SettingField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="space-y-1">
      <label className="block text-[11.5px] font-medium text-ink-muted">{label}</label>
      <Input
        inputSize="sm"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() !== value) onCommit(draft.trim())
        }}
        className="font-mono text-[12.5px]"
      />
    </div>
  )
}
