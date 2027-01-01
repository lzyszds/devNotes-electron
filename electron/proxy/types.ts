/*
 * 代理子系统（electron/proxy/）的共享类型。
 *
 * 这一层只放「跨模块、跨进程」的契约：主进程各模块之间、主进程与渲染层（经 IPC
 * 与 src/platform 转发）都引用这里。放在单独文件里是为了避免 store / parser /
 * configBuilder / clashApi 互相 import 形成环。
 */

export type ProxyProtocol =
  | 'ss' | 'vmess' | 'vless' | 'trojan'
  | 'hysteria2' | 'tuic' | 'wireguard'
  | 'socks5' | 'http' | 'https'

/** 一个解析后的代理节点。outbound 是标准化后的 sing-box outbound 对象（tag 由编译期统一分配） */
export interface ProxyNode {
  id: string
  name: string
  protocol: ProxyProtocol
  server: string
  port: number
  /** 归属订阅 ID 或 'local'（手动导入） */
  sourceId: string
  /** 自动识别的地区码：HK / JP / SG / US / TW ... 认不出来为 '' */
  regionCode: string
  outbound: Record<string, unknown>
  /** 原始分享链接（用于复制 / 导出）；来自 YAML 时按统一格式回写 */
  rawUri?: string
}

export interface SubscriptionTraffic {
  uploadBytes: number
  downloadBytes: number
  totalBytes: number
  /** 到期时间（毫秒时间戳） */
  expireAt?: number
}

export type SubscriptionFormat = 'auto' | 'clash' | 'surge' | 'base64' | 'singbox'

export interface SubscriptionSource {
  id: string
  name: string
  url: string
  format: SubscriptionFormat
  /** 0 表示仅手动刷新；支持 6 / 12 / 24 小时自动刷新 */
  autoUpdateHours: number
  lastSyncedAt?: number
  nodeCount: number
  traffic?: SubscriptionTraffic
  etag?: string
  lastError?: string
  /**
   * 节点域名重写：`原域名 目标主机`（空格分隔，可写多行）。
   * 机场把节点域名解析到坏 IP 时，用它把连接改到可用入口 —— 这是订阅原文
   * （Surge 的 [Host] 段 / Clash 的 hosts:）里带的信息，解析后合并进这里。
   * 为空表示不改写，原样使用订阅里的节点地址。
   */
  hosts?: string
}

export type PolicyGroupType = 'selector' | 'urltest' | 'fallback'

export interface PolicyGroup {
  id: string
  /** sing-box 出站 tag，规则里直接引用 */
  tag: string
  icon?: string
  type: PolicyGroupType
  /** 具体节点 ID、其他策略组 tag、内置 'DIRECT' / 'REJECT' */
  members: string[]
  /** 按节点名正则动态匹配（如 '(香港|HK|日本|JP)'），匹配结果并入 members */
  filterRegex?: string
  selected?: string
  /** urltest / fallback 探测地址 */
  url?: string
  /** 探测间隔，默认 '5m' */
  interval?: string
  /** urltest 切换容差（ms），默认 50 */
  tolerance?: number
}

export type RuleType =
  | 'DOMAIN' | 'DOMAIN-SUFFIX' | 'DOMAIN-KEYWORD' | 'DOMAIN-REGEX'
  | 'IP-CIDR' | 'PROCESS-NAME' | 'RULE-SET' | 'FINAL'

export interface ProxyRule {
  id: string
  enabled: boolean
  type: RuleType
  /** 规则值：域名 / 进程名 / 规则集 tag */
  value: string
  /** 策略组 tag 或 'DIRECT' / 'REJECT' */
  target: string
  noResolve?: boolean
  comment?: string
}

export interface RuleSetConfig {
  id: string
  tag: string
  /** 规则集来源：远程 sing-box .srs / clash 规则文本 / 内联 */
  url?: string
  /** 缓存到本地的相对文件名（store 管理） */
  format?: 'binary' | 'source'
  enabled: boolean
  /** 上次刷新时间 */
  updatedAt?: number
  labeled?: boolean
}

export interface DnsConfig {
  /** 国内 DNS（直连解析） */
  domestic: string
  /** 境外 DNS（走代理出口） */
  foreign: string
  /** TUN 模式下的 FakeIP 网段；空串表示关闭 */
  fakeIpRange: string
  fakeIpv6Range?: string
  /** 是否按 geosite-cn 分流。关闭时统一走 domestic */
  useRuleSet: boolean
}

