/*
 * 代理子系统的统一入口：IPC 注册 + 推送桥 + 各模块编排。
 *
 * main.ts 只在这里 import 一个 installProxyIpc(store, { getWebContents })，
 * 所有代理相关能力（内核 / 订阅 / 规则 / TUN / MITM / 托盘）都通过它暴露：
 * - 低频操作走 ipcMain.handle（invoke）；
 * - 高频事件（traffic / connections / log / mitm / state）经 webContents.send
 *   推到渲染层，并在「没有窗口可见」时停掉 WS 订阅，避免后台空转耗电。
 *
 * 这样拆的原因：main.ts 已经三千多行，再把三十多个代理 handler 和订阅调度塞进去
 * 会失控；代理子系统内部模块之间也不该反向 import main.ts（会成环）。
 */
import net from 'node:net'
import path from 'node:path'
import { dialog, ipcMain } from 'electron'
import type Store from 'electron-store'
import * as core from './core'
import * as clashApi from './clashApi'
import * as mitm from './mitm'
import * as storeApi from './store'
import { createTunManager, ensureTunPrivilege } from './tun'
import { recoverStaleSystemDns } from '../systemProxy'
import { extractHosts, formatHosts, parseLinks, parseSubscription, parseSubscriptionUserinfo, toShareUri } from './parser'
import { resolveOutboundTag, SB_REJECT, testRule as runRuleTest } from './configBuilder'
import type {
  LatencyResult,
  MitmConfig,
  MitmStatus,
  ProxyConfigSummary,
  ProxyConnection,
  ProxyNode,
  ProxyPushEvent,
  ProxyRouteMode,
  ProxyRuntimeState,
  RuleTestInput,
  SubscriptionInput,
  SubscriptionPatch,
  SubscriptionSource,
  TunAppRule,
} from './types'

export * from './types'
export { forceKillCore } from './core'

/** 推送通道名：preload 的 onProxyEvent 就挂在这条事件上 */
const PUSH_CHANNEL = 'proxy:push'

/** 开发实例不再碰系统代理/内核，避免把常驻的生产实例代理顶掉。 */
function assertProxyAllowedInDev(): void {
  if (core.isDevProxyDisabled()) {
    throw new Error('开发模式已禁用代理功能，避免影响生产实例的系统代理')
  }
}

/** MITM 前置端口：系统代理指向它，再原样转发到 sing-box mixed 入站 */
function mitmPort(store: Store): number {
  return storeApi.getLocalPort(store) + 1
}

/**
 * 代理未启动时的 TCP 握手测速兜底。
 * 不依赖 sing-box / Clash API，直接测量到节点 server:port 的 TCP 建连耗时，
 * 让用户在启动代理前就能筛选低延迟节点。
 */
function tcpPingNode(node: ProxyNode, timeoutMs = 2000): Promise<LatencyResult> {
  if (!node.server || !node.port) return Promise.resolve({ ok: false, ms: -1, error: '节点地址无效', kind: 'tcp' })
  return new Promise((resolve) => {
    const start = Date.now()
    let settled = false
    const socket = net.createConnection({ host: node.server, port: node.port })
    const finish = (result: LatencyResult) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish({ ok: true, ms: Math.max(1, Date.now() - start), kind: 'tcp' }))
    socket.once('timeout', () => finish({ ok: false, ms: -1, error: 'TCP 连接超时', kind: 'tcp' }))
    socket.once('error', (error) => finish({ ok: false, ms: -1, error: error.message || 'TCP 连接失败', kind: 'tcp' }))
  })
}

/** 限并发批量 TCP 测速：每完成一个立刻回调，支持 AbortSignal 中止 */
async function tcpPingAllNodes(
  nodes: ProxyNode[],
  options?: {
    concurrency?: number
    timeoutMs?: number
    signal?: AbortSignal
    onResult?: (tag: string, result: LatencyResult) => void
  },
): Promise<Record<string, LatencyResult>> {
  const results: Record<string, LatencyResult> = {}
  const concurrency = options?.concurrency ?? 32
  const timeoutMs = options?.timeoutMs ?? 2000
  const signal = options?.signal
  const queue = [...nodes]
  const worker = async () => {
    while (queue.length && !signal?.aborted) {
      const node = queue.shift()
      if (!node) return
      const tag = `node-${node.id}`
      const entry = await tcpPingNode(node, timeoutMs)
      if (signal?.aborted) return
      results[tag] = entry
      options?.onResult?.(tag, entry)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()))
  return results
}

let activeLatencyTest: { runId: string; controller: AbortController } | null = null

let currentStore: Store | null = null
let tun: ReturnType<typeof createTunManager>
let pushSink: ((event: ProxyPushEvent) => void) | null = null
let unsubscribers: Array<() => void> = []
let trafficActive = false
/** 代理工作台页签是否在可视区（由 ProxyWorkbench 的 IntersectionObserver 汇报） */
let pageVisible = false
/** 主窗口是否处于可见状态（由 main.ts 的 show/hide/minimize/restore 同步） */
let windowVisible = true
/** 离开代理页 / 藏进托盘后的防抖断开计时器：避免秒切 Tab 时反复断连 WS */
let stopRealtimeTimer: ReturnType<typeof setTimeout> | null = null
const REALTIME_IDLE_STOP_MS = 3000
let lastStateSig = ''

function isEffectiveVisible(): boolean {
  return pageVisible && windowVisible
}

function syncRealtimeSubscription(): void {
  if (isEffectiveVisible() && pushSink) {
    if (stopRealtimeTimer) {
      clearTimeout(stopRealtimeTimer)
      stopRealtimeTimer = null
    }
    startRealtime()
    void pushState()
    return
  }
  if (!trafficActive || stopRealtimeTimer) return
  stopRealtimeTimer = setTimeout(() => {
    stopRealtimeTimer = null
    if (!isEffectiveVisible()) stopRealtime()
  }, REALTIME_IDLE_STOP_MS)
}

/** 供 main.ts 在主窗口 hide/minimize/show/restore 时同步窗口可见态，后台时彻底断开代理遥测 WS */
export function setProxyWindowVisible(visible: boolean): void {
  if (windowVisible === visible) return
  windowVisible = visible
  syncRealtimeSubscription()
}

