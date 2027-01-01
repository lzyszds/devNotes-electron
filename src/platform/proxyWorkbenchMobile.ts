/*
 * 移动端（Capacitor Android）代理工作台适配器。
 *
 * 架构说明：
 * - 通过自定义 Capacitor 原生插件 `MobileProxy` 调起 `SingBoxVpnService`（Android VpnService），
 *   由 `libsingbox.so`（sing-box v1.14.2）+ `hev-socks5-tunnel.aar` 接管手机全局流量；
 * - 订阅、节点、配置档持久化在 `platform.store`（Capacitor Preferences），不依赖 Electron 主进程；
 * - 远端订阅拉取与运行时 Clash API 控制均走 `CapacitorHttp` 原生 HTTP 栈，绕开 WebView CORS 限制。
 */
import { CapacitorHttp, registerPlugin } from '@capacitor/core'
import { parse as parseYaml } from 'yaml'
import type {
  CoreLogEntry,
  LatencyResult,
  LatencyTarget,
  MitmSessionDetail,
  MitmSessionSummary,
  MitmStatus,
  ProxyConfigSummary,
  ProxyNode,
  ProxyProfile,
  ProxyProtocol,
  ProxyPushEvent,
  ProxyRouteMode,
  ProxyRuntimeState,
  RuleMatchResult,
  RuleTestInput,
  SubscriptionInput,
  SubscriptionPatch,
  SubscriptionSource,
  SubscriptionTraffic,
} from '../components/proxy/proxyTypes'
import { platform } from './index'
import type { ProxyWorkbenchApi } from './proxyWorkbench'

interface MobileProxyStatusRes {
  running: boolean
  coreReady: boolean
  startedAt: number
  error?: string
  txBytes?: number
  rxBytes?: number
}

interface MobileProxyNative {
  start(options: { configJson: string; socksPort: number }): Promise<MobileProxyStatusRes>
  stop(): Promise<MobileProxyStatusRes>
  getStatus(): Promise<MobileProxyStatusRes>
  getLogs(): Promise<{ logs: string[] }>
  clearLogs(): Promise<void>
  testTcpLatency(options: { host: string; port: number; timeoutMs?: number }): Promise<LatencyResult>
}

const MobileProxy = registerPlugin<MobileProxyNative>('MobileProxy')

const STORAGE_KEY = 'mobile-proxy-store-v1'
const CLASH_API_PORT = 9090
const MAIN_GROUP_TAG = '节点选择'
const MAIN_GROUP_ID = 'grp-main'

interface PersistedMobileProxy {
  profiles: ProxyProfile[]
  subscriptions: SubscriptionSource[]
  nodes: ProxyNode[]
  activeProfileId: string
  routeMode: ProxyRouteMode
  localPort: number
}

type Json = Record<string, unknown>

let loaded = false
let loadingPromise: Promise<PersistedMobileProxy> | null = null
let stateCache: PersistedMobileProxy | null = null
let runSeq = 1
let lastTxBytes = 0
let lastRxBytes = 0
let lastSampleAt = 0
let pollTimer: number | null = null
let seenLogCount = 0
let busyState = false
let busyTextState: string | undefined
let lastRuntimeStatus: MobileProxyStatusRes = { running: false, coreReady: false, startedAt: 0 }

const subscribers = new Set<(event: ProxyPushEvent) => void>()

function emit(event: ProxyPushEvent): void {
  for (const cb of subscribers) {
    try {
      cb(event)
    } catch {
      /* 单个订阅方异常不影响其他订阅方 */
    }
  }
}

/* ---------------- 纯前端编解码与稳定 ID ---------------- */

/** WebView 安全的 16 位十六进制稳定哈希（替代 Node crypto.createHash） */
function stableNodeId(key: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i)
    h1 ^= ch
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= (ch + i) & 0xff
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0')
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0')
  return `${part1}${part2}`
}

