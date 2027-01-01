/*
 * Profile → sing-box 1.11+ 配置编译器，外加一个不联网的「规则命中模拟器」。
 *
 * 设计要点：
 * 1. 所有节点、策略组都一次性写进配置。切节点 / 切组走 Clash API 热切换，
 *    只有规则、DNS、TUN、订阅这类「编译期」变化才需要 check + 重载。
 * 2. 出站 tag 直接沿用 store 里的字符串（组 tag 如 '🚀 节点选择'、节点 store.nodeTag）。
 *    规则 target 和 group.members 都用同一套字符串，编译时只需要做一次映射，
 *    规则测试器和实际运行也就能共用同一份「解析链」逻辑。
 * 3. TUN 下规则集的远程下载必须走直连：核心还没连通代理时就先拉规则集，
 *    绕代理出口会卡死，失败则整份配置起不来。
 */
import { app } from 'electron'
import { join } from 'node:path'
import type Store from 'electron-store'
import {
  activeProfile,
  BUILTIN_RULESET_CN,
  BUILTIN_RULESET_GEOIP_CN,
  BUILTIN_RULESET_PRIVATE,
  CLASH_API_PORT,
  CLASH_API_SECRET,
  DEFAULT_DNS,
  filterNodesForProfile,
  getLocalPort,
  getRouteMode,
  GROUP,
  listNodes,
  listSubscriptions,
  nodeTag,
  OUTBOUND_DIRECT,
  OUTBOUND_REJECT,
} from './store'
import { isPseudoNode, parseHostsText, type HostRewrite } from './parser'
import { getNetBirdIntegration } from '../netbird'
import type {
  DnsConfig,
  PolicyGroup,
  ProxyNode,
  ProxyProfile,
  ProxyRouteMode,
  ProxyRule,
  RuleMatchResult,
  RuleSetConfig,
  TunConfig,
} from './types'

type Json = Record<string, unknown>

/** sing-box 出站 tag：内置直连 / 拒绝。和 store 的 'DIRECT'/'REJECT' 是不同命名空间，映射时区分 */
export const SB_DIRECT = 'direct'
export const SB_REJECT = 'reject'
export const SB_MIXED_IN = 'mixed-in'
export const SB_TUN_IN = 'tun-in'
export const SB_DNS_DOMESTIC = 'dns-domestic'
export const SB_DNS_FOREIGN = 'dns-foreign'
export const SB_DNS_FAKEIP = 'dns-fakeip'
export const SB_DNS_RESOLVER = 'dns-resolver'

/** TUN 的地址：与 FakeIP 网段错开，避免本机路由和 FakeIP 池打架 */
const TUN_ADDRESS_V4 = '172.19.0.1/30'
const TUN_ADDRESS_V6 = 'fdfe:dcba:9876::1/126'
/*
 * TUN 里给系统用的 DNS 地址。不写 dns_address 时 sing-box 会取 address 里 IPv4 前缀的
 * 下一个地址（172.19.0.2），/30 里放得下，但这样一来 dns_address 就完全依赖 address 的
 * /30 大小。显式写出来更可控，也方便将来改网段长度时不用回头验算。
 *
 * 这个地址是 macOS 原生 DNS（dns_mode: hijack）交给系统的接口 DNS：系统解析器会把它作为
 * utun 接口的 nameserver，浏览器 / App 的域名查询被发到这里，再由 sing-box 的 DNS 模块
 * 按 dns.rules 分流。之前的坑正是这一步没接住 —— 系统仍用路由器 DNS（192.168.110.1），
 * i.ytimg.com 被解析到 Facebook 段，YouTube 封面全部加载失败。
 */
const TUN_DNS_V4 = '172.19.0.2'
const TUN_DNS_V6 = 'fdfe:dcba:9876::2'
const DEFAULT_TEST_URL = 'http://cp.cloudflare.com/generate_204'

/** buildConfig 除了配置本身，还把「节点/组 → 出站 tag」查表交回去，规则测试器复用 */
export interface BuiltConfig {
  config: Json
  groupTags: Set<string>
  nodeTags: Set<string>
}

export interface BuildContext {
  profile: ProxyProfile
  nodes: ProxyNode[]
  routeMode: ProxyRouteMode
  localPort: number
}

/* ---------------- Profile 兜底 ---------------- */

/**
 * profile 可能是旧版本写进 store 的残缺对象，或迁移时缺字段。
 * 这里给每个字段都兜到默认值，编译永远不会因为「profile 少个字段」直接崩。
 */
export function normalizeProfile(profile: ProxyProfile | null): ProxyProfile {
  const source = profile as Partial<ProxyProfile> | null
  return {
    id: source?.id ?? 'default',
    name: source?.name ?? '默认配置',
    updatedAt: source?.updatedAt ?? Date.now(),
    subscriptionIds: source?.subscriptionIds ?? [],
    localNodeIds: source?.localNodeIds ?? [],
    policyGroups: Array.isArray(source?.policyGroups) && source.policyGroups.length ? source.policyGroups : [],
    customRules: Array.isArray(source?.customRules) ? source.customRules : [],
    ruleSets: Array.isArray(source?.ruleSets) ? source.ruleSets : [],
    dns: { ...DEFAULT_DNS, ...(source?.dns ?? {}) },
    netbird: {
      enabled: source?.netbird?.enabled ?? true,
      cidrs: Array.isArray(source?.netbird?.cidrs) ? source.netbird.cidrs : [],
      domains: Array.isArray(source?.netbird?.domains) ? source.netbird.domains : [],
      dnsServers: Array.isArray(source?.netbird?.dnsServers) ? source.netbird.dnsServers : [],
      appWhitelist: Array.isArray(source?.netbird?.appWhitelist) ? source.netbird.appWhitelist : [],
    },
    mitm: source?.mitm ?? { enabled: false, hostnames: [], urlRewrites: [], headerRewrites: [], mapLocals: [], maxBodyBytes: 2 * 1024 * 1024 },
    tun: {
      enabled: false,
      autoRoute: true,
      strictRoute: false,
      stack: 'mixed',
      appMode: 'all',
      appWhitelist: [],
      ...(source?.tun ?? {}),
    },
  }
}

/*
 * 节点域名重写（订阅带出来的 Surge [Host] / Clash hosts: 或用户手填）在编译阶段生效。
 *
 * 为什么不改 node.outbound 存进 store：订阅是「机场给什么就存什么」，重写是运行时策略，
 * 改一次 hosts 不该让整份节点快照失效；而且同一个域名可能被多个订阅/节点共用，
 * 只在编译时按当前订阅表改写，改完 hosts 重载内核就生效。
 */
function hostRewritesOf(store: Store, node: ProxyNode): HostRewrite[] {
  const subs = listSubscriptions(store)
  const sub = subs.find((item) => item.id === node.sourceId)
  const text = sub?.hosts
  if (!text) return []
  return parseHostsText(text)
}

