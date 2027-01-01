/*
 * 代理子系统的持久化中心。
 *
 * 所有 Profile / 订阅 / 节点 / 规则都通过这里读写，其他模块（parser / configBuilder /
 * index …）只拿本模块导出的函数，不直接碰 electron-store 的 key。
 *
 * 旧版（electron/proxyClient.ts）的数据迁移放在 ensureMigrated()：旧模型只有一串
 * 分享链接（proxy-client-nodes）+ 当前选中节点 + 端口 + 分流模式，升级后统一搬进
 * 「本地节点」分组 + 默认 Profile，保证用户升级后节点还在、系统代理不用重配。
 */
import { createHash, randomBytes } from 'crypto'
import type Store from 'electron-store'
import { isPseudoNode } from './parser'
import type {
  DnsConfig,
  MitmConfig,
  NetBirdConfig,
  PolicyGroup,
  ProxyConfigSummary,
  ProxyProfile,
  ProxyNode,
  ProxyProtocol,
  ProxyRule,
  ProxyRouteMode,
  RuleSetConfig,
  SubscriptionSource,
  TunConfig,
} from './types'

const KEYS = {
  profiles: 'proxy-profiles',
  subscriptions: 'proxy-subscriptions',
  nodes: 'proxy-nodes',
  activeProfile: 'proxy-active-profile',
  routeMode: 'proxy-route-mode',
  localPort: 'proxy-local-port',
  autoStart: 'proxy-auto-start',
  migrated: 'proxy-v2-migrated',
  // 旧版 key：迁移完保留不动，方便回退排查
  legacyNodes: 'proxy-client-nodes',
  legacyActive: 'proxy-client-active-node',
  legacyPort: 'proxy-client-local-port',
  legacyMode: 'proxy-client-route-mode',
} as const

/**
 * 默认混合端口。以前用 7890，但这台机器上 Surge/Clash 这类客户端默认也抢 7890，
 * 内核会因为端口被占直接起不来（而且用户往往开着我们这个又开着别的客户端）。
 * 取 7891 这种紧邻端口既好记，又能避开最常见的冲突；用户在设置里仍可改。
 */
export const DEFAULT_LOCAL_PORT = 7891
export const CLASH_API_PORT = 19090
/*
 * Clash API 口令每次启动随机生成：固定口令时本机任何进程都能读连接、切节点、关代理。
 * 只在主进程内使用（configBuilder 写进内核配置，clashApi / trafficStats 带它请求），
 * 不需要持久化：内核每次都由本进程拉起并读到同一个值。
 */
export const CLASH_API_SECRET = randomBytes(16).toString('hex')
export const LOCAL_SOURCE_ID = 'local'

/* ---------------- 默认模板 ---------------- */

export const DEFAULT_DNS: DnsConfig = {
  domestic: 'https://223.5.5.5/dns-query',
  foreign: 'https://1.1.1.1/dns-query',
  fakeIpRange: '198.18.0.0/15',
  fakeIpv6Range: 'fc00::/18',
  useRuleSet: true,
}

export const DEFAULT_NETBIRD: NetBirdConfig = {
  enabled: true,
  cidrs: [],
  domains: [],
  dnsServers: [],
  appWhitelist: [],
}

export const DEFAULT_MITM: MitmConfig = {
  enabled: false,
  hostnames: ['*.example.com'],
  urlRewrites: [],
  headerRewrites: [],
  mapLocals: [],
  maxBodyBytes: 2 * 1024 * 1024,
}

export const DEFAULT_TUN: TunConfig = {
  enabled: false,
  autoRoute: true,
  strictRoute: false,
  stack: 'mixed',
}