function decodeBase64Utf8(text: string): string {
  const cleaned = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const padded = cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function tryDecodeBase64(text: string): string | null {
  try {
    const trimmed = text.trim()
    if (!trimmed || !/^[A-Za-z0-9+/_=-]+$/.test(trimmed)) return null
    const decoded = decodeBase64Utf8(trimmed).replace(/^\uFEFF/, '')
    return /[\x09\x0A\x0D\x20-\x7E]/.test(decoded) && decoded.length > 8 ? decoded : null
  } catch {
    return null
  }
}

function safeUrl(uri: string): URL {
  try {
    return new URL(uri)
  } catch {
    return new URL(uri.replace(/%(?![0-9a-f]{2})/gi, '%25'))
  }
}

function q(url: URL, key: string): string {
  return (url.searchParams.get(key) ?? '').trim()
}

function firstOf(url: URL, keys: string[]): string {
  for (const key of keys) {
    const val = q(url, key)
    if (val) return val
  }
  return ''
}

function truthy(value: unknown): boolean {
  if (value == null) return false
  const v = String(value).trim().toLowerCase()
  return v === '1' || v === 'true' || v === ''
}

function decodeName(uri: string): string {
  const index = uri.indexOf('#')
  if (index < 0) return ''
  try {
    return decodeURIComponent(uri.slice(index + 1)).trim()
  } catch {
    return uri.slice(index + 1).trim()
  }
}

const REGION_PATTERNS: Array<[string, RegExp]> = [
  ['HK', /香港|港岛|港島|深港|沪港|京港|广港|\bHK\b|\bHKG\b|Hong\s*Kong/i],
  ['TW', /台湾|台灣|新北|彰化|\bTPE\b|\bTW\b|\bTWN\b|Taiwan/i],
  ['JP', /日本|东京|東京|大阪|埼玉|沪日|深日|\bJP\b|\bJPN\b|Japan|Tokyo|Osaka/i],
  ['KR', /韩国|韓國|首尔|首爾|\bKR\b|\bKOR\b|Korea|Seoul/i],
  ['SG', /新加坡|狮城|獅城|\bSG\b|\bSGP\b|Singapore/i],
  ['US', /美国|美國|洛杉矶|洛杉磯|硅谷|西雅图|芝加哥|达拉斯|纽约|紐約|\bUS\b|\bUSA\b|United\s*States|Los\s*Angeles/i],
  ['UK', /英国|英國|伦敦|倫敦|\bUK\b|\bGBR\b|United\s*Kingdom|London/i],
  ['DE', /德国|德國|法兰克福|\bDE\b|\bGER\b|Germany|Frankfurt/i],
  ['FR', /法国|法國|巴黎|\bFR\b|\bFRA\b|France|Paris/i],
  ['CA', /加拿大|枫叶|楓葉|\bCA\b|\bCAN\b|Canada|Toronto/i],
  ['AU', /澳大利亚|澳洲|悉尼|\bAU\b|\bAUS\b|Australia|Sydney/i],
  ['RU', /俄罗斯|俄羅斯|\bRU\b|\bRUS\b|Russia|Moscow/i],
  ['TR', /土耳其|\bTR\b|\bTUR\b|Turkey|Istanbul/i],
  ['NL', /荷兰|荷蘭|\bNL\b|\bNLD\b|Netherlands/i],
]

function detectRegion(name: string): string {
  for (const [code, pattern] of REGION_PATTERNS) {
    if (pattern.test(name)) return code
  }
  return ''
}

const PSEUDO_INFO =
  /剩余|剩餘|流量|到期|过期|過期|有效期|套餐|官网|官網|重置|设备数|設備|距离下次|客服|网址|網址|通知|公告|群组|頻道|channel|telegram|expire|traffic|remaining|reset|website|订阅|获取/i

function buildTls(opt: {
  enabled: boolean
  serverName: string
  insecure?: boolean
  alpn?: string[]
  fingerprint?: string
  reality?: { publicKey: string; shortId?: string }
}): Json {
  const tls: Json = { enabled: opt.enabled }
  if (opt.serverName) tls.server_name = opt.serverName
  if (opt.insecure) tls.insecure = true
  const alpn = (opt.alpn ?? []).map((x) => x.trim()).filter(Boolean)
  if (alpn.length) tls.alpn = alpn
  const fp = opt.fingerprint || (opt.reality ? 'chrome' : '')
  if (fp && fp !== 'none') tls.utls = { enabled: true, fingerprint: fp }
  if (opt.reality?.publicKey) {
    tls.reality = {
      enabled: true,
      public_key: opt.reality.publicKey,
      ...(opt.reality.shortId ? { short_id: opt.reality.shortId } : {}),
    }
  }
  return tls
}

function parseTransport(url: URL, sniHint: string): { transport: Json | null; forceTls?: boolean } {
  const rawType = (firstOf(url, ['type', 'network']) || 'tcp').toLowerCase()
  const type = rawType === 'websocket' ? 'ws' : rawType
  const host = firstOf(url, ['host', 'ws-host']) || q(url, 'sni') || sniHint
  const path = (q(url, 'path') || '/').trim()
  if (type === 'ws') {
    return {
      transport: {
        type: 'ws',
        path,
        ...(host ? { headers: { Host: host } } : {}),
      },
    }
  }
  if (type === 'grpc') {
    return {
      transport: {
        type: 'grpc',
        service_name: firstOf(url, ['serviceName', 'service_name', 'grpc-service-name']),
      },
    }
  }
  if (type === 'http' || type === 'h2') {
    return {
      transport: { type: 'http', ...(host ? { host: [host] } : {}), path },
      forceTls: type === 'h2',
    }
  }
  if (type === 'httpupgrade') {
    return { transport: { type: 'httpupgrade', ...(host ? { host } : {}), path } }
  }
  return { transport: null }
}

function tlsFromQuery(url: URL, server: string): Json | null {
  const security = firstOf(url, ['security', 'encryption', 'tls']).toLowerCase()
  if (security === 'none' || security === 'false') return null
  const sni = q(url, 'sni') || q(url, 'peer') || firstOf(url, ['host']) || server
  const pbk = firstOf(url, ['pbk', 'publicKey', 'public-key'])
  const isReality = security === 'reality' || Boolean(pbk)
  const enabled = isReality || security === 'tls' || security === 'xtls' || Boolean(sni && sni !== server)
  if (!enabled) return null
  return buildTls({
    enabled: true,
    serverName: sni,
    insecure:
      truthy(url.searchParams.get('allowInsecure')) ||
      truthy(url.searchParams.get('insecure')) ||
      truthy(url.searchParams.get('skip-cert-verify')),
    alpn: q(url, 'alpn').split(',').filter(Boolean),
    fingerprint: firstOf(url, ['fp', 'fingerprint']),
    reality: isReality && pbk ? { publicKey: pbk, shortId: q(url, 'sid') } : undefined,
  })
}

function makeNode(
  protocol: ProxyProtocol,
  name: string,
  server: string,
  port: number,
  outbound: Json,
  rawUri: string,
): ProxyNode | null {
  if (!server || !port || PSEUDO_INFO.test(name)) return null
  const finalName = name || `${protocol.toUpperCase()} · ${server}`
  return {
    id: stableNodeId(rawUri),
    name: finalName,
    protocol,
    server,
    port,
    sourceId: '',
    regionCode: detectRegion(finalName),
    outbound,
    rawUri,
  }
}

function parseShareUri(uri: string): ProxyNode | null {
  const text = uri.trim()
  if (!text) return null
  const scheme = text.split('://')[0]?.toLowerCase() ?? ''
  try {
    if (scheme === 'vmess') {
      const body = text.slice('vmess://'.length).trim()
      const json = JSON.parse(body.startsWith('{') ? body : decodeBase64Utf8(body)) as Json
      const server = String(json.add ?? json.host ?? '').trim()
      const port = Number(json.port) || 0
      const uuid = String(json.id ?? '').trim()
      if (!server || !port || !uuid) return null
      const net = String(json.net ?? 'tcp').toLowerCase()
      const host = String(json.host ?? '').trim()
      const path = String(json.path ?? '/').trim() || '/'
      const tlsEnabled = /^(tls|reality)$/.test(String(json.tls ?? ''))
      const outbound: Json = {
        type: 'vmess',
        tag: 'proxy',
        server,
        server_port: port,
        uuid,
        security: String(json.scy ?? json.security ?? 'auto') || 'auto',
        alter_id: Number(json.aid ?? json.alterId ?? 0) || 0,
      }
      if (tlsEnabled) {
        outbound.tls = buildTls({
          enabled: true,
          serverName: String(json.sni ?? json.serverName ?? host ?? server).trim(),
          insecure: truthy(json.allowInsecure) || truthy(json.skip_cert_verify),
          alpn: String(json.alpn ?? '').split(',').filter(Boolean),
          fingerprint: String(json.fp ?? '').trim(),
        })
      }
      if (net === 'ws' || net === 'websocket') {
        outbound.transport = { type: 'ws', path, ...(host ? { headers: { Host: host } } : {}) }
      } else if (net === 'grpc') {
        outbound.transport = { type: 'grpc', service_name: String(json.path ?? '').trim() }
      }
      return makeNode('vmess', String(json.ps ?? json.remark ?? '').trim(), server, port, outbound, text)
    }

    if (scheme === 'vless') {
      const url = safeUrl(text)
      const server = url.hostname
      const port = Number(url.port) || 443
      const uuid = decodeURIComponent(url.username)
      if (!server || !uuid) return null
      const outbound: Json = { type: 'vless', tag: 'proxy', server, server_port: port, uuid }
      const flow = q(url, 'flow')
      if (flow) outbound.flow = flow
      const tls = tlsFromQuery(url, server)
      const { transport } = parseTransport(url, server)
      if (tls) outbound.tls = tls
      if (transport) outbound.transport = transport
      return makeNode('vless', decodeName(text), server, port, outbound, text)
    }

    if (scheme === 'trojan') {
      const url = safeUrl(text)
      const server = url.hostname
      const port = Number(url.port) || 443
      const password = decodeURIComponent(url.username)
      if (!server || !password) return null
      const outbound: Json = {
        type: 'trojan',
        tag: 'proxy',
        server,
        server_port: port,
        password,
        tls:
          tlsFromQuery(url, server) ??
          buildTls({
            enabled: true,
            serverName: q(url, 'sni') || q(url, 'peer') || server,
            insecure: truthy(url.searchParams.get('allowInsecure')),
          }),
      }
      const { transport } = parseTransport(url, server)
      if (transport) outbound.transport = transport
      return makeNode('trojan', decodeName(text), server, port, outbound, text)
    }

    if (scheme === 'ss') {
      const name = decodeName(text)
      const withoutHash = text.split('#')[0]
      const body = withoutHash.slice('ss://'.length)
      let method = ''
      let password = ''
      let server = ''
      let port = 0
      if (body.includes('@')) {
        const [cred, hostPart] = body.split('@')
        const hostOnly = hostPart.split('?')[0]
        const decodedCred = cred.includes(':') ? cred : decodeBase64Utf8(cred)
        const colonIdx = decodedCred.indexOf(':')
        method = decodedCred.slice(0, colonIdx)
        password = decodedCred.slice(colonIdx + 1)
        const m = hostOnly.match(/^\[?(.+?)\]?:(\d+)$/)
        server = m?.[1] ?? ''
        port = Number(m?.[2] ?? 0)
      } else {
        const decoded = decodeBase64Utf8(body.split('?')[0])
        const atIdx = decoded.lastIndexOf('@')
        const cred = decoded.slice(0, atIdx)
        const hostOnly = decoded.slice(atIdx + 1)
        const colonIdx = cred.indexOf(':')
        method = cred.slice(0, colonIdx)
        password = cred.slice(colonIdx + 1)
        const m = hostOnly.match(/^\[?(.+?)\]?:(\d+)$/)
        server = m?.[1] ?? ''
        port = Number(m?.[2] ?? 0)
      }
      if (!server || !port || !method) return null
      return makeNode(
        'ss',
        name,
        server,
        port,
        { type: 'shadowsocks', tag: 'proxy', server, server_port: port, method, password },
        text,
      )
    }

    if (scheme === 'hysteria2' || scheme === 'hy2') {
      const url = safeUrl(text)
      const server = url.hostname
      const port = Number(url.port) || 443
      const password = decodeURIComponent(url.username || url.password)
      if (!server) return null
      const outbound: Json = {
        type: 'hysteria2',
        tag: 'proxy',
        server,
        server_port: port,
        password,
        tls: buildTls({
          enabled: true,
          serverName: q(url, 'sni') || server,
          insecure: truthy(url.searchParams.get('insecure')) || truthy(url.searchParams.get('allowInsecure')),
          alpn: ['h3'],
        }),
      }
      const obfs = q(url, 'obfs')
      const obfsPassword = q(url, 'obfs-password')
      if (obfs && obfsPassword) outbound.obfs = { type: obfs, password: obfsPassword }
      return makeNode('hysteria2', decodeName(text), server, port, outbound, text)
    }

    if (scheme === 'tuic') {
      const url = safeUrl(text)
      const server = url.hostname
      const port = Number(url.port) || 443
      const uuid = decodeURIComponent(url.username)
      const password = decodeURIComponent(url.password)
      if (!server || !uuid) return null
      const outbound: Json = {
        type: 'tuic',
        tag: 'proxy',
        server,
        server_port: port,
        uuid,
        password,
        congestion_control: q(url, 'congestion_control') || 'bbr',
        tls: buildTls({
          enabled: true,
          serverName: q(url, 'sni') || server,
          insecure: truthy(url.searchParams.get('allow_insecure')) || truthy(url.searchParams.get('insecure')),
          alpn: (q(url, 'alpn') || 'h3').split(',').filter(Boolean),
        }),
      }
      return makeNode('tuic', decodeName(text), server, port, outbound, text)
    }

    if (scheme === 'socks' || scheme === 'socks5' || scheme === 'socks5h' || scheme === 'http' || scheme === 'https') {
      const url = safeUrl(text)
      const server = url.hostname
      const port = Number(url.port) || (scheme === 'https' ? 443 : 1080)
      if (!server) return null
      const protocol: ProxyProtocol = scheme === 'https' ? 'https' : scheme === 'http' ? 'http' : 'socks5'
      const outbound: Json = {
        type: protocol === 'https' ? 'http' : protocol === 'socks5' ? 'socks' : 'http',
        tag: 'proxy',
        server,
        server_port: port,
        ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
        ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
        ...(protocol === 'https' ? { tls: { enabled: true, server_name: server } } : {}),
      }
      return makeNode(protocol, decodeName(text), server, port, outbound, text)
    }
  } catch {
    return null
  }
  return null
}

function parseClashProxy(raw: Json): ProxyNode | null {
  const type = String(raw.type ?? '').toLowerCase()
  const name = String(raw.name ?? '').trim()
  const server = String(raw.server ?? '').trim()
  const port = Number(raw.port) || 0
  if (!server || !port || PSEUDO_INFO.test(name)) return null
  const key = `${type}|${server}|${port}|${name}`

  if (type === 'ss') {
    const outbound: Json = {
      type: 'shadowsocks',
      tag: 'proxy',
      server,
      server_port: port,
      method: String(raw.cipher ?? 'aes-256-gcm'),
      password: String(raw.password ?? ''),
    }
    return makeNode('ss', name, server, port, outbound, key)
  }
  if (type === 'trojan') {
    const outbound: Json = {
      type: 'trojan',
      tag: 'proxy',
      server,
      server_port: port,
      password: String(raw.password ?? ''),
      tls: buildTls({
        enabled: true,
        serverName: String(raw.sni ?? server),
        insecure: Boolean(raw['skip-cert-verify']),
        alpn: Array.isArray(raw.alpn) ? raw.alpn.map(String) : undefined,
        fingerprint: raw['client-fingerprint'] ? String(raw['client-fingerprint']) : undefined,
      }),
    }
    return makeNode('trojan', name, server, port, outbound, key)
  }
  if (type === 'vless' || type === 'vmess') {
    const outbound: Json = {
      type,
      tag: 'proxy',
      server,
      server_port: port,
      uuid: String(raw.uuid ?? ''),
      ...(type === 'vmess' ? { security: String(raw.cipher ?? 'auto'), alter_id: Number(raw.alterId ?? 0) || 0 } : {}),
      ...(raw.flow ? { flow: String(raw.flow) } : {}),
    }
    const realityOpts = raw['reality-opts'] as Json | undefined
    if (raw.tls || realityOpts) {
      outbound.tls = buildTls({
        enabled: true,
        serverName: String(raw.servername ?? raw.sni ?? server),
        insecure: Boolean(raw['skip-cert-verify']),
        fingerprint: raw['client-fingerprint'] ? String(raw['client-fingerprint']) : undefined,
        reality: realityOpts?.['public-key']
          ? { publicKey: String(realityOpts['public-key']), shortId: String(realityOpts['short-id'] ?? '') }
          : undefined,
      })
    }
    if (raw.network === 'ws') {
      const wsOpts = (raw['ws-opts'] as Json | undefined) ?? {}
      outbound.transport = {
        type: 'ws',
        path: String(wsOpts.path ?? '/'),
        ...(wsOpts.headers ? { headers: wsOpts.headers } : {}),
      }
    } else if (raw.network === 'grpc') {
      const grpcOpts = (raw['grpc-opts'] as Json | undefined) ?? {}
      outbound.transport = { type: 'grpc', service_name: String(grpcOpts['grpc-service-name'] ?? '') }
    }
    return makeNode(type, name, server, port, outbound, key)
  }
  if (type === 'hysteria2') {
    const outbound: Json = {
      type: 'hysteria2',
      tag: 'proxy',
      server,
      server_port: port,
      password: String(raw.password ?? ''),
      tls: buildTls({
        enabled: true,
        serverName: String(raw.sni ?? server),
        insecure: Boolean(raw['skip-cert-verify']),
        alpn: ['h3'],
      }),
    }
    return makeNode('hysteria2', name, server, port, outbound, key)
  }
  if (type === 'tuic') {
    const outbound: Json = {
      type: 'tuic',
      tag: 'proxy',
      server,
      server_port: port,
      uuid: String(raw.uuid ?? ''),
      password: String(raw.password ?? ''),
      congestion_control: String(raw['congestion-controller'] ?? 'bbr'),
      tls: buildTls({
        enabled: true,
        serverName: String(raw.sni ?? server),
        insecure: Boolean(raw['skip-cert-verify']),
        alpn: Array.isArray(raw.alpn) ? raw.alpn.map(String) : ['h3'],
      }),
    }
    return makeNode('tuic', name, server, port, outbound, key)
  }
  return null
}

function parseSubscriptionContent(rawText: string, sourceId: string): ProxyNode[] {
  const trimmed = rawText.trim().replace(/^\uFEFF/, '')
  if (!trimmed) return []

  // 1. 尝试 sing-box JSON
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as { outbounds?: Json[] }
      if (Array.isArray(json.outbounds)) {
        const nodes: ProxyNode[] = []
        for (const ob of json.outbounds) {
          const type = String(ob.type ?? '')
          if (!ob.server || !ob.server_port || ['direct', 'block', 'dns', 'selector', 'urltest'].includes(type)) continue
          const proto = (type === 'shadowsocks' ? 'ss' : type === 'socks' ? 'socks5' : type) as ProxyProtocol
          const name = String(ob.tag ?? ob.server)
          const node = makeNode(proto, name, String(ob.server), Number(ob.server_port), { ...ob }, JSON.stringify(ob))
          if (node) {
            node.sourceId = sourceId
            nodes.push(node)
          }
        }
        if (nodes.length > 0) return nodes
      }
    } catch {
      /* 非 JSON，继续按 YAML / 链接解析 */
    }
  }

  // 2. 尝试 Clash YAML
  if (/^\s*(proxies|proxy-groups)\s*:/m.test(trimmed)) {
    try {
      const doc = parseYaml(trimmed) as { proxies?: Json[] }
      if (Array.isArray(doc?.proxies)) {
        const nodes: ProxyNode[] = []
        for (const item of doc.proxies) {
          const parsed = parseClashProxy(item)
          if (parsed) {
            parsed.sourceId = sourceId
            nodes.push(parsed)
          }
        }
        if (nodes.length > 0) return nodes
      }
    } catch {
      /* ignore */
    }
  }

  // 3. Base64 解码或逐行分享链接
  const expanded = tryDecodeBase64(trimmed) ?? trimmed
  const nodes: ProxyNode[] = []
  const seen = new Set<string>()
  for (const line of expanded.split(/\r?\n/)) {
    const parsed = parseShareUri(line)
    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id)
      parsed.sourceId = sourceId
      nodes.push(parsed)
    }
  }
  return nodes
}