/** 按重写表改写出站的目标主机：只认完全匹配（域名不区分大小写），IP 目标直接替换成 IP */
function applyHostRewrite(outbound: Json, server: string, rewrites: HostRewrite[]): Json {
  if (!rewrites.length || !server) return outbound
  const hit = rewrites.find((item) => item.pattern === server.toLowerCase())
  if (!hit) return outbound
  const next: Json = { ...outbound, server: hit.target }
  // TLS 的 SNI 必须保持原节点域名，不能跟着被改写成 IP，否则证书校验 / 伪装域名都会对不上
  const tls = next.tls as Json | undefined
  if (tls && (tls.server_name === server || !tls.server_name)) next.tls = { ...tls, server_name: server }
  return next
}

export function currentContext(store: Store): BuildContext {
  const profile = normalizeProfile(activeProfile(store))
  const nodes = filterNodesForProfile(listNodes(store), profile)
    .filter((node) => node.outbound && Object.keys(node.outbound).length > 0 && !isPseudoNode(node.name))
    .map((node) => {
      const rewrites = hostRewritesOf(store, node)
      if (!rewrites.length) return node
      return { ...node, outbound: applyHostRewrite(node.outbound, node.server, rewrites) }
    })
  return {
    profile,
    nodes,
    routeMode: getRouteMode(store),
    localPort: getLocalPort(store),
  }
}

/* ---------------- 出站 tag 解析 ---------------- */

/** 规则 / 组成员里的 target 字符串 → sing-box 出站 tag。'DIRECT'/'REJECT' 换成内置出站 */
export function resolveOutboundTag(target: string): string {
  const text = (target ?? '').trim()
  if (text === OUTBOUND_DIRECT || text.toLowerCase() === 'direct') return SB_DIRECT
  if (text === OUTBOUND_REJECT || text.toLowerCase() === 'reject') return SB_REJECT
  return text
}

/** 组成员 / 选中项里的节点：可以是 node tag（node-xxx），也可以是节点 id */
function isNodeRef(ref: string, byTag: Map<string, ProxyNode>, byId: Map<string, ProxyNode>): ProxyNode | undefined {
  return byTag.get(ref) ?? byId.get(ref)
}

