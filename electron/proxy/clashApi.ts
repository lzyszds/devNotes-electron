/*
 * Clash API 客户端：sing-box 的 experimental.clash_api 暴露了 Clash 兼容的
 * HTTP + WebSocket 接口，我们用它做三件事：
 * 1. 热切换：PUT /proxies/:tag 改 selector、PATCH /configs 改出站模式 → 不断流
 * 2. 真实延迟：GET /proxies/:tag/delay 走完整代理握手，替代旧版 TCP ping
 * 3. 实时遥测：WS /connections /traffic /logs → 活动连接页与网速曲线
 *
 * 约定：所有函数在核心没起来时都要「优雅失败」（返回 null / false / 空数组），
 * 因为它们会被界面高频调用，抛错反而会让 IPC 报错刷屏。
 *
 * 为什么直接 import 'ws' 而不走 electron 自带的 WebSocket：
 * Electron 主进程的全局 fetch / WebSocket 实现和 Node 网络栈的交互在不同版本间
 * 表现不一，且部分内网环境要自定义 agent；ws 体积小、行为稳定，也便于关闭代理
 * 环境变量干扰（代理进程自己不能被系统代理回环）。
 */
import { CLASH_API_PORT, CLASH_API_SECRET } from './store'
import type { CoreLogEntry, ProxyConnection, ProxyRouteMode, TrafficSample } from './types'

/*
 * ws 目前没有 @types/ws：通过一个中性别名引入，让它直接被判为 any，
 * 而不是走 TS7016（无类型模块）这条硬错误。用到的表面由 ws.d.ts 声明。
 * 装回 @types/ws 后改成 `import WebSocket from 'ws'` 并删掉 ws.d.ts。
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const wsRuntime: new (url: string, options?: { headers?: Record<string, string> }) => WebSocket = require('ws')

const BASE = `http://127.0.0.1:${CLASH_API_PORT}`
const WS_BASE = `ws://127.0.0.1:${CLASH_API_PORT}`
const AUTH = { Authorization: `Bearer ${CLASH_API_SECRET}` }
/** 连接表最多留多少条：和渲染层虚拟列表一致，避免长时间运行内存膨胀 */
const CONNECTION_RING = 500
const LOG_RING = 500

/* ---------------- HTTP ---------------- */

async function request<T>(path: string, init: RequestInit = {}, timeout = 3000): Promise<T | null> {
  try {
    const response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { ...AUTH, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeout),
    })
    if (!response.ok) return null
    if (response.status === 204) return true as unknown as T
    const text = await response.text()
    return text ? (JSON.parse(text) as T) : (true as unknown as T)
  } catch {
    return null
  }
}

/** 探测 Clash API 是否可用（同时用 secret 校验，确保连的是我们自己的核心） */
export async function ping(): Promise<boolean> {
  const result = await request<Record<string, unknown>>('/version', {}, 1500)
  return Boolean(result)
}

/* ---------------- 策略组 / 延迟 ---------------- */

interface ClashProxyEntry {
  type?: string
  now?: string
  all?: string[]
  history?: Array<{ time: string; delay: number }>
}

/** GET /proxies：返回 tag → 当前选中 / 成员 / 最近延迟，供策略组页直接渲染 */
export async function getProxies(): Promise<Record<string, { type: string; now?: string; all: string[]; delay?: number }> | null> {
  const data = await request<{ proxies?: Record<string, ClashProxyEntry> }>('/proxies')
  if (!data?.proxies) return null
  const result: Record<string, { type: string; now?: string; all: string[]; delay?: number }> = {}
  for (const [tag, entry] of Object.entries(data.proxies)) {
    const last = entry.history?.[entry.history.length - 1]
    result[tag] = {
      type: entry.type ?? '',
      now: entry.now,
      all: entry.all ?? [],
      ...(last ? { delay: last.delay } : {}),
    }
  }
  return result
}

/** GET /proxies/:tag：单个出站的状态，包含 selector 的 now */
export async function getProxy(tag: string): Promise<{ type: string; now?: string; all: string[]; delay?: number } | null> {
  const data = await request<ClashProxyEntry>(`/proxies/${encodeURIComponent(tag)}`)
  if (!data) return null
  const last = data.history?.[data.history.length - 1]
  return { type: data.type ?? '', now: data.now, all: data.all ?? [], ...(last ? { delay: last.delay } : {}) }
}

/** PUT /proxies/:tag 选中组成员。selector 之外（urltest 等）核心会拒绝，返回 false */
export async function selectProxy(groupTag: string, target: string): Promise<boolean> {
  const result = await request(`/proxies/${encodeURIComponent(groupTag)}`, {
    method: 'PUT',
    body: JSON.stringify({ name: target }),
  })
  return result !== null
}

