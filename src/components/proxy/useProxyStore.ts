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
  LatencyKind,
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
export type NodeLatency = {
  state: 'testing' | 'ok' | 'fail'
  ms?: number
  kind?: LatencyKind
  error?: string
}

export interface LatencyBatchSummary {
  seq: number
  scope: 'all' | 'group'
  total: number
  done: number
  ok: number
  fail: number
  bestTag?: string
  bestMs?: number
  kind?: LatencyKind
  cancelled?: boolean
}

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
  devDisabled: false,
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
  testingScope: 'all' | 'group' | null
  testingProgress: { done: number; total: number } | null
  latencyRunId: string | null
  lastBatchSummary: LatencyBatchSummary | null
  refresh(): Promise<void>
  /** 只刷新配置（改规则 / 订阅后调用，不动运行时状态） */
  refreshConfig(): Promise<void>
  /** 挂上推送订阅；幂等，重复调用不会叠两份监听。返回取消函数 */
  startSubscription(): () => void
  clearLogs(): void
  clearMitmSessions(): void
  /** 测单个节点（tag 为 node-<id>） */
  testLatency(tag: string): Promise<void>
  /** 对全部节点或指定 tag 列表进行流式批量测速 */
  testAllLatency(targets?: string[]): Promise<void>
  /** 中止当前批量测速 */
  cancelLatencyTest(): Promise<void>
}

/** 这一帧攒下来的推送，下一次 rAF 一次性落进 store */
interface PendingFrame {
  runtime?: ProxyRuntimeState
  traffic?: TrafficSample
  connections?: ProxyConnection[]
  logs: CoreLogEntry[]
  mitm: MitmSessionSummary[]
  latency: Array<{ runId: string; tag: string; result: LatencyResult }>
}

let unsubscribe: (() => void) | null = null
let frameHandle = 0
let pending: PendingFrame | null = null
let batchSeq = 0

function toNodeLatency(result: LatencyResult | undefined): NodeLatency {
  if (!result) return { state: 'fail', error: '未收到测速结果' }
  if (result.ok) return { state: 'ok', ms: result.ms, kind: result.kind }
  return { state: 'fail', kind: result.kind, error: result.error || '测速超时' }
}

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
    if (frame.latency.length && current.latencyRunId) {
      let updated: Record<string, NodeLatency> | null = null
      let doneDelta = 0
      for (const item of frame.latency) {
        if (item.runId !== current.latencyRunId) continue
        if (!updated) updated = { ...current.latency }
        if (updated[item.tag]?.state === 'testing') doneDelta += 1
        updated[item.tag] = toNodeLatency(item.result)
      }
      if (updated) next.latency = updated
      if (current.testingProgress && doneDelta > 0) {
        next.testingProgress = {
          done: Math.min(current.testingProgress.total, current.testingProgress.done + doneDelta),
          total: current.testingProgress.total,
        }
      }
    }
    return next
  })
}