function safeRegex(pattern: string): RegExp | null {
  if (!pattern) return null
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

/**
 * 展开策略组成员：
 * - 组自身 tag 出现在 members 里（DEFAULT_POLICY_GROUPS 的 main 组就是这么设计的）代表「全部节点」
 * - filterRegex 命中的节点按名字正则并入
 * - 节点按 tag、id 两种写法都能认
 * 结果去重且保证顺序稳定，避免每次编译出来的 default 选项漂移。
 */
export function expandGroupMembers(group: PolicyGroup, nodes: ProxyNode[], allGroupTags: Set<string>, visited: Set<string> = new Set()): string[] {
  const byTag = new Map(nodes.map((node) => [nodeTag(node), node]))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const result: string[] = []
  const seen = new Set<string>()
  const push = (tag: string) => {
    if (!tag || seen.has(tag)) return
    seen.add(tag)
    result.push(tag)
  }

  const addAllNodes = () => {
    for (const node of nodes) push(nodeTag(node))
  }

  for (const raw of group.members ?? []) {
    const ref = String(raw).trim()
    if (!ref) continue
    if (ref === group.tag) {
      addAllNodes()
      continue
    }
    const node = isNodeRef(ref, byTag, byId)
    if (node) {
      push(nodeTag(node))
      continue
    }
    if (ref === OUTBOUND_DIRECT || ref === OUTBOUND_REJECT) {
      push(resolveOutboundTag(ref))
      continue
    }
    if (allGroupTags.has(ref)) {
      // 组成员里引用别的组：sing-box 支持，但要防环（A→B→A 会让 check 报错）
      if (visited.has(ref)) continue
      push(ref)
      continue
    }
    // 不认识的成员（节点被删了）直接丢弃，不然 check 会因为「outbound not found」整份失败
  }

  const filter = safeRegex(group.filterRegex ?? '')
  if (filter) {
    for (const node of nodes) {
      if (filter.test(node.name)) push(nodeTag(node))
    }
  }

  return result
}

/**
 * 组内默认选中项：优先 profile 里记录的 selected（也能存节点 id），
 * 其次是全局 active node，最后 = 首个成员。urltest / fallback 在 sing-box 里
 * 没有 default 字段（由核心自动测速决定），这里返回 undefined 由调用方忽略。
 */
function groupDefault(group: PolicyGroup, members: string[], nodes: ProxyNode[]): string | undefined {
  if (!members.length) return undefined
  const byId = new Map(nodes.map((node) => [node.id, nodeTag(node)]))
  const candidates = [group.selected, group.selected ? byId.get(group.selected) : undefined]
  for (const candidate of candidates) {
    if (!candidate) continue
    const tag = resolveOutboundTag(candidate)
    if (members.includes(tag)) return tag
  }
  // 默认项不能是 reject：1.14 的 reject 只是一个空 predefined 出站，
  // 选中它等于把流量导进一个没有成员的 selector，连接会直接失败。
  // 选到它时退而用第一个非 reject 成员，没有就用 direct。
  const usable = members.find((tag) => tag !== SB_REJECT) ?? SB_DIRECT
  return usable
}

/**
 * 把「目标出站 tag」变成 sing-box 1.12+ 的规则动作。
 *
 * 1.12 起出站级 `type: reject` 被移除，拒绝流量改为路由规则上的 `action: 'reject'`；
 * 对应地，REJECT 在 outbounds 里只是占位，真正的拒绝由规则动作完成。
 * 因此：凡是 target 直接是 SB_REJECT，或者指向一个「当前选中项为 SB_REJECT 的策略组」
 * （例如默认的「广告拦截」组），都必须改写成 `action: 'reject'`，否则会落回占位直连出站。
 */
function outboundRule(base: Json, outbound: string, rejectGroups?: Set<string>): Json {
  if (outbound === SB_REJECT || rejectGroups?.has(outbound)) return { ...base, action: 'reject' }
  return { ...base, outbound }
}

/* ---------------- DNS / TUN ---------------- */

/** 把 'https://223.5.5.5/dns-query' 拆成 sing-box 1.11 的 {type:https, server:223.5.5.5, path:/dns-query} */
function dnsServerFromUrl(url: string, tag: string, detour?: string): Json | null {
  const text = (url || '').trim()
  if (!text) return null
  const base: Json = { tag }
  // 新版 DNS 默认直连；显式绕到空的 direct 出站会在 sing-box 启动时失败。
  if (detour && detour !== SB_DIRECT) base.detour = detour
  try {
    const parsed = new URL(text)
    const scheme = parsed.protocol.replace(':', '').toLowerCase()
    if (scheme === 'https' || scheme === 'h3') {
      return {
        ...base,
        type: scheme === 'h3' ? 'h3' : 'https',
        server: parsed.hostname,
        ...(parsed.port ? { server_port: Number(parsed.port) } : {}),
        path: parsed.pathname || '/dns-query',
        ...(scheme === 'h3' ? { domain_strategy: 'prefer_ipv4' } : {}),
      }
    }
    if (scheme === 'tls' || scheme === 'quic') {
      return { ...base, type: scheme, server: parsed.hostname, ...(parsed.port ? { server_port: Number(parsed.port) } : {}) }
    }
    if (scheme === 'tcp' || scheme === 'udp') {
      return { ...base, type: scheme, server: parsed.hostname, ...(parsed.port ? { server_port: Number(parsed.port) } : {}) }
    }
    // 裸 IP：按 UDP 处理
    if (/^[\d.a-fA-F:]+$/.test(text)) return { ...base, type: 'udp', server: text }
  } catch {
    if (/^[\d.a-fA-F:]+$/.test(text)) return { ...base, type: 'udp', server: text }
  }
  return { ...base, type: 'https', server: text, path: '/dns-query' }
}

/**
 * 境外内容域名：DNS 阶段就必须交给境外 DoH，不能等到路由阶段才靠 rule_set 命中。
 *
 * 踩过的坑（实测）：只写了 geosite-youtube 的路由规则，DNS 规则里没有对应域名，
 * 于是 i.ytimg.com / www.youtube.com 的 A 查询落到最后的 dns-foreign；而 dns-foreign
 * 的 detour 是主组，系统代理关着、TUN 又只劫持 :53 明文时，这次查询实际经本地路由器
 * DNS 出去，被解析成 31.13.x / 157.240.x（Facebook 段）—— 视频能播（googlevideo
 * 走对了），封面却全部加载失败；X 的详情接口同理。
 *
 * 所以要在 DNS 层显式命中这些域名：正常 TUN 下拿到 fake-ip → 路由阶段命中
 * geosite-youtube / 主组直连境外 DoH；不开 fake-ip 时直接用境外 DoH 取真实 IP。
 */
const FOREIGN_CONTENT_DOMAIN_SUFFIX = [
  'youtube.com',
  'youtu.be',
  'ytimg.com',
  'ggpht.com',
  'googlevideo.com',
  'googleapis.com',
  'gstatic.com',
  'google.com',
  'gvt1.com',
  'gvt2.com',
  'googleusercontent.com',
  'twimg.com',
  'twitter.com',
  'x.com',
  't.co',
]

/**
 * FakeIP 豁免白名单（对齐 Clash Verge fake-ip-filter / Surge skip-proxy 常见项）。
 * 这些域名拿到 FakeIP 会导致局域网设备不可达、NTP 校时失败、Apple 推送断联或连通性误判，
 * 必须跳过 FakeIP 直接走国内 DNS 拿真实 IP。
 */
const FAKEIP_BYPASS_DOMAIN_SUFFIX = [
  'local',
  'lan',
  'home.arpa',
  'localhost',
  'localhost.ptlogin2.qq.com',
  'pool.ntp.org',
  'ntp.aliyun.com',
  'time.apple.com',
  'time.windows.com',
  'time.cloudflare.com',
  'push.apple.com',
  'captive.apple.com',
  'connectivitycheck.gstatic.com',
  'msftconnecttest.com',
  'msftncsi.com',
  'stun.l.google.com',
  'stun.qq.com',
]

/**
 * DNS 分流（sing-box 1.14 的 evaluate + match_response 两段式）：
 * - 直连模式下优先走国内 DNS，避免用户主动切直连时还绕代理出口查 DoH；
 * - 私有域名（geosite-private）与 FakeIP 豁免白名单始终直连拿真实 IP；
 * - 域名命中 geosite-cn 直接走国内 DNS（必须在 FakeIP 规则之前！之前把 FakeIP 放第一条
 *   导致 TUN 下国内域名也被 FakeIP 劫持，后面的 geosite-cn / geoip-cn 永远不会命中）；
 * - TUN + FakeIP 开启时，其余 A/AAAA 查询交给 fakeip 毫秒级返回；
 * - 其余查询（普通模式或非 A/AAAA）先通过直连的国内 DoH evaluate 取响应，用 match_response + geoip-cn
 *   把国内 IP 留在国内 DNS，仅非国内 IP 再交给境外 DoH 防污染（避免节点抖动拖垮全网 DNS）。
 */
export function buildDnsConfig(
  dns: DnsConfig,
  fakeIpEnabled: boolean,
  proxyDetour: string,
  cnRuleSets: string[],
  hasPrivateRuleSet = false,
  netBirdDomains: string[] = [],
  netBirdDnsServers: string[] = [],
): Json {
  const servers: Json[] = []
  const netBirdDnsTags = netBirdDnsServers.map((server, index) => `netbird-dns-${index}`)
  for (const [index, server] of netBirdDnsServers.entries()) {
    servers.push({ tag: netBirdDnsTags[index], type: 'udp', server })
  }
  const domestic = dnsServerFromUrl(dns.domestic, SB_DNS_DOMESTIC)
  if (domestic) servers.push(domestic)
  // 专用于节点域名解析的直连 UDP DNS：避免解析中转域名时走 DoH TLS 握手拖慢测速与建连
  servers.push({ tag: SB_DNS_RESOLVER, type: 'udp', server: '223.5.5.5' })
  const foreign = dnsServerFromUrl(dns.foreign, SB_DNS_FOREIGN, proxyDetour)
  if (foreign) servers.push(foreign)
  const rules: Json[] = []

  // NetBird 管理的域名必须交给其内部 DNS；没有发现 DNS 时不添加规则，保持普通代理行为。
  if (netBirdDomains.length && netBirdDnsTags.length) {
    rules.push({ domain_suffix: netBirdDomains, server: netBirdDnsTags[0] })
  }

  // 直连模式下 DNS 全部直连，不依赖代理出口
  rules.push({ clash_mode: 'direct', server: SB_DNS_DOMESTIC })

  // 私有域名与 FakeIP 豁免白名单：任何模式下都拿真实 IP
  if (hasPrivateRuleSet) {
    rules.push({ rule_set: [BUILTIN_RULESET_PRIVATE], server: SB_DNS_DOMESTIC })
  }
  if (fakeIpEnabled && dns.fakeIpRange) {
    rules.push({ domain_suffix: FAKEIP_BYPASS_DOMAIN_SUFFIX, server: SB_DNS_DOMESTIC })
  }

  const domainSets = dns.useRuleSet ? cnRuleSets.filter((tag) => tag !== BUILTIN_RULESET_GEOIP_CN) : []
  const pureIpSets = dns.useRuleSet ? cnRuleSets.filter((tag) => tag === BUILTIN_RULESET_GEOIP_CN) : []

  // 国内域名规则集（geosite-cn）排在 FakeIP 之前，确保国内直连站点拿到真实国内 IP
  if (domainSets.length) {
    rules.push({ rule_set: domainSets, server: SB_DNS_DOMESTIC })
  }

  /*
   * 境外内容域名必须显式命中境外 DNS（见 FOREIGN_CONTENT_DOMAIN_SUFFIX 的注释）。
   * 顺序：在 geosite-cn 之后（国内站点优先直连）、在 FakeIP 之前（不希望封面域名也拿 fake-ip
   * 后再被路由层绕一圈）。开了 fake-ip 时这里也给 fake-ip，由路由层按域名选出口；
   * 没开时直接走境外 DoH 拿真实 IP。
   */
  if (fakeIpEnabled && dns.fakeIpRange) {
    rules.push({ domain_suffix: FOREIGN_CONTENT_DOMAIN_SUFFIX, server: SB_DNS_FAKEIP })
  } else {
    rules.push({ domain_suffix: FOREIGN_CONTENT_DOMAIN_SUFFIX, server: SB_DNS_FOREIGN })
  }

  /*
   * 1.14 的 FakeIP 是一个普通 DNS server 类型，A/AAAA 查询交给它换回 fake IP，
   * 放在国内域名规则之后，只拦截境外与未知域名。
   */
  if (fakeIpEnabled && dns.fakeIpRange) {
    servers.push({
      tag: SB_DNS_FAKEIP,
      type: 'fakeip',
      inet4_range: dns.fakeIpRange,
      ...(dns.fakeIpv6Range ? { inet6_range: dns.fakeIpv6Range } : {}),
    })
    rules.push({ query_type: ['A', 'AAAA'], server: SB_DNS_FAKEIP })
  }

  if (pureIpSets.length) {
    /*
     * 纯 IP 规则集必须 match_response，且 match_response 只在「已经取到响应」后有值。
     * 之前 evaluate 先走 dns-foreign（detour 到主代理组）：节点一抖，所有未命中 geosite-cn
     * 的域名（包括国内/公司域名和测速前的域名）都会跟着 DNS 504，把单点抖动放大成全网断连。
     * 改为先用直连稳定的 dns-domestic 做 evaluate：命中 geoip-cn 直接返回国内结果，
     * 其余非国内 IP 再交给最后的 dns-foreign 防污染解析，彻底切断「节点抖 -> DNS 全挂」的死锁。
     */
    rules.push({ action: 'evaluate', server: SB_DNS_DOMESTIC })
    rules.push({ match_response: true, rule_set: pureIpSets, action: 'route', server: SB_DNS_DOMESTIC })
  }
  rules.push({ server: SB_DNS_FOREIGN })
  return {
    servers,
    rules,
    final: SB_DNS_FOREIGN,
    // independent_cache 在 1.14 已弃用（1.16 移除），默认行为即可，不再显式设置
  }
}

function buildTunInbound(tun: TunConfig): Json {
  return {
    type: 'tun',
    tag: SB_TUN_IN,
    address: [TUN_ADDRESS_V4, TUN_ADDRESS_V6],
    mtu: tun.mtu ?? 9000,
    auto_route: tun.autoRoute,
    strict_route: tun.strictRoute,
    stack: tun.stack || 'mixed',
    /*
     * 1.14 新增：hijack 会在 Apple 平台设置 utun 接口的原生 DNS 并劫持 :53。
     * 不写时默认值也是 hijack（auto_route 开着），但显式写出来 + 显式 dns_address 能保证
     * 升级到 /28 这类改动时地址不跟着前缀长度漂移。disabled 时系统仍用路由器 DNS，
     * 也就是上面注释里「封面解析到 Facebook 段」的老问题。
     */
    dns_mode: 'hijack',
    dns_address: [TUN_DNS_V4, TUN_DNS_V6],
    // 1.14 的 TUN inbound 不再接受 auto_detect_interface（挪到 route 层），这里不能写，否则 decode 失败
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 构建 TUN「仅代理指定应用（白名单）」时的直连放行规则。
 *
 * 为什么放在 ip_is_private 之后、clash_mode / 自定义规则之前：
 * macOS 普通 utun 无法在网卡层按进程过滤流量，所有非局域网流量都会进 tun-in；
 * 用一条 `inbound: [tun-in]` 且「进程不在白名单中」-> `direct` 的逻辑规则，
 * 让非白名单应用在内核入口立刻直连放行，不走代理节点、不吃全局/自定义规则，
 * 同时不影响经由系统代理（mixed-in）进入的浏览器流量。
 *
 * 为什么用 De Morgan 展开 `!(A || B) == (!A && !B)`：
 * sing-box 同一规则对象的多个字段是 AND 关系，把 process_name 与 process_path_regex
 * 拆成同级取反条件放进外层 logical-and，既无需多层嵌套，又能同时兼容进程名与 .app 路径前缀。
 */
function buildTunWhitelistBypassRule(tun: TunConfig): Json | null {
  if (tun.appMode !== 'whitelist') return null
  const active = (tun.appWhitelist ?? []).filter((item) => item && item.enabled !== false && item.value.trim())
  const processNames: string[] = []
  const pathRegexes: string[] = []
  for (const item of active) {
    const raw = item.value.trim()
    if (item.matchType === 'path') {
      const normalized = raw.replace(/[\\/]+$/, '')
      if (!normalized) continue
      // 锚定前缀并允许后续子路径：/Applications/Gemini.app 会自动覆盖主进程与所有 Helper 子进程
      pathRegexes.push(`^${escapeRegExp(normalized)}([\\/]|$)`)
    } else {
      processNames.push(raw)
    }
  }
  if (!processNames.length && !pathRegexes.length) {
    // 开启了白名单模式但尚未添加任何启用应用：TUN 通道全部直连，避免误代理其他应用
    return { inbound: [SB_TUN_IN], outbound: SB_DIRECT }
  }
  const conditions: Json[] = [{ inbound: [SB_TUN_IN] }]
  if (processNames.length) conditions.push({ process_name: processNames, invert: true })
  if (pathRegexes.length) conditions.push({ process_path_regex: pathRegexes, invert: true })
  return {
    type: 'logical',
    mode: 'and',
    rules: conditions,
    outbound: SB_DIRECT,
  }
}

/* ---------------- 规则 ---------------- */

const CN_TLD = /\.(cn|xn--fiqs8s|com\.cn|net\.cn|org\.cn|gov\.cn|edu\.cn)$/i

/** 规则集 tag → 实际可用的规则集 tag（只保留 profile 里启用的） */
function enabledRuleSetTags(ruleSets: RuleSetConfig[]): Set<string> {
  return new Set(ruleSets.filter((item) => item.enabled && item.tag).map((item) => item.tag))
}

export function compileRule(rule: ProxyRule, ruleSetTags: Set<string>, rejectGroups?: Set<string>): Json | null {
  if (!rule.enabled) return null
  const value = (rule.value ?? '').trim()
  const target = resolveOutboundTag(rule.target)
  if (rule.type === 'FINAL') return { final: target }
  if (!value || !rule.target) return null
  switch (rule.type) {
    case 'DOMAIN':
      return outboundRule({ domain: [value] }, target, rejectGroups)
    case 'DOMAIN-SUFFIX':
      return outboundRule({ domain_suffix: [value.replace(/^\./, '')] }, target, rejectGroups)
    case 'DOMAIN-KEYWORD':
      return outboundRule({ domain_keyword: [value] }, target, rejectGroups)
    case 'DOMAIN-REGEX':
      try {
        new RegExp(value)
      } catch {
        return null
      }
      return outboundRule({ domain_regex: [value] }, target, rejectGroups)
    case 'IP-CIDR':
      return outboundRule({ ip_cidr: [value] }, target, rejectGroups)
    case 'PROCESS-NAME':
      return outboundRule({ process_name: [value] }, target, rejectGroups)
    case 'RULE-SET':
      // 规则集被用户关了：规则静默失效（而不是让整份配置 check 失败）
      return ruleSetTags.has(value) ? outboundRule({ rule_set: [value] }, target, rejectGroups) : null
    default:
      return null
  }
}

/** 自定义规则里第一个 FINAL 之前的规则生效（FINAL 之后写什么都会被覆盖） */
function effectiveCustomRules(rules: ProxyRule[]): ProxyRule[] {
  const result: ProxyRule[] = []
  for (const rule of rules) {
    result.push(rule)
    if (rule.enabled && rule.type === 'FINAL') break
  }
  return result
}

function customFinal(rules: ProxyRule[]): ProxyRule | undefined {
  return rules.find((rule) => rule.enabled && rule.type === 'FINAL')
}

/*
 * 节点出站的拨号调优：只对 TCP 系协议开 TCP Fast Open，省掉每条新连接的一个 RTT。
 * 为什么限定协议：hysteria / tuic / wireguard 走 UDP，写了也没意义；
 * 节点自己已经写了该字段就尊重用户的设置。客户端开 TFO 在服务端不支持时会自动回退为普通握手。
 */
const TFO_OUTBOUND_TYPES = new Set(['vmess', 'vless', 'trojan', 'shadowsocks', 'shadowsocksr', 'socks', 'http', 'ssh', 'anytls', 'naive'])
function withDialTuning(outbound: Json): Json {
  if (!TFO_OUTBOUND_TYPES.has(String(outbound.type)) || 'tcp_fast_open' in outbound) return outbound
  return { ...outbound, tcp_fast_open: true }
}

/* ---------------- 主编译 ---------------- */

export function buildFromContext(ctx: BuildContext): BuiltConfig {
  const { profile, nodes, localPort } = ctx
  const groupTags = new Set(profile.policyGroups.map((group) => group.tag))
  const nodeTags = new Set(nodes.map(nodeTag))
  const tunEnabled = Boolean(profile.tun?.enabled)

  /* --- inbounds --- */
  const inbounds: Json[] = [{ type: 'mixed', tag: SB_MIXED_IN, listen: '127.0.0.1', listen_port: localPort }]
  if (tunEnabled) inbounds.push(buildTunInbound(profile.tun))

  /* --- 出站：节点 --- */
  const outbounds: Json[] = []
  const seenTags = new Set<string>()
  for (const node of nodes) {
    const tag = nodeTag(node)
    // 组 tag 和节点 tag 撞名时节点让位，否则 sing-box 启动会报 duplicate tag
    if (groupTags.has(tag) || seenTags.has(tag)) continue
    seenTags.add(tag)
    outbounds.push(withDialTuning({ ...node.outbound, tag }))
  }

  /* --- 出站：策略组（按 profile 顺序，允许组引用后面的组） --- */
  const mainGroupTag = profile.policyGroups.find((group) => group.tag === GROUP.main)?.tag ?? profile.policyGroups[0]?.tag ?? SB_DIRECT
  const groups: Json[] = []
  /**
   * 当前实际选定为 REJECT 的 selector 组集合（例如默认的「广告拦截」组）。
   * 指向这些组的路由规则会被直接编译成 `action: 'reject'`，绕过 sing-box 1.12+ 无 reject 出站的限制。
   */
  const rejectGroups = new Set<string>()
  for (const group of profile.policyGroups) {
    if (!group.tag || seenTags.has(group.tag)) continue
    seenTags.add(group.tag)
    // selector 展开全部节点 + 过滤；urltest / fallback 只接受节点，不能嵌套组（sing-box 限制）
    const expanded = expandGroupMembers(group, nodes, groupTags)
    const members =
      group.type === 'selector'
        ? expanded.filter((tag) => nodeTags.has(tag) || groupTags.has(tag) || tag === SB_DIRECT || tag === SB_REJECT)
        : expanded.filter((tag) => nodeTags.has(tag) || tag === SB_DIRECT || tag === SB_REJECT)
    // 空组在 sing-box 里不允许（urltest 至少要一个出站）；塞 direct 让它能启动
    const list = members.length ? members : [SB_DIRECT]
    if (group.type === 'selector') {
      const def = groupDefault(group, list, nodes)
      if (def === SB_REJECT) rejectGroups.add(group.tag)
      groups.push({
        type: 'selector',
        tag: group.tag,
        outbounds: list,
        default: def,
        // 换节点后旧连接跟着断开重连，否则浏览器会一直粘在旧出口上
        interrupt_exist_connections: true,
      })
    } else {
      groups.push({
        type: 'urltest',
        tag: group.tag,
        outbounds: list,
        url: group.url || DEFAULT_TEST_URL,
        interval: group.interval || '15m',
        // fallback 语义“按顺序用首个可用节点”：sing-box 没有原生 fallback，用超大容差的 urltest 近似——
        // 未出现更优结果超过容差就不换，当前节点测速失败才会切到后面的成员
        tolerance: group.type === 'fallback' ? 60000 : (group.tolerance ?? 150),
        // 自动测速切节点绝不强杀正在传输的活跃连接，避免每几分钟断流
        interrupt_exist_connections: false,
      })
    }
  }

  outbounds.push(...groups)
  /*
   * 1.14 不再有 type:'reject' 出站。用一个空的 predefined 占住 SB_REJECT 这个 tag：
   * 策略组成员要能引用「拒绝」选项、界面要能显示，而真正的拒绝发生在 route 规则动作上。
   * 空列表的 predefined 不匹配任何 dialer，运行时被选中会 fallback 到 direct，
   * 不会让整个选择组崩掉（真正的 REJECT 规则已经被改写成 action: 'reject'）。
   */
  outbounds.push(
    { type: 'direct', tag: SB_DIRECT },
    { type: 'direct', tag: SB_REJECT },
  )

  /* --- 规则集 --- */
  const ruleSets = profile.ruleSets.filter((item) => item.enabled && item.url)
  const ruleSetTags = enabledRuleSetTags(profile.ruleSets)
  /*
   * 首次启动核心还没监听代理，规则集只能直连拉；缓存到 cache.db 后离线也能用。
   * 不写这个字段时，1.14 会把规则集下载交给「默认出站」——首个出站是节点时，
   * 请求经节点 TLS 隧道出去，这类 URL 多半直接回 405/method not allowed，核心起来就 FATAL。
   * 指定直连的写法各版本不一致（用 1.13.0 / 1.13.12 / 1.14.2 / 1.14.8 的 check 实测）：
   * - 1.14.2+ 认 rule_set.http_client，但它不在 1.13 的 schema 里，写了 1.13 直接拒载；
   * - download_detour 是 1.11~1.14 通用的旧字段（会 WARN），1.16 才移除。
   * 所以用 download_detour；等 CORE_VERSION 上 1.16 再整体换成 http_client。
   */
  const ruleSetJson: Json[] = ruleSets.map((item) => ({
    type: 'remote',
    tag: item.tag,
    format: item.format || 'binary',
    url: item.url,
    download_detour: SB_DIRECT,
  }))
  // 同一个 tag 只允许一份 rule_set；profile 里重复的就丢弃后面的
  const uniqueRuleSets = ruleSetJson.filter((item, index) => ruleSetJson.findIndex((other) => other.tag === item.tag) === index)
  const cnRuleSetTags = uniqueRuleSets.map((item) => String(item.tag)).filter((tag) => tag === BUILTIN_RULESET_CN || tag === BUILTIN_RULESET_GEOIP_CN)
  const hasPrivateRuleSet = ruleSetTags.has(BUILTIN_RULESET_PRIVATE)

  /* --- 路由 --- */
  /*
   * 规则目标容错映射：历史配置或一键加规则可能写入去掉 emoji 前缀的组名（如「节点选择」），
   * 而真实出站 tag 带前缀（如「🚀 节点选择」），或指向已被删除的策略组。
   * 优先精确命中 → 其次按去掉前导符号/emoji 后的纯名称匹配 → 最后回退到主组/直连，
   * 避免单个脏规则导致 sing-box 启动/重载整份配置 FATAL「outbound not found」。
   */
  const stripLeadingDecor = (text: string) =>
    text.replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\s]+/u, '').trim()
  const fallbackOutbound = seenTags.has(mainGroupTag) ? mainGroupTag : SB_DIRECT
  const groupTagByPlain = new Map<string, string>()
  for (const group of profile.policyGroups) {
    if (!group.tag || !seenTags.has(group.tag)) continue
    const plain = stripLeadingDecor(group.tag)
    if (plain && !groupTagByPlain.has(plain)) groupTagByPlain.set(plain, group.tag)
  }
  const normalizeRuleTarget = (rawTarget: string): string => {
    const resolved = resolveOutboundTag(rawTarget)
    if (resolved === SB_DIRECT || resolved === SB_REJECT || seenTags.has(resolved)) return resolved
    const matched = groupTagByPlain.get(stripLeadingDecor(resolved))
    if (matched) return matched
    return fallbackOutbound
  }

  /*
   * 分流模式不再参与编译：global / direct 由下面 route.rules 里的 clash_mode 规则表达，
   * 内核运行时的模式决定这两条规则命不命中。好处是切模式永远走 Clash API 热切，
   * 不用重载、不断流；也顺带修掉了「配置按 direct 编译之后热切回 rule 却没有规则」的坑。
   */
  const finalTarget = (() => {
    const finalRule = customFinal(profile.customRules)
    if (finalRule) return normalizeRuleTarget(finalRule.target)
    // 默认兜底走「漏网之鱼」组，没有就主组
    if (seenTags.has(GROUP.final)) return GROUP.final
    return fallbackOutbound
  })()

  const proxyDetour = seenTags.has(GROUP.main) ? GROUP.main : SB_DIRECT
  // TUN 白名单模式下关闭 FakeIP：避免非白名单应用拿到 198.18.x.x 假 IP 影响内网/VPN/网银等，
  // 改由真实 IP DNS 分流 + sniff 识别域名，白名单应用照常走代理、其他应用直连无感。
  const tunWhitelistMode = tunEnabled && profile.tun?.appMode === 'whitelist'
  // TUN 下系统 DNS 被劫持进 sing-box，需要在 route 里把 DNS 查询截到内部解析器
  const useFakeIp = tunEnabled && !tunWhitelistMode && Boolean(profile.dns.fakeIpRange)
  const routeRules: Json[] = []
  if (tunEnabled) {
    routeRules.push({ action: 'sniff' })
    routeRules.push({ protocol: 'dns', action: 'hijack-dns' })
  }
  // 命中 DNS 规则里转给 fakeip 的查询本来就是走 fakeip，剩下的 DNS 请求全部交给境外/国内解析器
  if (tunEnabled) routeRules.push({ port: 53, action: 'hijack-dns' })
  routeRules.push({ ip_is_private: true, outbound: SB_DIRECT })
  if (hasPrivateRuleSet) {
    routeRules.push({ rule_set: [BUILTIN_RULESET_PRIVATE], outbound: SB_DIRECT })
  }
  const netBird = getNetBirdIntegration(profile.netbird)
  if (netBird.cidrs.length) routeRules.push({ ip_cidr: netBird.cidrs, outbound: SB_DIRECT })
  if (netBird.domains.length) routeRules.push({ domain_suffix: netBird.domains, outbound: SB_DIRECT })
  const netBirdApps = profile.netbird.enabled ? profile.netbird.appWhitelist ?? [] : []
  const tunForNetBird = profile.tun?.appMode === 'whitelist' && netBirdApps.length
    ? { ...profile.tun, appWhitelist: [...(profile.tun.appWhitelist ?? []), ...netBirdApps] }
    : profile.tun
  const tunBypassRule = tunEnabled ? buildTunWhitelistBypassRule(tunForNetBird) : null
  if (tunBypassRule) routeRules.push(tunBypassRule)
  /*
   * 全局 / 直连两种模式靠 clash_mode 规则表达。
   *
   * sing-box 的 Clash API 并不是自带三态的：只有 route.rules 里出现过 clash_mode，
   * /configs 的 mode-list 才会列出对应模式，PATCH /configs 也才会真的切。
   * 不写这两条时 mode-list 只有 ["rule"]，PATCH 照样回 204 —— 界面以为切成功了，
   * 内核其实一直按规则分流（1.14.2 实测，curl 经代理的出口跟着变）。
   * 另外 clash_api.default_mode 必须保持 rule：mode-list 是「default_mode ∪ 规则里的
   * clash_mode」，默认模式一旦是 global / direct，rule 就不在列表里，再也热切不回来。
   * 顺序放在 ip_is_private 之后：全局模式下局域网 / 回环仍然直连，不会把本机流量丢进节点。
   */
  routeRules.push({ clash_mode: 'global', outbound: seenTags.has(mainGroupTag) ? mainGroupTag : SB_DIRECT })
  routeRules.push({ clash_mode: 'direct', outbound: SB_DIRECT })

  for (const rule of effectiveCustomRules(profile.customRules)) {
    if (rule.type === 'FINAL') continue
    const normalizedRule = rule.target ? { ...rule, target: normalizeRuleTarget(rule.target) } : rule
    const compiled = compileRule(normalizedRule, ruleSetTags, rejectGroups)
    if (compiled && !('final' in compiled)) routeRules.push(compiled)
  }
  // 国内直连（对齐 Surge/Clash 的 no-resolve 最佳实践）：
  // 1) geosite-cn 按域名直接命中，零 DNS 延迟；
  // 2) geoip-cn 仅匹配纯 IP 连接，不再对未命中的境外域名强行本地 resolve（否则每个海外域名
  //    都要先走国内 DoH -> 判非 CN -> 绕代理查境外 DoH -> 再建连，既翻倍延迟又放大断流）；
  //    未命中规则的境外域名直接落到 final 交给远端节点做 Remote DNS 解析。
  if (ruleSetTags.has(BUILTIN_RULESET_CN)) {
    routeRules.push({ rule_set: [BUILTIN_RULESET_CN], outbound: SB_DIRECT })
  }
  if (ruleSetTags.has(BUILTIN_RULESET_GEOIP_CN)) {
    routeRules.push({ rule_set: [BUILTIN_RULESET_GEOIP_CN], outbound: SB_DIRECT })
  }

  // 兜底是 REJECT（或指向选中 REJECT 的组）时用末位 reject 动作规则表达
  const finalIsReject = finalTarget === SB_REJECT || rejectGroups.has(finalTarget)
  if (finalIsReject) routeRules.push({ action: 'reject' })

  const dnsConfig = buildDnsConfig(
    profile.dns,
    useFakeIp,
    proxyDetour,
    cnRuleSetTags,
    hasPrivateRuleSet,
    netBird.domains,
    netBird.dnsServers,
  )

  const config: Json = {
    log: { level: 'info', timestamp: true },
    dns: dnsConfig,
    inbounds,
    outbounds,
    route: {
      rules: routeRules,
      rule_set: uniqueRuleSets,
      // 兜底目标若是 REJECT：1.14 没有 reject 出站，只能追加一条末位 reject 动作规则
      ...(finalIsReject ? {} : { final: finalTarget }),
      auto_detect_interface: true,
      // 1.11.0 起节点域名解析必须显式指定解析器；走直连 UDP DNS 避开 DoH 握手开销
      default_domain_resolver: SB_DNS_RESOLVER,
    },
    experimental: {
      clash_api: {
        external_controller: `127.0.0.1:${CLASH_API_PORT}`,
        secret: CLASH_API_SECRET,
        // 必须恒为 rule（不能跟着 store 里的分流模式走）：mode-list = default_mode ∪ 规则里的
        // clash_mode，默认模式一旦是 global / direct，rule 就从列表里消失、再也热切不回来。
        // 用户上次选的非 rule 模式由 core.spawnCore 在内核起来后 PATCH 回去。
        default_mode: 'rule',
      },
      /*
       * 必须给出 path：只写 enabled 时内核把 cache.db 写进「进程工作目录」，
       * 打包后的应用工作目录是 /（只读），启动直接 FATAL「read-only file system」。
       * 与 core.ts 的 coreDir() 一致，放在 userData/proxy-core 下（启动前的缓存清理也覆盖它）。
       */
      cache_file: {
        enabled: true,
        path: join(app.getPath('userData'), 'proxy-core', 'cache.db'),
      },
    },
  }
  return { config, groupTags: new Set(profile.policyGroups.map((group) => group.tag)), nodeTags }
}

export function buildConfig(store: Store): Json {
  return buildFromContext(currentContext(store)).config
}

export function buildConfigFor(store: Store): BuiltConfig {
  return buildFromContext(currentContext(store))
}

/* ---------------- 规则命中测试 ---------------- */

/*
 * 需要在本地离线判断「是否国内域名」的知名列表。远程 .srs 没法在进程里同步解析，
 * 规则测试器只能对这些高频域名做近似 —— 结果里 rule 会标注是「规则集（离线近似）」，
 * 免得用户以为和运行态 100% 一致。
 */
const CN_DOMAINS = new Set([
  'baidu.com', 'qq.com', 'weixin.qq.com', 'tencent.com', 'taobao.com', 'tmall.com', 'alipay.com',
  'jd.com', 'bilibili.com', 'b23.tv', 'douyin.com', 'weibo.com', 'sina.com.cn', '163.com',
  '126.com', '126.net', 'iqiyi.com', 'youku.com', 'toutiao.com', 'zhihu.com', 'xiaohongshu.com',
  'meituan.com', 'dianping.com', 'pinduoduo.com', 'ctrip.com', '12306.cn', 'alibaba.com',
  'aliyun.com', 'aliyuncs.com', 'alicdn.com', 'huawei.com', 'xiaomi.com', 'mi.com', 'oppo.com',
  'vivo.com', 'bytedance.com', 'bytecdn.cn', 'gtimg.com', 'qpic.cn', 'qcloud.com', 'cnbeta.com',
  'csdn.net', 'gitee.com', 'sogou.com', 'sohu.com', 'ifeng.com', 'ximalaya.com', 'netease.com',
  'miui.com', 'hdslb.com', 'douban.com', 'weread.qq.com', 'kuaishou.com', 'wps.cn', 'dingtalk.com',
  'feishu.cn', 'larksuite.com', 'amap.com', 'autonavi.com', 'baidupcs.com', 'bdstatic.com',
  'map.baidu.com', 'pan.baidu.com', 'tieba.baidu.com', 'microsoft.cn', 'cnblogs.com',
])

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-f:]+$/i