function parseUserinfoHeader(header: string | undefined): SubscriptionTraffic | undefined {
  if (!header) return undefined
  const pairs: Record<string, number> = {}
  for (const part of header.split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim())
    if (k && v && Number.isFinite(Number(v))) pairs[k.toLowerCase()] = Number(v)
  }
  if (pairs.total === undefined && pairs.upload === undefined && pairs.download === undefined) return undefined
  return {
    uploadBytes: pairs.upload ?? 0,
    downloadBytes: pairs.download ?? 0,
    totalBytes: pairs.total ?? 0,
    ...(pairs.expire ? { expireAt: pairs.expire * 1000 } : {}),
  }
}

/* ---------------- 配置持久化与默认状态 ---------------- */

function createDefaultProfile(): ProxyProfile {
  return {
    id: 'profile-mobile-default',
    name: '手机代理配置',
    updatedAt: Date.now(),
    subscriptionIds: [],
    localNodeIds: [],
    policyGroups: [
      {
        id: MAIN_GROUP_ID,
        tag: MAIN_GROUP_TAG,
        type: 'selector',
        members: [],
        selected: '',
      },
    ],
    customRules: [],
    ruleSets: [],
    dns: {
      domestic: '223.5.5.5',
      foreign: '1.1.1.1',
      fakeIpRange: '',
      useRuleSet: false,
    },
    netbird: { enabled: true, cidrs: [], domains: [], dnsServers: [], appWhitelist: [] },
    mitm: {
      enabled: false,
      hostnames: [],
      urlRewrites: [],
      headerRewrites: [],
      mapLocals: [],
      maxBodyBytes: 1024 * 1024,
    },
    tun: {
      enabled: true,
      autoRoute: true,
      strictRoute: false,
      stack: 'mixed',
      mtu: 8500,
    },
  }
}