/* ---------------- 托盘实时速率 ----------------
 * 托盘网速模式需要不间断的上下行读数，但它和渲染层工作台是两套独立的消费者：
 * 工作台不打开时也要能显示网速。这里在主进程单独挂一条 /traffic 订阅（代理运行时才订阅），
 * 保留最新一个采样点给 main.ts 同步读取（托盘渲染不能 await）。
 */
let traySpeed: { up: number; down: number } = { up: 0, down: 0 }
let traySpeedOff: (() => void) | null = null
let traySpeedWanted = false

/** 托盘是否想要实时速率（用户选了「网速」模式）。开启/关闭会在代理状态变化时自动起停订阅。 */
export function setTraySpeedWanted(wanted: boolean): void {
  traySpeedWanted = wanted
  syncTraySpeedSubscriber()
}

function syncTraySpeedSubscriber(): void {
  const shouldRun = traySpeedWanted && core.isProxyRunning()
  if (shouldRun && !traySpeedOff) {
    traySpeedOff = clashApi.subscribeTraffic((sample) => {
      traySpeed = { up: sample.up, down: sample.down }
    })
  } else if (!shouldRun && traySpeedOff) {
    traySpeedOff()
    traySpeedOff = null
    traySpeed = { up: 0, down: 0 }
  }
}

/** 托盘同步读取最新速率；未运行 / 未订阅时返回 0 */
export function getTraySpeed(): { up: number; down: number } {
  return traySpeed
}

/* ---------------- 状态推送 ---------------- */

/**
 * 状态变化时推一次。签名去重：Clash API / 订阅都会频繁触发 getRuntimeState，
 * 每次都推会让渲染层无谓重渲染；状态对象里除了 log 尾巴之外都影响界面。
 */
let stateRequest = 0
async function pushState(immediate = false): Promise<void> {
  const store = currentStore
  if (!store || !pushSink) return
  const request = ++stateRequest
  const state = immediate || core.isProxyBusy()
    ? core.getRuntimeStateSync(store)
    : await core.getRuntimeState(store).catch(() => core.getRuntimeStateSync(store))
  if (request !== stateRequest) return
  const sig = [
    state.running,
    state.busy,
    state.busyText,
    state.routeMode,
    state.tunActive,
    state.mitmActive,
    state.localPort,
    state.activeNodeId,
    state.error,
    state.coreReady,
  ].join('|')
  if (sig === lastStateSig) return
  lastStateSig = sig
  pushSink({ type: 'state', state })
}

function push(event: ProxyPushEvent): void {
  pushSink?.(event)
}

/** 打开实时订阅（traffic / connections / logs / mitm）；重复调用是幂等的 */
function startRealtime(): void {
  if (unsubscribers.length || !currentStore) return
  const store = currentStore
  trafficActive = true

  // 每次重建订阅都可能是新的一次运行（核心重启 / 重新进入代理页）：
  // 速率是差值算的，旧样本接到新会话后面会把上一次运行的速度画进来
  clashApi.resetTrafficRun()

  unsubscribers.push(
    clashApi.subscribeTraffic((sample) => {
      if (isEffectiveVisible()) push({ type: 'traffic', sample })
    }),
    clashApi.subscribeConnections((connections: ProxyConnection[]) => {
      // 核心已停时 WS 不会再推连接；钩子重连后的空快照也不推，避免活动连接页的历史行被清掉
      if (!isEffectiveVisible()) return
      if (core.isProxyRunning() || connections.length > 0) push({ type: 'connections', connections })
    }),
    clashApi.subscribeLogs((entry) => {
      if (isEffectiveVisible()) push({ type: 'log', entry })
    }),
    core.subscribeLog((entry) => {
      if (isEffectiveVisible()) push({ type: 'log', entry })
    }),
    mitm.subscribe((session) => {
      if (isEffectiveVisible()) push({ type: 'mitm', session })
    }),
  )
  // 每隔一会儿刷新一次状态（Clash API 会自己推送，但 TUN / 系统代理 / 错误不会）
  const timer = setInterval(() => void pushState(), 2000)
  unsubscribers.push(() => clearInterval(timer))
}

function stopRealtime(): void {
  if (stopRealtimeTimer) {
    clearTimeout(stopRealtimeTimer)
    stopRealtimeTimer = null
  }
  if (!trafficActive) return
  trafficActive = false
  for (const off of unsubscribers) {
    try {
      off()
    } catch {
      /* 单个取消失败不影响其他 */
    }
  }
  unsubscribers = []
}

/* ---------------- MITM 编排 ---------------- */

async function mitmStatus(store: Store): Promise<MitmStatus> {
  const ca = await mitm.getCaStatus().catch(() => ({ caPath: '', caTrusted: false, certFingerprint: '' }))
  return {
    enabled: mitm.isRunning(),
    caPath: ca.caPath || undefined,
    caTrusted: ca.caTrusted,
    certFingerprint: ca.certFingerprint || undefined,
  }
}

async function startMitmWithProfile(store: Store): Promise<void> {
  const profile = storeApi.activeProfile(store)
  if (!profile) throw new Error('还没有代理配置')
  await mitm.startMitm({
    listenPort: mitmPort(store),
    upstreamHost: '127.0.0.1',
    upstreamPort: storeApi.getLocalPort(store),
    config: profile.mitm,
  })
  core.setMitmActive(true)
  core.registerSystemProxyOverride(() => ({ port: mitmPort(store) }))
  // 系统代理改指 MITM 端口：重载一次让 core 重新挂系统代理
  if (core.isProxyRunning()) await core.reloadCore(store)
}

async function stopMitmAndRestore(store: Store): Promise<void> {
  await mitm.stopMitm()
  core.setMitmActive(false)
  core.registerSystemProxyOverride(null)
  if (core.isProxyRunning()) await core.reloadCore(store)
}

/* ---------------- 节点写入辅助 ---------------- */

function nodeTagsOf(nodes: ProxyNode[]): string[] {
  return nodes.map((node) => storeApi.nodeTag(node))
}

