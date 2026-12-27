/*
 * 代理工作台的平台端口（port）。
 *
 * 渲染层业务代码只 import 这里的 `getProxyWorkbench()`，不直接碰
 * `window.electronAPI` —— 和 src/platform 的约定一致：能力缺失统一抛
 * NotSupportedError，而不是返回 undefined 让每个调用点自己猜。
 *
 * 方法名与主进程 IPC handler 一一对应（preload 把 `proxy:get-state` 这类
 * 通道展平成 `window.electronAPI.proxyGetState` 这样的扁平方法）。
 * 实时事件走单独的 `onProxyEvent`：traffic / connections 是高频推送，
 * 不该塞进 invoke 通道。
 */
import { platform } from './index'
import { NotSupportedError } from './types'
import { createMockProxyWorkbench, onMockProxyEvent } from './proxyWorkbenchMock'
import { createMobileProxyWorkbench, onMobileProxyEvent } from './proxyWorkbenchMobile'
import type {
  LatencyResult,
  LatencyTarget,
  MitmSessionDetail,
  MitmSessionSummary,
  MitmStatus,
  ProxyConfigSummary,
  ProxyProfile,
  ProxyPushEvent,
  ProxyRouteMode,
  ProxyRuntimeState,
  RuleMatchResult,
  RuleTestInput,
  SubscriptionInput,
  SubscriptionPatch,
  TunAppRule,
} from '../components/proxy/proxyTypes'

export interface ProxyWorkbenchApi {
  getState(): Promise<ProxyRuntimeState>
  getConfig(): Promise<ProxyConfigSummary>
  start(): Promise<ProxyRuntimeState>
  stop(): Promise<ProxyRuntimeState>
  restart(): Promise<ProxyRuntimeState>
  setRouteMode(mode: ProxyRouteMode): Promise<ProxyRuntimeState>
  /** 登录时自动开启代理：只写持久化开关，立即生效靠下次启动 */
  setAutoStart(enabled: boolean): Promise<ProxyRuntimeState>
  /** 粘贴的分享链接 / Clash YAML / Surge 配置 / base64 订阅文本，主进程自动探测格式 */
  addNodes(links: string): Promise<ProxyConfigSummary>
  removeNode(id: string): Promise<ProxyConfigSummary>
  addSubscription(input: SubscriptionInput): Promise<ProxyConfigSummary>
  updateSubscription(id: string, patch: SubscriptionPatch): Promise<ProxyConfigSummary>
  syncSubscription(id: string): Promise<ProxyConfigSummary>
  removeSubscription(id: string): Promise<ProxyConfigSummary>
  setActiveProfile(id: string): Promise<ProxyConfigSummary>
  createProfile(name: string): Promise<ProxyConfigSummary>
  updateProfile(id: string, patch: Partial<ProxyProfile>): Promise<ProxyConfigSummary>
  deleteProfile(id: string): Promise<ProxyConfigSummary>
  /** 热切换策略组选中项（走 Clash API，不断流） */
  selectNode(groupTag: string, nodeTag: string): Promise<ProxyRuntimeState>
  testLatency(target: LatencyTarget): Promise<LatencyResult>
  testLatencyAll(targets?: string[], runId?: string): Promise<Record<string, LatencyResult>>
  cancelLatencyTest?(runId?: string): Promise<boolean>
  /** 断开全部活跃连接（活动连接页长按按钮），返回 false 表示内核没在跑 */
  closeAllConnections(): Promise<boolean>
  testRule(input: RuleTestInput): Promise<RuleMatchResult>
  setLocalPort(port: number): Promise<ProxyRuntimeState>
  setTunEnabled(enabled: boolean): Promise<ProxyRuntimeState>
  /** 打开系统文件选择器挑选要加入 TUN 白名单的应用（.app / .exe） */
  pickTunApp(): Promise<TunAppRule[]>
  setMitmEnabled(enabled: boolean): Promise<MitmStatus>
  getMitmStatus(): Promise<MitmStatus>
  generateMitmCa(): Promise<MitmStatus>
  trustMitmCa(): Promise<MitmStatus>
  removeMitmCa(): Promise<MitmStatus>
  /** 导出根证书到用户指定位置，返回落盘路径；用户取消时返回 null */
  exportMitmCa(): Promise<string | null>
  getMitmSessions(): Promise<MitmSessionSummary[]>
  getMitmSession(id: string): Promise<MitmSessionDetail | null>
  clearMitmSessions(): Promise<void>
}