function reconcileProfileGroups(data: PersistedMobileProxy): PersistedMobileProxy {
  const allTags = data.nodes.map((n) => `node-${n.id}`)
  const profiles = (data.profiles.length > 0 ? data.profiles : [createDefaultProfile()]).map((prof) => {
    const existingMain = prof.policyGroups.find(
      (g) => g.id === MAIN_GROUP_ID || g.tag.replace(/^[^\p{L}]+/u, '') === '节点选择',
    )
    const selected =
      existingMain?.selected && allTags.includes(existingMain.selected)
        ? existingMain.selected
        : allTags[0] || ''
    const mainGroup = {
      ...(existingMain ?? { id: MAIN_GROUP_ID, tag: MAIN_GROUP_TAG, type: 'selector' as const }),
      id: MAIN_GROUP_ID,
      tag: existingMain?.tag || MAIN_GROUP_TAG,
      members: allTags,
      selected,
    }
    const others = prof.policyGroups.filter((g) => g.id !== existingMain?.id)
    return {
      ...prof,
      policyGroups: [mainGroup, ...others],
    }
  })
  const activeProfileId = profiles.some((p) => p.id === data.activeProfileId)
    ? data.activeProfileId
    : profiles[0].id
  return { ...data, profiles, activeProfileId }
}

