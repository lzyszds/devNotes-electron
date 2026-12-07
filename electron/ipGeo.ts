/*
 * IP 归属地与泄漏探针（主进程）。
 *
 * 主来源 GeoJS，失败/超时/解析失败后切 ipwho.is。
 * 另提供：只走备用通道自检、PTR 反向解析、本机 DNS、全量网卡地址。
 * 外网请求走 fetchViaNet，跟随应用代理设置。
 */

import dns from 'dns'
import fs from 'fs'
import https from 'https'
import os from 'os'
import { fetchViaNet } from './netFetch'

export type IpGeoSource = 'geojs' | 'ipwhois'

export interface IpGeoLookupResult {
  ok: boolean
  ip: string
  country: string
  region: string
  city: string
  timezone: string
  latitude: number | null
  longitude: number | null
  asn: string
  organization: string
  /** 主来源失败后是否落到了备用 */
  usedBackup: boolean
  source: IpGeoSource
  sourceLabel: string
  /** 美化后的原始 JSON 文本，供「原始 JSON」面板展示 */
  rawJson: string
  error?: string
  /** 是否为「留空查本机公网」 */
  isSelfLookup: boolean
}

export interface IpGeoIfaceAddr {
  name: string
  family: 'IPv4' | 'IPv6'
  address: string
  internal: boolean
  cidr: string | null
}

export interface IpGeoDnsInfo {
  nameservers: string[]
  source: string
  error?: string
}

export interface IpGeoProbeBundle {
  dns: IpGeoDnsInfo
  interfaces: IpGeoIfaceAddr[]
  ptr: string | null
  ptrError?: string
}

const TIMEOUT_MS = 7000
const GEOJS_SELF = 'https://get.geojs.io/v1/ip/geo.json'
const GEOJS_IP = (ip: string) => `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`
const IPWHO_SELF = 'https://ipwho.is/'
const IPWHO_IP = (ip: string) => `https://ipwho.is/${encodeURIComponent(ip)}`

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function str(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return fallback
}

async function fetchText(url: string): Promise<string> {
  try {
    const res = await fetchViaNet({
      url,
      timeout: TIMEOUT_MS,
      headers: { Accept: 'application/json', 'User-Agent': 'devNotes-ip-geo' },
    })
    if (!res.ok || res.status >= 300) {
      throw new Error(res.error || `HTTP ${res.status}`)
    }
    return res.text
  } catch {
    // fetchViaNet 失败时退到 Node https（不走 session 代理），提高离线/直连场景可用性
    return fetchHttpsDirect(url, TIMEOUT_MS)
  }
}

function fetchHttpsDirect(url: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { timeout: timeoutMs, headers: { Accept: 'application/json', 'User-Agent': 'devNotes-ip-geo' } },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 300) reject(new Error(`HTTP ${res.statusCode}`))
          else resolve(body)
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
  })
}

function parseGeoJs(raw: string, isSelf: boolean): IpGeoLookupResult {
  const json = JSON.parse(raw) as Record<string, unknown>
  const ip = str(json.ip)
  if (!ip) throw new Error('GeoJS 未返回 IP')
  const asnRaw = json.asn
  const asn =
    typeof asnRaw === 'number'
      ? `AS${asnRaw}`
      : str(asnRaw).replace(/^AS/i, '')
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
    rawJson: prettyJson(json),
    isSelfLookup: isSelf,
  }
}

function parseIpWho(raw: string, isSelf: boolean): IpGeoLookupResult {
  const json = JSON.parse(raw) as Record<string, unknown>
  if (json.success === false) {
    throw new Error(str(json.message, 'ipwho.is 查询失败'))
  }
  const ip = str(json.ip)
  if (!ip) throw new Error('ipwho.is 未返回 IP')
  const conn = (json.connection && typeof json.connection === 'object'
    ? (json.connection as Record<string, unknown>)
    : {}) as Record<string, unknown>
  const tz = (json.timezone && typeof json.timezone === 'object'
    ? (json.timezone as Record<string, unknown>)
    : {}) as Record<string, unknown>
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
    rawJson: prettyJson(json),
    isSelfLookup: isSelf,
  }
}

