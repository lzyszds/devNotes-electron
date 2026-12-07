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
import { ipcMain } from 'electron'
import type Store from 'electron-store'
import * as core from './core'
import * as clashApi from './clashApi'
import * as mitm from './mitm'
import * as storeApi from './store'
import { createTunManager } from './tun'
import { parseLinks, parseSubscription, parseSubscriptionUserinfo, toShareUri } from './parser'
import { testRule as runRuleTest } from './configBuilder'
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
} from './types'

export * from './types'

/** 推送通道名：preload 的 onProxyEvent 就挂在这条事件上 */
const PUSH_CHANNEL = 'proxy:push'

/** MITM 前置端口：系统代理指向它，再原样转发到 sing-box mixed 入站 */
function mitmPort(store: Store): number {
  return storeApi.getLocalPort(store) + 1
}

let currentStore: Store | null = null
let pushSink: ((event: ProxyPushEvent) => void) | null = null
let unsubscribers: Array<() => void> = []
let trafficActive = false
/** 渲染层是否正在看代理页；false 时不推 traffic/connections，只保留必要状态 */
let rendererVisible = false
let lastStateSig = ''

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
async function pushState(): Promise<void> {
  const store = currentStore
  if (!store || !pushSink) return
  const state = await core.getRuntimeState(store).catch(() => core.getRuntimeStateSync(store))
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
  rendererVisible = true

  unsubscribers.push(
    clashApi.subscribeTraffic((sample) => {
      if (rendererVisible) push({ type: 'traffic', sample })
    }),
    clashApi.subscribeConnections((connections: ProxyConnection[]) => {
      if (rendererVisible) push({ type: 'connections', connections })
    }),
    clashApi.subscribeLogs((entry) => push({ type: 'log', entry })),
    core.subscribeLog((entry) => push({ type: 'log', entry })),
    mitm.subscribe((session) => push({ type: 'mitm', session })),
  )
  // 每隔一会儿刷新一次状态（Clash API 会自己推送，但 TUN / 系统代理 / 错误不会）
  const timer = setInterval(() => void pushState(), 2000)
  unsubscribers.push(() => clearInterval(timer))
}

