/*
 * 订阅 / 分享链接解析：任何输入 → ProxyNode[]。
 *
 * 这里全部是纯函数（不 import electron），因为：
 * 1. 主进程拉订阅、用户手动粘贴链接、旧数据迁移补全 outbound 都走同一套逻辑；
 * 2. 渲染层做「导入预览」时可以直接复用；
 * 3. 方便单测。
 *
 * 产物统一是「标准 sing-box outbound 对象」，tag 故意不在这里分配 ——
 * 出站 tag 由 store.nodeTag(node) 在编译期统一生成，解析层不碰 tag，
 * 避免同一个节点在两次导入之间拿到不同 tag。
 */
import { createHash } from 'crypto'
import { parse as parseYaml } from 'yaml'
import type { ProxyNode, ProxyProtocol, SubscriptionTraffic } from './types'

/* ---------------- 通用小工具 ---------------- */

/** 部分分享链接（尤其 vless）不校验 query 里的 %，直接 new URL 会抛错 */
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

function truthy(value: string | null | undefined): boolean {
  if (value == null) return false
  const v = value.trim().toLowerCase()
  return v === '1' || v === 'true' || v === ''
}

function firstOf(url: URL, keys: string[]): string {
  for (const key of keys) {
    const value = q(url, key)
    if (value) return value
  }
  return ''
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

function splitHostPort(value: string): { host: string; port: number } {
  // 只去掉整体包裹的 IPv6 方括号：正则必须两端成对，否则会把端口尾数字吃掉
  const text = value.trim().replace(/^\[(.*)\]$/, '$1')
  const match = text.match(/^\[?(.+?)\]?:(\d+)$/) ?? text.match(/^\[?(.+?)\]?$/)
  const host = match?.[1] ?? ''
  // 很多机场省略 ws 等传输层的 port，按协议默认 443
  return { host, port: Number(match?.[2] ?? 0) || 443 }
}

/**
 * 一个稳定的「节点身份」：优先用原始 uri，没有 uri（YAML / Surge）时用
 * 协议 + 服务器 + 端口 + 名字。sha1 截 16 位既够区分（几万节点也不会撞），
 * 又不会把一份订阅的节点 id 拉得太长写进配置。
 */
function nodeId(key: string): string {
  return createHash('sha1').update(key).digest('hex').slice(0, 16)
}

/** base64 在分享链接里可能是标准 / URL-safe / 无 padding 三种写法 */
function decodeBase64(text: string): string {
  const normalized = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  return Buffer.from(normalized, 'base64').toString('utf8')
}

function tryDecodeBase64(text: string): string | null {
  try {
    const trimmed = text.trim()
    if (!trimmed || !/^[A-Za-z0-9+/_=-]+$/.test(trimmed)) return null
    const decoded = decodeBase64(trimmed).replace(/^﻿/, '')
    // 解码后必须像人类可读内容，否则说明这根本不是 base64 编码的订阅
    return /[\x09\x0A\x0D\x20-\x7E -￿]/.test(decoded) && decoded.length > 8 ? decoded : null
  } catch {
    return null
  }
}

/* ---------------- 地区识别 ---------------- */

/*
 * 只做「名字 → 地区码」的粗识别，不追求全量。顺序有讲究：
 * UK 要排在 US 前（"UK" 不会被 US 误吞），JP 要排在 "美国" 之类精确词之后；
 * 各国简称用词边界匹配，避免 "US" 命中 "CURSOR"、"AU" 命中 "BAUD"。
 */
const REGION_PATTERNS: Array<[string, RegExp]> = [
  ['HK', /🇭🇰|香港|港岛|港島|深港|沪港|京港|广港|\bHK\b|\bHKG\b|Hong\s*Kong/i],
  ['TW', /🇹🇼|台湾|台灣|新北|彰化|\bTPE\b|\bTW\b|\bTWN\b|Taiwan/i],
  ['JP', /🇯🇵|日本|东京|東京|大阪|埼玉|沪日|深日|\bJP\b|\bJPN\b|Japan|Tokyo|Osaka/i],
  ['KR', /🇰🇷|韩国|韓國|首尔|首爾|\bKR\b|\bKOR\b|Korea|Seoul/i],
  ['SG', /🇸🇬|新加坡|狮城|獅城|\bSG\b|\bSGP\b|Singapore/i],
  ['US', /🇺🇸|美国|美國|洛杉矶|洛杉磯|硅谷|西雅图|芝加哥|达拉斯|纽约|紐約|\bUS\b|\bUSA\b|United\s*States|Los\s*Angeles|Seattle|Chicago|Dallas|New\s*York/i],
  // GB 只认 GBR：\bGB\b 会误中 "100GB 流量" 这类残留文案
  ['UK', /🇬🇧|英国|英國|伦敦|倫敦|\bUK\b|\bGBR\b|United\s*Kingdom|London/i],
  ['DE', /🇩🇪|德国|德國|法兰克福|\bDE\b|\bGER\b|Germany|Frankfurt/i],
  ['FR', /🇫🇷|法国|法國|巴黎|\bFR\b|\bFRA\b|France|Paris/i],
  ['CA', /🇨🇦|加拿大|枫叶|楓葉|\bCA\b|\bCAN\b|Canada|Toronto|Montreal/i],
  // 两字母简称必须带边界：不然 "BAUD" 里的 AU、"CURSOR" 里的 US 都会误中
  ['AU', /🇦🇺|澳大利亚|澳洲|悉尼|\bAU\b|\bAUS\b|Australia|Sydney/i],
  ['RU', /🇷🇺|俄罗斯|俄羅斯|\bRU\b|\bRUS\b|Russia|Moscow/i],
  ['IN', /🇮🇳|印度|\bIN\b|\bIND\b|India|Mumbai|Delhi/i],
  ['TR', /🇹🇷|土耳其|\bTR\b|\bTUR\b|Turkey|Istanbul/i],
  ['NL', /🇳🇱|荷兰|荷蘭|\bNL\b|\bNLD\b|Netherlands/i],
  ['AE', /🇦🇪|阿联酋|阿聯酋|迪拜|\bAE\b|\bARE\b|Emirates|Dubai/i],
  ['MY', /🇲🇾|马来西亚|馬來西亞|\bMY\b|\bMYS\b|Malaysia/i],
  ['TH', /🇹🇭|泰国|泰國|\bTH\b|\bTHA\b|Thailand/i],
  ['VN', /🇻🇳|越南|\bVN\b|\bVNM\b|Vietnam/i],
  ['PH', /🇵🇭|菲律宾|菲律賓|\bPH\b|\bPHL\b|Philippines/i],
  ['ID', /🇮🇩|印尼|印度尼西亚|印度尼西亞|\bID\b|\bIDN\b|Indonesia/i],
  ['AR', /🇦🇷|阿根廷|\bAR\b|\bARG\b|Argentina/i],
  ['BR', /🇧🇷|巴西|\bBR\b|\bBRA\b|Brazil/i],
  ['CH', /🇨🇭|瑞士|\bCH\b|\bCHE\b|Switzerland|Zurich/i],
  ['SE', /🇸🇪|瑞典|\bSE\b|\bSWE\b|Sweden/i],
  ['FI', /🇫🇮|芬兰|芬蘭|\bFI\b|\bFIN\b|Finland/i],
  ['PL', /🇵🇱|波兰|波蘭|\bPL\b|\bPOL\b|Poland/i],
  ['IE', /🇮🇪|爱尔兰|愛爾蘭|\bIE\b|\bIRL\b|Ireland/i],
  ['IT', /🇮🇹|意大利|义大利|義大利|\bIT\b|\bITA\b|Italy|Milan/i],
  ['ES', /🇪🇸|西班牙|\bES\b|\bESP\b|Spain|Madrid/i],
]

export function detectRegion(name: string): string {
  const text = name || ''
  if (!text) return ''
  for (const [code, pattern] of REGION_PATTERNS) {
    if (pattern.test(text)) return code
  }
  return ''
}

/**
 * 伪信息节点：机场常在订阅里塞「剩余流量 / 到期时间 / 官网」这类假节点，不能进节点列表。
 *
 * 「获取」是实测漏掉的一类：用户的订阅里有一条名为「获取: 2026-12-07 19:15:53」的
 * 说明行，它被当成 https 节点写进了节点表，还出现在策略组成员里可以被选中。
 */
const PSEUDO_INFO = /剩余|剩餘|流量|到期|过期|過期|有效期|套餐|官网|官網|重置|设备数|設備|距离下次|距离|客服|网址|網址|通知|公告|群组|頻道|channel|telegram|expire|traffic|remaining|reset|website|官网|订阅|获取/i

export function isPseudoNode(name: string): boolean {
  return PSEUDO_INFO.test(name || '')
}

/* ---------------- sing-box 公共片段 ---------------- */

type Json = Record<string, unknown>

function uniqueTags(items: Json[]): Json[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const tag = String(item.tag)
    if (seen.has(tag)) return false
    seen.add(tag)
    return true
  })
}

