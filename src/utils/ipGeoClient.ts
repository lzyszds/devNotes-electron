import { platform } from '../platform'
/*
 * IP 归属地客户端：Electron 走主进程 IPC（跟随代理）；Web 直连 fetch。
 * 本地属性分析见 ipAddress.ts；泄漏探针仅 Electron 可用。
 */

import { detectProxyFingerprint } from './ipGeoFingerprint'

const TIMEOUT_MS = 7000

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function str(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return fallback
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function parseGeoJs(json: Record<string, unknown>, isSelf: boolean): IpGeoLookupResult {
  const ip = str(json.ip)
  if (!ip) throw new Error('GeoJS 未返回 IP')
  const asnRaw = json.asn
  const asn =
    typeof asnRaw === 'number'
      ? `AS${asnRaw}`
      : str(asnRaw)
        ? `AS${str(asnRaw).replace(/^AS/i, '')}`
        : ''
  return {
    ok: true,
    ip,
    country: str(json.country),
    region: str(json.region),
    city: str(json.city),
    timezone: str(json.timezone),
    latitude: toNum(json.latitude),
    longitude: toNum(json.longitude),
    asn,
    organization: str(json.organization_name) || str(json.organization) || str(json.isp),
    usedBackup: false,
    source: 'geojs',
    sourceLabel: 'GeoJS（主来源）',
    rawJson: pretty(json),
    isSelfLookup: isSelf,
  }
}

function parseIpWho(json: Record<string, unknown>, isSelf: boolean): IpGeoLookupResult {
  if (json.success === false) throw new Error(str(json.message, 'ipwho.is 查询失败'))
  const ip = str(json.ip)
  if (!ip) throw new Error('ipwho.is 未返回 IP')
  const conn =
    json.connection && typeof json.connection === 'object'
      ? (json.connection as Record<string, unknown>)
      : {}
  const tz =
    json.timezone && typeof json.timezone === 'object'
      ? (json.timezone as Record<string, unknown>)
      : {}
  const asnNum = toNum(conn.asn)
  const asn = asnNum != null ? `AS${asnNum}` : str(conn.asn)
  return {
    ok: true,
    ip,
    country: str(json.country),
    region: str(json.region) || str(json.region_code),
    city: str(json.city),
    timezone: str(tz.id) || str(json.timezone),
    latitude: toNum(json.latitude),
    longitude: toNum(json.longitude),
    asn: asn.startsWith('AS') || !asn ? asn : `AS${asn}`,
    organization: str(conn.org) || str(conn.isp) || str(json.org),
    usedBackup: true,
    source: 'ipwhois',
    sourceLabel: 'ipwho.is（备用来源）',
    rawJson: pretty(json),
    isSelfLookup: isSelf,
  }
}

async function webLookup(ipInput: string, backupOnly: boolean): Promise<IpGeoLookupResult> {
  const trimmed = ipInput.trim()
  const isSelf = !trimmed
  const primaryUrl = isSelf
    ? 'https://get.geojs.io/v1/ip/geo.json'
    : `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(trimmed)}.json`
  const backupUrl = isSelf ? 'https://ipwho.is/' : `https://ipwho.is/${encodeURIComponent(trimmed)}`

  if (backupOnly) {
    try {
      const json = (await fetchJson(backupUrl)) as Record<string, unknown>
      return parseIpWho(json, isSelf)
    } catch (err) {
      return {
        ok: false,
        ip: trimmed,
        country: '',
        region: '',
        city: '',
        timezone: '',
        latitude: null,
        longitude: null,
        asn: '',
        organization: '',
        usedBackup: true,
        source: 'ipwhois',
        sourceLabel: 'ipwho.is（备用来源）',
        rawJson: '',
        error: err instanceof Error ? err.message : String(err),
        isSelfLookup: isSelf,
      }
    }
  }

  try {
    const json = (await fetchJson(primaryUrl)) as Record<string, unknown>
    return parseGeoJs(json, isSelf)
  } catch (primaryErr) {
    try {
      const json = (await fetchJson(backupUrl)) as Record<string, unknown>
      return parseIpWho(json, isSelf)
    } catch (backupErr) {
      const p = primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
      const b = backupErr instanceof Error ? backupErr.message : String(backupErr)
      return {
        ok: false,
        ip: trimmed,
        country: '',
        region: '',
        city: '',
        timezone: '',
        latitude: null,
        longitude: null,
        asn: '',
        organization: '',
        usedBackup: true,
        source: 'ipwhois',
        sourceLabel: 'ipwho.is（备用来源）',
        rawJson: '',
        error: `主来源失败：${p}；备用来源失败：${b}`,
        isSelfLookup: isSelf,
      }
    }
  }
}

export async function lookupIpGeo(ip?: string): Promise<IpGeoLookupResult> {
  const api = platform.native
  if (api?.ipGeoLookup) return api.ipGeoLookup(ip ?? '')
  return webLookup(ip ?? '', false)
}

export async function lookupBackupOnly(ip?: string): Promise<IpGeoLookupResult> {
  const api = platform.native
  if (api?.ipGeoLookupBackup) return api.ipGeoLookupBackup(ip ?? '')
  return webLookup(ip ?? '', true)
}

export async function collectProbe(ip: string): Promise<IpGeoProbeBundle | null> {
  const api = platform.native
  if (!api?.ipGeoProbe) return null
  return api.ipGeoProbe(ip)
}

export { detectProxyFingerprint }
