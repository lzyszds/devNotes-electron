/*
 * 代理工作台的 Zustand 状态库。
 *
 * 高频推送（traffic / connections / log）不直接 set：主进程已经节流过一次，
 * 这里再按一帧合并 —— 一次 set 带上这一帧里所有事件，避免每条连接都触发
 * 一次整树重渲染。环形缓冲的上限（流量 60 点、日志 300 条、抓包 500 条）
 * 是为了长时间挂着工作台时内存不涨。
 */
import { create } from 'zustand'
import { getProxyWorkbench, onProxyEvent } from '@/platform/proxyWorkbench'
import type {
  CoreLogEntry,
  LatencyResult,
  MitmSessionSummary,
  ProxyConfigSummary,
  ProxyConnection,
  ProxyPushEvent,
  ProxyRuntimeState,
  TrafficSample,
} from './proxyTypes'

const TRAFFIC_LIMIT = 60
const LOG_LIMIT = 300
const MITM_LIMIT = 500

/** 单节点测速的瞬时状态。放在 store 里是因为 MasterBar 的「全部测速」和策略组页共用 */
export type NodeLatency = { state: 'testing' | 'ok' | 'fail'; ms?: number }

const EMPTY_STATE: ProxyRuntimeState = {
  running: false,
  coreReady: false,
  coreVersion: '',
  busy: false,
  routeMode: 'rule',
  systemProxy: false,
  tunActive: false,
  mitmActive: false,
  localPort: 7891,
  autoStart: false,
}

const EMPTY_CONFIG: ProxyConfigSummary = {
  profiles: [],
  subscriptions: [],
  nodes: [],
  activeProfileId: '',
}

interface ProxyStore {
  runtime: ProxyRuntimeState
  config: ProxyConfigSummary
  traffic: TrafficSample[]
  connections: ProxyConnection[]
  logs: CoreLogEntry[]
  mitmSessions: MitmSessionSummary[]
  loaded: boolean
  /** 按出站 tag（node-<id>）索引的测速结果，MasterBar 与策略组页共享 */
  latency: Record<string, NodeLatency>
  testingAll: boolean
  refresh(): Promise<void>
  /** 只刷新配置（改规则 / 订阅后调用，不动运行时状态） */
  refreshConfig(): Promise<void>
  /** 挂上推送订阅；幂等，重复调用不会叠两份监听。返回取消函数 */
  startSubscription(): () => void
  clearLogs(): void
  clearMitmSessions(): void
  /** 测单个节点（tag 为 node-<id>） */
  testLatency(tag: string): Promise<void>
  /** 对全部节点批量测速 */
  testAllLatency(): Promise<void>
}

/** 这一帧攒下来的推送，下一次 rAF 一次性落进 store */
interface PendingFrame {
  runtime?: ProxyRuntimeState
  traffic?: TrafficSample
  connections?: ProxyConnection[]
  logs: CoreLogEntry[]
  mitm: MitmSessionSummary[]
}

let unsubscribe: (() => void) | null = null
let frameHandle = 0
let pending: PendingFrame | null = null

function applyFrame(set: (partial: Partial<ProxyStore> | ((s: ProxyStore) => Partial<ProxyStore>)) => void) {
  frameHandle = 0
  const frame = pending
  pending = null
  if (!frame) return
  set((current) => {
    const next: Partial<ProxyStore> = {}
    if (frame.runtime) next.runtime = frame.runtime
    if (frame.traffic) {
      // 序号变了说明主进程重开过一次运行（核心重启 / 重新订阅），旧曲线直接丢掉，不能接在新样本前面
      const previous = current.traffic[current.traffic.length - 1]
      const restarted = previous !== undefined && previous.run !== frame.traffic.run
      next.traffic = [...(restarted ? [] : current.traffic), frame.traffic].slice(-TRAFFIC_LIMIT)
    }
    if (frame.connections) next.connections = frame.connections
    if (frame.logs.length) next.logs = [...current.logs, ...frame.logs].slice(-LOG_LIMIT)
    if (frame.mitm.length) {
      // 同一条会话可能被改写后再次推送，用 id 去重保最新
      const byId = new Map(current.mitmSessions.map((session) => [session.id, session]))
      for (const session of frame.mitm) byId.set(session.id, session)
      next.mitmSessions = [...byId.values()].slice(-MITM_LIMIT)
    }
    return next
  })
}