async function lookupPrimary(ip: string, isSelf: boolean): Promise<IpGeoLookupResult> {
  const url = isSelf || !ip ? GEOJS_SELF : GEOJS_IP(ip)
  const text = await fetchText(url)
  return parseGeoJs(text, isSelf)
}

async function lookupBackup(ip: string, isSelf: boolean): Promise<IpGeoLookupResult> {
  const url = isSelf || !ip ? IPWHO_SELF : IPWHO_IP(ip)
  const text = await fetchText(url)
  return parseIpWho(text, isSelf)
}

/**
 * 主来源优先；失败 / 超时 / 解析失败时自动切备用。
 * ip 留空则查当前公网出口。
 */
export async function lookupIpGeo(ipInput?: string): Promise<IpGeoLookupResult> {
  const trimmed = (ipInput ?? '').trim()
  const isSelf = !trimmed
  try {
    return await lookupPrimary(trimmed, isSelf)
  } catch (primaryErr) {
    try {
      const backup = await lookupBackup(trimmed, isSelf)
      return backup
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

/** 强制只走备用来源（连通性自检） */
export async function lookupBackupOnly(ipInput?: string): Promise<IpGeoLookupResult> {
  const trimmed = (ipInput ?? '').trim()
  const isSelf = !trimmed
  try {
    return await lookupBackup(trimmed, isSelf)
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

/** 读系统 DNS（macOS/Linux 读 resolv.conf；Windows 尽力从同文件或空） */
export function readSystemDns(): IpGeoDnsInfo {
  const path = process.platform === 'win32' ? null : '/etc/resolv.conf'
  if (!path) {
    return { nameservers: [], source: 'unsupported', error: 'Windows 暂不解析系统 DNS 列表' }
  }
  try {
    const text = fs.readFileSync(path, 'utf8')
    const nameservers = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('nameserver'))
      .map((line) => line.replace(/^nameserver\s+/i, '').trim())
      .filter(Boolean)
    return { nameservers, source: path }
  } catch (err) {
    return {
      nameservers: [],
      source: path,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

/** 枚举本机全部 IPv4/IPv6（含 loopback），供泄漏与接口卡片使用 */
export function listAllAddresses(): IpGeoIfaceAddr[] {
  const out: IpGeoIfaceAddr[] = []
  for (const [name, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      // Node 新旧类型里 family 可能是 'IPv4'/'IPv6' 或 4/6，统一成字符串再判
      const fam = String(info.family)
      const family: 'IPv4' | 'IPv6' | null =
        fam === 'IPv6' || fam === '6' ? 'IPv6' : fam === 'IPv4' || fam === '4' ? 'IPv4' : null
      if (!family) continue
      out.push({
        name,
        family,
        address: info.address,
        internal: !!info.internal,
        cidr: info.cidr,
      })
    }
  }
  return out.sort((a, b) => {
    if (a.internal !== b.internal) return a.internal ? 1 : -1
    if (a.family !== b.family) return a.family === 'IPv4' ? -1 : 1
    return a.name.localeCompare(b.name) || a.address.localeCompare(b.address)
  })
}

/** PTR 反向解析：拿不到主机名时返回 null */
export async function lookupPtr(ip: string): Promise<{ hostname: string | null; error?: string }> {
  const target = ip.trim()
  if (!target) return { hostname: null, error: '空 IP' }
  try {
    const hostnames = await dns.promises.reverse(target)
    return { hostname: hostnames[0] ?? null }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: string }).code) : ''
    if (code === 'ENOTFOUND' || code === 'ENODATA') return { hostname: null }
    return { hostname: null, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 一次打包探针数据，减少 IPC 往返 */
export async function collectProbeBundle(ip: string): Promise<IpGeoProbeBundle> {
  const dnsInfo = readSystemDns()
  const interfaces = listAllAddresses()
  const ptr = await lookupPtr(ip)
  return {
    dns: dnsInfo,
    interfaces,
    ptr: ptr.hostname,
    ptrError: ptr.error,
  }
}