export type MitmUrlAction = 'redirect-302' | 'redirect-307' | 'reject' | 'reject-200' | 'reject-dict'

export interface MitmUrlRewrite {
  id: string
  enabled: boolean
  /** 匹配 URL 的正则 */
  pattern: string
  action: MitmUrlAction
  /** redirect 时的目标地址，支持 $1 捕获组 */
  target?: string
}

export interface MitmHeaderRewrite {
  id: string
  enabled: boolean
  urlPattern: string
  direction: 'request' | 'response'
  /** 增 / 删 / 改 */
  op: 'set' | 'add' | 'remove'
  name: string
  value?: string
}

export interface MitmMapLocal {
  id: string
  enabled: boolean
  urlPattern: string
  /** 本地文件路径或内联 JSON Mock */
  localPath?: string
  mockBody?: string
  mockStatus?: number
  mockContentType?: string
}

export interface MitmConfig {
  enabled: boolean
  /** Host 白名单，支持通配符 *.example.com；' -xxx.com' 前缀为排除 */
  hostnames: string[]
  urlRewrites: MitmUrlRewrite[]
  headerRewrites: MitmHeaderRewrite[]
  mapLocals: MitmMapLocal[]
  /** 单条 Body 上限（字节），超出截断 */
  maxBodyBytes: number
}

/** TUN 作用范围：all=接管全部应用；whitelist=仅白名单应用走代理规则，其余 TUN 流量直连放行 */
export type TunAppMode = 'all' | 'whitelist'

/** TUN 应用白名单条目：path 匹配应用目录/可执行路径前缀（推荐，自动覆盖子进程），process 匹配进程名 */
export interface TunAppRule {
  name: string
  matchType: 'path' | 'process'
  value: string
  enabled?: boolean
}

export interface NetBirdConfig {
  /** 是否启用 NetBird 旁路；启用后自动发现结果与手动配置合并 */
  enabled: boolean
  /** 手动追加的 NetBird / 企业网 IPv4、IPv6 网段 */
  cidrs: string[]
  /** 手动追加的内部域名，按后缀匹配 */
  domains: string[]
  /** 手动指定的内部 DNS 地址 */
  dnsServers: string[]
  /** TUN 白名单模式下，允许经 TUN 访问 NetBird 的应用 */
  appWhitelist: TunAppRule[]
}

export interface TunConfig {
  enabled: boolean
  /** 自动选择 route.auto_route 等 */
  autoRoute: boolean
  /** strict_route：拦截不符合规则的流量（Windows 上需要管理员） */
  strictRoute: boolean
  stack: 'system' | 'gvisor' | 'mixed'
  /** 栈选择见 sing-box inbound；混合栈性能最好但兼容性因平台而异 */
  mtu?: number
  /** 应用作用范围，缺省为 'all' 以兼容旧配置 */
  appMode?: TunAppMode
  /** 仅 appMode === 'whitelist' 时生效：允许通过 TUN 走代理规则的应用列表 */
  appWhitelist?: TunAppRule[]
}

export interface SpeedTestConfig {
  /** 测速 URL；默认 HTTP 204 端点，去掉多余的目标站 TLS 冷握手 */
  url: string
  /** 单次测速超时（毫秒），默认 3000 */
  timeoutMs: number
  /** 双次热测（去冷启动）：先预热一次再测第二次取较小值，更接近 Surge 真实 RTT */
  warmRtt: boolean
}

export interface ProxyProfile {
  id: string
  name: string
  updatedAt: number
  subscriptionIds: string[]
  localNodeIds: string[]
  policyGroups: PolicyGroup[]
  customRules: ProxyRule[]
  ruleSets: RuleSetConfig[]
  dns: DnsConfig
  netbird: NetBirdConfig
  mitm: MitmConfig
  tun: TunConfig
  speedTest?: SpeedTestConfig
}

/** 出站模式：clash 面板的 Rule / Global / Direct 三态 */
export type ProxyRouteMode = 'rule' | 'global' | 'direct'