/**
 * 默认测速地址改用 HTTP 204（与 Surge 默认策略一致）：
 * 剥掉目标站 TLS 握手开销，数字更接近真实链路往返延迟（RTT），抖动也更小。
 */
export const DEFAULT_TEST_URL = 'http://cp.cloudflare.com/generate_204'
export const DEFAULT_TEST_TIMEOUT_MS = 2500
export const DEFAULT_TEST_CONCURRENCY = 24

async function singleDelayProbe(
  tag: string,
  url: string,
  timeout: number,
): Promise<{ ok: boolean; ms: number; error?: string; kind: 'real' }> {
  const path = `/proxies/${encodeURIComponent(tag)}/delay?url=${encodeURIComponent(url)}&timeout=${timeout}`
  const data = await request<{ delay?: number; message?: string }>(path, {}, timeout + 800)
  if (!data) return { ok: false, ms: -1, error: '核心未运行或测速超时', kind: 'real' }
  if (typeof data.delay === 'number' && data.delay > 0) return { ok: true, ms: data.delay, kind: 'real' }
  return { ok: false, ms: -1, error: data.message || '测速失败', kind: 'real' }
}

/**
 * GET /proxies/:tag/delay：经过完整代理协议握手的真实延迟。
 * 开启 warmRtt 时会连测两次并取较小值，避开首次 DNS / 建连冷启动抖动（更接近 Surge RTT 体感）。
 */
export async function testDelay(
  tag: string,
  url = DEFAULT_TEST_URL,
  timeout = DEFAULT_TEST_TIMEOUT_MS,
  options?: { warmRtt?: boolean },
): Promise<{ ok: boolean; ms: number; error?: string; kind: 'real' }> {
  const first = await singleDelayProbe(tag, url, timeout)
  if (!first.ok || !options?.warmRtt) return first
  const second = await singleDelayProbe(tag, url, timeout)
  if (!second.ok) return first
  return { ok: true, ms: Math.min(first.ms, second.ms), kind: 'real' }
}

/** 测延迟但不断开正在使用的连接（每完成一个立刻回调，默认并发 5 避免排队导致假超时） */
export async function testAllDelay(
  tags: string[],
  url = DEFAULT_TEST_URL,
  options?: {
    timeout?: number
    warmRtt?: boolean
    concurrency?: number
    signal?: AbortSignal
    onResult?: (tag: string, result: { ok: boolean; ms: number; error?: string; kind: 'real' }) => void
  },
): Promise<Record<string, { ok: boolean; ms: number; error?: string; kind: 'real' }>> {
  const result: Record<string, { ok: boolean; ms: number; error?: string; kind: 'real' }> = {}
  const concurrency = options?.concurrency ?? DEFAULT_TEST_CONCURRENCY
  const timeout = options?.timeout ?? DEFAULT_TEST_TIMEOUT_MS
  const signal = options?.signal
  const queue = [...tags]
  const worker = async () => {
    while (queue.length && !signal?.aborted) {
      const tag = queue.shift()
      if (!tag) return
      const entry = await testDelay(tag, url, timeout, { warmRtt: options?.warmRtt })
      if (signal?.aborted) return
      result[tag] = entry
      options?.onResult?.(tag, entry)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tags.length) }, () => worker()))
  return result
}

/* ---------------- 出站模式 ---------------- */

/**
 * PATCH /configs 切 Rule / Global / Direct。
 * Clash 的 mode 和我们的 routeMode 一一对应：global / direct 由配置里 route.rules 的
 * clash_mode 规则表达（见 configBuilder），切回 rule 立即恢复规则分流。
 *
 * 必须读回来确认：sing-box 对「不在 mode-list 里的模式」也回 204，
 * 只看状态码的话界面会显示成已切换、内核其实还在按原模式跑。
 */
export async function setMode(mode: ProxyRouteMode): Promise<boolean> {
  const result = await request('/configs', { method: 'PATCH', body: JSON.stringify({ mode }) }, 5000)
  if (result === null) return false
  const current = await request<{ mode?: string }>('/configs')
  return current?.mode === mode
}

/* ---------------- 连接 ---------------- */

interface ClashConnection {
  id: string
  upload: number
  download: number
  start: string
  chains: string[]
  rule: string
  rulePayload: string
  metadata: {
    network?: string
    host?: string
    destinationIP?: string
    destinationPort?: string
    processPath?: string
    process?: string
  }
}