const REGION_KEYWORDS: Array<[string, RegExp]> = [
  ['HK', /香港|港|\bHK\b|Hong\s*Kong/i],
  ['JP', /日本|日|\bJP\b|Tokyo|Osaka|Japan/i],
  ['SG', /新加坡|狮城|\bSG\b|Singapore/i],
  ['TW', /台湾|台|\bTW\b|Taiwan|Taipei/i],
  ['US', /美国|美|\bUS\b|America|United\s*States|Los\s*Angeles|San\s*Jose|Seattle/i],
]

function nodeRegionOf(node: ProxyNode): string {
  if (node.regionCode) return node.regionCode.toUpperCase()
  const flag = node.name.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)
  if (flag) {
    return [...flag[0]].map((ch) => String.fromCharCode(0x41 + ((ch.codePointAt(0) ?? 0x1f1e6) - 0x1f1e6))).join('')
  }
  for (const [code, re] of REGION_KEYWORDS) {
    if (re.test(node.name)) return code
  }
  return ''
}

const SURGE_LAYOUT_MIGRATED_KEY = 'proxy-surge-layout-v2'
const RULESET_V2_MIGRATED_KEY = 'proxy-ruleset-v2-migrated'
const LEGACY_REGION_GROUP_IDS = new Set(['grp-hk', 'grp-jp', 'grp-sg', 'grp-tw', 'grp-us'])

/**
 * 同步策略组成员：
 * - 顶栏保持 7 个核心组；
 * - 不再为每个地区生成隐式 `grp-region-{CODE}` urltest 组：订阅节点多时，十来个 urltest 组
 *   在核心启动瞬间会同时对同一批节点重复发起数百次 TLS 测速，触发机场限流和本地 NAT 打满；
 * - 保留唯一一个全局「自动测速」组（轻量 HTTP 204、15m 间隔、不强杀已有连接）。
 */
function syncGroupMembers(store: Store): void {
  const profile = storeApi.activeProfile(store)
  if (!profile) return
  const nodes = storeApi.filterNodesForProfile(storeApi.listNodes(store), profile)
  const allTags = nodeTagsOf(nodes)

  const firstMigration = !store.get(SURGE_LAYOUT_MIGRATED_KEY)
  // 剔除旧版显式地区组与历史遗留的隐式地区自动组，保留其他自定义组
  const baseGroups = profile.policyGroups.filter(
    (g) => !LEGACY_REGION_GROUP_IDS.has(g.id) && !g.id.startsWith(storeApi.REGION_AUTO_ID_PREFIX),
  )

  const updatedBase = baseGroups.map((group) => {
    if (group.id === 'grp-main' || group.tag === storeApi.GROUP.main) {
      const members = [storeApi.GROUP.auto, ...allTags]
      const selected = group.selected && members.includes(group.selected) ? group.selected : (allTags[0] ?? storeApi.GROUP.auto)
      return { ...group, members, selected }
    }
    if (group.id === 'grp-auto' || group.tag === storeApi.GROUP.auto) {
      return {
        ...group,
        members: allTags,
        url: 'http://cp.cloudflare.com/generate_204',
        interval: '15m',
        tolerance: 150,
      }
    }
    if (group.id === 'grp-ai' || group.tag === storeApi.GROUP.ai) {
      const members = [storeApi.GROUP.main, storeApi.GROUP.auto, ...allTags, storeApi.OUTBOUND_DIRECT]
      const selected = group.selected && members.includes(group.selected) ? group.selected : storeApi.GROUP.main
      return { ...group, members, selected }
    }
    if (group.id === 'grp-stream' || group.tag === storeApi.GROUP.stream) {
      const members = [storeApi.GROUP.main, storeApi.GROUP.auto, ...allTags, storeApi.OUTBOUND_DIRECT]
      const selected = group.selected && members.includes(group.selected) ? group.selected : storeApi.GROUP.main
      return { ...group, members, selected }
    }
    if (group.id === 'grp-apple' || group.tag === storeApi.GROUP.apple) {
      const members = [storeApi.OUTBOUND_DIRECT, storeApi.GROUP.main, storeApi.GROUP.auto, ...allTags]
      const selected = group.selected && members.includes(group.selected) ? group.selected : storeApi.OUTBOUND_DIRECT
      return { ...group, members, selected }
    }
    if (group.id === 'grp-adblock' || group.tag === storeApi.GROUP.adblock) {
      const members = [storeApi.OUTBOUND_REJECT, storeApi.OUTBOUND_DIRECT]
      const selected = group.selected && members.includes(group.selected) ? group.selected : storeApi.OUTBOUND_REJECT
      return { ...group, members, selected }
    }
    if (group.id === 'grp-final' || group.tag === storeApi.GROUP.final) {
      const members = [storeApi.GROUP.main, storeApi.OUTBOUND_DIRECT]
      const selected = group.selected && members.includes(group.selected) ? group.selected : storeApi.GROUP.main
      return { ...group, members, selected }
    }
    return group
  })

  const patch: Partial<storeApi.ProxyProfileRecord> = {
    policyGroups: updatedBase,
  }
  if (firstMigration) {
    if (profile.customRules.length === 0) {
      patch.customRules = structuredClone(storeApi.DEFAULT_CUSTOM_RULES)
    }
    store.set(SURGE_LAYOUT_MIGRATED_KEY, true)
  }

  /*
   * 规则集升级迁移（一次性）：
   * 把旧版默认零散的 22 条手写域名（id 以 def- 开头）升级为基于标准 .srs 规则集的分流，
   * 同时补齐缺失的内置规则集。用户自己新增的任何自定义规则和规则集一律原样保留在前面。
   */
  if (!store.get(RULESET_V2_MIGRATED_KEY)) {
    const existingRuleSetTags = new Set(profile.ruleSets.map((item) => item.tag))
    const mergedRuleSets = [
      ...profile.ruleSets,
      ...storeApi.DEFAULT_RULESETS.filter((item) => !existingRuleSetTags.has(item.tag)).map((item) => structuredClone(item)),
    ]
    const currentRules = patch.customRules ?? profile.customRules
    const userAddedRules = currentRules.filter((rule) => !rule.id.startsWith('def-'))
    const hasNewDefaults = currentRules.some((rule) => rule.id.startsWith('def-rs-'))
    patch.ruleSets = mergedRuleSets
    if (!hasNewDefaults) {
      patch.customRules = [...userAddedRules, ...structuredClone(storeApi.DEFAULT_CUSTOM_RULES)]
    }
    store.set(RULESET_V2_MIGRATED_KEY, true)
  }
  storeApi.updateProfile(store, profile.id, patch)
}