/**
 * 生成 uTLS 设置：只写 sing-box 认的两个字段（enabled + fingerprint）。
 *
 * 这里原来还写过第三个字段 `reorder`（本意是让 ALPN 顺序回到服务端喜欢的样子），
 * 但 sing-box 的 UTLSOptions 里根本没有它 —— 1.14.2 的 check 直接报
 * `outbounds[N].tls.utls.reorder: json: unknown field "reorder"`，
 * 而 decode 失败是整份配置级别的：只要订阅里有一个带 fp / client-fingerprint /
 * reality 的节点，代理就完全起不来（表现为「sing-box 配置校验失败」+ 一串
 * 看不懂的 decode 报错）。ALPN 顺序本来就由 tls.alpn 表达，这里不再插手。
 */
function addUtls(tls: Json, fingerprint: string): void {
  const fp = fingerprint || 'chrome'
  if (fp === 'none') return
  tls.utls = { enabled: true, fingerprint: fp }
}

function buildTls(option: {
  enabled: boolean
  serverName: string
  insecure?: boolean
  alpn?: string[]
  fingerprint?: string
  reality?: { publicKey: string; shortId?: string }
  ech?: boolean
}): Json {
  const tls: Json = { enabled: option.enabled }
  if (option.serverName) tls.server_name = option.serverName
  if (option.insecure) tls.insecure = true
  const alpn = (option.alpn ?? []).map((item) => item.trim()).filter(Boolean)
  if (alpn.length) tls.alpn = alpn
  if (option.fingerprint || option.reality) addUtls(tls, option.fingerprint || 'chrome')
  if (option.reality?.publicKey) {
    tls.reality = {
      enabled: true,
      public_key: option.reality.publicKey,
      ...(option.reality.shortId ? { short_id: option.reality.shortId } : {}),
    }
  }
  if (option.ech) tls.ech = { enabled: true }
  return tls
}

interface TransportParse {
  transport: Json | null
  tls: { enabled?: boolean; serverName?: string; alpn?: string[]; insecure?: boolean } | null
}

/**
 * 解析 vless / trojan / vmess 共用的传输层参数（ws / grpc / http / h2 / httpupgrade / quic）。
 * 分享链接的写法五花八门（ws/websocket、grpc/serviceName、path= 还是 path=xxx），
 * 这里统一映射到 sing-box 的 transport 对象。
 */
function parseTransport(url: URL, tlsHint: { enabled: boolean; serverName: string }): TransportParse {
  const rawType = (firstOf(url, ['type', 'network']) || 'tcp').toLowerCase()
  const type = rawType === 'websocket' ? 'ws' : rawType === 'httpupgrade' ? 'httpupgrade' : rawType
  const host = firstOf(url, ['host', 'ws-host']) || q(url, 'sni') || tlsHint.serverName
  const path = (q(url, 'path') || '/').replace(/\s+/g, ' ').trim()
  const earlyData = Number(firstOf(url, ['ed', 'eh'])) || 0

  if (type === 'ws') {
    const headers: Json = {}
    if (host) headers.Host = host
    return {
      transport: { type: 'ws', path, ...(Object.keys(headers).length ? { headers } : {}), ...(earlyData ? { max_early_data: earlyData, early_data_header_name: q(url, 'eh') || 'Sec-WebSocket-Protocol' } : {}) },
      tls: null,
    }
  }
  if (type === 'grpc') {
    return { transport: { type: 'grpc', service_name: firstOf(url, ['serviceName', 'service_name', 'grpc-service-name']) }, tls: null }
  }
  if (type === 'http' || type === 'h2') {
    const hosts = host ? host.split(',').map((item) => item.trim()).filter(Boolean) : []
    return {
      transport: { type: 'http', ...(hosts.length ? { host: hosts } : {}), path },
      tls: type === 'h2' ? { enabled: true, serverName: hosts[0] || tlsHint.serverName, alpn: ['h2'] } : null,
    }
  }
  if (type === 'httpupgrade') {
    return { transport: { type: 'httpupgrade', ...(host ? { host } : {}), path }, tls: null }
  }
  if (type === 'quic') {
    // 原生 QUIC 只能跑在 VLESS 上，且强制 TLS
    return { transport: { type: 'quic' }, tls: { enabled: true, serverName: tlsHint.serverName, alpn: ['h3'] } }
  }
  return { transport: null, tls: null }
}

function tlsFromQuery(url: URL, server: string): Json | null {
  const security = firstOf(url, ['security', 'encryption', 'tls']).toLowerCase()
  const sni = q(url, 'sni') || q(url, 'peer') || firstOf(url, ['host']) || server
  const fingerprint = firstOf(url, ['fp', 'fingerprint'])
  const alpn = q(url, 'alpn').split(',').filter(Boolean)
  const insecure = truthy(url.searchParams.get('allowInsecure')) || truthy(url.searchParams.get('insecure')) || truthy(url.searchParams.get('skip-cert-verify'))
  const pbk = firstOf(url, ['pbk', 'publicKey', 'public-key'])
  const ech =
    /^(1|true)$/i.test(q(url, 'ech')) ||
    /^(1|true)$/i.test(q(url, 'enable_ech')) ||
    q(url, 'ech_cfg') !== '' ||
    q(url, 'echconfig') !== ''
  if (security === 'none' || security === 'false') return null
  const isReality = security === 'reality' || Boolean(pbk)
  const enabled = isReality || security === 'tls' || security === 'xtls' || Boolean(sni && sni !== server)
  if (!enabled) return null
  return buildTls({
    enabled: true,
    serverName: sni,
    insecure,
    alpn,
    fingerprint,
    reality: isReality && pbk ? { publicKey: pbk, shortId: q(url, 'sid') } : undefined,
    ech,
  })
}

/* ---------------- 分享链接 → outbound ---------------- */

interface Decoded {
  node: ProxyNode
}

/**
 * 把一个分享链接变成 ProxyNode（不含 sourceId，由调用方补）。
 * tag 统一用 'proxy' 占位：会被编译期覆盖，保证 XML / YAML 来源也能共享这段
 * 转换逻辑（YAML 出站里没有 tag 也能直接用）。
 */
export function parseShareUri(uri: string): ProxyNode | null {
  const text = uri.trim()
  if (!text) return null
  const scheme = text.split('://')[0]?.toLowerCase() ?? ''
  let result: Decoded | null = null
  try {
    switch (scheme) {
      case 'vmess':
        result = parseVmess(text)
        break
      case 'vless':
        result = parseVless(text)
        break
      case 'trojan':
        result = parseTrojan(text)
        break
      case 'ss':
        result = parseShadowsocks(text)
        break
      case 'hysteria2':
      case 'hy2':
      case 'hysteria':
        result = parseHysteria2(text)
        break
      case 'tuic':
        result = parseTuic(text)
        break
      case 'socks':
      case 'socks5':
      case 'socks5h':
        result = parseSocksOrHttp(text, 'socks5')
        break
      case 'http':
      case 'https':
        result = parseSocksOrHttp(text, scheme === 'https' ? 'https' : 'http')
        break
      case 'wireguard':
        result = parseWireguard(text)
        break
      default:
        return null
    }
  } catch {
    return null
  }
  if (!result) return null
  const { node } = result
  if (!node.server || !node.port) return null
  if (isPseudoNode(node.name)) return null
  node.regionCode = detectRegion(node.name)
  return node
}