/** preload 必须在 window.electronAPI 上暴露的扁平方法名 */
type BridgeMethod = keyof ProxyWorkbenchApi

const METHOD_LABELS: Record<BridgeMethod, string> = {
  getState: 'proxyGetState',
  getConfig: 'proxyGetConfig',
  start: 'proxyStart',
  stop: 'proxyStop',
  restart: 'proxyRestart',
  setRouteMode: 'proxySetRouteMode',
  setAutoStart: 'proxySetAutoStart',
  addNodes: 'proxyAddNodes',
  removeNode: 'proxyRemoveNode',
  addSubscription: 'proxyAddSubscription',
  updateSubscription: 'proxyUpdateSubscription',
  syncSubscription: 'proxySyncSubscription',
  removeSubscription: 'proxyRemoveSubscription',
  setActiveProfile: 'proxySetActiveProfile',
  createProfile: 'proxyCreateProfile',
  updateProfile: 'proxyUpdateProfile',
  deleteProfile: 'proxyDeleteProfile',
  selectNode: 'proxySelectNode',
  testLatency: 'proxyTestLatency',
  testLatencyAll: 'proxyTestLatencyAll',
  cancelLatencyTest: 'proxyCancelLatencyTest',
  closeAllConnections: 'proxyCloseAllConnections',
  testRule: 'proxyTestRule',
  setLocalPort: 'proxySetLocalPort',
  setTunEnabled: 'proxySetTunEnabled',
  pickTunApp: 'proxyPickTunApp',
  setMitmEnabled: 'proxySetMitmEnabled',
  getMitmStatus: 'proxyGetMitmStatus',
  generateMitmCa: 'proxyGenerateMitmCa',
  trustMitmCa: 'proxyTrustMitmCa',
  removeMitmCa: 'proxyRemoveMitmCa',
  exportMitmCa: 'proxyExportMitmCa',
  getMitmSessions: 'proxyGetMitmSessions',
  getMitmSession: 'proxyGetMitmSession',
  clearMitmSessions: 'proxyClearMitmSessions',
}

type Bridge = Partial<Record<(typeof METHOD_LABELS)[BridgeMethod], (...args: never[]) => unknown>> & {
  onProxyEvent?: (cb: (event: ProxyPushEvent) => void) => () => void
}

function bridge(): Bridge | undefined {
  return window.electronAPI as Bridge | undefined
}

function call<T>(method: BridgeMethod, ...args: unknown[]): Promise<T> {
  const fn = bridge()?.[METHOD_LABELS[method]]
  if (typeof fn !== 'function') {
    // 返回 rejected Promise 而非同步 throw，确保调用方用 .catch() 就能安全兜底，不会把整棵 React 树打崩
    return Promise.reject(new NotSupportedError(`代理工作台（${METHOD_LABELS[method]}）`))
  }
  return (fn as (...a: unknown[]) => Promise<T>)(...args)
}

function useBrowserMock(): boolean {
  return import.meta.env.DEV && typeof bridge()?.proxyGetState !== 'function'
}

let cached: ProxyWorkbenchApi | null = null

export function getProxyWorkbench(): ProxyWorkbenchApi {
  if (cached) return cached
  if (platform.kind === 'mobile') {
    cached = createMobileProxyWorkbench()
    return cached
  }
  if (useBrowserMock()) {
    cached = createMockProxyWorkbench()
    return cached
  }
  const api = {} as ProxyWorkbenchApi
  for (const method of Object.keys(METHOD_LABELS) as BridgeMethod[]) {
    ;(api[method] as (...args: never[]) => unknown) = ((...args: unknown[]) =>
      call(method, ...args)) as never
  }
  cached = api
  return api
}

/**
 * 订阅主进程推送的实时事件（traffic / connections / log / mitm / state）。
 * preload 未暴露 onProxyEvent 时返回空取消函数 —— 订阅入口约定不抛错，
 * 否则工作台一挂载就把浏览器预览整棵树卸载成白屏。
 */
export function onProxyEvent(cb: (event: ProxyPushEvent) => void): () => void {
  if (platform.kind === 'mobile') return onMobileProxyEvent(cb)
  const subscribe = bridge()?.onProxyEvent
  if (typeof subscribe === 'function') return subscribe(cb)
  if (useBrowserMock()) return onMockProxyEvent(cb)
  return () => {}
}
