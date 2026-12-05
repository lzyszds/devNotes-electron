import { platform } from '../../platform'
/*
 * IP 地址检测工具
 *
 * 主来源 GeoJS，失败切 ipwho.is；本地算版本/作用域/A–E 类；
 * Electron 下附带 DNS 泄漏、IPv6 泄漏、PTR、本机接口与代理指纹。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Globe2,
  History,
  Loader2,
  MapPin,
  Network,
  Radio,
  RefreshCw,
  Search,
  Server,
  Shield,
  Trash2,
} from 'lucide-react'
import { useToolHistory } from '../../hooks/useToolHistory'
import { usePageVisible } from '../../hooks/usePageVisible'
import {
  addressScope,
  addressVersion,
  ipv4Class,
  isGlobalUnicastIpv6,
  SCOPE_LABEL,
} from '../../utils/ipAddress'
import {
  collectProbe,
  detectProxyFingerprint,
  lookupBackupOnly,
  lookupIpGeo,
} from '../../utils/ipGeoClient'
import { copyText } from '../../utils/clipboard'
import {
  BTN,
  META,
  SplitPane,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolShell,
  CopyButton,
  PreviewButton,
} from '../ui'
import { useToast } from '../ui/Toast'
import Tooltip from '../ui/Tooltip'

const QUICK_TARGETS = [
  { label: 'Cloudflare', ip: '1.1.1.1' },
  { label: 'Google', ip: '8.8.8.8' },
  { label: 'OpenDNS', ip: '208.67.222.222' },
] as const

type HistoryPayload = {
  ip: string
  country: string
  city: string
  usedBackup: boolean
}

function formatOffset(timeZone: string, now: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(now)
    const off = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
    return off.replace('GMT', 'UTC')
  } catch {
    return '—'
  }
}

function formatInZone(timeZone: string, now: Date, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone, ...opts }).format(now)
  } catch {
    return '—'
  }
}

function buildCopyAll(result: IpGeoLookupResult): string {
  const lines = [
    `IP: ${result.ip}`,
    `国家: ${result.country || '—'}`,
    `地区: ${[result.region, result.city].filter(Boolean).join(' · ') || '—'}`,
    `时区: ${result.timezone || '—'}`,
    `经纬度: ${
      result.latitude != null && result.longitude != null
        ? `${result.latitude}, ${result.longitude}`
        : '—'
    }`,
    `ASN: ${result.asn || '—'}`,
    `组织: ${result.organization || '—'}`,
    `来源: ${result.sourceLabel}${result.usedBackup ? '（备用）' : ''}`,
  ]
  return lines.join('\n')
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className={`${META} mb-0.5`}>{label}</div>
      <div className="text-[13px] font-medium text-notion-ink break-words">{children}</div>
    </div>
  )
}

export default function IpGeoTool({ isActive = true }: { isActive?: boolean }) {
  const { showToast } = useToast()
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [backupTesting, setBackupTesting] = useState(false)
  const [result, setResult] = useState<IpGeoLookupResult | null>(null)
  const [probe, setProbe] = useState<IpGeoProbeBundle | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 输入框有 IP 或已经有检测结果时，别让 Keep-Alive 把它淘汰掉
  useToolDirty('ip-geo', !!(input || result))
  const [backupTestMsg, setBackupTestMsg] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const { history, saveHistory, clearHistory, removeHistoryItem } = useToolHistory<HistoryPayload>(
    'ip-geo',
    8,
  )

  // 停表条件：切到别的工具，或窗口收进托盘 / 最小化。回来时立刻对一次时（下面首行 setNow）
  const pageVisible = usePageVisible()
  useEffect(() => {
    if (!isActive || !pageVisible) return
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [isActive, pageVisible])

  const runLookup = useCallback(
    async (raw: string) => {
      setLoading(true)
      setError(null)
      setBackupTestMsg(null)
      setProbe(null)
      try {
        const geo = await lookupIpGeo(raw)
        if (!geo.ok) {
          setResult(null)
          setError(geo.error || '查询失败')
          return
        }
        setResult(geo)
        setInput(geo.isSelfLookup ? '' : geo.ip)
        void saveHistory(
          {
            ip: geo.ip,
            country: geo.country,
            city: geo.city,
            usedBackup: geo.usedBackup,
          },
          `${geo.ip} · ${[geo.country, geo.city].filter(Boolean).join(' ') || '未知位置'}`,
        )
        const bundle = await collectProbe(geo.ip)
        setProbe(bundle)
      } catch (err) {
        setResult(null)
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [saveHistory],
  )

  const testBackup = useCallback(async () => {
    setBackupTesting(true)
    setBackupTestMsg(null)
    try {
      const geo = await lookupBackupOnly(input)
      if (!geo.ok) {
        setBackupTestMsg(`备用通道失败：${geo.error || '未知错误'}`)
        showToast('备用来源不可用', 'error')
        return
      }
      const place = [geo.country, geo.region, geo.city].filter(Boolean).join(' · ') || '未知位置'
      setBackupTestMsg(`备用通道可用 · ${geo.ip} · ${place}`)
      showToast('备用来源连通正常')
    } catch (err) {
      setBackupTestMsg(`备用通道失败：${err instanceof Error ? err.message : String(err)}`)
      showToast('备用来源不可用', 'error')
    } finally {
      setBackupTesting(false)
    }
  }, [input, showToast])

  const localProps = useMemo(() => {
    if (!result?.ip) return null
    const version = addressVersion(result.ip)
    const scope = addressScope(result.ip)
    const klass = version === 'IPv4' ? ipv4Class(result.ip) : null
    return { version, scope, klass }
  }, [result])

  const fingerprint = useMemo(() => {
    if (!result) return null
    return detectProxyFingerprint(result.asn, result.organization)
  }, [result])

  const globalIpv6 = useMemo(() => {
    if (!probe) return []
    return probe.interfaces.filter((i) => i.family === 'IPv6' && isGlobalUnicastIpv6(i.address))
  }, [probe])

  const dnsLeakHint = useMemo(() => {
    if (!probe || !result) return null
    if (probe.dns.error) return { tone: 'amber' as const, text: `无法读取系统 DNS：${probe.dns.error}` }
    if (!probe.dns.nameservers.length)
      return { tone: 'amber' as const, text: '未读到 nameserver，无法比对' }
    const servers = probe.dns.nameservers.join(', ')
    const org = (result.organization || '').toLowerCase()
    const publicDns = probe.dns.nameservers.some((ns) =>
      /^(1\.1\.1\.|8\.8\.|8\.8\.4\.|208\.67\.|9\.9\.9\.|223\.5\.5\.|119\.29\.29\.)/.test(ns),
    )
    if (publicDns) {
      return {
        tone: 'amber' as const,
        text: `系统 DNS 指向公共解析器（${servers}）。若流量已走代理而 DNS 仍走本地，可能存在 DNS 泄漏；出口组织：${result.organization || '未知'}`,
      }
    }
    if (org && /vpn|proxy|cloud|hosting/.test(org)) {
      return {
        tone: 'amber' as const,
        text: `当前出口疑似代理/机房，系统 DNS 为 ${servers}。请确认 DNS 是否也经代理转发`,
      }
    }
    return {
      tone: 'emerald' as const,
      text: `系统 DNS：${servers}。未发现明显公共 DNS 泄漏迹象（启发式判断）`,
    }
  }, [probe, result])

  const openMaps = () => {
    if (!result || result.latitude == null || result.longitude == null) return
    const url = `https://maps.apple.com/?ll=${result.latitude},${result.longitude}&q=${encodeURIComponent(result.ip)}`
    void platform.shell.openExternal?.(url)
  }

  const copyAll = async () => {
    if (!result) return
    const ok = await copyText(buildCopyAll(result))
    showToast(ok ? '已复制全部字段' : '复制失败', ok ? 'default' : 'error')
  }

  return (
    <ToolShell
      icon={Globe2}
      title="IP 地址检测"
      subtitle="GeoJS 主查 · ipwho.is 备用 · 本地属性与泄漏探针"
      badge={
        result?.usedBackup ? (
          <ToolBadge tone="amber">已用备用来源</ToolBadge>
        ) : result ? (
          <ToolBadge tone="emerald">主来源</ToolBadge>
        ) : null
      }
    >
      <>
        {/* 查询卡片 */}
        <ToolCard fill={false}>
          <ToolCardHeader title="查询" meta="支持 IPv4 / IPv6，留空检测当前公网 IP" />
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runLookup(input)
                }}
                placeholder="输入 IP，或留空查本机公网…"
                className="flex-1 min-w-[200px] h-9 px-3 rounded-lg border border-notion-300 bg-white text-[13px] outline-none focus:border-notion-char font-mono"
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => void runLookup(input)}
                className={BTN.primary}
              >
                {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                检测
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void runLookup('')}
                className={BTN.secondary}
              >
                <RefreshCw size={14} />
                查本机
              </button>
              <button
                type="button"
                disabled={backupTesting}
                onClick={() => void testBackup()}
                className={BTN.ghost}
              >
                {backupTesting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Radio size={14} />
                )}
                测试备用来源
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className={META}>快捷目标</span>
              {QUICK_TARGETS.map((t) => (
                <button
                  key={t.ip}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setInput(t.ip)
                    void runLookup(t.ip)
                  }}
                  className={BTN.secondary}
                >
                  {t.label}
                  <span className="font-mono text-[11px] text-notion-muted">{t.ip}</span>
                </button>
              ))}
            </div>

            {backupTestMsg && (
              <div
                className={`text-[12px] rounded-lg px-3 py-2 ${
                  backupTestMsg.includes('失败')
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {backupTestMsg}
              </div>
            )}
            {error && (
              <div className="text-[12px] rounded-lg px-3 py-2 bg-rose-50 text-rose-700">{error}</div>
            )}
          </div>
        </ToolCard>

        {/* 结果 */}
        {result && (
          <ToolCard fill={false}>
            <ToolCardHeader
              title="检测结果"
              meta={result.sourceLabel}
              actions={
                <div className="flex items-center gap-1.5">
                  <Tooltip content="复制全部字段">
                    <button type="button" onClick={() => void copyAll()} className={BTN.ghost}>
                      <Copy size={13} />
                      复制全部
                    </button>
                  </Tooltip>
                  {result.latitude != null && result.longitude != null && (
                    <button type="button" onClick={openMaps} className={BTN.secondary}>
                      <MapPin size={13} />
                      在地图中打开
                    </button>
                  )}
                  <CopyButton value={result.ip} label="复制 IP" />
                  {result.rawJson ? (
                    <PreviewButton title="原始 JSON" content={result.rawJson} source={result.sourceLabel} />
                  ) : null}
                </div>
              }
            />
            <div className="p-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-lg font-semibold text-notion-ink">{result.ip}</span>
                {result.usedBackup ? (
                  <ToolBadge tone="amber">备用来源</ToolBadge>
                ) : (
                  <ToolBadge tone="emerald">主来源 GeoJS</ToolBadge>
                )}
                {result.isSelfLookup && <ToolBadge tone="brand">本机公网</ToolBadge>}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field label="国家">{result.country || '—'}</Field>
                <Field label="地区">{result.region || '—'}</Field>
                <Field label="城市">{result.city || '—'}</Field>
                <Field label="时区">{result.timezone || '—'}</Field>
                <Field label="经纬度">
                  {result.latitude != null && result.longitude != null
                    ? `${result.latitude}, ${result.longitude}`
                    : '—'}
                </Field>
                <Field label="ASN">{result.asn || '—'}</Field>
                <Field label="组织 / ISP">
                  <span className="col-span-2">{result.organization || '—'}</span>
                </Field>
              </div>
            </div>
          </ToolCard>
        )}

        {/* IP 属性 + 时区时钟 */}
        {result && localProps && (
          <SplitPane
            storageKey="ip-geo-props"
            className="gap-4"
            paneLabels={['属性', '时区']}
            left={
            <ToolCard fill={false}>
              <ToolCardHeader title="IP 属性" meta="本地计算，无需联网" />
              <div className="p-4 grid grid-cols-2 gap-3">
                <Field label="地址版本">{localProps.version}</Field>
                <Field label="地址类型">{SCOPE_LABEL[localProps.scope]}</Field>
                <Field label="IPv4 分类">
                  {localProps.klass ? `${localProps.klass} 类` : '—'}
                </Field>
                <Field label="是否本机检测">{result.isSelfLookup ? '是' : '否'}</Field>
              </div>
            </ToolCard>

            }
            right={
            <ToolCard fill={false}>
              <ToolCardHeader
                title="时区当地时间"
                meta={result.timezone || '无时区'}
                actions={<Clock size={14} className="text-notion-muted" />}
              />
              <div className="p-4 space-y-2">
                {result.timezone ? (
                  <>
                    <div className="font-mono text-2xl font-semibold tabular-nums text-notion-ink">
                      {formatInZone(result.timezone, now, {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false,
                      })}
                    </div>
                    <div className="text-[13px] text-notion-ink">
                      {formatInZone(result.timezone, now, {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        weekday: 'short',
                      })}
                    </div>
                    <div className={META}>
                      {formatOffset(result.timezone, now)} · {result.timezone}
                    </div>
                  </>
                ) : (
                  <div className={META}>该结果未提供时区</div>
                )}
              </div>
            </ToolCard>
            }
          />
        )}

        {/* 泄漏 / 指纹 / PTR / 接口 */}
        {result && (
          <SplitPane
            storageKey="ip-geo-leak"
            className="gap-4"
            paneLabels={['DNS', 'IPv6']}
            left={
            <ToolCard fill={false}>
              <ToolCardHeader title="DNS 泄漏" meta="读取系统 resolv.conf" />
              <div className="p-4 space-y-2 text-[12.5px] leading-relaxed">
                {dnsLeakHint ? (
                  <div
                    className={`rounded-lg px-3 py-2 ${
                      dnsLeakHint.tone === 'emerald'
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {dnsLeakHint.tone === 'emerald' ? (
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
                      ) : (
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      )}
                      <span>{dnsLeakHint.text}</span>
                    </div>
                  </div>
                ) : (
                  <div className={META}>仅 Electron 桌面端可读取系统 DNS</div>
                )}
              </div>
            </ToolCard>

            }
            right={
            <ToolCard fill={false}>
              <ToolCardHeader title="IPv6 泄漏" meta="全局单播 2000::/3" />
              <div className="p-4 space-y-2 text-[12.5px]">
                {!probe ? (
                  <div className={META}>仅 Electron 桌面端可枚举本机接口</div>
                ) : globalIpv6.length === 0 ? (
                  <div className="rounded-lg px-3 py-2 bg-emerald-50 text-emerald-800 flex items-start gap-2">
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
                    未发现全局可路由 IPv6
                  </div>
                ) : (
                  <div className="rounded-lg px-3 py-2 bg-amber-50 text-amber-800 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      <span>
                        发现 {globalIpv6.length} 个全局 IPv6；若代理只处理 IPv4，真实 IPv6
                        可能泄漏
                      </span>
                    </div>
                    <ul className="font-mono text-[11px] space-y-0.5 pl-5">
                      {globalIpv6.slice(0, 6).map((i) => (
                        <li key={`${i.name}-${i.address}`}>
                          {i.name}: {i.address}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </ToolCard>
            }
          />
        )}

        {/* 指纹与 PTR 是两条独立结论，各占一整行 —— 不参与上面那组二选一 */}
        {result && (
          <>
            <ToolCard fill={false}>
              <ToolCardHeader title="代理 / VPN 指纹" meta="ASN + 组织名关键词" />
              <div className="p-4 text-[12.5px]">
                {fingerprint && (
                  <div
                    className={`rounded-lg px-3 py-2 flex items-start gap-2 ${
                      fingerprint.likelyProxy
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-emerald-50 text-emerald-800'
                    }`}
                  >
                    <Shield size={14} className="mt-0.5 shrink-0" />
                    <span>{fingerprint.reason}</span>
                  </div>
                )}
              </div>
            </ToolCard>

            <ToolCard fill={false}>
              <ToolCardHeader title="反向解析（PTR）" meta="dns.reverse" />
              <div className="p-4 text-[12.5px]">
                {!probe ? (
                  <div className={META}>仅 Electron 桌面端支持</div>
                ) : probe.ptr ? (
                  <div className="flex items-center gap-2 font-mono text-[13px]">
                    <Server size={14} className="text-notion-muted shrink-0" />
                    {probe.ptr}
                    <CopyButton value={probe.ptr} />
                  </div>
                ) : (
                  <div className={META}>{probe.ptrError || '无 PTR 记录'}</div>
                )}
              </div>
            </ToolCard>
          </>
        )}

        {probe && probe.interfaces.length > 0 && (
          <ToolCard fill={false}>
            <ToolCardHeader
              title="本机网络接口"
              meta={`${probe.interfaces.length} 个地址`}
              actions={<Network size={14} className="text-notion-muted" />}
            />
            <div className="p-4 max-h-56 overflow-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="text-notion-muted">
                  <tr>
                    <th className="pb-2 font-medium">接口</th>
                    <th className="pb-2 font-medium">族</th>
                    <th className="pb-2 font-medium">地址</th>
                    <th className="pb-2 font-medium">类型</th>
                  </tr>
                </thead>
                <tbody className="font-mono text-notion-ink">
                  {probe.interfaces.map((i) => (
                    <tr key={`${i.name}-${i.address}`} className="border-t border-notion-300">
                      <td className="py-1.5 pr-2">{i.name}</td>
                      <td className="py-1.5 pr-2">{i.family}</td>
                      <td className="py-1.5 pr-2 break-all">{i.cidr || i.address}</td>
                      <td className="py-1.5">{i.internal ? 'loopback' : '对外'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ToolCard>
        )}

        {/* 最近查询 */}
        <ToolCard fill={false}>
          <ToolCardHeader
            title="最近查询"
            meta={`最多 8 条`}
            actions={
              history.length > 0 ? (
                <button type="button" onClick={() => void clearHistory()} className={BTN.ghost}>
                  <Trash2 size={13} />
                  清空
                </button>
              ) : null
            }
          />
          <div className="p-4">
            {history.length === 0 ? (
              <div className={`${META} flex items-center gap-1.5`}>
                <History size={13} />
                查询成功后会自动记录
              </div>
            ) : (
              <ul className="space-y-1.5">
                {history.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runLookup(item.data.ip)}
                      className="flex-1 min-w-0 text-left px-3 py-2 rounded-lg border border-notion-300 hover:bg-notion-50 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[12.5px] font-medium text-notion-ink">
                          {item.data.ip}
                        </span>
                        {item.data.usedBackup && (
                          <span className="text-[10px] text-amber-600">备用</span>
                        )}
                      </div>
                      <div className={META}>
                        {[item.data.country, item.data.city].filter(Boolean).join(' · ') || '—'}
                        {' · '}
                        {new Date(item.timestamp).toLocaleString('zh-CN')}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeHistoryItem(item.id)}
                      className={BTN.ghost}
                      title="删除"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </ToolCard>
      </>
    </ToolShell>
  )
}