function baseNode(protocol: ProxyProtocol, name: string, server: string, port: number, outbound: Json, rawUri: string, stableKey?: string): Decoded {
  return {
    node: {
      id: nodeId(stableKey || rawUri),
      name: name || `${protocol.toUpperCase()} · ${server}`,
      protocol,
      server,
      port,
      sourceId: '',
      regionCode: '',
      outbound,
      rawUri,
    },
  }
}

function parseVmess(uri: string): Decoded | null {
  // vmess:// 后面是整段 base64 JSON；有些机场直接给明文 JSON
  const body = uri.slice('vmess://'.length).trim()
  let json: Json
  if (body.startsWith('{')) {
    json = JSON.parse(body) as Json
  } else {
    json = JSON.parse(decodeBase64(body)) as Json
  }
  const server = String(json.add ?? json.host ?? '').trim()
  const port = Number(json.port) || 0
  const uuid = String(json.id ?? '').trim()
  if (!server || !port || !uuid) return null
  const name = String(json.ps ?? json.remark ?? '').trim()
  const net = String(json.net ?? 'tcp').toLowerCase()
  const tlsEnabled = /^(tls|reality)$/.test(String(json.tls ?? ''))
  const sni = String(json.sni ?? json.serverName ?? '').trim()
  const host = String(json.host ?? '').trim()
  const path = String(json.path ?? '/').trim() || '/'
  const alpn = String(json.alpn ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  const fingerprint = String(json.fp ?? '').trim()

  const transport: Json | null =
    net === 'ws' || net === 'websocket'
      ? { type: 'ws', path, ...(host ? { headers: { Host: host } } : {}) }
      : net === 'grpc'
        ? { type: 'grpc', service_name: String(json.path ?? '').trim() }
        : net === 'httpupgrade'
          ? { type: 'httpupgrade', path, ...(host ? { host } : {}) }
          : net === 'h2' || net === 'http'
            ? { type: 'http', ...(host ? { host: host.split(',').map((item) => item.trim()) } : {}), path }
            : null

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
      serverName: sni || host || server,
      insecure: truthy(json.allowInsecure as string) || truthy(json.skip_cert_verify as string),
      alpn,
      fingerprint,
    })
  }
  if (transport) outbound.transport = transport
  return baseNode('vmess', name, server, port, outbound, uri)
}

function parseVless(uri: string): Decoded | null {
  const url = safeUrl(uri)
  const server = url.hostname
  const port = Number(url.port) || 443
  const uuid = decodeURIComponent(url.username)
  if (!uuid) return null
  const name = decodeName(uri) || url.searchParams.get('remark')?.trim() || ''
  const transportInfo = parseTransport(url, { enabled: true, serverName: q(url, 'sni') || server })
  const tls = tlsFromQuery(url, server) ?? (transportInfo.tls ? buildTls({ enabled: true, serverName: transportInfo.tls.serverName || server, alpn: transportInfo.tls.alpn }) : null)
  const flow = firstOf(url, ['flow']) || undefined
  const packetEncoding = (firstOf(url, ['packetEncoding', 'packet_encoding']) || 'none').toLowerCase()
  const outbound: Json = {
    type: 'vless',
    tag: 'proxy',
    server,
    server_port: port,
    uuid,
    ...(flow ? { flow } : {}),
    ...(packetEncoding && packetEncoding !== 'none' ? { packet_encoding: packetEncoding === 'xudp' ? 'xudp' : 'packetaddr' } : {}),
  }
  if (tls) outbound.tls = tls
  if (transportInfo.transport) outbound.transport = transportInfo.transport
  return baseNode('vless', name, server, port, outbound, uri)
}

function parseTrojan(uri: string): Decoded | null {
  const url = safeUrl(uri)
  const server = url.hostname
  const port = Number(url.port) || 443
  const password = decodeURIComponent(url.username)
  if (!password) return null
  const name = decodeName(uri)
  const transportInfo = parseTransport(url, { enabled: true, serverName: q(url, 'sni') || server })
  const security = firstOf(url, ['security']).toLowerCase()
  const sni = q(url, 'sni') || q(url, 'peer') || server
  const alpn = q(url, 'alpn').split(',').filter(Boolean)
  const fingerprint = firstOf(url, ['fp', 'fingerprint'])
  const pbk = firstOf(url, ['pbk', 'publicKey'])
  const tls = buildTls({
    enabled: security !== 'none',
    serverName: sni,
    insecure: truthy(url.searchParams.get('allowInsecure')) || truthy(url.searchParams.get('insecure')) || truthy(url.searchParams.get('skip-cert-verify')),
    alpn,
    fingerprint,
    reality: pbk ? { publicKey: pbk, shortId: q(url, 'sid') } : undefined,
  })
  const outbound: Json = { type: 'trojan', tag: 'proxy', server, server_port: port, password, tls }
  if (transportInfo.transport) outbound.transport = transportInfo.transport
  return baseNode('trojan', name, server, port, outbound, uri)
}