/** 内核与进程控制的运行时状态（不持久化） */
export interface ProxyRuntimeState {
  running: boolean
  /** 二进制就绪（内置或已下载） */
  coreReady: boolean
  coreVersion: string
  /** 启动中 / 停止中，界面据此禁用重复操作 */
  busy: boolean
  /** 启动中/更新订阅时的进度提示 */
  busyText?: string
  routeMode: ProxyRouteMode
  systemProxy: boolean
  tunActive: boolean
  mitmActive: boolean
  localPort: number
  /** 登录时自动开启代理（持久化开关） */
  autoStart: boolean
  /** 开发实例禁用代理，避免影响生产实例接管系统代理 */
  devDisabled?: boolean
  /** 当前活动节点 id（节点选择组的选中项） */
  activeNodeId?: string
  /** 最近一次错误（单行摘要） */
  error?: string
  /** 最近内核日志尾部 */
  log?: string
}

export interface ProxyConfigSummary {
  profiles: ProxyProfile[]
  subscriptions: SubscriptionSource[]
  nodes: ProxyNode[]
  activeProfileId: string
}

/** Clash API /connections 连接条目（已裁剪为界面所需字段） */
export interface ProxyConnection {
  id: string
  start: number
  /** host:port */
  destination: string
  host: string
  port: number
  network: 'tcp' | 'udp'
  process?: string
  rule: string
  rulePayload: string
  /** 出口链，如 ['🚀 节点选择', '🇯🇵 日本 01'] */
  chains: string[]
  upload: number
  download: number
  /** 已关闭连接的结束时间 */
  closedAt?: number
}

/** 实时速率采样点（主进程节流推送） */
export interface TrafficSample {
  /** 毫秒时间戳 */
  t: number
  up: number
  down: number
  /**
   * 本次运行序号。采样是「每秒速率」，环形缓冲只留 120 点，界面不能把它当会话累计；
   * 序号变了说明代理重启过，旧曲线不能接到新会话后面（否则图上是一段断崖）。
   */
  run: number
}

export interface CoreLogEntry {
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
  t: number
}

/** 规则命中测试结果 */
export interface RuleMatchResult {
  /** 命中的规则描述（无命中时为 'FINAL'） */
  rule: string
  /** 命中后的目标策略组 tag */
  target: string
  /** 策略组最终落地节点 tag（选中项 / urltest 当前结果） */
  resolved: string
  /** 完整链路，如 ['🤖 AI 服务', '⚡ 自动测速', '日本 01'] */
  chain: string[]
}

/** 主进程推给渲染层的实时事件 */
export type ProxyPushEvent =
  | { type: 'state'; state: ProxyRuntimeState }
  | { type: 'tun'; profileId: string; enabled: boolean }
  | { type: 'traffic'; sample: TrafficSample }
  | { type: 'connections'; connections: ProxyConnection[] }
  | { type: 'log'; entry: CoreLogEntry }
  | { type: 'mitm'; session: MitmSessionSummary }
  | { type: 'latency'; runId: string; tag: string; result: LatencyResult }

export interface MitmSessionSummary {
  id: string
  t: number
  method: string
  url: string
  status: number
  /** 毫秒 */
  duration: number
  requestBytes: number
  responseBytes: number
  contentType?: string
  rewritten?: boolean
}

/** 抓包详情：列表只拿摘要，点开才按 id 取完整请求/响应 */
export interface MitmSessionDetail {
  id: string
  request: {
    method: string
    url: string
    headers: Record<string, string | string[]>
    bodyBase64?: string
    bodyTruncated?: boolean
  }
  response: {
    status: number
    headers: Record<string, string | string[]>
    bodyBase64?: string
    bodyTruncated?: boolean
  }
}

/*
 * 代理工作台的 IPC 契约：主进程按这些方法名注册 handler（统一前缀 `proxy:*`），
 * 渲染层经 src/platform 转发。新增能力时先在这里/ProxyIpcApi 里定义，两边一起改。
 *
 * 状态推送不走 invoke：高频事件（traffic/connections/log）由主进程通过 IPC 事件
 * 通道 `proxy:push` 广播，渲染层用 preload 暴露的 onProxyEvent 订阅。
 */

export type MitmStatus = {
  enabled: boolean
  caPath?: string
  caTrusted: boolean
  certFingerprint?: string
}

export type LatencyKind = 'real' | 'tcp'

export type LatencyResult = { ok: boolean; ms: number; error?: string; kind?: LatencyKind }

export type SubscriptionInput = {
  url: string
  name?: string
  autoUpdateHours?: number
  format?: SubscriptionFormat
}

export type SubscriptionPatch = Partial<Pick<SubscriptionSource, 'name' | 'autoUpdateHours' | 'format' | 'url' | 'lastError' | 'hosts'>>

export type RuleTestInput = { value: string; kind?: 'domain' | 'ip' | 'process' }