function stopRealtime(): void {
  if (!trafficActive) return
  trafficActive = false
  rendererVisible = false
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

/** 让「节点选择」组的成员包含全部节点；用户手动改过的组不动 */
function syncGroupMembers(store: Store): void {
  const profile = storeApi.activeProfile(store)
  if (!profile) return
  const nodes = storeApi.listNodes(store)
  const allTags = nodeTagsOf(nodes)
  let changed = false
  const policyGroups = profile.policyGroups.map((group) => {
    if (group.id === 'grp-main' || group.tag === storeApi.GROUP.main) {
      changed = true
      // 保留策略组与 DIRECT 作为快捷项，节点放在它们前面优先显示
      return { ...group, members: [...allTags, storeApi.GROUP.auto, storeApi.OUTBOUND_DIRECT] }
    }
    if (group.type === 'urltest' || group.tag === storeApi.GROUP.auto) {
      changed = true
      return { ...group, members: allTags }
    }
    return group
  })
  if (changed) storeApi.updateProfile(store, profile.id, { policyGroups })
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

  const tun = createTunManager(store)
  tun.registerTunCoreHooks({
    reloadCore: async () => {
      await core.reloadCore(store)
    },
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

  // 推送：状态变化统一走 pushState；渲染层不可见时不收 traffic（用 visibility 回调）
  rendererVisible = options.isRendererVisible ? options.isRendererVisible() : false

  const notifyState = () => {
    // 代理起停会改变「是否该订阅托盘速率」；每次状态变化顺手对齐一次
    syncTraySpeedSubscriber()
    void pushState().finally(() => options.onStateChanged?.())
  }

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
    await startMitmWithProfileIfEnabled(store)
    return core.startProxy(store)
  }))
  ipcMain.handle('proxy:stop', wrap(async () => {
    if (mitm.isRunning()) await stopMitmAndRestore(store)
    return core.stopProxy(store)
  }))
  ipcMain.handle('proxy:restart', wrap(() => core.restartProxy(store)))
  ipcMain.handle('proxy:set-route-mode', wrap((mode: ProxyRouteMode) => core.updateRouteMode(store, mode)))
  ipcMain.handle('proxy:set-local-port', wrap((port: number) => core.updateLocalPort(store, Number(port))))
  ipcMain.handle('proxy:set-tun-enabled', wrap(async (enabled: boolean) => {
    // TUN 需要 setuid 的二进制路径；先确保核心就绪再提权
    const binary = await core.ensureCore()
    await tun.setTunEnabled(Boolean(enabled), binary)
    return core.getRuntimeState(store)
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
    await syncSubscriptionNode(store, sub)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:update-subscription', wrap((id: string, patch: SubscriptionPatch) => {
    const subs = storeApi.listSubscriptions(store)
    const target = subs.find((sub) => sub.id === id)
    if (!target) throw new Error('找不到该订阅')
    storeApi.upsertSubscription(store, { ...target, ...patch, id })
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
    storeApi.setActiveProfile(store, String(id))
    await reloadIfRunning(store)
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:create-profile', wrap((name: string) => {
    storeApi.createProfile(store, String(name ?? ''))
    return storeApi.summary(store)
  }))
  ipcMain.handle('proxy:update-profile', wrap(async (id: string, patch: Partial<import('./types').ProxyProfile>) => {
    storeApi.updateProfile(store, String(id), patch)
    // 改规则 / DNS / TUN / 开关这类都要生效：运行中平滑重载（校验失败会保留旧配置）
    if (core.isProxyRunning()) {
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
    const ok = await clashApi.selectProxy(groupTag, nodeTag)
    if (!ok) throw new Error('切换节点失败：Clash API 不可用（内核可能未运行）')
    // 记录到「节点选择」组的选中项，托盘与界面高亮据此显示
    const tag = nodeTag.startsWith('node-') ? nodeTag.slice(5) : nodeTag
    if (tag && tag !== 'direct' && tag !== 'reject') storeApi.setActiveNodeTag(store, tag)
    return core.getRuntimeState(store)
  }))
  ipcMain.handle('proxy:test-latency', wrap(async (target: string) => {
    if (!core.isProxyRunning()) return { ok: false, ms: -1, error: '代理未运行，无法测试真实延迟' }
    const tag = target.startsWith('node-') ? target : `node-${target}`
    return clashApi.testDelay(tag)
  }))
  ipcMain.handle('proxy:test-latency-all', wrap(async () => {
    if (!core.isProxyRunning()) return {}
    const nodes = storeApi.listNodes(store)
    return clashApi.testAllDelay(nodeTagsOf(nodes))
  }))
  ipcMain.handle('proxy:test-rule', wrap((input: RuleTestInput) => runRuleTest(store, input)))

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
    if (visible) {
      rendererVisible = true
      startRealtime()
    } else {
      rendererVisible = false
    }
  })

  // preload 通过 'proxy:subscribe' 注册一个 webContents，事件统一发到它
  ipcMain.handle('proxy:subscribe', (event) => {
    const sender = event.sender
    pushSink = (payload) => {
      if (!sender.isDestroyed()) sender.send(PUSH_CHANNEL, payload)
    }
    startRealtime()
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
async function fetchSubscription(store: Store, sub: SubscriptionSource): Promise<{ response: Response; text: string }> {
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
      // 用户手动指定过格式就尊重他的选择，只校验非空；auto 模式下必须能认出格式
      if (userFormat || looksLikeSubscription(text, 'clash') || looksLikeSubscription(text, 'singbox') || looksLikeSubscription(text, 'v2ray')) {
        return { response, text }
      }
      lastError = '订阅获取失败：返回内容不是可识别的订阅格式（可能是页面或 .conf 文本）'
    }
  }
  storeApi.upsertSubscription(store, { ...sub, lastError })
  throw new Error(lastError || '订阅获取失败：未知错误')
}

/** 拉取订阅、解析节点与流量头，落库并更新订阅元数据 */
async function syncSubscriptionNode(store: Store, sub: SubscriptionSource): Promise<void> {
  const { response, text } = await fetchSubscription(store, sub)
  const nodes = parseSubscription(text, sub.format === 'auto' ? 'auto' : sub.format)
  if (!nodes.length) {
    const message = '订阅内容里没有识别到节点'
    storeApi.upsertSubscription(store, { ...sub, lastError: message })
    throw new Error(message)
  }
  const traffic = parseSubscriptionUserinfo(response.headers) ?? undefined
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
  start: (store: Store) => core.startProxy(store),
  stop: async (store: Store) => {
    if (mitm.isRunning()) await stopMitmAndRestore(store)
    return core.stopProxy(store)
  },
  setRouteMode: (store: Store, mode: ProxyRouteMode) => core.updateRouteMode(store, mode),
  setTunEnabled: async (store: Store, enabled: boolean) => {
    const binary = await core.ensureCore()
    const tun = createTunManager(store)
    tun.registerTunCoreHooks({
      reloadCore: async () => {
        await core.reloadCore(store)
      },
    })
    await tun.setTunEnabled(enabled, binary)
    return core.getRuntimeState(store)
  },
  setMitmEnabled: async (store: Store, enabled: boolean): Promise<MitmStatus> => {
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

export type { ProxyNode, MitmConfig }