function parseShadowsocks(uri: string): Decoded | null {
  const fragment = uri.includes('#') ? uri.slice(uri.indexOf('#') + 1) : ''
  let name = ''
  try {
    name = decodeURIComponent(fragment)
  } catch {
    name = fragment
  }
  let method = ''
  let password = ''
  let server = ''
  let port = 0
  let pluginQuery = ''

  if (!uri.replace(/^ss:\/\//, '').split(/[/?#]/)[0].includes('@')) {
    // 旧版：ss://base64(method:password@host:port)
    const body = uri.slice(5).split('?')[0].split('#')[0].replace(/\/$/, '')
    const decoded = decodeBase64(body)
    const at = decoded.lastIndexOf('@')
    if (at < 1) return null
    const cred = decoded.slice(0, at)
    const colon = cred.indexOf(':')
    if (colon < 0) return null
    method = cred.slice(0, colon)
    password = cred.slice(colon + 1)
    const hp = splitHostPort(decoded.slice(at + 1))
    server = hp.host
    port = hp.port
  } else {
    const url = safeUrl(uri)
    let user = decodeURIComponent(url.username)
    password = decodeURIComponent(url.password)
    if (!password && user.includes(':')) {
      const colon = user.indexOf(':')
      method = user.slice(0, colon)
      password = user.slice(colon + 1)
    } else {
      // SIP002：ss://base64(method:password)@host:port
      if (!user.includes(':') && !password) {
        try {
          user = decodeBase64(user)
        } catch {
          /* 保持原样 */
        }
      }
      /*
       * 解码之后才出现冒号，所以密码必须在解码之后重新拆一次：
       * 以前只取了 method，password 留着 url.password 的空串，
       * 结果 sing-box check 报 `initialize outbound[N]: missing password`，
       * 而这是整份配置级别的失败 —— 一条这种链接就能让代理起不来。
       */
      const colon = user.indexOf(':')
      method = colon < 0 ? user : user.slice(0, colon)
      if (!password && colon >= 0) password = user.slice(colon + 1)
    }
    server = url.hostname
    port = Number(url.port) || 0
    // SIP002 允许 ss://base64(整个 userinfo@host:port)
    if (!server && !port) {
      const decoded = decodeBase64(url.pathname.replace(/^\//, ''))
      const at = decoded.lastIndexOf('@')
      const hp = splitHostPort(decoded.slice(at + 1))
      server = hp.host
      port = hp.port
      const cred = decoded.slice(0, at)
      method = cred.slice(0, cred.indexOf(':'))
      password = cred.slice(cred.indexOf(':') + 1)
    }
    pluginQuery = q(url, 'plugin')
  }
  // 密码为空也要丢：sing-box 会在 check 阶段报 missing password，整份配置跟着起不来
  if (!method || !password || !server || !port) return null
  const outbound: Json = { type: 'shadowsocks', tag: 'proxy', server, server_port: port, method: method.toLowerCase(), password }
  if (pluginQuery) {
    const [pluginName, ...params] = decodeURIComponent(pluginQuery).split(';')
    const plugin = pluginName.trim().toLowerCase()
    const opts: Json = {}
    for (const part of params) {
      const [key, value] = part.split('=')
      if (key) opts[key.trim()] = value ?? ''
    }
    if (plugin === 'obfs-local' || plugin === 'simple-obfs') {
      outbound.plugin = 'obfs-local'
      outbound.plugin_opts = `obfs=${String(opts.obfs ?? 'http')};obfs-host=${String(opts['obfs-host'] ?? '')}`
    } else if (plugin === 'v2ray-plugin') {
      outbound.plugin = 'v2ray-plugin'
      const mode = String(opts.mode ?? 'websocket')
      const parts = [`mode=${mode}`, ...(opts.tls !== undefined ? ['tls'] : []), ...(opts.host ? [`host=${String(opts.host)}`] : []), ...(opts.path ? [`path=${String(opts.path)}`] : [])]
      outbound.plugin_opts = parts.join(';')
    }
  }
  return baseNode('ss', name, server, port, outbound, uri)
}

function parseHysteria2(uri: string): Decoded | null {
  const url = safeUrl(uri)
  const server = url.hostname
  const port = Number(url.port) || 443
  const password = decodeURIComponent(url.username) || decodeURIComponent(url.password)
  if (!password) return null
  const name = decodeName(uri)
  const insecure = truthy(url.searchParams.get('insecure')) || truthy(url.searchParams.get('allowInsecure')) || truthy(url.searchParams.get('skip-cert-verify'))
  const outbound: Json = {
    type: 'hysteria2',
    tag: 'proxy',
    server,
    server_port: port,
    password,
    tls: buildTls({
      enabled: true,
      serverName: q(url, 'sni') || q(url, 'peer') || server,
      insecure,
      alpn: q(url, 'alpn').split(',').filter(Boolean),
    }),
  }
  const obfs = q(url, 'obfs')
  if (obfs) outbound.obfs = { type: obfs, password: q(url, 'obfs-password') || q(url, 'obfs_password') }
  const up = q(url, 'up')
  const down = q(url, 'down')
  if (up) outbound.up_mbps = Number(up.replace(/[^\d.]/g, '')) || undefined
  if (down) outbound.down_mbps = Number(down.replace(/[^\d.]/g, '')) || undefined
  if (q(url, 'mport') || q(url, 'ports')) {
    outbound.server_ports = (q(url, 'mport') || q(url, 'ports')).split(',').map((item) => item.trim()).filter(Boolean)
  }
  return baseNode('hysteria2', name, server, port, outbound, uri)
}

function parseTuic(uri: string): Decoded | null {
  const url = safeUrl(uri)
  const server = url.hostname
  const port = Number(url.port) || 443
  let uuid = decodeURIComponent(url.username)
  let password = decodeURIComponent(url.password)
  if (!uuid) return null
  // tuic://uuid:password@ 不写冒号时部分机场把 "uuid:password" 整体塞进用户名
  if (!password && uuid.includes(':')) {
    const colon = uuid.indexOf(':')
    password = uuid.slice(colon + 1)
    uuid = uuid.slice(0, colon)
  }
  const name = decodeName(uri)
  const outbound: Json = {
    type: 'tuic',
    tag: 'proxy',
    server,
    server_port: port,
    uuid,
    password,
    congestion_control: q(url, 'congestion_control') || q(url, 'congestion_controller') || 'bbr',
    udp_relay_mode: q(url, 'udp_relay_mode') || q(url, 'udp-relay-mode') || 'native',
    zero_rtt_handshake: truthy(url.searchParams.get('zero_rtt_handshake')),
    tls: buildTls({
      enabled: true,
      serverName: q(url, 'sni') || server,
      insecure: truthy(url.searchParams.get('allow_insecure')) || truthy(url.searchParams.get('insecure')) || truthy(url.searchParams.get('skip-cert-verify')),
      alpn: q(url, 'alpn').split(',').filter(Boolean).length ? q(url, 'alpn').split(',').filter(Boolean) : ['h3'],
    }),
  }
  return baseNode('tuic', name, server, port, outbound, uri)
}

function parseSocksOrHttp(uri: string, protocol: 'socks5' | 'http' | 'https'): Decoded | null {
  const url = safeUrl(uri)
  const server = url.hostname
  const port = Number(url.port) || (protocol === 'https' ? 443 : protocol === 'http' ? 80 : 1080)
  const username = decodeURIComponent(url.username)
  const password = decodeURIComponent(url.password)
  const name = decodeName(uri) || `${protocol.toUpperCase()} · ${server}`
  const outbound: Json = {
    type: protocol === 'socks5' ? 'socks' : 'http',
    tag: 'proxy',
    server,
    server_port: port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(protocol !== 'socks5' ? { tls: { enabled: protocol === 'https', server_name: q(url, 'sni') || server } } : {}),
  }
  if (protocol === 'socks5') delete (outbound as Json).tls
  const proto: ProxyProtocol = protocol
  return baseNode(proto, name, server, port, outbound, uri)
}

/**
 * wireguard:// 目前整体不收（返回 null），不是解析不了，是 sing-box 1.14 换了模型。
 *
 * 1.14 把 WireGuard 从「outbound」搬到了顶层 `endpoints`：
 *   旧（1.13 及以前，outbound 写法）  { type:'wireguard', server, server_port, local_address, private_key, peer_public_key }
 *   新（1.14，endpoint 写法）        { type:'wireguard', address, private_key, peers:[{ address, port, public_key, allowed_ips }] }
 * 旧写法在 1.14.2 上 check 直接报 `outbounds[N].server: json: unknown field "server"`，
 * 而这是整份配置级别的失败 —— 订阅里混进一个 wireguard 节点，代理就完全起不来。
 * 与其继续吐一个内核不认的形状，不如先不收：用户看到的是「没有识别到节点」，
 * 而不是一份永远起不来的配置。要真正支持得让 ProxyNode 能表达 endpoint，
 * 并在 configBuilder 里多写一个 config.endpoints 段（已实测该写法能过 check）。
 */
function parseWireguard(_uri: string): Decoded | null {
  return null
}

/* ---------------- Clash / Mihomo YAML ---------------- */

/*
 * 机场 YAML 的传输层 / TLS 写法与 sing-box 很像，但不是一户一家 —— 这里只做
 * 「字段名映射」，不尝试理解所有边缘语义。转换失败的单条节点跳过，不拖垮整份订阅。
 */
function clashProxyToSingBox(item: Record<string, unknown>): Json | null {
  const type = String(item.type ?? '').toLowerCase()
  const server = String(item.server ?? '').trim()
  const port = Number(item.port) || 0
  if (!server || !port) return null
  const name = String(item.name ?? '').trim()
  const tls = item.tls === true || item.tls === 'true'
  const sni = String(item.servername ?? item.sni ?? '')
  const insecure = item['skip-cert-verify'] === true
  const alpn = Array.isArray(item.alpn) ? (item.alpn as unknown[]).map(String) : []
  const fingerprint = String(item['client-fingerprint'] ?? '')
  const buildClashTls = (): Json =>
    buildTls({
      enabled: true,
      serverName: sni || server,
      insecure,
      alpn,
      fingerprint,
      reality: item['reality-opts'] && typeof item['reality-opts'] === 'object'
        ? {
            publicKey: String((item['reality-opts'] as Json)['public-key'] ?? ''),
            shortId: String((item['reality-opts'] as Json)['short-id'] ?? ''),
          }
        : undefined,
    })

  const transportFromClash = (): Json | null => {
    const net = String(item.network ?? '').toLowerCase()
    const ws = (item['ws-opts'] ?? item['ws-opts-header'] ?? {}) as Json
    if (net === 'ws' && ws) {
      const headers = (ws.headers ?? {}) as Record<string, unknown>
      const host = String(headers.Host ?? headers.host ?? '')
      const path = String(ws.path ?? '/')
      const ed = Number(ws['max-early-data'] ?? 0)
      return {
        type: 'ws',
        path,
        ...(host ? { headers: { Host: host } } : {}),
        ...(ed ? { max_early_data: ed, early_data_header_name: String(ws['early-data-header-name'] ?? 'Sec-WebSocket-Protocol') } : {}),
      }
    }
    const grpc = item['grpc-opts'] as Json | undefined
    if (net === 'grpc') return { type: 'grpc', service_name: String(grpc?.['grpc-service-name'] ?? '') }
    const h2 = item['h2-opts'] as Json | undefined
    if (net === 'h2') {
      const hosts = Array.isArray(h2?.host) ? (h2?.host as unknown[]).map(String) : []
      return { type: 'http', ...(hosts.length ? { host: hosts } : {}), path: String(h2?.path ?? '/') }
    }
    const upgrade = item['http-upgrade-opts'] as Json | undefined
    if (net === 'httpupgrade' || upgrade) {
      const headers = (upgrade?.headers ?? {}) as Record<string, unknown>
      return { type: 'httpupgrade', ...(headers.Host ? { host: String(headers.Host) } : {}), path: String(upgrade?.path ?? '/') }
    }
    return null
  }

  if (type === 'ss') {
    const outbound: Json = { type: 'shadowsocks', tag: 'proxy', server, server_port: port, method: String(item.cipher ?? 'aes-128-gcm'), password: String(item.password ?? '') }
    const plugin = String(item.plugin ?? '')
    if (plugin === 'obfs') {
      const opts = (item['plugin-opts'] ?? {}) as Json
      outbound.plugin = 'obfs-local'
      outbound.plugin_opts = `obfs=${String(opts.mode ?? 'http')};obfs-host=${String(opts.host ?? '')}`
    } else if (plugin === 'v2ray-plugin') {
      const opts = (item['plugin-opts'] ?? {}) as Json
      outbound.plugin = 'v2ray-plugin'
      outbound.plugin_opts = [`mode=${String(opts.mode ?? 'websocket')}`, ...(opts.tls ? ['tls'] : []), ...(opts.host ? [`host=${String(opts.host)}`] : []), ...(opts.path ? [`path=${String(opts.path)}`] : [])].join(';')
    }
    return outbound
  }
  if (type === 'vmess') {
    const outbound: Json = {
      type: 'vmess',
      tag: 'proxy',
      server,
      server_port: port,
      uuid: String(item.uuid ?? ''),
      security: String(item.cipher ?? 'auto') || 'auto',
      alter_id: Number(item.alterId ?? item.alterid ?? 0) || 0,
    }
    const transport = transportFromClash()
    if (transport) outbound.transport = transport
    if (tls) outbound.tls = buildClashTls()
    return outbound
  }
  if (type === 'vless') {
    const outbound: Json = {
      type: 'vless',
      tag: 'proxy',
      server,
      server_port: port,
      uuid: String(item.uuid ?? ''),
      ...(item.flow ? { flow: String(item.flow) } : {}),
    }
    const transport = transportFromClash()
    if (transport) outbound.transport = transport
    if (tls || item.flow || item['reality-opts']) outbound.tls = buildClashTls()
    return outbound
  }
  if (type === 'trojan') {
    const outbound: Json = { type: 'trojan', tag: 'proxy', server, server_port: port, password: String(item.password ?? ''), tls: buildClashTls() }
    const transport = transportFromClash()
    if (transport) outbound.transport = transport
    return outbound
  }
  if (type === 'hysteria2' || type === 'hy2') {
    const outbound: Json = {
      type: 'hysteria2',
      tag: 'proxy',
      server,
      server_port: port,
      password: String(item.password ?? item.auth ?? ''),
      tls: buildClashTls(),
    }
    if (item.obfs) outbound.obfs = { type: String(item.obfs), password: String(item['obfs-password'] ?? '') }
    if (item.up) outbound.up_mbps = Number(item.up) || undefined
    if (item.down) outbound.down_mbps = Number(item.down) || undefined
    return outbound
  }
  if (type === 'tuic') {
    return {
      type: 'tuic',
      tag: 'proxy',
      server,
      server_port: port,
      uuid: String(item.uuid ?? ''),
      password: String(item.password ?? ''),
      congestion_control: String(item['congestion-controller'] ?? 'bbr'),
      udp_relay_mode: String(item['udp-relay-mode'] ?? 'native'),
      ...(item['heartbeat-interval'] ? { heartbeat: `${Number(item['heartbeat-interval'])}s` } : {}),
      tls: buildClashTls(),
    }
  }
  if (type === 'socks5' || type === 'socks') {
    return {
      type: 'socks',
      tag: 'proxy',
      server,
      server_port: port,
      ...(item.username ? { username: String(item.username) } : {}),
      ...(item.password ? { password: String(item.password) } : {}),
    }
  }
  if (type === 'http') {
    return {
      type: 'http',
      tag: 'proxy',
      server,
      server_port: port,
      ...(item.username ? { username: String(item.username) } : {}),
      ...(item.password ? { password: String(item.password) } : {}),
      ...(tls ? { tls: buildClashTls() } : {}),
    }
  }
  // wireguard 同 parseWireguard：1.14 只认 endpoint 写法，吐旧 outbound 会让整份配置起不来
  return null
}

const CLASH_TYPE_TO_PROTOCOL: Record<string, ProxyProtocol> = {
  ss: 'ss',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria2: 'hysteria2',
  hy2: 'hysteria2',
  tuic: 'tuic',
  wireguard: 'wireguard',
  socks: 'socks5',
  socks5: 'socks5',
  http: 'http',
}

function parseClashYaml(text: string): ProxyNode[] {
  const doc = parseYaml(text) as Record<string, unknown> | null
  if (!doc || !Array.isArray(doc.proxies)) return []
  const nodes: ProxyNode[] = []
  for (const raw of doc.proxies as unknown[]) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const type = String(item.type ?? '').toLowerCase()
    const protocol = CLASH_TYPE_TO_PROTOCOL[type]
    if (!protocol) continue
    const name = String(item.name ?? '').trim()
    if (isPseudoNode(name)) continue
    const outbound = clashProxyToSingBox(item)
    if (!outbound) continue
    const server = String(item.server ?? '')
    const port = Number(item.port) || 0
    const stable = `${type}|${server}|${port}|${name}`
    nodes.push({
      id: nodeId(stable),
      name: name || `${type.toUpperCase()} · ${server}`,
      protocol,
      server,
      port,
      sourceId: '',
      regionCode: detectRegion(name),
      outbound,
      // 没有原始链接，按分享链接格式回写一份，方便复制导出 / 在不支持 YAML 的地方粘贴
      rawUri: outboundToUri(protocol, outbound, name),
    })
  }
  return nodes
}

/* ---------------- Surge .conf ---------------- */

const SURGE_TYPE_TO_PROTOCOL: Record<string, ProxyProtocol> = {
  ss: 'ss',
  shadowsocks: 'ss',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria2: 'hysteria2',
  hy2: 'hysteria2',
  tuic: 'tuic',
  socks5: 'socks5',
  http: 'http',
  https: 'https',
  wireguard: 'wireguard',
}

/**
 * 解析 Surge 的「类型, host, port, key=val, ...」参数段：逗号分隔但跳过引号内的逗号。
 * 类型之后的位置参数按顺序落到 host / port —— Surge 语法里它们不带 key。
 */
function splitSurgeParams(text: string): { first: string; params: Record<string, string> } {
  const parts: string[] = []
  let current = ''
  let quote = ''
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = ''
      current += char
    } else if (char === '"' || char === "'") {
      quote = char
      current += char
    } else if (char === ',') {
      parts.push(current)
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current)
  const first = parts.shift()?.trim() ?? ''
  const params: Record<string, string> = {}
  const positional: string[] = []
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq < 0) {
      if (part.trim()) positional.push(part.trim())
      continue
    }
    params[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
  }
  if (positional[0] && params.host === undefined) params.host = positional[0]
  if (positional[1] && params.port === undefined) params.port = positional[1]
  return { first, params }
}