async function ensureLoaded(): Promise<PersistedMobileProxy> {
  if (loaded && stateCache) return stateCache
  if (loadingPromise) return loadingPromise
  loadingPromise = (async () => {
    const saved = await platform.store.get<Partial<PersistedMobileProxy>>(STORAGE_KEY)
    const initial: PersistedMobileProxy = {
      profiles: Array.isArray(saved?.profiles) ? saved.profiles : [createDefaultProfile()],
      subscriptions: Array.isArray(saved?.subscriptions) ? saved.subscriptions : [],
      nodes: Array.isArray(saved?.nodes) ? saved.nodes : [],
      activeProfileId: saved?.activeProfileId || 'profile-mobile-default',
      routeMode: saved?.routeMode || 'rule',
      localPort: Number(saved?.localPort) || 2080,
    }
    stateCache = reconcileProfileGroups(initial)
    loaded = true
    return stateCache
  })()
  return loadingPromise
}

async function saveStore(next: PersistedMobileProxy): Promise<PersistedMobileProxy> {
  const reconciled = reconcileProfileGroups(next)
  stateCache = reconciled
  loaded = true
  await platform.store.set(STORAGE_KEY, reconciled)
  return reconciled
}

/* ---------------- sing-box 配置编译 ---------------- */

function buildMobileSingBoxConfig(data: PersistedMobileProxy): { configJson: string; socksPort: number } {
  const profile = data.profiles.find((p) => p.id === data.activeProfileId) ?? data.profiles[0]
  const mainGroup = profile?.policyGroups.find((g) => g.id === MAIN_GROUP_ID) ?? profile?.policyGroups[0]
  const nodeOutbounds = data.nodes
    .filter((n) => n.outbound && Object.keys(n.outbound).length > 0)
    .map((n) => ({
      ...n.outbound,
      tag: `node-${n.id}`,
    }))

  if (nodeOutbounds.length === 0) {
    throw new Error('请先导入订阅链接或节点，再启动手机代理')
  }

  const nodeTags = nodeOutbounds.map((o) => String(o.tag))
  const defaultTag =
    mainGroup?.selected && nodeTags.includes(mainGroup.selected) ? mainGroup.selected : nodeTags[0]

  const finalOutbound =
    data.routeMode === 'direct' ? 'direct' : 'proxy-select'

  /*
   * sing-box 1.14 的硬约束 —— 写错任何一条内核都会直接 FATAL 退出，现象就是「点了开启又立刻关掉」：
   * - DNS 服务器的旧版 `address` 写法 1.12 起弃用、1.14 已移除，必须写成 `type` + `server`；
   * - 出站拨号缺省用的域名解析器必须显式给 `route.default_domain_resolver`，否则同样拒绝启动；
   * - `block` 出站 1.11 起就弃用了（1.14 只是告警），这里没有任何规则引用它，删掉免得内核再升级时又起不来。
   */
  const cfg = {
    log: { level: 'info', timestamp: true },
    dns: {
      servers: [
        { type: 'udp', tag: 'dns-foreign', server: '1.1.1.1', detour: 'proxy-select' },
        { type: 'udp', tag: 'dns-local', server: '223.5.5.5', detour: 'direct' },
      ],
      rules: data.routeMode === 'rule' ? [{ ip_is_private: true, server: 'dns-local' }] : [],
      final: data.routeMode === 'direct' ? 'dns-local' : 'dns-foreign',
    },
    inbounds: [
      {
        type: 'socks',
        tag: 'socks-in',
        listen: '127.0.0.1',
        listen_port: data.localPort || 2080,
      },
    ],
    outbounds: [
      {
        type: 'selector',
        tag: 'proxy-select',
        outbounds: nodeTags,
        default: defaultTag,
      },
      ...nodeOutbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      rules: [
        { protocol: 'dns', action: 'hijack-dns' },
        ...(data.routeMode === 'rule' ? [{ ip_is_private: true, outbound: 'direct' }] : []),
      ],
      final: finalOutbound,
      auto_detect_interface: false,
      default_domain_resolver: 'dns-local',
    },
    experimental: {
      clash_api: {
        external_controller: `127.0.0.1:${CLASH_API_PORT}`,
      },
    },
  }

  return { configJson: JSON.stringify(cfg, null, 2), socksPort: data.localPort || 2080 }
}