function isIp(input: string): boolean {
  return IPV4.test(input) || (input.includes(':') && IPV6.test(input) && /:/.test(input))
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

function ipInCidr(ip: string, cidr: string): boolean {
  if (!IPV4.test(ip)) return false
  const [network, bitsRaw] = cidr.split('/')
  const bits = Number(bitsRaw ?? 32)
  const ipInt = ipv4ToInt(ip)
  const netInt = ipv4ToInt(network)
  if (ipInt == null || netInt == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false
  if (bits === 0) return true
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return (ipInt & mask) === (netInt & mask)
}

function isPrivateIp(ip: string): boolean {
  return ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10'].some((cidr) => ipInCidr(ip, cidr))
}

function stripPort(value: string): string {
  const text = value.trim()
  if (IPV4.test(text)) return text
  const withPort = text.match(/^([^:/]+):(\d{1,5})$/)
  if (withPort && !text.includes('://')) return withPort[1]
  return text.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').toLowerCase()
}

function domainMatches(domain: string, pattern: string): boolean {
  return domain === pattern || domain.endsWith(`.${pattern}`)
}

function ruleMatches(rule: ProxyRule, input: { domain: string; ip: string; process: string }): boolean {
  const value = (rule.value ?? '').trim()
  if (!value) return false
  if (rule.type === 'DOMAIN') return Boolean(input.domain) && input.domain === value.toLowerCase()
  if (rule.type === 'DOMAIN-SUFFIX') return Boolean(input.domain) && domainMatches(input.domain, value.toLowerCase().replace(/^\./, ''))
  if (rule.type === 'DOMAIN-KEYWORD') return Boolean(input.domain) && input.domain.includes(value.toLowerCase())
  if (rule.type === 'DOMAIN-REGEX') {
    const regex = safeRegex(value)
    return Boolean(regex && input.domain && regex.test(input.domain))
  }
  if (rule.type === 'IP-CIDR') return Boolean(input.ip) && ipInCidr(input.ip, value)
  if (rule.type === 'PROCESS-NAME') return Boolean(input.process) && (input.process === value || input.process.toLowerCase() === value.toLowerCase() || stripPort(input.process).endsWith(value.toLowerCase()))
  return false
}

function isCnDomain(domain: string): boolean {
  if (!domain) return false
  if (CN_TLD.test(domain)) return true
  for (const root of CN_DOMAINS) {
    if (domainMatches(domain, root)) return true
  }
  return false
}

/**
 * 沿「组 → 选中项」一路解析到最终落地：
 * - selector 有 default（profile 的 selected 或首个成员）就继续往下
 * - urltest / fallback 的结果只有运行时才知道，解析到这里就停，resolved 返回组 tag
 * 返回 chain（含起点组本身）和最终 resolved。
 */
export function resolveChain(target: string, profile: ProxyProfile, nodes: ProxyNode[]): { chain: string[]; resolved: string } {
  const groups = new Map(profile.policyGroups.map((group) => [group.tag, group]))
  const groupTags = new Set(groups.keys())
  const byTag = new Map(nodes.map((node) => [nodeTag(node), node]))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const chain: string[] = []
  const visited = new Set<string>()
  let current = resolveOutboundTag(target)

  const nodeLabel = (tag: string): string => {
    const node = byTag.get(tag) ?? byId.get(tag)
    return node ? node.name : tag
  }

  while (current) {
    if (current === SB_DIRECT || current === SB_REJECT) {
      chain.push(current === SB_DIRECT ? 'DIRECT' : 'REJECT')
      return { chain, resolved: chain[chain.length - 1] }
    }
    const node = byTag.get(current) ?? byId.get(current)
    if (node) {
      chain.push(node.name)
      return { chain, resolved: node.name }
    }
    const group = groups.get(current)
    if (!group || visited.has(current)) {
      // 不认识的 target（组被删了等）：原样返回，界面能看到问题
      chain.push(current)
      return { chain, resolved: current }
    }
    visited.add(current)
    chain.push(group.tag)
    if (group.type !== 'selector') {
      // 自动组：运行时才知道最终节点
      return { chain, resolved: group.tag }
    }
    const members = expandGroupMembers(group, nodes, groupTags)
    const next = groupDefault({ ...group, members: members }, members, nodes)
    if (!next) return { chain, resolved: group.tag }
    current = next
  }
  return { chain, resolved: chain[chain.length - 1] ?? target }
}

/**
 * 规则命中模拟器（纯离线、确定性）。
 * 顺序与 buildFromContext 的 route.rules 严格一致：
 *   内置私有网段 → 用户规则（按列表顺序，FINAL 之前的）→ 国内规则集（离线近似）→ FINAL
 * 直连 / 全局模式下不模拟自定义规则：实际运行中它们根本不会生效。
 */
export function testRule(store: Store, input: { value: string; kind?: 'domain' | 'ip' | 'process' }): RuleMatchResult {
  const ctx = currentContext(store)
  const { profile, nodes, routeMode } = ctx
  const rawValue = (input?.value ?? '').trim()
  const kind = input?.kind ?? (isIp(rawValue) || isIp(stripPort(rawValue)) ? 'ip' : 'domain')
  const domain = kind === 'domain' ? stripPort(rawValue).toLowerCase() : ''
  const ip = kind === 'ip' ? stripPort(rawValue) : ''
  const process = kind === 'process' ? rawValue : ''

  const describe = (rule: ProxyRule): string => `${rule.type},${rule.value}`
  const result = (rule: string, target: string): RuleMatchResult => {
    const resolved = resolveChain(target, profile, nodes)
    return { rule, target: resolveOutboundTag(target), resolved: resolved.resolved, chain: resolved.chain }
  }

  if (!rawValue) {
    return result('FINAL', customFinal(profile.customRules)?.target ?? GROUP.final)
  }

  // 1) 私有网段永远直连
  if (ip && (isPrivateIp(ip) || ip === '::1' || ip === 'fe80::1')) {
    const resolved = resolveChain(SB_DIRECT, profile, nodes)
    return { rule: 'IP-IS-PRIVATE', target: SB_DIRECT, resolved: resolved.resolved, chain: resolved.chain }
  }

  if (routeMode === 'direct') {
    const resolved = resolveChain(SB_DIRECT, profile, nodes)
    return { rule: 'MODE:DIRECT', target: SB_DIRECT, resolved: resolved.resolved, chain: resolved.chain }
  }

  if (routeMode === 'global') {
    return result('MODE:GLOBAL', GROUP.main)
  }

  // 2) 自定义规则
  const custom = effectiveCustomRules(profile.customRules)
  for (const rule of custom) {
    if (!rule.enabled || rule.type === 'FINAL') continue
    if (rule.type === 'RULE-SET') {
      // 远程规则集无法离线匹配；仅当输入是域名时用内置近似列表判断
      const isCnSet = rule.value === BUILTIN_RULESET_CN || rule.value === BUILTIN_RULESET_GEOIP_CN
      if (isCnSet && domain && isCnDomain(domain)) {
        return result(`${describe(rule)}（离线近似）`, rule.target)
      }
      continue
    }
    // 规则类型与输入类型不匹配时直接跳过（和 sing-box 运行态一致）
    if (domain && (rule.type === 'IP-CIDR' || rule.type === 'PROCESS-NAME')) continue
    if (process && rule.type !== 'PROCESS-NAME') continue
    if (ip && rule.type !== 'IP-CIDR') continue
    if (ruleMatches(rule, { domain, ip, process })) return result(describe(rule), rule.target)
  }

  // 3) 内置国内规则集
  if (ruleModeHasCnRuleSet(profile) && domain && isCnDomain(domain)) {
    const resolved = resolveChain(SB_DIRECT, profile, nodes)
    return { rule: 'RULE-SET,geosite-cn（离线近似）', target: SB_DIRECT, resolved: resolved.resolved, chain: resolved.chain }
  }

  // 4) FINAL
  const finalRule = customFinal(profile.customRules)
  if (finalRule) return result('FINAL', finalRule.target)
  const target = profile.policyGroups.some((group) => group.tag === GROUP.final) ? GROUP.final : GROUP.main
  return result('FINAL', target)
}

function ruleModeHasCnRuleSet(profile: ProxyProfile): boolean {
  const hasBuiltin = profile.ruleSets.some((item) => item.enabled && (item.tag === BUILTIN_RULESET_CN || item.tag === BUILTIN_RULESET_GEOIP_CN))
  // 用户自定义的 FINAL 写在规则集之前时，内建规则集不会生效
  const finalIndex = profile.customRules.findIndex((rule) => rule.enabled && rule.type === 'FINAL')
  return hasBuiltin && finalIndex < 0
}