function surgeLineToNode(line: string): ProxyNode | null {
  const eq = line.indexOf('=')
  if (eq < 0) return null
  const name = line.slice(0, eq).trim()
  if (!name || isPseudoNode(name)) return null
  const value = line.slice(eq + 1).trim()
  const { first, params } = splitSurgeParams(value)
  const type = first.toLowerCase()
  const protocol = SURGE_TYPE_TO_PROTOCOL[type]
  if (!protocol) return null

  const tlsEnabled = params.tls === 'true'
  const sni = params['sni'] ?? params.peer ?? ''
  const fp = params['client-fingerprint'] ?? ''
  const alpn = (params.alpn ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  const insecure = params['skip-cert-verify'] === 'true'
  const ws = params['ws'] === 'true'
  const transport: Json | null = ws
    ? { type: 'ws', path: params['ws-path'] || '/', ...(params['ws-headers'] ? { headers: Object.fromEntries(params['ws-headers'].split('|').map((kv) => [kv.split(':')[0]?.trim() || 'Host', kv.split(':').slice(1).join(':').trim()])) } : {}) }
    : null
  const reality = params['reality-opts.public-key']
    ? { publicKey: params['reality-opts.public-key'], shortId: params['reality-opts.short-id'] ?? '' }
    : undefined
  // trojan / hysteria2 / tuic 协议本身就是 TLS，Surge 里有时省略 tls=true 只写 skip-cert-verify
  const inherentlyTls = protocol === 'trojan' || protocol === 'hysteria2' || protocol === 'tuic'
  const tls = buildTls({ enabled: tlsEnabled || inherentlyTls || Boolean(reality), serverName: sni || params.host || params['obfs-host'] || '', insecure, alpn, fingerprint: fp, reality })

  // Surge 写法固定是 `名称 = 类型, host, port, ...`：host 和 port 在参数解析后落在
  // 参数表里（host / port），个别机场写成 `host:port` 串进 host，这里一并兼容
  let s = (params.host ?? '').trim()
  let p = params.port ? Number(params.port) : 0
  if (!p && /:\d+$/.test(s)) {
    const match = s.match(/^\[?(.+?)\]?:(\d+)$/)
    s = match?.[1] ?? s
    p = Number(match?.[2] ?? 0)
  }
  if (!s || !p) return null

  let outbound: Json | null = null
  if (protocol === 'ss') {
    outbound = {
      type: 'shadowsocks',
      tag: 'proxy',
      server: s,
      server_port: p,
      method: params['encrypt-method'] || params.method || 'aes-128-gcm',
      password: params.password ?? '',
    }
    if (params.obfs) {
      outbound.plugin = 'obfs-local'
      outbound.plugin_opts = `obfs=${params.obfs};obfs-host=${params['obfs-host'] ?? ''}`
    }
  } else if (protocol === 'vmess') {
    outbound = {
      type: 'vmess',
      tag: 'proxy',
      server: s,
      server_port: p,
      uuid: params.username ?? '',
      security: params['encrypt-method'] || params.method || 'auto',
      alter_id: Number(params['alter-id'] ?? 0) || 0,
      ...(tlsEnabled || ws ? { tls } : {}),
      ...(transport ? { transport } : {}),
    }
  } else if (protocol === 'vless') {
    outbound = {
      type: 'vless',
      tag: 'proxy',
      server: s,
      server_port: p,
      uuid: params.username ?? '',
      ...(params.flow ? { flow: params.flow } : {}),
      tls,
      ...(transport ? { transport } : {}),
    }
  } else if (protocol === 'trojan') {
    outbound = { type: 'trojan', tag: 'proxy', server: s, server_port: p, password: params.password ?? '', tls, ...(transport ? { transport } : {}) }
  } else if (protocol === 'hysteria2' || protocol === 'tuic') {
    if (protocol === 'hysteria2') {
      outbound = { type: 'hysteria2', tag: 'proxy', server: s, server_port: p, password: params.password ?? '', tls }
      if (params['obfs-password']) outbound.obfs = { type: params.obfs || 'salamander', password: params['obfs-password'] }
    } else {
      outbound = { type: 'tuic', tag: 'proxy', server: s, server_port: p, uuid: params.uuid ?? params.username ?? '', password: params.password ?? '', tls }
    }
  } else if (protocol === 'socks5' || protocol === 'http' || protocol === 'https') {
    outbound = {
      type: protocol === 'socks5' ? 'socks' : 'http',
      tag: 'proxy',
      server: s,
      server_port: p,
      ...(params.username ? { username: params.username } : {}),
      ...(params.password ? { password: params.password } : {}),
      ...(protocol === 'https' ? { tls: buildTls({ enabled: true, serverName: sni || s }) } : {}),
    }
  }
  if (!outbound) return null
  const rawUri = outboundToUri(protocol, outbound, name)
  return {
    id: nodeId(`surge|${s}|${p}|${name}`),
    name,
    protocol,
    server: s,
    port: p,
    sourceId: '',
    regionCode: detectRegion(name),
    outbound,
    rawUri,
  }
}

function parseSurgeConf(text: string): ProxyNode[] {
  const lines = text.split(/\r?\n/)
  const nodes: ProxyNode[] = []
  let inProxy = false
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith(';')) continue
    const section = line.match(/^\[(.+)\]$/)
    if (section) {
      // 必须整段相等：/^proxy$/ 去匹配 "[Proxy Group]" 也会成立，之后整份节点列表会被当成「组」跳过
      inProxy = section[1].trim().toLowerCase() === 'proxy'
      continue
    }
    if (!inProxy) continue
    const node = surgeLineToNode(line)
    if (node) nodes.push(node)
  }
  return nodes
}

