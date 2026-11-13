/*
 * 本地 IP 属性分析（纯计算，不联网）。
 * 给「IP 地址检测」工具做版本 / 作用域 / A–E 类判断。
 */

export type IpAddressVersion = 'IPv4' | 'IPv6' | 'invalid'

export type IpAddressScope =
  | 'public'
  | 'private'
  | 'loopback'
  | 'link-local'
  | 'multicast'
  | 'reserved'
  | 'unspecified'
  | 'invalid'

export type Ipv4Class = 'A' | 'B' | 'C' | 'D' | 'E' | null

const IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/

/** 宽松校验：含冒号且字符集合法即视为 IPv6 候选（含压缩写法） */
function looksLikeIpv6(raw: string): boolean {
  if (!raw.includes(':')) return false
  if (!/^[0-9a-fA-F:.]+$/.test(raw)) return false
  // 不能全是点分 IPv4 伪装
  if (IPV4_RE.test(raw)) return false
  return true
}

export function addressVersion(ip: string): IpAddressVersion {
  const v = ip.trim()
  if (!v) return 'invalid'
  if (IPV4_RE.test(v)) return 'IPv4'
  if (looksLikeIpv6(v)) return 'IPv6'
  return 'invalid'
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  if (!IPV4_RE.test(ip)) return null
  const parts = ip.split('.').map(Number)
  return [parts[0], parts[1], parts[2], parts[3]]
}

/** IPv4 历史分类（A–E），仅作教学/排障参考，与 CIDR 无关 */
export function ipv4Class(ip: string): Ipv4Class {
  const parts = parseIpv4(ip)
  if (!parts) return null
  const a = parts[0]
  if (a <= 127) return 'A'
  if (a <= 191) return 'B'
  if (a <= 223) return 'C'
  if (a <= 239) return 'D'
  return 'E'
}

/**
 * 判断地址作用域。IPv6 只覆盖常见前缀；无法解析的一律 invalid。
 */
export function addressScope(ip: string): IpAddressScope {
  const v = ip.trim()
  const ver = addressVersion(v)
  if (ver === 'invalid') return 'invalid'

  if (ver === 'IPv4') {
    const parts = parseIpv4(v)!
    const [a, b] = parts
    if (a === 0) return 'unspecified'
    if (a === 127) return 'loopback'
    if (a === 10) return 'private'
    if (a === 172 && b >= 16 && b <= 31) return 'private'
    if (a === 192 && b === 168) return 'private'
    if (a === 169 && b === 254) return 'link-local'
    if (a >= 224 && a <= 239) return 'multicast'
    if (a >= 240) return 'reserved'
    // CGNAT 100.64.0.0/10 归入 reserved，避免误标公网
    if (a === 100 && b >= 64 && b <= 127) return 'reserved'
    return 'public'
  }

  // IPv6
  const lower = v.toLowerCase()
  if (lower === '::' || lower === '0:0:0:0:0:0:0:0') return 'unspecified'
  if (lower === '::1' || lower.endsWith(':0:0:0:0:0:0:1') || lower === '0:0:0:0:0:0:0:1')
    return 'loopback'
  if (lower.startsWith('fe80:')) return 'link-local'
  if (lower.startsWith('ff')) return 'multicast'
  // ULA fc00::/7
  if (lower.startsWith('fc') || lower.startsWith('fd')) return 'private'
  // 文档前缀 2001:db8::/32
  if (lower.startsWith('2001:db8:') || lower.startsWith('2001:0db8:')) return 'reserved'
  // 全局单播大致落在 2000::/3
  const first = lower.split(':')[0] || ''
  const n = parseInt(first, 16)
  if (!Number.isNaN(n) && n >= 0x2000 && n <= 0x3fff) return 'public'
  return 'reserved'
}

export const SCOPE_LABEL: Record<IpAddressScope, string> = {
  public: '公网',
  private: '私有内网',
  loopback: '回环',
  'link-local': '链路本地',
  multicast: '组播',
  reserved: '保留',
  unspecified: '未指定',
  invalid: '无效',
}

/** 是否为全局可路由 IPv6（2000::/3），用于 IPv6 泄漏提示 */
export function isGlobalUnicastIpv6(ip: string): boolean {
  if (addressVersion(ip) !== 'IPv6') return false
  return addressScope(ip) === 'public'
}