/* ---------------- 状态构建与后台轮询 ---------------- */

function buildRuntimeState(data: PersistedMobileProxy, status: MobileProxyStatusRes): ProxyRuntimeState {
  const profile = data.profiles.find((p) => p.id === data.activeProfileId) ?? data.profiles[0]
  const mainGroup = profile?.policyGroups.find((g) => g.id === MAIN_GROUP_ID) ?? profile?.policyGroups[0]
  const selectedTag = mainGroup?.selected || ''
  const activeNodeId = selectedTag.startsWith('node-') ? selectedTag.slice(5) : undefined

  return {
    running: Boolean(status.running),
    coreReady: Boolean(status.coreReady),
    coreVersion: status.coreReady ? 'sing-box 1.14.2' : '',
    busy: busyState,
    busyText: busyTextState,
    routeMode: data.routeMode,
    systemProxy: Boolean(status.running),
    tunActive: Boolean(status.running),
    mitmActive: false,
    localPort: data.localPort,
    autoStart: false,
    activeNodeId,
    error: status.error || undefined,
  }
}

async function pollNativeRuntime(): Promise<void> {
  if (subscribers.size === 0) return
  try {
    const data = await ensureLoaded()
    const status = await MobileProxy.getStatus()
    lastRuntimeStatus = status
    emit({ type: 'state', state: buildRuntimeState(data, status) })

    const now = Date.now()
    if (status.running) {
      const tx = Number(status.txBytes ?? 0)
      const rx = Number(status.rxBytes ?? 0)
      if (lastSampleAt > 0 && now > lastSampleAt) {
        const sec = (now - lastSampleAt) / 1000
        const up = tx >= lastTxBytes ? Math.round((tx - lastTxBytes) / sec) : 0
        const down = rx >= lastRxBytes ? Math.round((rx - lastRxBytes) / sec) : 0
        emit({ type: 'traffic', sample: { t: now, up, down, run: runSeq } })
      }
      lastTxBytes = tx
      lastRxBytes = rx
      lastSampleAt = now

      const { logs } = await MobileProxy.getLogs()
      if (Array.isArray(logs) && logs.length > seenLogCount) {
        for (let i = seenLogCount; i < logs.length; i++) {
          const entry: CoreLogEntry = { level: 'info', message: logs[i], t: now }
          emit({ type: 'log', entry })
        }
        seenLogCount = logs.length
      }
    } else {
      lastSampleAt = 0
    }
  } catch {
    /* 浏览器调试或未接原生时静默跳过 */
  }
}

function ensurePolling(): void {
  if (pollTimer !== null) return
  pollTimer = window.setInterval(() => {
    if (subscribers.size === 0) {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer)
        pollTimer = null
      }
      return
    }
    void pollNativeRuntime()
  }, 1500)
}

export function onMobileProxyEvent(cb: (event: ProxyPushEvent) => void): () => void {
  subscribers.add(cb)
  ensurePolling()
  void pollNativeRuntime()
  return () => {
    subscribers.delete(cb)
  }
}

async function fetchSubscriptionText(url: string): Promise<{ text: string; traffic?: SubscriptionTraffic }> {
  const res = await CapacitorHttp.get({
    url,
    headers: { 'User-Agent': 'clash-verge/v1.7.7' },
    connectTimeout: 20000,
    readTimeout: 20000,
    responseType: 'text',
  })
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`订阅拉取失败：HTTP ${res.status}`)
  }
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
  const headers = res.headers ?? {}
  const userinfoKey = Object.keys(headers).find((k) => k.toLowerCase() === 'subscription-userinfo')
  return {
    text,
    traffic: parseUserinfoHeader(userinfoKey ? headers[userinfoKey] : undefined),
  }
}