export const BUILTIN_RULESET_PRIVATE = 'geosite-private'
export const BUILTIN_RULESET_CN = 'geosite-cn'
export const BUILTIN_RULESET_GEOIP_CN = 'geoip-cn'
export const BUILTIN_RULESET_AI = 'geosite-category-ai-!cn'
export const BUILTIN_RULESET_YOUTUBE = 'geosite-youtube'
export const BUILTIN_RULESET_NETFLIX = 'geosite-netflix'
export const BUILTIN_RULESET_DISNEY = 'geosite-disney'
export const BUILTIN_RULESET_SPOTIFY = 'geosite-spotify'
export const BUILTIN_RULESET_TELEGRAM = 'geosite-telegram'
export const BUILTIN_RULESET_GEOIP_TELEGRAM = 'geoip-telegram'
export const BUILTIN_RULESET_GITHUB = 'geosite-github'
export const BUILTIN_RULESET_APPLE = 'geosite-apple'
export const BUILTIN_RULESET_ADS = 'geosite-category-ads-all'

export const DEFAULT_RULESETS: RuleSetConfig[] = [
  {
    id: BUILTIN_RULESET_PRIVATE,
    tag: BUILTIN_RULESET_PRIVATE,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-private.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_CN,
    tag: BUILTIN_RULESET_CN,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-cn.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_GEOIP_CN,
    tag: BUILTIN_RULESET_GEOIP_CN,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set/geoip-cn.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_ADS,
    tag: BUILTIN_RULESET_ADS,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-category-ads-all.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_AI,
    tag: BUILTIN_RULESET_AI,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-category-ai-!cn.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_YOUTUBE,
    tag: BUILTIN_RULESET_YOUTUBE,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-youtube.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_NETFLIX,
    tag: BUILTIN_RULESET_NETFLIX,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-netflix.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_DISNEY,
    tag: BUILTIN_RULESET_DISNEY,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-disney.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_SPOTIFY,
    tag: BUILTIN_RULESET_SPOTIFY,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-spotify.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_TELEGRAM,
    tag: BUILTIN_RULESET_TELEGRAM,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-telegram.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_GEOIP_TELEGRAM,
    tag: BUILTIN_RULESET_GEOIP_TELEGRAM,
    url: 'https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geoip/telegram.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_GITHUB,
    tag: BUILTIN_RULESET_GITHUB,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-github.srs',
    format: 'binary',
    enabled: true,
  },
  {
    id: BUILTIN_RULESET_APPLE,
    tag: BUILTIN_RULESET_APPLE,
    url: 'https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-apple.srs',
    format: 'binary',
    enabled: true,
  },
]

/** 组 tag 与内置出站名。规则 target 直接写这些字符串 */
export const GROUP = {
  main: '🚀 节点选择',
  auto: '⚡ 自动测速',
  ai: '🤖 AI 服务',
  stream: '🎬 流媒体',
  apple: '🍎 Apple & 开发',
  adblock: '🛑 广告拦截',
  final: '🐟 漏网之鱼',
} as const

const REGION_NAME_MAP: Record<string, string> = {
  HK: '香港', TW: '台湾', JP: '日本', SG: '新加坡', KR: '韩国', US: '美国',
  UK: '英国', GB: '英国', DE: '德国', MY: '马来西亚', CA: '加拿大', AU: '澳洲',
  FR: '法国', NL: '荷兰', RU: '俄罗斯', IN: '印度', TR: '土耳其', TH: '泰国',
}

/** 隐式地区自动测速组 tag（不占顶栏卡片，切到对应地区分类时作为首个卡片出现） */
export function regionAutoTag(code: string): string {
  const upper = code.toUpperCase()
  return `⚡ ${REGION_NAME_MAP[upper] ?? upper}自动`
}

export const REGION_AUTO_ID_PREFIX = 'grp-region-'

export const OUTBOUND_DIRECT = 'DIRECT'
export const OUTBOUND_REJECT = 'REJECT'