function enqueue(event: ProxyPushEvent, set: Parameters<typeof applyFrame>[0]) {
  if (event.type === 'tun') {
    set(({ config }) => ({
      config: {
        ...config,
        profiles: config.profiles.map((profile) => profile.id === event.profileId
          ? { ...profile, tun: { ...profile.tun, enabled: event.enabled } }
          : profile),
      },
    }))
    return
  }
  if (!pending) pending = { logs: [], mitm: [], latency: [] }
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
    case 'latency':
      pending.latency.push({ runId: event.runId, tag: event.tag, result: event.result })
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
  testingScope: null,
  testingProgress: null,
  latencyRunId: null,
  lastBatchSummary: null,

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
        latency: { ...state.latency, [tag]: toNodeLatency(result) },
      }))
    set((state) => ({ latency: { ...state.latency, [tag]: { state: 'testing' } } }))
    try {
      applyResult(await getProxyWorkbench().testLatency(tag))
    } catch (error) {
      applyResult({ ok: false, ms: -1, error: error instanceof Error ? error.message : String(error) })
    }
  },

  async testAllLatency(targets) {
    if (get().testingAll) return
    const cfg = get().config
    const profile = activeProfileOf(cfg)
    const allowed = profile ? new Set(profile.subscriptionIds) : null
    const allNodes = allowed
      ? cfg.nodes.filter((node) => node.sourceId === 'local' || allowed.has(node.sourceId))
      : cfg.nodes
    const scopeSet = Array.isArray(targets) && targets.length > 0
      ? new Set(targets.map((item) => (item.startsWith('node-') ? item : `node-${item}`)))
      : null
    const nodes = scopeSet ? allNodes.filter((node) => scopeSet.has(`node-${node.id}`)) : allNodes
    if (nodes.length === 0) return

    const scope: 'all' | 'group' = scopeSet ? 'group' : 'all'
    const runId = `lat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    // 用与策略组成员一致的 node-<id> tag：测速结果按 tag 回填，用 node.id 会对不上高亮
    const tags = nodes.map((node) => `node-${node.id}`)
    set((state) => {
      const next = { ...state.latency }
      for (const tag of tags) next[tag] = { state: 'testing' }
      return {
        testingAll: true,
        testingScope: scope,
        testingProgress: { done: 0, total: tags.length },
        latencyRunId: runId,
        latency: next,
      }
    })

    const finalize = (batch: Record<string, LatencyResult>, cancelled: boolean) => {
      let ok = 0
      let fail = 0
      let bestTag: string | undefined
      let bestMs: number | undefined
      let kind: LatencyKind | undefined
      set((state) => {
        const next = { ...state.latency }
        for (const tag of tags) {
          const item = batch[tag]
          if (item) {
            next[tag] = toNodeLatency(item)
            if (!kind && item.kind) kind = item.kind
          } else if (next[tag]?.state === 'testing') {
            // 中止时尚未返回的节点清空 testing 态，避免一直转圈
            delete next[tag]
          }
          const resolved = next[tag]
          if (!resolved || resolved.state === 'testing') continue
          if (!kind && resolved.kind) kind = resolved.kind
          if (resolved.state === 'ok' && typeof resolved.ms === 'number') {
            ok += 1
            if (bestMs === undefined || resolved.ms < bestMs) {
              bestMs = resolved.ms
              bestTag = tag
            }
          } else if (resolved.state === 'fail') {
            fail += 1
          }
        }
        batchSeq += 1
        return {
          latency: next,
          testingAll: false,
          testingScope: null,
          testingProgress: null,
          latencyRunId: null,
          lastBatchSummary: {
            seq: batchSeq,
            scope,
            total: tags.length,
            done: ok + fail,
            ok,
            fail,
            bestTag,
            bestMs,
            kind,
            cancelled,
          },
        }
      })
    }

    try {
      // 主进程每测完一个节点会通过 proxy:push 的 latency 事件流式回填；返回值作为收尾兜底
      const batch = await getProxyWorkbench().testLatencyAll(scopeSet ? tags : undefined, runId)
      const cancelled = get().latencyRunId !== runId
      finalize(batch, cancelled)
    } catch {
      const queue = [...tags]
      const fallbackBatch: Record<string, LatencyResult> = {}
      const worker = async () => {
        while (queue.length && get().latencyRunId === runId) {
          const tag = queue.shift()
          if (!tag) return
          try {
            const res = await getProxyWorkbench().testLatency(tag)
            fallbackBatch[tag] = res
            if (get().latencyRunId === runId) {
              set((state) => ({ latency: { ...state.latency, [tag]: toNodeLatency(res) } }))
            }
          } catch (error) {
            const failRes: LatencyResult = { ok: false, ms: -1, error: error instanceof Error ? error.message : String(error) }
            fallbackBatch[tag] = failRes
            if (get().latencyRunId === runId) {
              set((state) => ({ latency: { ...state.latency, [tag]: toNodeLatency(failRes) } }))
            }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker))
      finalize(fallbackBatch, get().latencyRunId !== runId)
    }
  },

  async cancelLatencyTest() {
    const runId = get().latencyRunId
    if (!runId) return
    set((state) => {
      const next = { ...state.latency }
      for (const [tag, entry] of Object.entries(next)) {
        if (entry.state === 'testing') delete next[tag]
      }
      return {
        latency: next,
        testingAll: false,
        testingScope: null,
        testingProgress: null,
        latencyRunId: null,
      }
    })
    try {
      await getProxyWorkbench().cancelLatencyTest?.(runId)
    } catch {
      /* 忽略取消失败 */
    }
  },
}))

/** 当前活动 Profile；没有时为 undefined（首次启动主进程会建默认配置） */
export function activeProfileOf(config: ProxyConfigSummary) {
  return config.profiles.find((profile) => profile.id === config.activeProfileId) ?? config.profiles[0]
}