function mapConnection(raw: ClashConnection, closedAt?: number): ProxyConnection {
  const meta = raw.metadata ?? {}
  const host = meta.host || meta.destinationIP || ''
  const port = Number(meta.destinationPort) || 0
  const processRaw = meta.processPath || meta.process || ''
  return {
    id: raw.id,
    start: Date.parse(raw.start) || Date.now(),
    destination: port ? `${host}:${port}` : host,
    host,
    port,
    network: meta.network === 'udp' ? 'udp' : 'tcp',
    ...(processRaw ? { process: processRaw.split(/[\\/]/).pop() } : {}),
    rule: raw.rule || '',
    rulePayload: raw.rulePayload || '',
    // Clash 的 chains 是「节点 → 组」自内向外，界面想要「组 → 节点」，翻转并去掉空项
    chains: [...(raw.chains ?? [])].reverse().filter(Boolean),
    upload: raw.upload || 0,
    download: raw.download || 0,
    ...(closedAt ? { closedAt } : {}),
  }
}

/**
 * 连接表环形缓冲：
 * - 活跃连接按 id 覆盖（每次 WS 快照都是全量 upload/download，直接更新）
 * - 快照里消失的连接标记 closedAt 留在尾部，活动页的「历史」标签直接用
 * - 超过 500 条丢最旧的
 */
const connections = new Map<string, ProxyConnection>()
/** 没有订阅者时 WS 不会跑，靠这里记下最后一次快照，保证 getConnections 不空 */
let lastSnapshot: ProxyConnection[] = []

function applySnapshot(raw: ClashConnection[]): void {
  const now = Date.now()
  const seen = new Set<string>()
  for (const item of raw) {
    seen.add(item.id)
    connections.set(item.id, mapConnection(item))
  }
  for (const [id, item] of connections) {
    if (!seen.has(id) && !item.closedAt) {
      connections.set(id, { ...item, closedAt: now })
    }
  }
  // 先丢已关闭且最旧的，再丢活跃但超额的（极端情况下活跃连接本身超过 500）
  if (connections.size > CONNECTION_RING) {
    const sorted = [...connections.values()].sort((a, b) => (a.closedAt ?? Infinity) - (b.closedAt ?? Infinity) || a.start - b.start)
    for (const item of sorted.slice(0, connections.size - CONNECTION_RING)) connections.delete(item.id)
  }
  lastSnapshot = [...connections.values()]
}

export function getConnections(): ProxyConnection[] {
  return connections.size ? [...connections.values()] : lastSnapshot
}

/** 核心停了就收尾：全部标 closedAt 并入历史快照，否则下次起来「活跃数」还带着上一次的残留 */
export function markAllConnectionsClosed(closedAt: number): ProxyConnection[] {
  for (const [id, item] of connections) {
    if (!item.closedAt) connections.set(id, { ...item, closedAt })
  }
  if (!connections.size) lastSnapshot = lastSnapshot.map((item) => (item.closedAt ? item : { ...item, closedAt }))
  return getConnections()
}