export const DEFAULT_POLICY_GROUPS: PolicyGroup[] = [
  {
    id: 'grp-main',
    tag: GROUP.main,
    icon: '🚀',
    type: 'selector',
    selected: GROUP.auto,
    members: [GROUP.auto, GROUP.main /* 占位，编译时会展开为全部节点 */],
  },
  {
    id: 'grp-auto',
    tag: GROUP.auto,
    icon: '⚡',
    type: 'urltest',
    members: [],
    url: 'http://cp.cloudflare.com/generate_204',
    interval: '15m',
    tolerance: 150,
  },
  {
    id: 'grp-ai',
    tag: GROUP.ai,
    icon: '🤖',
    type: 'selector',
    selected: GROUP.main,
    members: [GROUP.main, GROUP.auto, OUTBOUND_DIRECT],
  },
  {
    id: 'grp-stream',
    tag: GROUP.stream,
    icon: '🎬',
    type: 'selector',
    selected: GROUP.main,
    members: [GROUP.main, GROUP.auto, OUTBOUND_DIRECT],
  },
  {
    id: 'grp-apple',
    tag: GROUP.apple,
    icon: '🍎',
    type: 'selector',
    selected: OUTBOUND_DIRECT,
    members: [OUTBOUND_DIRECT, GROUP.main, GROUP.auto],
  },
  {
    id: 'grp-adblock',
    tag: GROUP.adblock,
    icon: '🛑',
    type: 'selector',
    selected: OUTBOUND_REJECT,
    members: [OUTBOUND_REJECT, OUTBOUND_DIRECT],
  },
  {
    id: 'grp-final',
    tag: GROUP.final,
    icon: '🐟',
    type: 'selector',
    selected: GROUP.main,
    members: [GROUP.main, OUTBOUND_DIRECT],
  },
]

export const DEFAULT_CUSTOM_RULES: ProxyRule[] = [
  // 广告拦截：优先拦截广告与追踪域名，具体放行/拒绝由「广告拦截」策略组选中项决定
  { id: 'def-rs-ads', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_ADS, target: GROUP.adblock, comment: '广告与追踪拦截' },
  // AI 服务：覆盖 OpenAI / Claude / Gemini / Perplexity / Cursor / Grok 等全量境外 AI 域名
  { id: 'def-rs-ai', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_AI, target: GROUP.ai, comment: 'AI 服务全量规则集' },
  // 流媒体
  { id: 'def-rs-youtube', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_YOUTUBE, target: GROUP.stream, comment: 'YouTube' },
  { id: 'def-rs-netflix', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_NETFLIX, target: GROUP.stream, comment: 'Netflix' },
  { id: 'def-rs-disney', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_DISNEY, target: GROUP.stream, comment: 'Disney+' },
  { id: 'def-rs-spotify', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_SPOTIFY, target: GROUP.stream, comment: 'Spotify' },
  // Telegram（含直连 IP 段，避免语音/图片走漏）
  { id: 'def-rs-tg-domain', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_TELEGRAM, target: GROUP.main, comment: 'Telegram 域名' },
  { id: 'def-rs-tg-ip', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_GEOIP_TELEGRAM, target: GROUP.main, comment: 'Telegram IP 段' },
  // GitHub 默认走代理节点（国内直连经常超时或极慢）
  { id: 'def-rs-github', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_GITHUB, target: GROUP.main, comment: 'GitHub' },
  // Apple 服务默认直连，如需海外区下载可在策略组一键切代理
  { id: 'def-rs-apple', enabled: true, type: 'RULE-SET', value: BUILTIN_RULESET_APPLE, target: GROUP.apple, comment: 'Apple 服务' },
]

/* ---------------- 基础读写 ---------------- */

function uid(prefix: string): string {
  return `${prefix}-${createHash('sha1').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 12)}`
}

export function listProfiles(store: Store): ProxyProfileRecord[] {
  return (store.get(KEYS.profiles, []) as ProxyProfileRecord[]) ?? []
}

/** 与 types.ProxyProfile 同构；store 内部用别名，读起来短一些 */
export type ProxyProfileRecord = ProxyProfile

export function listSubscriptions(store: Store): SubscriptionSource[] {
  return (store.get(KEYS.subscriptions, []) as SubscriptionSource[]) ?? []
}

export function listNodes(store: Store): ProxyNode[] {
  return (store.get(KEYS.nodes, []) as ProxyNode[]) ?? []
}

export function listLocalNodes(store: Store): ProxyNode[] {
  return listNodes(store).filter((node) => node.sourceId === LOCAL_SOURCE_ID)
}