/* ---------------- sing-box JSON ---------------- */

const SINGBOX_PROTOCOLS: Record<string, ProxyProtocol> = {
  shadowsocks: 'ss',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria2: 'hysteria2',
  tuic: 'tuic',
  // wireguard 故意不收：1.14 只认顶层 endpoints 写法，原样搬进 outbounds 会让整份配置起不来
  socks: 'socks5',
  http: 'http',
  https: 'https',
}

function parseSingboxJson(text: string): ProxyNode[] {
  let doc: Json
  try {
    doc = JSON.parse(text) as Json
  } catch {
    return []
  }
  if (!doc || !Array.isArray(doc.outbounds)) return []
  const nodes: ProxyNode[] = []
  for (const raw of doc.outbounds as unknown[]) {
    if (!raw || typeof raw !== 'object') continue
    const ob = raw as Json
    const protocol = SINGBOX_PROTOCOLS[String(ob.type ?? '').toLowerCase()]
    const server = String(ob.server ?? '')
    const port = Number(ob.server_port ?? 0)
    if (!protocol || !server || !port) continue
    const name = String(ob.tag ?? '').trim()
    if (isPseudoNode(name)) continue
    const outbound: Json = { ...ob, tag: 'proxy' }
    // https 在 sing-box 里其实是 http + tls
    if (protocol === 'https') outbound.type = 'http'
    nodes.push({
      id: nodeId(`singbox|${server}|${port}|${name}`),
      name: name || `${protocol.toUpperCase()} · ${server}`,
      protocol,
      server,
      port,
      sourceId: '',
      regionCode: detectRegion(name),
      outbound,
      rawUri: outboundToUri(protocol, outbound, name),
    })
  }
  return nodes
}

