/*
 * 设置与日志：端口、DNS、TUN、内核日志流。
 *
 * Bypass 绕过列表由主进程按系统代理默认值管理，这里只说明、不开放编辑 ——
 * 没有对应的写入接口，做一个改了不生效的输入框会让人以为保存成功了。
 */
import { useEffect, useRef, useState } from 'react'
import { Copy, Trash2 } from 'lucide-react'
import { Button, Input, Select, Switch, ToolCard, ToolCardHeader, iconButtonClass } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import type { CoreLogEntry, DnsConfig, SpeedTestConfig } from '../proxyTypes'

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

  const saveTun = async (patch: Partial<typeof profile.tun>) => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, { tun: { ...profile.tun, ...patch } })
      await refreshConfig()
    } catch (error) {
      showErrorToast(error)
    }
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
          <ToolCardHeader title="TUN 增强模式" meta={runtime.tunActive ? '虚拟网卡已接管' : '未启用'} />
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