/** 仅返回当前配置档已启用订阅（以及本地手动导入）的节点 */
export function filterNodesForProfile(nodes: ProxyNode[], profile?: ProxyProfile | null): ProxyNode[] {
  if (!profile) return nodes
  const allowed = new Set(profile.subscriptionIds ?? [])
  return nodes.filter((node) => node.sourceId === LOCAL_SOURCE_ID || allowed.has(node.sourceId))
}

export function replaceNodes(store: Store, nodes: ProxyNode[]): void {
  store.set(KEYS.nodes, nodes)
}

export function upsertNodes(store: Store, incoming: ProxyNode[]): ProxyNode[] {
  const existing = listNodes(store)
  const byId = new Map(existing.map((node) => [node.id, node]))
  for (const node of incoming) byId.set(node.id, node)
  const next = [...byId.values()]
  replaceNodes(store, next)
  return next
}

export function addLocalNodes(store: Store, nodes: ProxyNode[]): ProxyNode[] {
  const local = listLocalNodes(store)
  const existingIds = new Set(local.map((node) => node.id))
  return upsertNodes(
    store,
    nodes.filter((node) => !existingIds.has(node.id)).map((node) => ({ ...node, sourceId: LOCAL_SOURCE_ID })),
  )
}

export function removeNodeById(store: Store, id: string): void {
  const node = listNodes(store).find((item) => item.id === id)
  replaceNodes(store, listNodes(store).filter((item) => item.id !== id))
  if (node && node.sourceId === LOCAL_SOURCE_ID) {
    for (const profile of listProfiles(store)) {
      if (profile.localNodeIds.includes(id)) profile.localNodeIds = profile.localNodeIds.filter((item) => item !== id)
    }
  }
  // 订阅节点被删时同步订阅的节点计数
  if (node && node.sourceId !== LOCAL_SOURCE_ID) {
    const subs = listSubscriptions(store)
    const target = subs.find((sub) => sub.id === node.sourceId)
    if (target) {
      target.nodeCount = listNodes(store).filter((item) => item.sourceId === target.id).length
      store.set(KEYS.subscriptions, subs)
    }
  }
}

export function findNodeByTag(store: Store, tag: string): ProxyNode | undefined {
  return listNodes(store).find((node) => nodeTag(node) === tag || node.id === tag)
}

/** 节点在 sing-box 里的出站 tag：用 id 而非名字，名字可能重复或有特殊字符 */
export function nodeTag(node: ProxyNode): string {
  return `node-${node.id}`
}

/**
 * 机场订阅里常混着「剩余流量 / 套餐到期 / 官网」这类说明行，它们不是节点。
 * 旧版迁移时没有过滤，会以 vless 之类的空链接混进节点表、在策略组里显示成假节点。
 *
 * 判定统一交给 parser.isPseudoNode：这里原本自己维护一份正则，两边已经出现了偏差
 * （parser 认「有效期 / 套餐 / 订阅 / 获取」，这里不认），结果就是 parser 在导入时
 * 拦掉的说明行，只要已经躺在节点表里就永远清不掉 —— purgePseudoNodes 用的正是这里。
 */
export function isPseudoNodeName(name: string): boolean {
  return isPseudoNode(name)
}

/**
 * 清掉节点表里已经是伪节点的条目（迁移遗留 / 手工导入漏过滤）。
 * 返回被删的数量，调用方据此决定要不要重载内核。
 * 订阅重新同步时会用 parser 过滤，所以这里只管「已经躺在表里」的脏数据。
 */
export function purgePseudoNodes(store: Store): number {
  const nodes = listNodes(store)
  const real = nodes.filter((node) => !isPseudoNodeName(node.name))
  const removed = nodes.length - real.length
  if (removed > 0) replaceNodes(store, real)
  return removed
}

/* ---------------- Profile ---------------- */