function enqueue(event: ProxyPushEvent, set: Parameters<typeof applyFrame>[0]) {
  if (!pending) pending = { logs: [], mitm: [] }
  switch (event.type) {
    case 'state':
      pending.runtime = event.state
      break
    case 'traffic':
      pending.traffic = event.sample
      break
    case 'connections':
      pending.connections = event.connections
      break
    case 'log':
      pending.logs.push(event.entry)
      break
    case 'mitm':
      pending.mitm.push(event.session)
      break
  }
  if (!frameHandle) frameHandle = requestAnimationFrame(() => applyFrame(set))
}

export const useProxyStore = create<ProxyStore>((set, get) => ({
  runtime: EMPTY_STATE,
  config: EMPTY_CONFIG,
  traffic: [],
  connections: [],
  logs: [],
  mitmSessions: [],
  loaded: false,
  latency: {},
  testingAll: false,

  async refresh() {
    const api = getProxyWorkbench()
    const [runtime, config] = await Promise.all([api.getState(), api.getConfig()])
    set({ runtime, config, loaded: true })
  },

  async refreshConfig() {
    const config = await getProxyWorkbench().getConfig()
    set({ config })
  },

  startSubscription() {
    if (unsubscribe) return unsubscribe
    // 重新进入工作台时主进程会给一份新的运行序号；先清空，免得旧曲线挂在新会话前面
    set({ traffic: [] })
    unsubscribe = onProxyEvent((event) => enqueue(event, set))
    void get().refresh().catch(() => set({ loaded: true }))
    return () => {
      unsubscribe?.()
      unsubscribe = null
      if (frameHandle) cancelAnimationFrame(frameHandle)
      frameHandle = 0
      pending = null
    }
  },

  clearLogs() {
    set({ logs: [] })
  },

  clearMitmSessions() {
    set({ mitmSessions: [] })
    void getProxyWorkbench().clearMitmSessions().catch(() => undefined)
  },

  async testLatency(tag) {
    const applyResult = (result: LatencyResult | undefined) =>
      set((state) => ({
        latency: { ...state.latency, [tag]: result?.ok ? { state: 'ok', ms: result.ms } : { state: 'fail' } },
      }))
    set((state) => ({ latency: { ...state.latency, [tag]: { state: 'testing' } } }))
    try {
      applyResult(await getProxyWorkbench().testLatency(tag))
    } catch {
      applyResult(undefined)
    }
  },

  async testAllLatency() {
    if (get().testingAll) return
    const cfg = get().config
    const profile = activeProfileOf(cfg)
    const allowed = profile ? new Set(profile.subscriptionIds) : null
    const nodes = allowed
      ? cfg.nodes.filter((node) => node.sourceId === 'local' || allowed.has(node.sourceId))
      : cfg.nodes
    if (nodes.length === 0) return
    set({ testingAll: true })
    // 用与策略组成员一致的 node-<id> tag：测速结果按 tag 回填，用 node.id 会对不上高亮
    const tags = nodes.map((node) => `node-${node.id}`)
    set((state) => {
      const next = { ...state.latency }
      for (const tag of tags) next[tag] = { state: 'testing' }
      return { latency: next }
    })
    const applyResult = (tag: string, result: LatencyResult | undefined) =>
      set((state) => ({
        latency: { ...state.latency, [tag]: result?.ok ? { state: 'ok', ms: result.ms } : { state: 'fail' } },
      }))
    try {
      // 主进程有批量接口就一次拿回全部；按节点顺序递进回填，触发波浪式数字翻转
      const batch = await getProxyWorkbench().testLatencyAll()
      const entries = Object.entries(batch)
      const stepMs = entries.length > 0 ? Math.min(35, Math.max(12, Math.floor(600 / entries.length))) : 0
      for (let i = 0; i < entries.length; i++) {
        const [tag, result] = entries[i]
        applyResult(tag, result)
        if (i < entries.length - 1 && stepMs > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, stepMs))
        }
      }
    } catch {
      const queue = [...tags]
      const worker = async () => {
        for (let tag = queue.shift(); tag; tag = queue.shift()) await get().testLatency(tag)
      }
      await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker))
    }
    set({ testingAll: false })
  },
}))

/** 当前活动 Profile；没有时为 undefined（首次启动主进程会建默认配置） */
export function activeProfileOf(config: ProxyConfigSummary) {
  return config.profiles.find((profile) => profile.id === config.activeProfileId) ?? config.profiles[0]
}