/** 订阅更新后如果核心在跑，平滑重载以带上新出站 */
async function reloadIfRunning(store: Store): Promise<void> {
  if (core.isProxyRunning()) await core.reloadCore(store).catch(() => undefined)
}

/* ---------------- IPC ---------------- */

interface InstallOptions {
  /** 返回当前持有渲染层的 webContents；用于「窗口可见时才推」与未读事件 */
  isRendererVisible?: () => boolean
  /** 状态变化时刷新托盘菜单 */
  onStateChanged?: () => void
}

export function installProxyIpc(store: Store, options: InstallOptions = {}): void {
  currentStore = store

  /*
   * 启动自愈：上次进程被强杀时系统 DNS 可能还指向已经不存在的 TUN（整个系统断网）。
   * 这一步不依赖用户是否开代理：有新进程在跑就说明上次没收干净，立刻按备份还原。
   */
  recoverStaleSystemDns(store).catch(() => undefined)

  // 迁移 + 补齐 outbound：老版本节点只有链接，outbound 在迁移后第一次编译前解析
  const { legacy } = storeApi.ensureMigrated(store)
  if (legacy.length) {
    const nodes = storeApi.listNodes(store)
    const fixed = nodes.map((node) =>
      node.rawUri && (!node.outbound || !Object.keys(node.outbound).length)
        ? { ...node, outbound: parseLinks(node.rawUri)[0]?.outbound ?? node.outbound }
        : node,
    )
    storeApi.replaceNodes(store, fixed)
  }
  // 丢掉旧版迁移过来的那批节点（用户决定重新订阅），再兜底清掉任何机场说明行
  storeApi.purgeLegacyMigratedNodes(store)
  storeApi.purgePseudoNodes(store)
  syncGroupMembers(store)

  tun = createTunManager(store, {
    isRunning: core.isProxyRunning,
    isBusy: core.isProxyBusy,
    prepareTun: async () => ensureTunPrivilege(await core.ensureCore()),
    reloadCore: async () => { await core.reloadCore(store) },
    restoreCore: async () => { await core.restartProxy(store) },
  })
  core.registerStatusProviders({
    tun: () => {
      try {
        return core.isProxyRunning() && Boolean(storeApi.activeProfile(store)?.tun?.enabled)
      } catch {
        return false
      }
    },
    mitm: () => mitm.isRunning(),
  })

  // 推送：状态变化统一走 pushState；只有代理页且主窗口均可见时才保持 WS 实时流
  windowVisible = options.isRendererVisible ? options.isRendererVisible() : true
  pageVisible = false

  /** 核心停后补一帧「全部已关闭」的连接表：WS 断了不会再推，界面否则一直停在「活跃 6」 */
  const pushIdleConnections = () => {
    if (!isEffectiveVisible()) return
    push({ type: 'connections', connections: clashApi.markAllConnectionsClosed(Date.now()) })
  }

  core.registerBusyListener(() => {
    void pushState(true)
    if (!core.isProxyBusy()) {
      syncTraySpeedSubscriber()
      if (!core.isProxyRunning()) pushIdleConnections()
    }
    options.onStateChanged?.()
  })

  /** 包一层：捕获异常转成可读中文错误，同时刷新状态（busy / error 都会变） */
  const wrap =
    <T>(fn: (...args: any[]) => T | Promise<T>) =>
    async (_event: Electron.IpcMainInvokeEvent, ...args: any[]): Promise<T> => {
      try {
        return await fn(...args)
      } finally {
        void pushState()
        options.onStateChanged?.()
      }
    }

  /* ---- 运行时 ---- */
  ipcMain.handle('proxy:get-state', async () => {
    await core.refreshSystemProxyOwnership()
    return core.getRuntimeState(store)
  })
  ipcMain.handle('proxy:get-config', () => storeApi.summary(store))
  ipcMain.handle('proxy:start', wrap(async () => {
    assertProxyAllowedInDev()
    await startMitmWithProfileIfEnabled(store)
    return core.startProxy(store)
  }))
  ipcMain.handle('proxy:stop', wrap(() => proxyActions.stop(store)))
  ipcMain.handle('proxy:restart', wrap(() => {
    assertProxyAllowedInDev()
    return core.restartProxy(store)
  }))
  ipcMain.handle('proxy:set-route-mode', wrap((mode: ProxyRouteMode) => {
    assertProxyAllowedInDev()
    return core.updateRouteMode(store, mode)
  }))
  ipcMain.handle('proxy:set-local-port', wrap((port: number) => core.updateLocalPort(store, Number(port))))
  ipcMain.handle('proxy:set-auto-start', wrap((enabled: boolean) => {
    assertProxyAllowedInDev()
    storeApi.persistAutoStart(store, Boolean(enabled))
    return core.getRuntimeState(store)
  }))
  ipcMain.handle('proxy:set-tun-enabled', wrap((enabled: boolean) => proxyActions.setTunEnabled(store, Boolean(enabled))))
  ipcMain.handle('proxy:pick-tun-app', wrap(async (): Promise<TunAppRule[]> => {
    const isMac = process.platform === 'darwin'
    const isWin = process.platform === 'win32'
    const result = await dialog.showOpenDialog({
      title: '选择需要通过 TUN 代理的应用',
      defaultPath: isMac ? '/Applications' : undefined,
      properties: ['openFile', 'multiSelections'],
      filters: isMac
        ? [{ name: '应用程序', extensions: ['app'] }]
        : isWin
          ? [{ name: '可执行文件', extensions: ['exe'] }]
          : undefined,
    })
    if (result.canceled || !result.filePaths.length) return []
    return result.filePaths.map((filePath) => {
      const ext = path.extname(filePath)
      const base = path.basename(filePath, ext) || path.basename(filePath)
      return {
        name: base,
        matchType: 'path',
        value: filePath,
        enabled: true,
      }
    })
  }))

  /* ---- 节点 ---- */
  ipcMain.handle('proxy:add-nodes', wrap(async (links: string) => {
    const nodes = parseSubscription(String(links ?? ''))
    if (!nodes.length) throw new Error('没有识别到受支持的节点或订阅内容')
    storeApi.addLocalNodes(store, nodes)
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:remove-node', wrap(async (id: string) => {
    storeApi.removeNodeById(store, String(id))
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))

  /* ---- 订阅 ---- */
  ipcMain.handle('proxy:add-subscription', wrap(async (input: SubscriptionInput) => {
    const url = String(input?.url ?? '').trim()
    if (!/^https?:\/\//i.test(url)) throw new Error('订阅地址必须是 http(s) 链接')
    const id = `sub-${Date.now().toString(36)}`
    const sub: SubscriptionSource = {
      id,
      name: input.name?.trim() || new URL(url).hostname,
      url,
      format: input.format ?? 'auto',
      autoUpdateHours: input.autoUpdateHours ?? 0,
      nodeCount: 0,
    }
    await syncSubscriptionNode(store, sub, { persistError: false })
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:update-subscription', wrap(async (id: string, patch: SubscriptionPatch) => {
    const subs = storeApi.listSubscriptions(store)
    const target = subs.find((sub) => sub.id === id)
    if (!target) throw new Error('找不到该订阅')
    storeApi.upsertSubscription(store, { ...target, ...patch, id })
    // 改 hosts 是编译期输入，运行中的内核要重载才能用上新入口；只改名字之类的元数据不必断流重载
    if (patch?.hosts !== undefined && patch.hosts !== target.hosts) await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:sync-subscription', wrap(async (id: string) => {
    const sub = storeApi.listSubscriptions(store).find((item) => item.id === id)
    if (!sub) throw new Error('找不到该订阅')
    await syncSubscriptionNode(store, sub)
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:remove-subscription', wrap(async (id: string) => {
    storeApi.removeSubscription(store, String(id))
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))

  /* ---- Profile ---- */
  ipcMain.handle('proxy:set-active-profile', wrap(async (id: string) => {
    const previous = storeApi.activeProfile(store)?.id
    storeApi.setActiveProfile(store, String(id))
    syncGroupMembers(store)
    try {
      // 不走 reloadIfRunning：它会吞掉重载失败，界面就会显示新档、内核还在跑旧档
      if (core.isProxyRunning()) await core.reloadCore(store)
    } catch (error) {
      if (previous) storeApi.setActiveProfile(store, previous)
      throw error
    }
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:create-profile', wrap(async (name: string) => {
    const created = storeApi.createProfile(store, String(name ?? ''))
    // 新建后立即切为当前配置档并同步节点与地区自动组，用户无需再去下拉里手动找
    storeApi.setActiveProfile(store, created.id)
    syncGroupMembers(store)
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:update-profile', wrap(async (id: string, patch: Partial<import('./types').ProxyProfile>) => {
    storeApi.updateProfile(store, String(id), patch)
    const patchKeys = Object.keys(patch ?? {})
    // 修改订阅勾选列表时，立即同步该配置档的策略组成员与地区自动组
    if (patch.subscriptionIds !== undefined) syncGroupMembers(store)
    // 只改配置档名称不影响 sing-box 运行配置，不必重载内核导致断流
    const onlyRename = patchKeys.length > 0 && patchKeys.every((key) => key === 'name')
    // 改规则 / DNS / TUN / 开关这类都要生效：运行中平滑重载（校验失败会保留旧配置）
    if (!onlyRename && core.isProxyRunning()) {
      try {
        await core.reloadCore(store)
      } catch (error) {
        // 校验失败时把错误抛回界面，但不要吞掉 —— 用户需要看到哪条规则有问题
        throw error
      }
    }
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:delete-profile', wrap((id: string) => {
    storeApi.deleteProfile(store, String(id))
    return storeApi.summary(store)
  }))

  /* ---- 策略组 / 测速 ---- */
  ipcMain.handle('proxy:select-node', wrap(async (groupTag: string, nodeTag: string) => {
    // 无论代理是否运行，先把选中项写进当前配置档的策略组（未开启时即预选，启动内核后自动按此落地）
    const profile = storeApi.activeProfile(store)
    const prevSelected = profile?.policyGroups.find((group) => group.tag === groupTag)?.selected
    if (profile) {
      const policyGroups = profile.policyGroups.map((group) =>
        group.tag === groupTag ? { ...group, selected: nodeTag } : group,
      )
      storeApi.updateProfile(store, profile.id, { policyGroups })
    }
    // 仅在代理运行中才同步到内核：涉及 REJECT 切换时必须重载重编 action: 'reject'，普通节点走热切
    if (core.isProxyRunning()) {
      const prevTarget = prevSelected ? resolveOutboundTag(prevSelected) : ''
      const nextTarget = resolveOutboundTag(nodeTag)
      if (prevTarget === SB_REJECT || nextTarget === SB_REJECT) {
        await core.reloadCore(store)
      } else {
        const ok = await clashApi.selectProxy(groupTag, nextTarget)
        if (!ok) throw new Error('热切换节点失败：Clash API 暂不可用')
      }
    }
    // 仅当切换主组里的真实节点时更新全局 activeNodeTag，避免切业务组/直连污染主节点显示
    const tag = nodeTag.startsWith('node-') ? nodeTag.slice(5) : ''
    if (groupTag === storeApi.GROUP.main && tag) storeApi.setActiveNodeTag(store, tag)
    return core.getRuntimeState(store)
  }))
  ipcMain.handle('proxy:test-latency', wrap(async (target: string) => {
    const tag = target.startsWith('node-') ? target : `node-${target}`
    const st = storeApi.activeProfile(store)?.speedTest
    const url = st?.url?.trim() || clashApi.DEFAULT_TEST_URL
    const timeoutMs = Math.min(10000, Math.max(1000, Number(st?.timeoutMs) || clashApi.DEFAULT_TEST_TIMEOUT_MS))
    const warmRtt = st?.warmRtt === true
    if (core.isProxyRunning()) {
      return clashApi.testDelay(tag, url, timeoutMs, { warmRtt })
    }
    // 未开启代理时退回 TCP 握手测速，并显式标出 kind: 'tcp'
    const id = tag.slice(5)
    const node = storeApi.listNodes(store).find((item) => item.id === id)
    if (!node) return { ok: false, ms: -1, error: '找不到该节点', kind: 'tcp' as const }
    return tcpPingNode(node, timeoutMs)
  }))
  ipcMain.handle('proxy:test-latency-all', wrap(async (targets?: string[], runId?: string) => {
    const profile = storeApi.activeProfile(store)
    const st = profile?.speedTest
    const url = st?.url?.trim() || clashApi.DEFAULT_TEST_URL
    const timeoutMs = Math.min(10000, Math.max(1000, Number(st?.timeoutMs) || clashApi.DEFAULT_TEST_TIMEOUT_MS))
    // 批量测速默认单次高并发探测，仅当用户在设置里显式开启 warmRtt 时才二次预热
    const warmRtt = st?.warmRtt === true
    const allNodes = storeApi.filterNodesForProfile(storeApi.listNodes(store), profile)
    const allowedSet = Array.isArray(targets) && targets.length > 0
      ? new Set(targets.map((item) => (item.startsWith('node-') ? item : `node-${item}`)))
      : null
    const nodes = allowedSet ? allNodes.filter((node) => allowedSet.has(`node-${node.id}`)) : allNodes
    if (nodes.length === 0) return {}

    // 开启新一轮批量测速前中止上一轮，防止并发的两批结果互相覆盖
    if (activeLatencyTest) {
      activeLatencyTest.controller.abort()
      activeLatencyTest = null
    }
    const id = typeof runId === 'string' && runId ? runId : `lat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const controller = new AbortController()
    activeLatencyTest = { runId: id, controller }

    const onResult = (tag: string, result: LatencyResult) => {
      if (controller.signal.aborted) return
      push({ type: 'latency', runId: id, tag, result })
    }
    try {
      if (core.isProxyRunning()) {
        return await clashApi.testAllDelay(nodeTagsOf(nodes), url, {
          timeout: timeoutMs,
          warmRtt,
          signal: controller.signal,
          onResult,
        })
      }
      return await tcpPingAllNodes(nodes, { timeoutMs, signal: controller.signal, onResult })
    } finally {
      if (activeLatencyTest?.runId === id) activeLatencyTest = null
    }
  }))
  ipcMain.handle('proxy:cancel-latency-test', wrap((runId?: string) => {
    if (!activeLatencyTest) return false
    if (runId && activeLatencyTest.runId !== runId) return false
    activeLatencyTest.controller.abort()
    activeLatencyTest = null
    return true
  }))
  ipcMain.handle('proxy:test-rule', wrap((input: RuleTestInput) => runRuleTest(store, input)))
  /* 断开全部活跃连接：活动连接页「长按断开全部」用，走 Clash API 的 DELETE /connections */
  ipcMain.handle('proxy:close-all-connections', wrap(async () => {
    if (!core.isProxyRunning()) return false
    return clashApi.closeAllConnections()
  }))

  /* ---- MITM ---- */
  ipcMain.handle('proxy:set-mitm-enabled', wrap(async (enabled: boolean) => {
    if (enabled) {
      await startMitmWithProfile(store)
    } else {
      await stopMitmAndRestore(store)
    }
    return mitmStatus(store)
  }))
  ipcMain.handle('proxy:get-mitm-status', () => mitmStatus(store))
  ipcMain.handle('proxy:generate-mitm-ca', wrap(async () => {
    await mitm.generateCa()
    return mitmStatus(store)
  }))
  ipcMain.handle('proxy:trust-mitm-ca', wrap(async () => {
    await mitm.trustCa()
    return mitmStatus(store)
  }))
  ipcMain.handle('proxy:remove-mitm-ca', wrap(async () => {
    await mitm.removeCa()
    return mitmStatus(store)
  }))
  ipcMain.handle('proxy:export-mitm-ca', async () => {
    // 导出即落盘到下载目录：MITM 的 exportCa 不接路径参数，复制完把路径返回给界面提示
    const result = await mitm.exportCa()
    return result.path
  })
  ipcMain.handle('proxy:get-mitm-sessions', () => mitm.getSessions())
  ipcMain.handle('proxy:get-mitm-session', (_event, id: string) => mitm.getSession(String(id)))
  ipcMain.handle('proxy:clear-mitm-sessions', () => mitm.clearSessions())

  /* ---- 推送订阅控制（渲染层进入 / 离开代理页时调用） ---- */
  ipcMain.handle('proxy:set-visible', (_event, visible: boolean) => {
    pageVisible = Boolean(visible)
    syncRealtimeSubscription()
  })

  // preload 通过 'proxy:subscribe' 注册一个 webContents，事件统一发到它
  ipcMain.handle('proxy:subscribe', (event) => {
    const sender = event.sender
    pushSink = (payload) => {
      if (!sender.isDestroyed()) sender.send(PUSH_CHANNEL, payload)
    }
    syncRealtimeSubscription()
    void pushState()
    return true
  })
}

/** 启动代理时，如果 Profile 里 MITM 是开着的，先把 MITM 监听和系统代理覆盖挂好 */
async function startMitmWithProfileIfEnabled(store: Store): Promise<void> {
  const profile = storeApi.activeProfile(store)
  if (!profile?.mitm.enabled || mitm.isRunning()) return
  await mitm.startMitm({
    listenPort: mitmPort(store),
    upstreamHost: '127.0.0.1',
    upstreamPort: storeApi.getLocalPort(store),
    config: profile.mitm,
  })
  core.setMitmActive(true)
  core.registerSystemProxyOverride(() => ({ port: mitmPort(store) }))
}

/*
 * 订阅链路上的两个真实约束：
 *
 * 1. 机场只认「认识我们」的 UA。实测这个机场的 CDN 对自报家门的 UA（任何不在其白名单里的
 *    标识）直接回 403 "The User-Agent has been blocked."，浏览器 UA 也一样被拦；
 *    而 clash / Shadowrocket 一类的客户端 UA 才放行。我们内置的内核是 sing-box（版本见 core.ts），
 *    它开着 Clash API 兼容模式、直接消费 Clash YAML；但机场的 UA 白名单只认主流客户端，
 *    又不可能为每个机场逐个申请白名单，所以这里按主流 Clash 客户端声明 UA ——
 *    鉴权仍完全依赖用户提供的 token 与 URL，UA 不涉及任何权限绕过。
 * 2. 机场多在 URL 里带 target= 指定返回格式（如 target=shadowrocket 会回 .conf 文本）。
 *    我们优先要 Clash YAML / sing-box / v2ray 订阅，而把原样返回的地址直接喂进去，
 *    往往拿到的是看不懂的 .conf。所以先按地址改写 target，目标内容也认不出来时再回退原地址。
 */
const SUBSCRIPTION_USER_AGENTS = [
  'clash-verge/v2.0.0',
  'clash-verge/v2.4.3',
  'ClashforWindows/0.20.39',
]

interface SubscriptionFetchTarget {
  /** 优先用 Clash YAML：parser 对它的识别最完整，也最接近内置内核的原生格式 */
  format: 'clash' | 'singbox' | 'v2ray'
  rewrite: boolean
}

const SUBSCRIPTION_TARGETS: SubscriptionFetchTarget[] = [
  { format: 'clash', rewrite: true },
  { format: 'singbox', rewrite: true },
  { format: 'v2ray', rewrite: true },
  { format: 'clash', rewrite: false },
]

/** 改写 URL 里的 target/filename（没有 target 参数时原样返回，交给回退链） */
function rewriteSubscriptionTarget(raw: string, target: string): string | null {
  try {
    const url = new URL(raw)
    if (!url.searchParams.has('target')) return null
    url.searchParams.set('target', target)
    if (url.searchParams.has('filename')) {
      const ext = target === 'singbox' ? 'json' : target === 'v2ray' ? 'txt' : 'yaml'
      url.searchParams.set('filename', `subscription.${ext}`)
    }
    return url.toString()
  } catch {
    return null
  }
}

/** 内容看起来是不是该格式的订阅（Clash YAML / sing-box JSON / base64 节点列表 / 纯链接） */
function looksLikeSubscription(text: string, format: SubscriptionFetchTarget['format']): boolean {
  const raw = text.replace(/^﻿/, '').trim()
  if (!raw) return false
  if (format === 'clash') return /^\s*(proxies|proxy-groups)\s*:/m.test(raw)
  if (format === 'singbox') return /^\s*[{[]/.test(raw) && /"outbounds"\s*:/.test(raw)
  return /^[a-z0-9+.-]+:\/\//im.test(raw) || /^[A-Za-z0-9+/=]{64,}$/m.test(raw)
}

async function fetchSubscriptionOnce(url: string, userAgent: string): Promise<Response> {
  return fetch(url, {
    headers: { 'User-Agent': userAgent },
    signal: AbortSignal.timeout(20000),
  })
}

/** 拉取订阅：地址改写 × 客户端 UA 依次尝试，返回第一个「能解析出节点」的结果 */
async function fetchSubscription(
  store: Store,
  sub: SubscriptionSource,
  persistError = true,
): Promise<{ response: Response; text: string }> {
  const userFormat = sub.format !== 'auto' ? sub.format : null
  const targets = userFormat
    ? [{ format: userFormat as SubscriptionFetchTarget['format'], rewrite: false }]
    : SUBSCRIPTION_TARGETS
  const candidates: string[] = []
  for (const target of targets) {
    const rewritten = target.rewrite ? rewriteSubscriptionTarget(sub.url, target.format) : null
    candidates.push(rewritten ?? sub.url)
    if (rewritten) candidates.push(sub.url)
  }
  const urls = [...new Set(candidates)]

  let lastError = ''
  for (const userAgent of SUBSCRIPTION_USER_AGENTS) {
    for (const url of urls) {
      let response: Response
      try {
        response = await fetchSubscriptionOnce(url, userAgent)
      } catch (error) {
        lastError = `拉取失败：${describe(error)}`
        continue
      }
      if (!response.ok) {
        /*
         * 403 以前一律写成「机场按 User-Agent 拒绝了这个请求」，但实测同一条订阅换 12 种
         * UA（clash / mihomo / Shadowrocket / v2rayN / 浏览器 / 不带 UA）拿到的都是同一个
         * 403 或 404 页面 —— 真正的原因在机场那边（链接失效、账号异常、按 IP 拦截）。
         * 把锅甩给 UA 会让用户白折腾一轮，所以这里只陈述事实并给出下一步。
         */
        lastError =
          response.status === 403 || response.status === 404
            ? `订阅获取失败：HTTP ${response.status}（机场拒绝了这条订阅链接，多半是链接已失效、账号异常或被按 IP 拦截；可先在浏览器里打开该链接确认）`
            : `订阅获取失败：HTTP ${response.status}`
        continue
      }
      const text = await response.text()
      if (response.status === 204 || !text.trim()) {
        lastError = `订阅获取失败：HTTP ${response.status}（机场返回空内容，请检查该订阅是否已到期、流量耗尽或链接已重置）`
        continue
      }
      // 用户手动指定过格式就尊重他的选择，只校验非空；auto 模式下必须能认出格式
      if (userFormat || looksLikeSubscription(text, 'clash') || looksLikeSubscription(text, 'singbox') || looksLikeSubscription(text, 'v2ray')) {
        return { response, text }
      }
      lastError = '订阅获取失败：返回内容不是可识别的订阅格式（可能是页面或 .conf 文本）'
    }
  }
  if (persistError) storeApi.upsertSubscription(store, { ...sub, lastError })
  throw new Error(lastError || '订阅获取失败：未知错误')
}

/** 拉取订阅、解析节点与流量头，落库并更新订阅元数据 */
async function syncSubscriptionNode(
  store: Store,
  sub: SubscriptionSource,
  options: { persistError?: boolean } = {},
): Promise<void> {
  const persistError = options.persistError ?? true
  const { response, text } = await fetchSubscription(store, sub, persistError)
  const nodes = parseSubscription(text, sub.format === 'auto' ? 'auto' : sub.format)
  if (!nodes.length) {
    const message = '订阅内容里没有识别到节点'
    if (persistError) storeApi.upsertSubscription(store, { ...sub, lastError: message })
    throw new Error(message)
  }
  const traffic = parseSubscriptionUserinfo(response.headers) ?? undefined
  // 订阅原文里的 host 重写（Surge [Host] / Clash hosts:）是机场给的节点域名 → 可用入口映射；
  // 原文没带时保留用户手填的值，避免同步一次就把手动配置冲掉
  const extractedHosts = formatHosts(extractHosts(text))
  storeApi.replaceNodes(
    store,
    [...storeApi.listNodes(store).filter((node) => node.sourceId !== sub.id), ...nodes.map((node) => ({ ...node, sourceId: sub.id, rawUri: toShareUri(node) }))],
  )
  storeApi.upsertSubscription(store, {
    ...sub,
    lastSyncedAt: Date.now(),
    nodeCount: nodes.length,
    traffic: traffic ?? sub.traffic,
    etag: response.headers.get('etag') ?? sub.etag,
    hosts: extractedHosts || sub.hosts,
    lastError: undefined,
  })
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/* ---------------- 托盘 / 退出 ---------------- */

/** 托盘菜单用的同步快照：构建菜单不能 await，否则右键会卡住 */
export function getTraySnapshot(store: Store): { state: ProxyRuntimeState; summary: ProxyConfigSummary } {
  return { state: core.getRuntimeStateSync(store), summary: storeApi.summary(store) }
}

export function copyTerminalCommand(port: number): string {
  const command =
    process.platform === 'win32'
      ? `set http_proxy=http://127.0.0.1:${port}\r\nset https_proxy=http://127.0.0.1:${port}`
      : `export http_proxy=http://127.0.0.1:${port} https_proxy=http://127.0.0.1:${port} all_proxy=socks5://127.0.0.1:${port}`
  void import('electron').then(({ clipboard }) => clipboard.writeText(command))
  return command
}

/** 托盘动作：全部转成 IPC 里那套编排函数，不重复实现 */
export const proxyActions = {
  start: (store: Store) => {
    assertProxyAllowedInDev()
    return core.startProxy(store)
  },
  stop: async (store: Store) => {
    if (core.isDevProxyDisabled()) return core.getRuntimeStateSync(store)
    // 还原系统代理时仍须识别抓包端口；内核停止后再释放监听，不必重载。
    const state = await core.stopProxy(store)
    if (!mitm.isRunning()) return state
    await stopMitmAndRestore(store)
    void pushState(true)
    return core.getRuntimeStateSync(store)
  },
  setRouteMode: (store: Store, mode: ProxyRouteMode) => {
    assertProxyAllowedInDev()
    return core.updateRouteMode(store, mode)
  },
  setTunEnabled: async (store: Store, enabled: boolean) => {
    assertProxyAllowedInDev()
    try {
      await tun.setTunEnabled(enabled)
    } finally {
      const profile = storeApi.activeProfile(store)
      if (profile) push({ type: 'tun', profileId: profile.id, enabled: profile.tun.enabled })
      void pushState(true)
    }
    return core.getRuntimeStateSync(store)
  },
  setMitmEnabled: async (store: Store, enabled: boolean): Promise<MitmStatus> => {
    assertProxyAllowedInDev()
    if (enabled) await startMitmWithProfile(store)
    else await stopMitmAndRestore(store)
    return mitmStatus(store)
  },
  selectNode: async (store: Store, groupTag: string, nodeTag: string) => {
    const ok = await clashApi.selectProxy(groupTag, nodeTag)
    if (ok) {
      const tag = nodeTag.startsWith('node-') ? nodeTag.slice(5) : nodeTag
      if (tag && tag !== 'direct' && tag !== 'reject') storeApi.setActiveNodeTag(store, tag)
    }
  },
}

/**
 * 应用退出：任何路径都要把系统代理还原、核心与 MITM 停干净。
 * 返回 Promise 让 before-quit 能 await（networksetup 是异步的）。
 */
export async function shutdownProxySystem(store: Store): Promise<void> {
  stopRealtime()
  try {
    if (mitm.isRunning()) {
      await mitm.stopMitm()
      core.setMitmActive(false)
      core.registerSystemProxyOverride(null)
    }
  } catch {
    /* MITM 关闭失败不阻塞退出：接下来核心退出会还原系统代理 */
  }
  await core.stopProxy(store).catch(() => undefined)
  await core.shutdownProxy(store).catch(() => undefined)
}

/** 初始化时的清理：版本不一致的旧二进制缓存 */
export function initializeProxySystem(): void {
  core.cleanupStaleCore()
  // 两个实例同时开着时，系统代理可能指向对方。所有改了「会重载内核」的设置都以 get-state
  // 收尾，在这里补一次归属检查，工作台和托盘展示的「是否接管系统流量」就不会骗人
  core.refreshSystemProxyOwnership().catch(() => undefined)
}

/**
 * 登录时自动开启代理：应用就绪后在后台拉起核心，不阻塞窗口与托盘创建。
 *
 * 只认持久化开关，不看「上次退出时代理是否在跑」—— 用户关机前手动停掉（例如切到其他客户端）
 * 是常见操作，但下次登录仍希望本应用按开关自己拉起。启动失败只记日志、不抛，
 * core 自己会在退出时还原系统代理，不会把系统代理留在死端口。
 */
export function autoStartProxyIfEnabled(store: Store): void {
  if (core.isDevProxyDisabled() || !storeApi.getAutoStart(store) || core.isProxyRunning()) return
  void (async () => {
    try {
      // 与 proxy:start / 托盘启动保持一致：MITM 挂好、直连模式切回规则后再拉核心
      await startMitmWithProfileIfEnabled(store)
      if (storeApi.getRouteMode(store) === 'direct') await core.updateRouteMode(store, 'rule')
      await core.startProxy(store)
    } catch (error) {
      console.error(`[proxy] 登录自动开启失败：${describe(error)}`)
    }
  })()
}

export type { ProxyNode, MitmConfig }