export function activeProfile(store: Store): ProxyProfileRecord | null {
  const profiles = listProfiles(store)
  const id = (store.get(KEYS.activeProfile) as string | undefined) ?? profiles[0]?.id
  return profiles.find((profile) => profile.id === id) ?? profiles[0] ?? null
}

export function setActiveProfile(store: Store, id: string): void {
  if (!listProfiles(store).some((profile) => profile.id === id)) throw new Error('找不到该配置')
  store.set(KEYS.activeProfile, id)
}

export function createProfile(store: Store, name: string): ProxyProfileRecord {
  const profiles = listProfiles(store)
  const profile: ProxyProfileRecord = {
    id: uid('prof'),
    name: name.trim() || `配置 ${profiles.length + 1}`,
    updatedAt: Date.now(),
    subscriptionIds: listSubscriptions(store).map((sub) => sub.id),
    localNodeIds: listLocalNodes(store).map((node) => node.id),
    policyGroups: structuredClone(DEFAULT_POLICY_GROUPS),
    customRules: structuredClone(DEFAULT_CUSTOM_RULES),
    ruleSets: structuredClone(DEFAULT_RULESETS),
    dns: { ...DEFAULT_DNS },
    netbird: structuredClone(DEFAULT_NETBIRD),
    mitm: { ...DEFAULT_MITM },
    tun: { ...DEFAULT_TUN },
  }
  store.set(KEYS.profiles, [...profiles, profile])
  if (!store.get(KEYS.activeProfile)) store.set(KEYS.activeProfile, profile.id)
  return profile
}

export function updateProfile(store: Store, id: string, patch: Partial<ProxyProfileRecord>): void {
  const profiles = listProfiles(store)
  const index = profiles.findIndex((profile) => profile.id === id)
  if (index < 0) throw new Error('找不到该配置')
  // id / name 之外按 patch 合并；updatedAt 由 store 统一打点
  profiles[index] = { ...profiles[index], ...patch, id, updatedAt: Date.now() }
  store.set(KEYS.profiles, profiles)
}

export function deleteProfile(store: Store, id: string): void {
  const profiles = listProfiles(store).filter((profile) => profile.id !== id)
  if (!profiles.length) throw new Error('至少保留一个配置')
  store.set(KEYS.profiles, profiles)
  if (store.get(KEYS.activeProfile) === id) store.set(KEYS.activeProfile, profiles[0].id)
}

/* ---------------- 订阅 ---------------- */

export function upsertSubscription(store: Store, sub: SubscriptionSource): SubscriptionSource {
  const subs = listSubscriptions(store)
  const index = subs.findIndex((item) => item.id === sub.id)
  if (index >= 0) subs[index] = sub
  else subs.push(sub)
  store.set(KEYS.subscriptions, subs)
  // 仅在新增订阅时默认挂载到当前激活的配置档；更新已有订阅信息时不动各配置档的勾选状态
  if (index < 0) {
    const active = activeProfile(store)
    if (active) {
      updateProfile(store, active.id, {
        subscriptionIds: Array.from(new Set([...active.subscriptionIds, sub.id])),
      })
    }
  }
  return sub
}

export function removeSubscription(store: Store, id: string): void {
  store.set(KEYS.subscriptions, listSubscriptions(store).filter((sub) => sub.id !== id))
  replaceNodes(store, listNodes(store).filter((node) => node.sourceId !== id))
  store.set(
    KEYS.profiles,
    listProfiles(store).map((profile) => ({
      ...profile,
      subscriptionIds: profile.subscriptionIds.filter((item) => item !== id),
    })),
  )
}

/** 替换某订阅下的全部节点（同步订阅时用），返回本次写入的节点 */
export function replaceSubscriptionNodes(store: Store, subId: string, nodes: ProxyNode[]): ProxyNode[] {
  const kept = listNodes(store).filter((node) => node.sourceId !== subId)
  const incoming = nodes.map((node) => ({ ...node, sourceId: subId }))
  replaceNodes(store, [...kept, ...incoming])
  const subs = listSubscriptions(store).map((sub) => (sub.id === subId ? { ...sub, nodeCount: incoming.length } : sub))
  store.set(KEYS.subscriptions, subs)
  return incoming
}

