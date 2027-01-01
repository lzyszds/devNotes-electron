/*
 * 代理工作台的浏览器预览假数据（仅在 `import.meta.env.DEV` 且无 Electron 主进程时启用）。
 *
 * 为什么单独拆文件：生产打包和 Electron 运行时不需要背这套模拟状态，
 * 拆出来能让 `proxyWorkbench.ts` 保持薄适配层，同时也方便在浏览器里直接调试
 * 所有视图的真实交互（节点切换、测速、规则增删/命中测试、MITM 抓包、流量图）。
 */
import type {
  CoreLogEntry,
  LatencyResult,
  MitmSessionDetail,
  MitmSessionSummary,
  MitmStatus,
  ProxyConfigSummary,
  ProxyConnection,
  ProxyNode,
  ProxyProfile,
  ProxyPushEvent,
  ProxyRouteMode,
  ProxyRuntimeState,
  RuleMatchResult,
  TrafficPoint,
  TrafficRange,
  TrafficSample,
  TrafficStatsSnapshot,
} from '../components/proxy/proxyTypes'
import type { ProxyWorkbenchApi } from './proxyWorkbench'

const now = Date.now()
const HOUR = 3_600_000
const DAY = 24 * HOUR

const INITIAL_NODES: ProxyNode[] = [
  { id: 'hk-01', name: '🇭🇰 香港 01 · IPLC 专线', protocol: 'trojan', server: 'hk-iplc-01.cloudnode.io', port: 443, sourceId: 'sub-main', regionCode: 'HK', outbound: {} },
  { id: 'hk-02', name: '🇭🇰 香港 02 · BGP 低延迟', protocol: 'vless', server: 'hk-bgp-02.cloudnode.io', port: 8443, sourceId: 'sub-main', regionCode: 'HK', outbound: {} },
  { id: 'hk-03', name: '🇭🇰 香港 03 · 商宽流媒体', protocol: 'hysteria2', server: 'hk-hkt-03.cloudnode.io', port: 2443, sourceId: 'sub-main', regionCode: 'HK', outbound: {} },
  { id: 'jp-01', name: '🇯🇵 日本 01 · 东京 CN2 GIA', protocol: 'vless', server: 'jp-tyo-01.cloudnode.io', port: 443, sourceId: 'sub-main', regionCode: 'JP', outbound: {} },
  { id: 'jp-02', name: '🇯🇵 日本 02 · 大阪软银', protocol: 'ss', server: 'jp-osa-02.cloudnode.io', port: 10443, sourceId: 'sub-main', regionCode: 'JP', outbound: {} },
  { id: 'sg-01', name: '🇸🇬 新加坡 01 · 狮城专线', protocol: 'trojan', server: 'sg-sin-01.cloudnode.io', port: 443, sourceId: 'sub-main', regionCode: 'SG', outbound: {} },
  { id: 'sg-02', name: '🇸🇬 新加坡 02 · AI 解锁', protocol: 'vless', server: 'sg-ai-02.cloudnode.io', port: 443, sourceId: 'sub-main', regionCode: 'SG', outbound: {} },
  { id: 'us-01', name: '🇺🇸 美国 01 · 洛杉矶 GIA', protocol: 'vless', server: 'us-lax-01.cloudnode.io', port: 443, sourceId: 'sub-main', regionCode: 'US', outbound: {} },
  { id: 'us-02', name: '🇺🇸 美国 02 · 圣何塞原生 IP', protocol: 'hysteria2', server: 'us-sjc-02.cloudnode.io', port: 3443, sourceId: 'sub-main', regionCode: 'US', outbound: {} },
  { id: 'tw-01', name: '🇹🇼 台湾 01 · 台北 Hinet', protocol: 'vmess', server: 'tw-tpe-01.cloudnode.io', port: 443, sourceId: 'sub-backup', regionCode: 'TW', outbound: {} },
  { id: 'uk-01', name: '🇬🇧 英国 01 · 伦敦原生', protocol: 'trojan', server: 'uk-lon-01.cloudnode.io', port: 443, sourceId: 'sub-backup', regionCode: 'GB', outbound: {} },
  { id: 'de-01', name: '🇩🇪 德国 01 · 法兰克福', protocol: 'tuic', server: 'de-fra-01.cloudnode.io', port: 8443, sourceId: 'local', regionCode: 'DE', outbound: {} },
]