/* ---------------- 自动探测 ---------------- */

/** 纯链接文本（含 base64 编码）→ 节点；一行一条，容忍注释与空行 */
function parseLinksText(text: string): ProxyNode[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const nodes: ProxyNode[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('//')) continue
    const node = parseShareUri(line)
    if (!node || seen.has(node.id)) continue
    seen.add(node.id)
    nodes.push(node)
  }
  return nodes
}

/**
 * 主入口：自动识别 Clash YAML / Surge / sing-box JSON / base64 / 纯链接。
 * format 指定时优先按指定格式强解，失败再回退到自动探测 —— 机场经常把
 * Base64 订阅标成 clash、或者反过来，宁可多试一次也别让用户手动试错。
 */
export function parseSubscription(input: string, format: 'auto' | 'clash' | 'surge' | 'base64' | 'singbox' = 'auto'): ProxyNode[] {
  const raw = (input ?? '').replace(/^﻿/, '').trim()
  if (!raw) return []

  const attempts: Array<() => ProxyNode[]> = []
  const isJson = raw.startsWith('{') || raw.startsWith('[')
  const isClashYaml = /^\s*(proxies|proxy-groups)\s*:/m.test(raw)
  const isSurge = /^\s*\[(Proxy|Proxy Group|Rule|MITM)\]/m.test(raw)
  const isLinks = /^[a-z0-9+.-]+:\/\//im.test(raw)

  const byFormat = (name: string): (() => ProxyNode[]) | null => {
    if (name === 'clash') return () => parseClashYaml(raw)
    if (name === 'surge') return () => parseSurgeConf(raw)
    if (name === 'singbox') return () => parseSingboxJson(raw)
    if (name === 'base64') {
      const decoded = tryDecodeBase64(raw)
      return decoded ? () => parseLinksText(decoded) : null
    }
    return null
  }

  if (format !== 'auto') {
    const fn = byFormat(format)
    if (fn) attempts.push(fn)
  }
  if (isJson) attempts.push(() => parseSingboxJson(raw), () => parseClashYaml(raw))
  if (isClashYaml) attempts.push(() => parseClashYaml(raw))
  if (isSurge) attempts.push(() => parseSurgeConf(raw))
  if (isLinks) attempts.push(() => parseLinksText(raw))
  // 兜底：base64 → 链接，或 base64 → YAML / JSON
  if (!isJson && !isClashYaml && !isSurge && !isLinks) {
    const decoded = tryDecodeBase64(raw)
    if (decoded) {
      attempts.push(
        () => parseLinksText(decoded),
        () => (/^\s*(proxies|proxy-groups)\s*:/m.test(decoded) ? parseClashYaml(decoded) : []),
        () => (decoded.trim().startsWith('{') ? parseSingboxJson(decoded) : []),
      )
    }
  }
  // 无论上面怎么判，链接解析永远是最后一道保险
  attempts.push(() => parseLinksText(raw))

  for (const attempt of attempts) {
    try {
      const nodes = attempt()
      if (nodes.length) return nodes.map((node) => ({ ...node, outbound: { ...node.outbound, tag: 'proxy' } }))
    } catch {
      // 换下一种解析方式
    }
  }
  return []
}

/** 给节点补上来源订阅 ID（store 层在写入前统一调用） */
export function withSource(nodes: ProxyNode[], sourceId: string): ProxyNode[] {
  return nodes.map((node) => ({ ...node, sourceId }))
}

/* ---------------- 流量头 ---------------- */

/**
 * 解析订阅响应头 `Subscription-Userinfo: upload=123; download=456; total=789; expire=1700000000`。
 * expire 是秒级 unix 时间戳，统一转成毫秒；缺失或为 0 时视为「不过期」。
 */
export function parseSubscriptionUserinfo(headers: Headers | Record<string, string | string[] | undefined> | null | undefined): SubscriptionTraffic | null {
  if (!headers) return null
  const read = (name: string): string | null => {
    if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name)
    const record = headers as Record<string, string | string[] | undefined>
    const key = Object.keys(record).find((item) => item.toLowerCase() === name.toLowerCase())
    const value = key ? record[key] : undefined
    return Array.isArray(value) ? value[0] ?? null : value ?? null
  }
  const raw = read('subscription-userinfo')
  if (!raw) return null
  const traffic: SubscriptionTraffic = { uploadBytes: 0, downloadBytes: 0, totalBytes: 0 }
  for (const part of raw.split(';')) {
    const [key, value] = part.split('=').map((item) => item?.trim())
    if (!key || !value) continue
    const num = Number(value)
    if (!Number.isFinite(num)) continue
    if (key === 'upload') traffic.uploadBytes = num
    else if (key === 'download') traffic.downloadBytes = num
    else if (key === 'total') traffic.totalBytes = num
    else if (key === 'expire' && num > 0) traffic.expireAt = num < 1e12 ? num * 1000 : num
  }
  return traffic
}

/* ---------------- 导出为分享链接 ---------------- */