/* ---------------- 运行时偏好 ---------------- */

export function getRouteMode(store: Store): ProxyRouteMode {
  const saved = store.get(KEYS.routeMode) ?? store.get(KEYS.legacyMode)
  return saved === 'global' || saved === 'direct' ? saved : 'rule'
}

export function persistRouteMode(store: Store, mode: ProxyRouteMode): void {
  store.set(KEYS.routeMode, mode)
}

export function getLocalPort(store: Store): number {
  const saved = Number(store.get(KEYS.localPort, store.get(KEYS.legacyPort, DEFAULT_LOCAL_PORT)))
  return Number.isInteger(saved) && saved >= 1024 && saved <= 65535 ? saved : DEFAULT_LOCAL_PORT
}

export function persistLocalPort(store: Store, port: number): number {
  const next = Math.trunc(Number(port))
  if (!Number.isInteger(next) || next < 1024 || next > 65535) throw new Error('端口需要是 1024~65535 之间的整数')
  store.set(KEYS.localPort, next)
  return next
}

/**
 * 登录时自动开启代理。
 *
 * 是独立开关而不是「记住上次开没开」：用户关机前手动停掉代理（例如切到别的客户端），
 * 仍然希望下次登录后本应用自己把代理拉起来。
 */
export function getAutoStart(store: Store): boolean {
  return store.get(KEYS.autoStart) === true
}

export function persistAutoStart(store: Store, enabled: boolean): boolean {
  const next = Boolean(enabled)
  store.set(KEYS.autoStart, next)
  return next
}

/* ---------------- 旧版迁移 ---------------- */

interface LegacyNode {
  id: string
  name: string
  uri: string
  type: string
}

const LEGACY_PROTOCOLS: Record<string, ProxyProtocol | undefined> = {
  ss: 'ss',
  vmess: 'vmess',
  vless: 'vless',
  trojan: 'trojan',
  hysteria2: 'hysteria2',
  hy2: 'hysteria2',
  tuic: 'tuic',
  socks5: 'socks5',
  socks: 'socks5',
  http: 'http',
  https: 'https',
}

/**
 * 从旧版升级：只建好空 Profile 与策略组模板，不搬旧节点。
 *
 * 旧版（proxyClient）里那些节点是用户早期手贴的链接，多半已经过期或来自临时机场；
 * 与其搬一堆脏数据（还混着「剩余流量 / 到期 / 官网」这类说明行），不如让用户重新订阅，
 * 一键拿到干净、带流量头信息的节点。旧 key 原样保留，回退老版本时数据还在。
 *
 * 策略组模板（🚀 节点选择 / ⚡ 自动测速 / 🤖 AI 服务…）保留：它们是结构不是数据，
 * 订阅同步时 syncGroupMembers 会把节点自动填进对应组。
 */
export function ensureMigrated(store: Store): { migrated: boolean; legacy: LegacyNode[] } {
  /*
   * 遗留端口键要清掉，包括早已迁移过的 store：旧版端口留在 config.json 里会被
   * systemProxyOwnedByOther 误当成「另一个实例在用的端口」，让系统代理归属判断持续误判
   * （见 core.ts），Wi-Fi 上的代理也就一直停在那个死端口。
   * 清理放在端口沿用之后，迁移中的用户仍能拿到旧值。
   */
  if (store.get(KEYS.migrated)) {
    if (store.get(KEYS.legacyPort) !== undefined) store.delete(KEYS.legacyPort)
    return { migrated: false, legacy: [] }
  }
  const legacy = (store.get(KEYS.legacyNodes, []) as LegacyNode[]) ?? []

  const profiles = listProfiles(store)
  if (!profiles.length) {
    const profile: ProxyProfileRecord = {
      id: 'default',
      name: '默认配置',
      updatedAt: Date.now(),
      subscriptionIds: [],
      localNodeIds: [],
      policyGroups: structuredClone(DEFAULT_POLICY_GROUPS),
      customRules: structuredClone(DEFAULT_CUSTOM_RULES),
      ruleSets: structuredClone(DEFAULT_RULESETS),
      dns: { ...DEFAULT_DNS },
      netbird: structuredClone(DEFAULT_NETBIRD),
      mitm: { ...DEFAULT_MITM },
      tun: { ...DEFAULT_TUN },
    }
    store.set(KEYS.profiles, [profile])
    store.set(KEYS.activeProfile, profile.id)
  }

  // 旧节点不再搬进来，所以「上次选中节点」也一并作废；出站模式与端口沿用旧值
  if (!store.get(KEYS.routeMode) && store.get(KEYS.legacyMode)) store.set(KEYS.routeMode, store.get(KEYS.legacyMode))
  if (!store.get(KEYS.localPort) && store.get(KEYS.legacyPort)) store.set(KEYS.localPort, store.get(KEYS.legacyPort))
  if (store.get(KEYS.legacyPort) !== undefined) store.delete(KEYS.legacyPort)

  store.set(KEYS.migrated, true)
  return { migrated: true, legacy }
}