const ALL_NODE_TAGS = INITIAL_NODES.map((n) => `node-${n.id}`)

const INITIAL_LATENCY: Record<string, number> = {
  'node-hk-01': 28,
  'node-hk-02': 36,
  'node-hk-03': 45,
  'node-jp-01': 58,
  'node-jp-02': 74,
  'node-sg-01': 63,
  'node-sg-02': 82,
  'node-us-01': 148,
  'node-us-02': 162,
  'node-tw-01': 49,
  'node-uk-01': 215,
  'node-de-01': 268,
}

const DEFAULT_PROFILE: ProxyProfile = {
  id: 'profile-default',
  name: '主力分流配置',
  updatedAt: now - 2 * HOUR,
  subscriptionIds: ['sub-main', 'sub-backup'],
  localNodeIds: ['de-01'],
  policyGroups: [
    {
      id: 'grp-main',
      tag: '节点选择',
      type: 'selector',
      members: ALL_NODE_TAGS,
      selected: 'node-jp-01',
    },
    {
      id: 'grp-ai',
      tag: 'AI 服务',
      type: 'selector',
      members: ['node-jp-01', 'node-sg-02', 'node-us-01', 'node-us-02', 'node-uk-01'],
      selected: 'node-us-02',
    },
    {
      id: 'grp-media',
      tag: '国际媒体',
      type: 'selector',
      members: ['node-hk-03', 'node-tw-01', 'node-jp-01', 'node-sg-01', 'node-us-01'],
      selected: 'node-hk-03',
    },
    {
      id: 'grp-auto',
      tag: '自动测速',
      type: 'urltest',
      members: ['node-hk-01', 'node-hk-02', 'node-jp-01', 'node-sg-01'],
      selected: 'node-hk-01',
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
    },
  ],
  customRules: [
    { id: 'r-1', enabled: true, type: 'DOMAIN-SUFFIX', value: 'openai.com', target: 'AI 服务', comment: 'ChatGPT / API' },
    { id: 'r-2', enabled: true, type: 'DOMAIN-SUFFIX', value: 'anthropic.com', target: 'AI 服务', comment: 'Claude' },
    { id: 'r-3', enabled: true, type: 'DOMAIN-SUFFIX', value: 'github.com', target: '节点选择', comment: '代码仓库' },
    { id: 'r-4', enabled: true, type: 'PROCESS-NAME', value: 'WeChat', target: 'DIRECT', comment: '微信直连' },
    { id: 'r-5', enabled: false, type: 'DOMAIN-KEYWORD', value: 'doubleclick', target: 'REJECT', comment: '拦截广告追踪' },
  ],
  ruleSets: [
    { id: 'rs-1', tag: 'geosite-cn', url: 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs', format: 'binary', enabled: true, updatedAt: now - DAY },
    { id: 'rs-2', tag: 'geoip-cn', url: 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs', format: 'binary', enabled: true, updatedAt: now - DAY },
    { id: 'rs-3', tag: 'geosite-category-ads-all', url: 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs', format: 'binary', enabled: false, updatedAt: now - 3 * DAY },
  ],
  dns: {
    domestic: 'https://dns.alidns.com/dns-query',
    foreign: 'https://1.1.1.1/dns-query',
    fakeIpRange: '198.18.0.0/15',
    useRuleSet: true,
  },
  netbird: { enabled: true, cidrs: [], domains: [], dnsServers: [], appWhitelist: [] },
  mitm: {
    enabled: true,
    hostnames: ['api.github.com', '*.example.com', '-auth.bank.com'],
    urlRewrites: [
      { id: 'uw-1', enabled: true, pattern: '^https://api\\.example\\.com/v1/(.*)', action: 'redirect-307', target: 'https://staging.example.com/v2/$1' },
    ],
    headerRewrites: [
      { id: 'hw-1', enabled: true, urlPattern: '^https://api\\.github\\.com/.*', direction: 'request', op: 'set', name: 'X-Debug-Client', value: 'devNotes-proxy' },
    ],
    mapLocals: [
      { id: 'ml-1', enabled: false, urlPattern: '^https://api\\.example\\.com/feature-flags$', mockStatus: 200, mockContentType: 'application/json', mockBody: '{"beta":true,"darkMode":true}' },
    ],
    maxBodyBytes: 4 * 1024 * 1024,
  },
  tun: {
    enabled: false,
    autoRoute: true,
    strictRoute: false,
    stack: 'mixed',
  },
}

const WORK_PROFILE: ProxyProfile = {
  ...DEFAULT_PROFILE,
  id: 'profile-work',
  name: '公司办公精简版',
  updatedAt: now - 2 * DAY,
  policyGroups: DEFAULT_PROFILE.policyGroups.slice(0, 2),
}

const INITIAL_CONNECTIONS: ProxyConnection[] = [
  { id: 'c-1', start: now - 140_000, destination: 'api.anthropic.com:443', host: 'api.anthropic.com', port: 443, network: 'tcp', process: 'Cursor', rule: 'DOMAIN-SUFFIX', rulePayload: 'anthropic.com', chains: ['AI 服务', '🇺🇸 美国 02 · 圣何塞原生 IP'], upload: 184_320, download: 2_650_112 },
  { id: 'c-2', start: now - 95_000, destination: 'github.com:443', host: 'github.com', port: 443, network: 'tcp', process: 'git-remote-https', rule: 'DOMAIN-SUFFIX', rulePayload: 'github.com', chains: ['节点选择', '🇯🇵 日本 01 · 东京 CN2 GIA'], upload: 512_000, download: 4_820_992 },
  { id: 'c-3', start: now - 62_000, destination: 'rr3---sn-ogueln7s.googlevideo.com:443', host: 'rr3---sn-ogueln7s.googlevideo.com', port: 443, network: 'udp', process: 'Google Chrome', rule: 'RULE-SET', rulePayload: 'geosite-youtube', chains: ['国际媒体', '🇭🇰 香港 03 · 商宽流媒体'], upload: 98_304, download: 28_412_928 },
  { id: 'c-4', start: now - 48_000, destination: 'api.openai.com:443', host: 'api.openai.com', port: 443, network: 'tcp', process: 'devNotes', rule: 'DOMAIN-SUFFIX', rulePayload: 'openai.com', chains: ['AI 服务', '🇺🇸 美国 02 · 圣何塞原生 IP'], upload: 46_080, download: 924_160 },
  { id: 'c-5', start: now - 30_000, destination: 'registry.npmjs.org:443', host: 'registry.npmjs.org', port: 443, network: 'tcp', process: 'node', rule: 'FINAL', rulePayload: '', chains: ['节点选择', '🇯🇵 日本 01 · 东京 CN2 GIA'], upload: 14_336, download: 6_144_000 },
  { id: 'c-6', start: now - 18_000, destination: 'szshort.weixin.qq.com:443', host: 'szshort.weixin.qq.com', port: 443, network: 'tcp', process: 'WeChat', rule: 'PROCESS-NAME', rulePayload: 'WeChat', chains: ['DIRECT'], upload: 24_576, download: 86_016 },
  { id: 'c-7', start: now - 210_000, destination: 'fonts.gstatic.com:443', host: 'fonts.gstatic.com', port: 443, network: 'tcp', process: 'Google Chrome', rule: 'FINAL', rulePayload: '', chains: ['节点选择', '🇯🇵 日本 01 · 东京 CN2 GIA'], upload: 4_096, download: 312_320, closedAt: now - 190_000 },
]

const INITIAL_MITM_SESSIONS: MitmSessionSummary[] = [
  { id: 'm-1', t: now - 45_000, method: 'GET', url: 'https://api.github.com/repos/devnotes/electron/releases/latest', status: 200, duration: 142, requestBytes: 420, responseBytes: 8_420, contentType: 'application/json', rewritten: true },
  { id: 'm-2', t: now - 32_000, method: 'POST', url: 'https://api.example.com/v1/telemetry/batch', status: 307, duration: 68, requestBytes: 1_240, responseBytes: 256, contentType: 'application/json', rewritten: true },
  { id: 'm-3', t: now - 19_000, method: 'GET', url: 'https://api.example.com/feature-flags', status: 200, duration: 24, requestBytes: 310, responseBytes: 64, contentType: 'application/json' },
  { id: 'm-4', t: now - 8_000, method: 'POST', url: 'https://api.example.com/v1/auth/refresh', status: 401, duration: 189, requestBytes: 512, responseBytes: 198, contentType: 'application/json' },
]

const MITM_DETAILS: Record<string, MitmSessionDetail> = {
  'm-1': {
    id: 'm-1',
    request: {
      method: 'GET',
      url: 'https://api.github.com/repos/devnotes/electron/releases/latest',
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'devNotes/2.3.9',
        'x-debug-client': 'devNotes-proxy',
      },
    },
    response: {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=60',
        'x-ratelimit-remaining': '58',
      },
      bodyBase64: btoa(unescape(encodeURIComponent(JSON.stringify({ tag_name: 'v2.3.9', name: 'devNotes 2.3.9', prerelease: false, published_at: new Date(now - DAY).toISOString() }, null, 2)))),
    },
  },
  'm-2': {
    id: 'm-2',
    request: {
      method: 'POST',
      url: 'https://api.example.com/v1/telemetry/batch',
      headers: { 'content-type': 'application/json' },
      bodyBase64: btoa(JSON.stringify({ events: [{ name: 'proxy_switch', latencyMs: 58 }] }, null, 2)),
    },
    response: {
      status: 307,
      headers: { location: 'https://staging.example.com/v2/telemetry/batch' },
    },
  },
  'm-3': {
    id: 'm-3',
    request: { method: 'GET', url: 'https://api.example.com/feature-flags', headers: { accept: 'application/json' } },
    response: {
      status: 200,
      headers: { 'content-type': 'application/json' },
      bodyBase64: btoa(JSON.stringify({ beta: true, darkMode: true, proxyV2: true }, null, 2)),
    },
  },
  'm-4': {
    id: 'm-4',
    request: { method: 'POST', url: 'https://api.example.com/v1/auth/refresh', headers: { 'content-type': 'application/json' } },
    response: {
      status: 401,
      headers: { 'content-type': 'application/json' },
      bodyBase64: btoa(JSON.stringify({ error: 'token_expired', message: 'Refresh token has expired' }, null, 2)),
    },
  },
}

const INITIAL_LOGS: CoreLogEntry[] = [
  { t: now - 180_000, level: 'info', message: 'sing-box 1.11.4 started on 127.0.0.1:7891 (mixed)' },
  { t: now - 178_000, level: 'info', message: 'outbound/selector[ 节点选择]: selected 🇯🇵 日本 01 · 东京 CN2 GIA' },
  { t: now - 150_000, level: 'info', message: 'system proxy enabled: HTTP/SOCKS5 -> 127.0.0.1:7891' },
  { t: now - 120_000, level: 'debug', message: 'dns: resolved api.anthropic.com via foreign DoH in 31ms' },
  { t: now - 60_000, level: 'warn', message: 'outbound/hysteria2[🇭🇰 香港 03]: packet loss 1.2%, pacing adjusted' },
  { t: now - 25_000, level: 'info', message: 'mitm: decrypted api.github.com (matched whitelist)' },
]

/** 内部状态（浏览器预览会话期持久） */
let runtime: ProxyRuntimeState = {
  running: true,
  coreReady: true,
  coreVersion: '1.11.4',
  busy: false,
  routeMode: 'rule',
  systemProxy: true,
  tunActive: false,
  mitmActive: true,
  localPort: 7891,
  autoStart: false,
  activeNodeId: 'jp-01',
}

let config: ProxyConfigSummary = {
  profiles: [structuredClone(DEFAULT_PROFILE), structuredClone(WORK_PROFILE)],
  subscriptions: [
    {
      id: 'sub-main',
      name: 'CloudNode 全球专线',
      url: 'https://sub.cloudnode.io/api/v1/client/subscribe?token=demo-main',
      format: 'clash',
      autoUpdateHours: 12,
      lastSyncedAt: now - 3 * HOUR,
      nodeCount: 9,
      traffic: {
        uploadBytes: 18.4 * 1024 ** 3,
        downloadBytes: 142.6 * 1024 ** 3,
        totalBytes: 300 * 1024 ** 3,
        expireAt: now + 47 * DAY,
      },
    },
    {
      id: 'sub-backup',
      name: 'Backup 流媒体备用',
      url: 'https://sub.backup-net.dev/link/demo-backup?clash=1',
      format: 'auto',
      autoUpdateHours: 24,
      lastSyncedAt: now - 2 * DAY,
      nodeCount: 2,
      traffic: {
        uploadBytes: 4.2 * 1024 ** 3,
        downloadBytes: 31.8 * 1024 ** 3,
        totalBytes: 100 * 1024 ** 3,
        expireAt: now + 112 * DAY,
      },
    },
  ],
  nodes: structuredClone(INITIAL_NODES),
  activeProfileId: DEFAULT_PROFILE.id,
}

let mitmStatus: MitmStatus = {
  enabled: true,
  caTrusted: true,
  caPath: '~/Library/Application Support/devNotes/mitm-ca.pem',
  certFingerprint: 'A4:9F:2E:1C:8B:44:71:D0',
}

let mitmSessions: MitmSessionSummary[] = [...INITIAL_MITM_SESSIONS]
const listeners = new Set<(event: ProxyPushEvent) => void>()
let timer: number | null = null

function emit(event: ProxyPushEvent) {
  for (const listener of listeners) listener(event)
}

function activeProfile(): ProxyProfile | undefined {
  return config.profiles.find((p) => p.id === config.activeProfileId) ?? config.profiles[0]
}

/** 每次订阅建立记一次运行序号，和真机一致：换序号界面就把旧曲线丢掉 */
let mockRun = 0

function makeSample(t: number, phase: number): TrafficSample {
  if (!runtime.running) return { t, up: 0, down: 0, run: mockRun }
  const wave = (Math.sin(phase) + 1) * 0.5
  const down = Math.round((320 + wave * 2_400 + Math.random() * 680) * 1024)
  const up = Math.round((48 + wave * 340 + Math.random() * 110) * 1024)
  return { t, up, down, run: mockRun }
}

function ensureTicker() {
  if (timer !== null) return
  let tick = 0
  timer = window.setInterval(() => {
    tick += 1
    emit({ type: 'traffic', sample: makeSample(Date.now(), tick * 0.35) })
  }, 1200)
}

let seededInitialData = false

export function onMockProxyEvent(cb: (event: ProxyPushEvent) => void): () => void {
  listeners.add(cb)
  ensureTicker()

  // 订阅建立后补发一帧历史采样、活跃连接、抓包与日志；用 seededInitialData 防止 StrictMode 双挂载重复追加日志
  const seedTimer = window.setTimeout(() => {
    mockRun += 1
    const base = Date.now()
    for (let i = 28; i >= 0; i--) {
      cb({ type: 'traffic', sample: makeSample(base - i * 1200, i * 0.35) })
    }
    cb({ type: 'connections', connections: INITIAL_CONNECTIONS })
    if (!seededInitialData) {
      seededInitialData = true
      for (const entry of INITIAL_LOGS) cb({ type: 'log', entry })
    }
    for (const session of mitmSessions) cb({ type: 'mitm', session })
  }, 40)

  return () => {
    window.clearTimeout(seedTimer)
    listeners.delete(cb)
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  }
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export function createMockProxyWorkbench(): ProxyWorkbenchApi {
  return {
    async getState() {
      return { ...runtime }
    },
    async getConfig() {
      return structuredClone(config)
    },
    async start() {
      await delay(220)
      runtime = { ...runtime, running: true, systemProxy: true, tunActive: Boolean(activeProfile()?.tun.enabled) }
      emit({ type: 'state', state: { ...runtime } })
      emit({ type: 'log', entry: { t: Date.now(), level: 'info', message: 'proxy started (browser preview mock)' } })
      return { ...runtime }
    },
    async stop() {
      await delay(180)
      runtime = { ...runtime, running: false, systemProxy: false, tunActive: false }
      emit({ type: 'state', state: { ...runtime } })
      emit({ type: 'log', entry: { t: Date.now(), level: 'info', message: 'proxy stopped (browser preview mock)' } })
      return { ...runtime }
    },
    async restart() {
      await delay(260)
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async setRouteMode(mode: ProxyRouteMode) {
      runtime = { ...runtime, routeMode: mode }
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async addNodes(links: string) {
      const count = Math.max(1, links.split('\n').filter((l) => l.trim()).length)
      const created: ProxyNode = {
        id: `local-${Date.now().toString(36)}`,
        name: `🇺🇸 手动导入节点 #${count}`,
        protocol: 'vless',
        server: 'custom.example.com',
        port: 443,
        sourceId: 'local',
        regionCode: 'US',
        outbound: {},
      }
      config.nodes = [created, ...config.nodes]
      const profile = activeProfile()
      if (profile && profile.policyGroups[0]) {
        profile.policyGroups[0].members = [`node-${created.id}`, ...profile.policyGroups[0].members]
      }
      return structuredClone(config)
    },
    async removeNode(id: string) {
      config.nodes = config.nodes.filter((n) => n.id !== id)
      return structuredClone(config)
    },
    async addSubscription(input) {
      await delay(260)
      config.subscriptions = [
        {
          id: `sub-${Date.now().toString(36)}`,
          name: input.name || '新订阅',
          url: input.url,
          format: input.format || 'auto',
          autoUpdateHours: input.autoUpdateHours ?? 12,
          lastSyncedAt: Date.now(),
          nodeCount: 6,
          traffic: { uploadBytes: 1.2 * 1024 ** 3, downloadBytes: 12.4 * 1024 ** 3, totalBytes: 200 * 1024 ** 3, expireAt: Date.now() + 90 * DAY },
        },
        ...config.subscriptions,
      ]
      return structuredClone(config)
    },
    async updateSubscription(id, patch) {
      config.subscriptions = config.subscriptions.map((s) => (s.id === id ? { ...s, ...patch } : s))
      return structuredClone(config)
    },
    async syncSubscription(id) {
      await delay(420)
      config.subscriptions = config.subscriptions.map((s) => (s.id === id ? { ...s, lastSyncedAt: Date.now(), lastError: undefined } : s))
      return structuredClone(config)
    },
    async removeSubscription(id) {
      config.subscriptions = config.subscriptions.filter((s) => s.id !== id)
      return structuredClone(config)
    },
    async setActiveProfile(id) {
      config.activeProfileId = id
      return structuredClone(config)
    },
    async createProfile(name) {
      const next: ProxyProfile = { ...structuredClone(DEFAULT_PROFILE), id: `profile-${Date.now().toString(36)}`, name, updatedAt: Date.now() }
      config.profiles = [...config.profiles, next]
      config.activeProfileId = next.id
      return structuredClone(config)
    },
    async updateProfile(id, patch) {
      config.profiles = config.profiles.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p))
      return structuredClone(config)
    },
    async deleteProfile(id) {
      if (config.profiles.length > 1) {
        config.profiles = config.profiles.filter((p) => p.id !== id)
        if (config.activeProfileId === id) config.activeProfileId = config.profiles[0].id
      }
      return structuredClone(config)
    },
    async selectNode(groupTag, nodeTag) {
      const profile = activeProfile()
      if (profile) {
        const group = profile.policyGroups.find((g) => g.tag === groupTag)
        if (group) group.selected = nodeTag
      }
      runtime = { ...runtime, activeNodeId: nodeTag.replace(/^node-/, '') }
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async testLatency(target) {
      await delay(180 + Math.random() * 240)
      const tag = typeof target === 'string' ? target : target.nodeTag ?? ''
      const base = INITIAL_LATENCY[tag] ?? 95
      const ms = Math.max(18, Math.round(base + (Math.random() - 0.5) * 18))
      return { ok: true, ms, kind: runtime.running ? 'real' : 'tcp' }
    },
    async testLatencyAll(targets?: string[], runId?: string) {
      const allowedSet = Array.isArray(targets) && targets.length > 0
        ? new Set(targets.map((item) => (item.startsWith('node-') ? item : `node-${item}`)))
        : null
      const list = allowedSet ? config.nodes.filter((n) => allowedSet.has(`node-${n.id}`)) : config.nodes
      const results: Record<string, LatencyResult> = {}
      for (const node of list) {
        const tag = `node-${node.id}`
        const base = INITIAL_LATENCY[tag] ?? 110
        const res: LatencyResult = { ok: true, ms: Math.max(18, Math.round(base + (Math.random() - 0.5) * 20)), kind: runtime.running ? 'real' : 'tcp' }
        results[tag] = res
        if (runId) emit({ type: 'latency', runId, tag, result: res })
      }
      await delay(120)
      return results
    },
    async cancelLatencyTest() {
      return false
    },
    async closeAllConnections() {
      await delay(180)
      return true
    },
    async testRule(input): Promise<RuleMatchResult> {
      await delay(120)
      const profile = activeProfile()
      const value = input.value.toLowerCase()
      const matched = profile?.customRules.find((r) => r.enabled && value.includes(r.value.toLowerCase()))
      if (matched) {
        return {
          rule: `${matched.type},${matched.value}`,
          target: matched.target,
          resolved: matched.target === 'DIRECT' ? 'DIRECT' : '🇯🇵 日本 01 · 东京 CN2 GIA',
          chain: matched.target === 'DIRECT' ? ['DIRECT'] : [matched.target, '🇯🇵 日本 01 · 东京 CN2 GIA'],
        }
      }
      return {
        rule: 'FINAL',
        target: '节点选择',
        resolved: '🇯🇵 日本 01 · 东京 CN2 GIA',
        chain: ['节点选择', '🇯🇵 日本 01 · 东京 CN2 GIA'],
      }
    },
    async setLocalPort(port) {
      runtime = { ...runtime, localPort: port }
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async setTunEnabled(enabled) {
      await delay(180)
      const profile = activeProfile()
      if (profile) {
        profile.tun.enabled = enabled
        emit({ type: 'tun', profileId: profile.id, enabled })
      }
      runtime = { ...runtime, tunActive: runtime.running && enabled }
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async pickTunApp() {
      return [
        {
          name: 'Gemini',
          matchType: 'path',
          value: '/Applications/Gemini.app',
          enabled: true,
        },
      ]
    },
    async setMitmEnabled(enabled) {
      await delay(140)
      runtime = { ...runtime, mitmActive: enabled }
      mitmStatus = { ...mitmStatus, enabled }
      emit({ type: 'state', state: { ...runtime } })
      return { ...mitmStatus }
    },
    async setAutoStart(enabled) {
      runtime = { ...runtime, autoStart: enabled }
      emit({ type: 'state', state: { ...runtime } })
      return { ...runtime }
    },
    async getMitmStatus() {
      return { ...mitmStatus }
    },
    async generateMitmCa() {
      mitmStatus = { ...mitmStatus, caPath: '~/Library/Application Support/devNotes/mitm-ca.pem' }
      return { ...mitmStatus }
    },
    async trustMitmCa() {
      mitmStatus = { ...mitmStatus, caTrusted: true }
      return { ...mitmStatus }
    },
    async removeMitmCa() {
      mitmStatus = { ...mitmStatus, caTrusted: false, caPath: undefined }
      return { ...mitmStatus }
    },
    async exportMitmCa() {
      return '~/Desktop/devNotes-mitm-ca.pem'
    },
    async getMitmSessions() {
      return [...mitmSessions]
    },
    async getMitmSession(id) {
      return MITM_DETAILS[id] ?? null
    },
    async clearMitmSessions() {
      mitmSessions = []
    },
  }
}

/** 流量统计页在浏览器预览下的模拟序列，与 TrafficView 的五个维度一一对应 */
export function buildMockTrafficStats(range: TrafficRange): TrafficStatsSnapshot {
  const count = range === 'hour' ? 24 : range === 'day' ? 14 : range === 'week' ? 12 : range === 'month' ? 12 : 5
  const stepMs = range === 'hour' ? HOUR : range === 'day' ? DAY : range === 'week' ? 7 * DAY : range === 'month' ? 30 * DAY : 365 * DAY
  const scale = range === 'hour' ? 1 : range === 'day' ? 14 : range === 'week' ? 75 : range === 'month' ? 260 : 2100
  const base = Date.now()
  const points: TrafficPoint[] = []
  let totalUp = 0
  let totalDown = 0
  let maxPeakUp = 0
  let maxPeakDown = 0

  for (let i = count - 1; i >= 0; i--) {
    const wave = 0.45 + 0.55 * Math.abs(Math.sin((i + 1.3) * 0.7))
    const down = Math.round(wave * 185 * 1024 * 1024 * scale)
    const up = Math.round(down * (0.14 + 0.08 * Math.cos(i)))
    const peakDown = Math.round(wave * 14.5 * 1024 * 1024)
    const peakUp = Math.round(peakDown * 0.22)
    totalUp += up
    totalDown += down
    maxPeakUp = Math.max(maxPeakUp, peakUp)
    maxPeakDown = Math.max(maxPeakDown, peakDown)
    points.push({ t: base - i * stepMs, up, down, peakUp, peakDown })
  }

  return {
    range,
    sampling: runtime.running,
    points,
    totals: { up: totalUp, down: totalDown, peakUp: maxPeakUp, peakDown: maxPeakDown },
  }
}