function base64Url(text: string): string {
  return Buffer.from(text).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * 反向序列化：把 sing-box outbound 写回成主流客户端能识别的分享链接。
 * 不是所有字段都能无损往返（如 ssh/vless 的扩展字段），但常见协议够用。
 */
export function outboundToUri(protocol: ProxyProtocol, outbound: Record<string, unknown>, name: string): string {
  const ob = outbound as Json
  const server = String(ob.server ?? '')
  const port = Number(ob.server_port ?? 0)
  const tls = (ob.tls ?? {}) as Json
  const transport = (ob.transport ?? {}) as Json
  const label = `#${encodeURIComponent(name)}`
  const tlsParams = (): string[] => {
    if (!tls.enabled) return []
    const params: string[] = []
    if (tls.server_name) params.push(`sni=${encodeURIComponent(String(tls.server_name))}`)
    if (Array.isArray(tls.alpn) && tls.alpn.length) params.push(`alpn=${encodeURIComponent((tls.alpn as string[]).join(','))}`)
    if (tls.insecure) params.push('allowInsecure=1')
    if (tls.reality && typeof tls.reality === 'object') {
      const reality = tls.reality as Json
      params.push('security=reality', `pbk=${encodeURIComponent(String(reality.public_key ?? ''))}`)
      if (reality.short_id) params.push(`sid=${encodeURIComponent(String(reality.short_id))}`)
    } else {
      params.push('security=tls')
    }
    if (tls.ech) params.push('ech=1')
    const utls = tls.utls as Json | undefined
    if (utls?.fingerprint) params.push(`fp=${encodeURIComponent(String(utls.fingerprint))}`)
    return params
  }
  const transportParams = (): string[] => {
    if (!transport.type) return []
    if (transport.type === 'ws') {
      const params = ['type=ws', `path=${encodeURIComponent(String(transport.path ?? '/'))}`]
      const headers = (transport.headers ?? {}) as Record<string, string>
      if (headers.Host) params.push(`host=${encodeURIComponent(headers.Host)}`)
      if (transport.max_early_data) params.push(`ed=${transport.max_early_data}`, `eh=${encodeURIComponent(String(transport.early_data_header_name ?? ''))}`)
      return params
    }
    if (transport.type === 'grpc') return ['type=grpc', `serviceName=${encodeURIComponent(String(transport.service_name ?? ''))}`]
    if (transport.type === 'http') {
      const params = ['type=http', `path=${encodeURIComponent(String(transport.path ?? '/'))}`]
      if (Array.isArray(transport.host) && transport.host.length) params.push(`host=${encodeURIComponent((transport.host as string[]).join(','))}`)
      return params
    }
    if (transport.type === 'httpupgrade') return ['type=httpupgrade', `path=${encodeURIComponent(String(transport.path ?? '/'))}`, ...(transport.host ? [`host=${encodeURIComponent(String(transport.host))}`] : [])]
    return []
  }

  if (protocol === 'vmess') {
    const json = {
      v: '2',
      ps: name,
      add: server,
      port: String(port),
      id: String(ob.uuid ?? ''),
      aid: String(ob.alter_id ?? '0'),
      scy: String(ob.security ?? 'auto'),
      net: String(transport.type ?? 'tcp'),
      type: 'none',
      host: String(transport.type === 'ws' ? (transport.headers as Json)?.Host ?? (transport as Json).host ?? '' : Array.isArray(transport.host) ? (transport.host as string[])[0] ?? '' : ''),
      path: String(transport.path ?? transport.service_name ?? ''),
      tls: tls.enabled ? 'tls' : '',
      sni: String(tls.server_name ?? ''),
      alpn: Array.isArray(tls.alpn) ? (tls.alpn as string[]).join(',') : '',
      fp: String((tls.utls as Json | undefined)?.fingerprint ?? ''),
    }
    return `vmess://${Buffer.from(JSON.stringify(json)).toString('base64')}`
  }
  if (protocol === 'vless' || protocol === 'trojan') {
    const user = protocol === 'vless' ? String(ob.uuid ?? '') : String(ob.password ?? '')
    const params = [
      ...(protocol === 'vless' && ob.flow ? [`flow=${encodeURIComponent(String(ob.flow))}`] : []),
      ...tlsParams(),
      ...transportParams(),
    ]
    return `${protocol}://${encodeURIComponent(user)}@${server}:${port}${params.length ? `?${params.join('&')}` : ''}${label}`
  }
  if (protocol === 'ss') {
    const method = String(ob.method ?? '')
    const password = String(ob.password ?? '')
    const params = ob.plugin ? [`plugin=${encodeURIComponent(`${ob.plugin}${ob.plugin_opts ? `;${ob.plugin_opts}` : ''}`)}`] : []
    return `ss://${encodeURIComponent(`${method}:${password}`)}@${server}:${port}${params.length ? `/?${params.join('&')}` : ''}${label}`
  }
  if (protocol === 'hysteria2') {
    const insecure = (tls.insecure as boolean | undefined) ? 'insecure=1' : ''
    const params = [insecure, tls.server_name ? `sni=${encodeURIComponent(String(tls.server_name))}` : '', Array.isArray(tls.alpn) && tls.alpn.length ? `alpn=${encodeURIComponent((tls.alpn as string[]).join(','))}` : ''].filter(Boolean)
    return `hysteria2://${encodeURIComponent(String(ob.password ?? ''))}@${server}:${port}${params.length ? `/?${params.join('&')}` : ''}${label}`
  }
  if (protocol === 'tuic') {
    return `tuic://${encodeURIComponent(String(ob.uuid ?? ''))}:${encodeURIComponent(String(ob.password ?? ''))}@${server}:${port}?congestion_control=${encodeURIComponent(String(ob.congestion_control ?? 'bbr'))}${tls.server_name ? `&sni=${encodeURIComponent(String(tls.server_name))}` : ''}${label}`
  }
  if (protocol === 'socks5') {
    const user = ob.username ? `${encodeURIComponent(String(ob.username))}:${encodeURIComponent(String(ob.password ?? ''))}@` : ''
    return `socks5://${user}${server}:${port}${label}`
  }
  if (protocol === 'http' || protocol === 'https') {
    const user = ob.username ? `${encodeURIComponent(String(ob.username))}:${encodeURIComponent(String(ob.password ?? ''))}@` : ''
    return `${protocol}://${user}${server}:${port}${label}`
  }
  if (protocol === 'wireguard') {
    return `wireguard://${base64Url(JSON.stringify(ob))}${label}`
  }
  return `${protocol}://${server}:${port}${label}`
}

export function toShareUri(node: ProxyNode): string {
  return node.rawUri || outboundToUri(node.protocol, node.outbound, node.name)
}

/* ---------------- 节点域名重写（Surge [Host] / Clash hosts:） ---------------- */

/** 一条 host 重写：原域名 → 目标主机（域名或 IP） */
export interface HostRewrite {
  pattern: string
  target: string
}

/**
 * 从订阅原文里提取 `[Host]`（Surge）或 `hosts:`（Clash）段。
 *
 * 为什么需要：机场把节点域名解析到某个入口 IP，但该 IP 可能已经不可用（DNS 被抢答 /
 * 入口下线），而订阅里的 host 重写才是真正的可用入口 —— Surge 会遵循它，sing-box
 * 的节点出站不认这份表，于是同一份订阅 Surge 能用、devNotes 全节点超时。
 * 所以解析阶段把重写表带出来，编译阶段替换 outbound.server 的目标域名。
 *
 * 只收「看起来像域名/IP 的目标」：Surge 的 [Host] 还常写 `example.com = server:1.2.3.4`
 * 这种自定义 DNS 服务器语法，这里不处理，避免把域名改写成不存在的地址。
 */
export function extractHosts(text: string): HostRewrite[] {
  const raw = (text ?? '').replace(/^﻿/, '')
  const lines = raw.split(/\r?\n/)
  const result: HostRewrite[] = []
  const seen = new Set<string>()
  const push = (pattern: string, target: string) => {
    const p = pattern.trim().toLowerCase().replace(/^\*\./, '')
    const t = target.trim()
    if (!p || !t || p === t.toLowerCase()) return
    if (!/^[a-z0-9.-]+$/i.test(p) || !/^[a-z0-9.-]+$/i.test(t)) return
    const key = `${p}=${t}`
    if (seen.has(key)) return
    seen.add(key)
    result.push({ pattern: p, target: t })
  }

  // Surge 文本：[Host] 段，每行 `域名 = 目标主机`（段名不区分大小写）
  if (/^\s*\[(Proxy|Proxy Group|Rule|MITM|Host)\]/m.test(raw)) {
    let inHost = false
    for (const rawLine of lines) {
      const line = rawLine.trim()
      const section = line.match(/^\[(.+)\]$/)
      if (section) {
        inHost = section[1].trim().toLowerCase() === 'host'
        continue
      }
      if (!inHost || !line || line.startsWith('#') || line.startsWith('//') || line.startsWith(';')) continue
      const eq = line.match(/^([^=\s]+)\s*=\s*(\S+)$/)
      if (!eq) continue
      push(eq[1], eq[2])
    }
    return result
  }

  // Clash YAML：顶层 `hosts:` 映射（域名/IP → 目标）
  if (/^\s*(proxies|proxy-groups)\s*:/m.test(raw)) {
    try {
      const doc = parseYaml(raw) as Record<string, unknown> | null
      const hosts = doc?.hosts
      if (hosts && typeof hosts === 'object') {
        for (const [key, value] of Object.entries(hosts as Record<string, unknown>)) {
          if (typeof value === 'string') push(key, value)
        }
      }
    } catch {
      /* YAML 解析失败不影响订阅节点本身的解析 */
    }
  }
  return result
}

/** 把重写表规范成「一行一条 `原域名 目标主机`」的文本，便于存进 store / 界面展示 */
export function formatHosts(rewrites: HostRewrite[]): string {
  return rewrites.map((item) => `${item.pattern} ${item.target}`).join('\n')
}

/** 解析界面里用户填写的 hosts 文本（空格 / 制表符 / `=` 分隔都认） */
export function parseHostsText(text: string): HostRewrite[] {
  const result: HostRewrite[] = []
  for (const rawLine of (text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/[\s=]+/).filter(Boolean)
    if (parts.length < 2) continue
    const pattern = parts[0].toLowerCase().replace(/^\*\./, '')
    const target = parts[1]
    if (!/^[a-z0-9.-]+$/i.test(pattern) || !/^[a-z0-9.-]+$/i.test(target)) continue
    result.push({ pattern, target })
  }
  return result
}

/** 单个链接 / 多行链接的导入入口（可能混着注释、或整段 base64），解析不出时返回空数组不抛错 */
export function parseLinks(input: string): ProxyNode[] {
  return parseSubscription(input, 'auto')
}