/**
 * 清理「旧版迁移残留」的节点：早期版本的 ensureMigrated 把 proxy-client-nodes 全搬进了新表。
 * 用户已决定丢掉这批旧数据、重新订阅，所以这里按旧 key 里的 id 把它们删掉。
 * 只删 id 对得上的条目，不碰之后通过订阅 / 手工导入新增的节点。
 * 返回删除数量（>0 时调用方需要重载内核，让组里不再挂着已删的出站）。
 */
const LEGACY_PURGED_KEY = 'proxy-legacy-nodes-purged'

export function purgeLegacyMigratedNodes(store: Store): number {
  // 只跑一次：之后用户重新订阅很可能拿到相同 id（id 是链接哈希），再删会误伤新节点
  if (store.get(LEGACY_PURGED_KEY)) return 0
  store.set(LEGACY_PURGED_KEY, true)
  const legacy = (store.get(KEYS.legacyNodes, []) as LegacyNode[]) ?? []
  if (!legacy.length) return 0
  const legacyIds = new Set(legacy.map((item) => item.id).filter(Boolean))
  const nodes = listNodes(store)
  const kept = nodes.filter((node) => !legacyIds.has(node.id))
  const removed = nodes.length - kept.length
  if (removed > 0) {
    replaceNodes(store, kept)
    const active = getActiveNodeTag(store)
    if (active && legacyIds.has(active)) store.delete('proxy-active-node')
    // Profile 的 localNodeIds 同步去掉
    store.set(
      KEYS.profiles,
      listProfiles(store).map((profile) => ({
        ...profile,
        localNodeIds: profile.localNodeIds.filter((id) => !legacyIds.has(id)),
      })),
    )
  }
  return removed
}

export function getActiveNodeTag(store: Store): string | undefined {
  return store.get('proxy-active-node') as string | undefined
}

export function setActiveNodeTag(store: Store, tag: string): void {
  store.set('proxy-active-node', tag)
}

/** 同步更新指定策略组的 selected 字段，保证工作台与托盘重启后都能显示当前选中项 */
export function setGroupSelected(store: Store, groupTag: string, selectedTag: string): void {
  const profile = activeProfile(store)
  if (!profile) return
  let changed = false
  const policyGroups = profile.policyGroups.map((group) => {
    if (group.tag !== groupTag) return group
    changed = true
    return { ...group, selected: selectedTag }
  })
  if (changed) updateProfile(store, profile.id, { policyGroups })
}

/* ---------------- 汇总 ---------------- */

export function summary(store: Store): ProxyConfigSummary {
  const profile = activeProfile(store)
  return {
    profiles: listProfiles(store),
    subscriptions: listSubscriptions(store),
    nodes: listNodes(store),
    activeProfileId: profile?.id ?? '',
  }
}

/** 保证节点的 outbound 已解析（迁移或手工写坏的条目） */
export function nodeHasOutbound(node: ProxyNode): boolean {
  return Boolean(node.outbound && Object.keys(node.outbound).length > 0)
}