export async function closeConnection(id: string): Promise<boolean> {
  const result = await request(`/connections/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (result !== null) {
    const existing = connections.get(id)
    if (existing) connections.set(id, { ...existing, closedAt: Date.now() })
  }
  return result !== null
}

export async function closeAllConnections(): Promise<boolean> {
  const result = await request('/connections', { method: 'DELETE' })
  if (result !== null) {
    for (const [id, item] of connections) connections.set(id, { ...item, closedAt: item.closedAt ?? Date.now() })
  }
  return result !== null
}

export function clearConnectionHistory(): void {
  for (const [id, item] of connections) if (item.closedAt) connections.delete(id)
  lastSnapshot = [...connections.values()]
}

/* ---------------- 流量 / 日志 ---------------- */

const logRing: CoreLogEntry[] = []

/** 每次 startRealtime 加一：界面据此知道两次采样属于不同运行，曲线不能直接连起来 */
let trafficRun = 0

export function resetTrafficRun(): void {
  trafficRun += 1
}

export function getRecentClashLogs(limit = 200): CoreLogEntry[] {
  return logRing.slice(-limit)
}

function normalizeLevel(value: unknown): CoreLogEntry['level'] {
  const level = String(value ?? 'info').toLowerCase()
  if (level === 'debug' || level === 'warn' || level === 'warning' || level === 'error' || level === 'fatal') {
    return level === 'warning' ? 'warn' : level === 'fatal' ? 'error' : level
  }
  return 'info'
}

/* ---------------- WebSocket 订阅 ---------------- */

type Unsubscribe = () => void

interface StreamOptions {
  /** 3 次快速重连失败后放慢到 5s，避免核心重启窗口里空转 */
  fastRetries?: number
}

/*
 * 统一的 WS 订阅骨架：自动重连 + 指数退避。核心重启时 WS 必然断开，
 * 这里由客户端自己重连，而不是让上层感知「连接断了」再去拉一次状态。
 */
function subscribeStream<T>(path: string, onMessage: (data: unknown) => T | undefined, onData: (value: T) => void, options: StreamOptions = {}): Unsubscribe {
  let socket: WebSocket | null = null
  let closed = false
  let attempts = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const fastRetries = options.fastRetries ?? 3

  const connect = () => {
    if (closed) return
    try {
      socket = new wsRuntime(`${WS_BASE}${path}`, { headers: { Authorization: `Bearer ${CLASH_API_SECRET}` } })
    } catch {
      schedule()
      return
    }
    socket.on('open', () => {
      attempts = 0
    })
    socket.on('message', (data) => {
      try {
        const parsed = onMessage(JSON.parse(data.toString()))
        if (parsed !== undefined) onData(parsed)
      } catch {
        /* 单条脏消息忽略 */
      }
    })
    socket.on('error', () => {
      /* 错误统一走 close 重连 */
    })
    socket.on('close', () => {
      socket = null
      schedule()
    })
  }

  const schedule = () => {
    if (closed || timer) return
    attempts += 1
    const delay = attempts <= fastRetries ? 500 : Math.min(5000, 1000 * (attempts - fastRetries + 1))
    timer = setTimeout(() => {
      timer = null
      connect()
    }, delay)
  }

  connect()
  return () => {
    closed = true
    if (timer) clearTimeout(timer)
    timer = null
    try {
      socket?.close()
    } catch {
      /* 已关闭 */
    }
    socket = null
  }
}

/**
 * 活跃连接流。Clash 每次推送都是全量快照，直接替换；同时维护环形缓冲。
 * 回调频率跟随核心（通常 1s 一次），节流交给渲染层 / 推送层做。
 */
export function subscribeConnections(cb: (connections: ProxyConnection[]) => void): Unsubscribe {
  return subscribeStream<ProxyConnection[]>(
    '/connections',
    (data) => {
      const payload = data as { connections?: ClashConnection[] }
      if (!Array.isArray(payload?.connections)) return undefined
      applySnapshot(payload.connections)
      return payload.connections.map((item) => mapConnection(item))
    },
    cb,
  )
}

/**
 * 实时速率。Clash 推的是累计值 upTotal/downTotal，渲染层要的是「每秒」，
 * 这里用两次推送的差值换算成 B/s，并顺手保留最近 120 个采样点。
 */
export function subscribeTraffic(cb: (sample: TrafficSample) => void): Unsubscribe {
  let prevUp = -1
  let prevDown = -1
  let prevAt = 0
  return subscribeStream<TrafficSample>(
    '/traffic',
    (data) => {
      const payload = data as { up?: number; down?: number; upTotal?: number; downTotal?: number }
      const now = Date.now()
      const upTotal = Number(payload?.upTotal ?? payload?.up ?? 0)
      const downTotal = Number(payload?.downTotal ?? payload?.down ?? 0)
      if (prevUp < 0 || prevAt === 0) {
        prevUp = upTotal
        prevDown = downTotal
        prevAt = now
        return undefined
      }
      const seconds = Math.max(0.2, (now - prevAt) / 1000)
      // 累计量变小只可能是核心重启；截成 0 会把「重启后第一次推送」算成一段假的高速
      const up = upTotal >= prevUp ? Math.round((upTotal - prevUp) / seconds) : 0
      const down = downTotal >= prevDown ? Math.round((downTotal - prevDown) / seconds) : 0
      prevUp = upTotal
      prevDown = downTotal
      prevAt = now
      return { t: now, up, down, run: trafficRun } satisfies TrafficSample
    },
    cb,
  )
}

/** 核心日志流（Clash /logs）。level 已归一为 debug/info/warn/error */
export function subscribeLogs(cb: (entry: CoreLogEntry) => void): Unsubscribe {
  return subscribeStream<CoreLogEntry>(
    '/logs?level=info',
    (data) => {
      const payload = data as { type?: string; payload?: string }
      if (!payload || typeof payload.payload !== 'string') return undefined
      const entry: CoreLogEntry = { level: normalizeLevel(payload.type), message: payload.payload, t: Date.now() }
      logRing.push(entry)
      if (logRing.length > LOG_RING) logRing.splice(0, logRing.length - LOG_RING)
      return entry
    },
    cb,
  )
}