let cachedMobileApi: ProxyWorkbenchApi | null = null

export function createMobileProxyWorkbench(): ProxyWorkbenchApi {
  if (cachedMobileApi) return cachedMobileApi

  const api: ProxyWorkbenchApi = {
    async getState() {
      const data = await ensureLoaded()
      try {
        lastRuntimeStatus = await MobileProxy.getStatus()
      } catch {
        lastRuntimeStatus = { running: false, coreReady: false, startedAt: 0 }
      }
      return buildRuntimeState(data, lastRuntimeStatus)
    },

    async getConfig(): Promise<ProxyConfigSummary> {
      const data = await ensureLoaded()
      return {
        profiles: data.profiles,
        subscriptions: data.subscriptions,
        nodes: data.nodes,
        activeProfileId: data.activeProfileId,
      }
    },

    async start() {
      const data = await ensureLoaded()
      busyState = true
      busyTextState = '正在拉起 Android VPN…'
      emit({ type: 'state', state: buildRuntimeState(data, lastRuntimeStatus) })
      try {
        const { configJson, socksPort } = buildMobileSingBoxConfig(data)
        runSeq++
        lastSampleAt = 0
        seenLogCount = 0
        lastRuntimeStatus = await MobileProxy.start({ configJson, socksPort })
        // 原生侧等服务真正跑起来才返回；还带着错误就是启动失败，抛出去让界面弹原因，
        // 否则用户只会看到一句「代理已启动」而状态灯是红的
        if (!lastRuntimeStatus.running && lastRuntimeStatus.error) throw new Error(lastRuntimeStatus.error)
        return buildRuntimeState(data, lastRuntimeStatus)
      } finally {
        busyState = false
        busyTextState = undefined
        emit({ type: 'state', state: buildRuntimeState(data, lastRuntimeStatus) })
      }
    },

    async stop() {
      const data = await ensureLoaded()
      busyState = true
      busyTextState = '正在断开 VPN…'
      try {
        lastRuntimeStatus = await MobileProxy.stop()
        const st = buildRuntimeState(data, lastRuntimeStatus)
        emit({ type: 'state', state: st })
        return st
      } finally {
        busyState = false
        busyTextState = undefined
      }
    },

    async restart() {
      await api.stop()
      return api.start()
    },

    async setRouteMode(mode: ProxyRouteMode) {
      const data = await ensureLoaded()
      const next = await saveStore({ ...data, routeMode: mode })
      if (lastRuntimeStatus.running) {
        return api.restart()
      }
      const st = buildRuntimeState(next, lastRuntimeStatus)
      emit({ type: 'state', state: st })
      return st
    },

    async addNodes(links: string) {
      const data = await ensureLoaded()
      const parsed = parseSubscriptionContent(links, 'local')
      if (parsed.length === 0) throw new Error('未能识别出任何有效代理节点')
      const map = new Map(data.nodes.map((n) => [n.id, n]))
      for (const node of parsed) map.set(node.id, node)
      const next = await saveStore({ ...data, nodes: Array.from(map.values()) })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async removeNode(id: string) {
      const data = await ensureLoaded()
      const next = await saveStore({
        ...data,
        nodes: data.nodes.filter((n) => n.id !== id),
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async addSubscription(input: SubscriptionInput) {
      const data = await ensureLoaded()
      const subId = `sub-${Date.now().toString(36)}`
      const { text, traffic } = await fetchSubscriptionText(input.url.trim())
      const parsed = parseSubscriptionContent(text, subId)
      if (parsed.length === 0) throw new Error('订阅地址返回内容中未解析到节点')
      const sub: SubscriptionSource = {
        id: subId,
        name: input.name?.trim() || new URL(input.url.trim()).hostname,
        url: input.url.trim(),
        format: input.format || 'auto',
        autoUpdateHours: input.autoUpdateHours ?? 12,
        lastSyncedAt: Date.now(),
        nodeCount: parsed.length,
        traffic,
      }
      const next = await saveStore({
        ...data,
        subscriptions: [...data.subscriptions, sub],
        nodes: [...data.nodes.filter((n) => n.sourceId !== subId), ...parsed],
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async updateSubscription(id: string, patch: SubscriptionPatch) {
      const data = await ensureLoaded()
      const next = await saveStore({
        ...data,
        subscriptions: data.subscriptions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async syncSubscription(id: string) {
      const data = await ensureLoaded()
      const target = data.subscriptions.find((s) => s.id === id)
      if (!target) throw new Error('订阅不存在')
      const { text, traffic } = await fetchSubscriptionText(target.url)
      const parsed = parseSubscriptionContent(text, id)
      if (parsed.length === 0) throw new Error('订阅更新未解析到任何节点')
      const next = await saveStore({
        ...data,
        subscriptions: data.subscriptions.map((s) =>
          s.id === id
            ? { ...s, lastSyncedAt: Date.now(), nodeCount: parsed.length, traffic, lastError: undefined }
            : s,
        ),
        nodes: [...data.nodes.filter((n) => n.sourceId !== id), ...parsed],
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async removeSubscription(id: string) {
      const data = await ensureLoaded()
      const next = await saveStore({
        ...data,
        subscriptions: data.subscriptions.filter((s) => s.id !== id),
        nodes: data.nodes.filter((n) => n.sourceId !== id),
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async setActiveProfile(id: string) {
      const data = await ensureLoaded()
      const next = await saveStore({ ...data, activeProfileId: id })
      if (lastRuntimeStatus.running) void api.restart()
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async createProfile(name: string) {
      const data = await ensureLoaded()
      const prof = createDefaultProfile()
      prof.id = `profile-${Date.now().toString(36)}`
      prof.name = name.trim() || '新建配置'
      const next = await saveStore({ ...data, profiles: [...data.profiles, prof], activeProfileId: prof.id })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async updateProfile(id: string, patch: Partial<ProxyProfile>) {
      const data = await ensureLoaded()
      const next = await saveStore({
        ...data,
        profiles: data.profiles.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)),
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async deleteProfile(id: string) {
      const data = await ensureLoaded()
      if (data.profiles.length <= 1) throw new Error('至少保留一个配置档')
      const remaining = data.profiles.filter((p) => p.id !== id)
      const next = await saveStore({
        ...data,
        profiles: remaining,
        activeProfileId: data.activeProfileId === id ? remaining[0].id : data.activeProfileId,
      })
      return {
        profiles: next.profiles,
        subscriptions: next.subscriptions,
        nodes: next.nodes,
        activeProfileId: next.activeProfileId,
      }
    },

    async selectNode(groupTag: string, nodeTag: string) {
      const data = await ensureLoaded()
      const nextProfiles = data.profiles.map((p) => {
        if (p.id !== data.activeProfileId) return p
        return {
          ...p,
          policyGroups: p.policyGroups.map((g) =>
            g.tag === groupTag || g.id === MAIN_GROUP_ID ? { ...g, selected: nodeTag } : g,
          ),
        }
      })
      const next = await saveStore({ ...data, profiles: nextProfiles })

      if (lastRuntimeStatus.running) {
        try {
          await CapacitorHttp.request({
            url: `http://127.0.0.1:${CLASH_API_PORT}/proxies/${encodeURIComponent('proxy-select')}`,
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            data: { name: nodeTag },
            connectTimeout: 3000,
            readTimeout: 3000,
          })
        } catch {
          await api.restart()
        }
      }
      const st = buildRuntimeState(next, lastRuntimeStatus)
      emit({ type: 'state', state: st })
      return st
    },

    async testLatency(target: LatencyTarget): Promise<LatencyResult> {
      const data = await ensureLoaded()
      const tag = typeof target === 'string' ? target : target.nodeTag || target.groupTag || ''
      const nodeId = tag.startsWith('node-') ? tag.slice(5) : tag
      const node = data.nodes.find((n) => n.id === nodeId)

      if (lastRuntimeStatus.running && tag) {
        try {
          const res = await CapacitorHttp.get({
            url: `http://127.0.0.1:${CLASH_API_PORT}/proxies/${encodeURIComponent(tag)}/delay?timeout=3500&url=http://www.gstatic.com/generate_204`,
            connectTimeout: 4500,
            readTimeout: 4500,
          })
          const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
          if (res.status === 200 && typeof payload?.delay === 'number') {
            return { ok: true, ms: payload.delay, kind: 'real' }
          }
        } catch {
          /* 运行期测速失败时回退原生 TCP 握手测速 */
        }
      }

      if (!node) return { ok: false, ms: -1, error: '节点不存在', kind: 'tcp' }
      const tcpRes = await MobileProxy.testTcpLatency({ host: node.server, port: node.port, timeoutMs: 3500 })
      return { ...tcpRes, kind: 'tcp' }
    },

    async testLatencyAll(targets?: string[], runId?: string): Promise<Record<string, LatencyResult>> {
      const data = await ensureLoaded()
      const allowedSet = Array.isArray(targets) && targets.length > 0
        ? new Set(targets.map((item) => (item.startsWith('node-') ? item : `node-${item}`)))
        : null
      const nodes = allowedSet ? data.nodes.filter((n) => allowedSet.has(`node-${n.id}`)) : data.nodes
      const results: Record<string, LatencyResult> = {}
      const queue = [...nodes]
      const worker = async () => {
        for (let node = queue.shift(); node; node = queue.shift()) {
          const tag = `node-${node.id}`
          const res = await api.testLatency(tag)
          results[tag] = res
          if (runId) emit({ type: 'latency', runId, tag, result: res })
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker))
      return results
    },
    async cancelLatencyTest() {
      return false
    },

    async closeAllConnections() {
      if (!lastRuntimeStatus.running) return false
      try {
        await CapacitorHttp.request({
          url: `http://127.0.0.1:${CLASH_API_PORT}/connections`,
          method: 'DELETE',
          connectTimeout: 3000,
          readTimeout: 3000,
        })
        return true
      } catch {
        return false
      }
    },

    async testRule(input: RuleTestInput): Promise<RuleMatchResult> {
      const data = await ensureLoaded()
      return {
        rule: data.routeMode === 'direct' ? 'DIRECT' : 'FINAL',
        target: data.routeMode === 'direct' ? 'DIRECT' : MAIN_GROUP_TAG,
        resolved: data.routeMode === 'direct' ? 'DIRECT' : MAIN_GROUP_TAG,
        chain: [input.value, data.routeMode === 'direct' ? 'DIRECT' : MAIN_GROUP_TAG],
      }
    },

    async setLocalPort(port: number) {
      const data = await ensureLoaded()
      const next = await saveStore({ ...data, localPort: Math.max(1024, Math.min(65535, port)) })
      if (lastRuntimeStatus.running) return api.restart()
      return buildRuntimeState(next, lastRuntimeStatus)
    },

    async setTunEnabled() {
      return api.getState()
    },

    async pickTunApp() {
      return []
    },

    async setAutoStart() {
      // Android 系统不允许普通应用给自己挂开机自启，这里只回显当前状态
      return api.getState()
    },

    async setMitmEnabled(): Promise<MitmStatus> {
      return { enabled: false, caTrusted: false }
    },
    async getMitmStatus(): Promise<MitmStatus> {
      return { enabled: false, caTrusted: false }
    },
    async generateMitmCa(): Promise<MitmStatus> {
      return { enabled: false, caTrusted: false }
    },
    async trustMitmCa(): Promise<MitmStatus> {
      return { enabled: false, caTrusted: false }
    },
    async removeMitmCa(): Promise<MitmStatus> {
      return { enabled: false, caTrusted: false }
    },
    async exportMitmCa(): Promise<string | null> {
      return null
    },
    async getMitmSessions(): Promise<MitmSessionSummary[]> {
      return []
    },
    async getMitmSession(): Promise<MitmSessionDetail | null> {
      return null
    },
    async clearMitmSessions(): Promise<void> {
      /* 移动端暂不支持 MITM 抓包 */
    },
  }

  cachedMobileApi = api
  return api
}
