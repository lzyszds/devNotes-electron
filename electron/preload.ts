import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { InboxEntry, LanImagePayload, LanPeer, LanStatus, OutboxEntry } from './lanTransfer'
import type {
  DeskflowConfig,
  DeskflowLogEntry,
  DeskflowPairedDevice,
  DeskflowPushEvent,
  DeskflowRuntimeState,
  DeskflowSessionMode,
} from './deskflow/types'
import type { HttpResult, PingEvent, TcpResult } from './netProbe'
import type { LocalInterface, PublicIpResult } from './netInfo'
import type { IpGeoLookupResult, IpGeoProbeBundle } from './ipGeo'
import type { CityCoord, DetailedWeatherResult, GeoLocationResult } from './calendarService'
import type { SpeedtestEvent } from './speedtest'

type SpeedtestIpcEvent = SpeedtestEvent & { id: number }
import type { HashProgress, HashResult } from './hashFile'
import type { UpdateStatus } from './updater'
import type { MarketNewsItem, MarketQuote, GateAccountData } from './marketData'
import type { SystemLive, LiveProcess, DiskVolume, StartupItem } from './systemMonitor'
import type { SystemHardwareInfo, AppProcessMemory, DeveloperToolStatus } from './systemInfo'
import type { TrafficRange, TrafficStatsSnapshot } from './proxy/trafficStats'
import type { ResourceProgress, ResourceStatus } from './resources'

export type TrayTitleMode = 'dual' | 'mem_cpu' | 'net' | 'equity' | 'pnl' | 'none'
export type TrayMetricKey = 'market' | 'mem_cpu' | 'net'

/** 托盘状态显示配置（与 main.ts 里的 TrayStatusConfig 保持一致，仅类型搬运） */
interface TrayStatusConfig {
  enabled: boolean
  intervalSec: 5 | 10 | 30
  titleMode?: TrayTitleMode
  metrics?: TrayMetricKey[]
  showMarketInMenu?: boolean
}

/** 开机自启（Login Item）状态，由主进程从系统登录项实时读回 */
export interface AutoLaunchStatus {
  supported: boolean
  openAtLogin: boolean
  openAsHidden: boolean
  isPackaged: boolean
  ok?: boolean
  error?: string
}

/*
 * 首屏必须同步拿到的键：智聊的会话列表、上次打开的会话，以及界面偏好（主题在那里面）。
 *
 * 前两个值原本只能由渲染层挂载后异步 storeGet 拿回，在那之前首屏只能用默认的空会话
 * 顶上 —— 表现就是刷新后先闪一下「新对话」开场，再跳到真正的会话。
 * 这里在 preload 阶段（渲染层脚本跑起来之前）同步读一次，塞进 preloadedStore，
 * 渲染层用 getCachedChatSessions / getCachedActiveSessionId 就能同步命中。
 *
 * ui-prefs-persist-v1 同理：main.tsx 在 React 挂载前就要给 <html> 挂 data-theme，
 * 否则开了马卡龙皮肤的用户每次启动都会先看到一帧原版暖灰。它只是偏好的小 JSON，
 * 不含笔记或图片，同步读一次代价很小。
 */
const PRELOADED_STORE_KEYS = [
  'devnotes-ai-chat-sessions',
  'devnotes-ai-chat-active-id',
  'ui-prefs-persist-v1',
] as const

/*
 * 只有主窗口才同步预读。
 *
 * 全量 AI 会话含聊天图片 base64，单份可达几十 MB；剪贴板（?clipboard=1）、
 * 草稿纸（?scratch=1）、截图（?capture=1）这些辅助窗口根本不用智聊，却每个都
 * 同步读一份，等于内存里多堆了好几份。主窗口是唯一没有 query 参数的窗口，据此区分。
 * 非主窗口里 getCachedChatSessions 会退到异步 load 的兜底路径（本来就有）。
 */
const isMainWindow = !new URLSearchParams(location.search).has('clipboard')
  && !new URLSearchParams(location.search).has('scratch')
  && !new URLSearchParams(location.search).has('capture')
  && !new URLSearchParams(location.search).has('recordingPreview')

const preloadedStore: Record<string, unknown> = {}
if (isMainWindow) {
  for (const key of PRELOADED_STORE_KEYS) {
    try {
      preloadedStore[key] = ipcRenderer.sendSync('store-get-sync', key)
    } catch {
      /* 读失败就当没有，渲染层照常走异步回退 */
    }
  }
}

// Expose API to renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window-maximize'),
  closeWindow: () => ipcRenderer.invoke('window-close'),
  
  // Tool operations
  openTool: (toolName: string) => ipcRenderer.invoke('open-tool', toolName),

  /* 草稿纸置顶小窗 */
  scratchOpen: () => ipcRenderer.invoke('scratch-open'),
  scratchClose: () => ipcRenderer.invoke('scratch-close'),
  scratchPin: (pinned: boolean) => ipcRenderer.invoke('scratch-pin', pinned),

  /* 剪贴板历史面板 */
  clipboardOpen: () => ipcRenderer.invoke('clipboard-open'),
  clipboardClose: () => ipcRenderer.invoke('clipboard-close'),
  clipboardList: (): Promise<
    { id: string; text: string; at: number; truncated?: boolean }[]
  > => ipcRenderer.invoke('clipboard-list'),
  clipboardUpdate: (id: string, text: string) => ipcRenderer.invoke('clipboard-update', id, text),
  clipboardRemove: (id: string) => ipcRenderer.invoke('clipboard-remove', id),
  clipboardClear: () => ipcRenderer.invoke('clipboard-clear'),
  clipboardRestore: (text: string) => ipcRenderer.invoke('clipboard-restore', text),
  clipboardCopyImage: (imageDataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard-copy-image', imageDataUrl),
  clipboardCopyFile: (filePath: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('clipboard-copy-file', filePath),

  /* 选中即粘贴到当前聚焦的外部应用（需要辅助功能授权） */
  clipboardPasteAvailable: (): Promise<boolean> =>
    ipcRenderer.invoke('clipboard-paste-available'),
  clipboardPastePermission: (): Promise<boolean> =>
    ipcRenderer.invoke('clipboard-paste-permission'),
  clipboardRequestPermission: (): Promise<boolean> =>
    ipcRenderer.invoke('clipboard-request-permission'),
  clipboardOpenAccessibility: (): Promise<void> =>
    ipcRenderer.invoke('clipboard-open-accessibility'),
  permissionsGet: () => ipcRenderer.invoke('permissions-get'),
  permissionsRequestAccessibility: (): Promise<boolean> => ipcRenderer.invoke('permissions-request-accessibility'),
  clipboardPaste: (
    payload: {
      type: 'text' | 'image' | 'file'
      text?: string
      imageDataUrl?: string
      filePath?: string
    }
  ): Promise<{ ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }> =>
    ipcRenderer.invoke('clipboard-paste', payload),
  /** 按条目 id 粘贴图片：主进程读原图文件 → dataURL → 写剪贴板 → 粘贴目标落点 */
  clipboardPasteImage: (
    entryId: string
  ): Promise<{ ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }> =>
    ipcRenderer.invoke('clipboard-paste-image', entryId),
  /** 剪贴板条目一键互传到局域网中转台 */
  clipboardSendToLan: (
    entryId: string
  ): Promise<{ ok: boolean; status?: LanStatus; outbox?: OutboxEntry[]; error?: string }> =>
    ipcRenderer.invoke('clipboard-send-to-lan', entryId),

  /* 释放可回收内存（macOS：/usr/sbin/purge，走管理员权限弹窗） */
  memoryRelease: (): Promise<{ ok: boolean; message: string; cancelled?: boolean }> =>
    ipcRenderer.invoke('memory-release'),

  /** 采集到新内容时推送，面板不用轮询 */
  onClipboardChanged: (
    callback: (entries: { id: string; text: string; at: number; truncated?: boolean }[]) => void
  ) => {
    const listener = (_: unknown, entries: Parameters<typeof callback>[0]) => callback(entries)
    ipcRenderer.on('clipboard:changed', listener)
    return () => {
      ipcRenderer.removeListener('clipboard:changed', listener)
    }
  },

  /* 端口占用排查 */
  portsCommon: (): Promise<number[]> => ipcRenderer.invoke('ports-common'),
  portsInspect: (ports: number[]) => ipcRenderer.invoke('ports-inspect', ports),
  portsKill: (pid: number) => ipcRenderer.invoke('ports-kill', pid),

  /* 托盘状态显示（内存占用等），配置在设置面板里改，主进程持久化并轮询 */
  trayStatusGet: (): Promise<TrayStatusConfig> => ipcRenderer.invoke('tray-status-get'),
  trayStatusSet: (cfg: Partial<TrayStatusConfig>): Promise<TrayStatusConfig> =>
    ipcRenderer.invoke('tray-status-set', cfg),

  /* 电脑硬件配置与实时进程内存检测 */
  systemInfo: (): Promise<SystemHardwareInfo> => ipcRenderer.invoke('system-info'),
  systemProcessList: (): Promise<AppProcessMemory[]> => ipcRenderer.invoke('system-process-list'),
  systemKillProcess: (pid: number): Promise<{ ok: boolean; pid: number; error?: string }> =>
    ipcRenderer.invoke('system-kill-process', pid),
  systemLive: (): Promise<SystemLive> => ipcRenderer.invoke('system-live'),
  systemLiveProcesses: (): Promise<LiveProcess[]> => ipcRenderer.invoke('system-live-processes'),
  systemVolumes: (): Promise<DiskVolume[]> => ipcRenderer.invoke('system-volumes'),
  systemProcessIcons: (paths: string[]): Promise<Record<string, string | null>> =>
    ipcRenderer.invoke('system-process-icons', paths),
  systemProcessSignal: (pids: number[], action: 'suspend' | 'resume'): Promise<{ ok: boolean; failed: number }> =>
    ipcRenderer.invoke('system-process-signal', pids, action),
  systemSpawn: (command: string): Promise<{ ok: boolean; pid?: number; error?: string }> =>
    ipcRenderer.invoke('system-spawn', command),
  systemStartupList: (): Promise<StartupItem[]> => ipcRenderer.invoke('system-startup-list'),
  systemStartupToggle: (id: string, enabled: boolean): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('system-startup-toggle', id, enabled),
  systemDevTools: (): Promise<DeveloperToolStatus[]> => ipcRenderer.invoke('system-dev-tools'),
  marketQuotes: (payload: { spot: string[]; contracts: string[] }): Promise<MarketQuote[]> =>
    ipcRenderer.invoke('market-quotes', payload),
  marketHot: (payload?: {
    limit?: number
    offset?: number
    assetFilter?: 'all' | 'crypto' | 'equity'
    force?: boolean
  }): Promise<{
    items: MarketQuote[]
    offset: number
    limit: number
    total: number
    hasMore: boolean
  }> => ipcRenderer.invoke('market-hot', payload),
  marketNews: (payload?: {
    page?: number
    pageSize?: number
    force?: boolean
  }): Promise<{
    items: MarketNewsItem[]
    page: number
    pageSize: number
    totalCount: number
    hasMore: boolean
  }> => ipcRenderer.invoke('market-news', payload),
  marketCandles: (payload: {
    symbol: string
    kind: 'contract' | 'spot'
    interval?: '1h' | '4h' | '1d'
  }): Promise<number[]> => ipcRenderer.invoke('market-candles', payload),
  marketSymbolNews: (payload: {
    currency: string
    name?: string
    asset?: 'crypto' | 'equity'
    limit?: number
    force?: boolean
  }): Promise<
    Array<{
      id: string
      title: string
      content: string
      source: string
      publishedAt: string
      category: 'equity' | 'crypto' | 'exchange'
      sentiment: 'bull' | 'bear' | 'neutral'
      url?: string
    }>
  > => ipcRenderer.invoke('market-symbol-news', payload),
  marketTrades: (payload: {
    symbol: string
    kind: 'contract' | 'spot'
    asset?: 'crypto' | 'equity'
    limit?: number
  }): Promise<{
    items: Array<{
      id: string
      side: 'buy' | 'sell'
      price: number
      amount: number
      notional: number
      at: number
    }>
    buyNotional: number
    sellNotional: number
    sampleCount: number
    updatedAt: number
  }> => ipcRenderer.invoke('market-trades', payload),
  marketAccount: (): Promise<GateAccountData> => ipcRenderer.invoke('market-account'),
  /* AI 研判报告：主进程去 GitHub 拉 markdown，渲染层只消费结构化结果 */
  stockReportsConfig: (): Promise<{ repo: string; reportsPath: string; branch: string }> =>
    ipcRenderer.invoke('stock-reports-config'),
  stockReportsSaveConfig: (patch: { repo?: string; reportsPath?: string; branch?: string }): Promise<{
    repo: string
    reportsPath: string
    branch: string
  }> => ipcRenderer.invoke('stock-reports-save-config', patch),
  stockReportsList: (payload?: { force?: boolean }): Promise<{
    ok: boolean
    config: { repo: string; reportsPath: string; branch: string }
    reports: Array<{
      name: string
      path: string
      date: string
      content: string
      updatedAt: number
      symbols: string[]
    }>
    latestDate: string
    run?: { status: string; conclusion: string | null; createdAt: string; htmlUrl: string }
    error?: string
    cachedAt?: number
  }> => ipcRenderer.invoke('stock-reports-list', payload),
  /* 自选清单：界面上增删后写回本机，触发运行时直接作为 workflow 输入 */
  stockReportsWatchlist: (): Promise<{
    items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>
    stockList: string
  }> => ipcRenderer.invoke('stock-reports-watchlist'),
  stockReportsSaveWatchlist: (
    items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>,
  ): Promise<{
    items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>
    stockList: string
  }> => ipcRenderer.invoke('stock-reports-save-watchlist', items),
  stockReportsRun: (payload?: { stocks?: string }): Promise<{ ok: boolean; message: string; htmlUrl?: string }> =>
    ipcRenderer.invoke('stock-reports-run', payload),
  stockReportsProgress: (): Promise<{
    active: boolean
    runId?: number
    workflowName?: string
    status?: string
    conclusion?: string | null
    createdAt?: string
    startedAt?: string
    updatedAt?: string
    htmlUrl?: string
    currentStepName?: string
    completedSteps?: number
    totalSteps?: number
    steps?: Array<{
      name: string
      status: string
      conclusion: string | null
      number: number
      startedAt: string | null
      completedAt: string | null
    }>
  }> => ipcRenderer.invoke('stock-reports-progress'),
  stockReportsTokenStatus: (): Promise<boolean> => ipcRenderer.invoke('stock-reports-token-status'),
  stockReportsSaveToken: (token: string): Promise<boolean> => ipcRenderer.invoke('stock-reports-save-token', token),
  gateCredentialsStatus: (): Promise<{ configured: boolean; encryptionAvailable: boolean }> =>
    ipcRenderer.invoke('gate-credentials-status'),
  gateCredentialsSave: (payload: { key: string; secret: string }): Promise<{ configured: boolean; encryptionAvailable: boolean }> =>
    ipcRenderer.invoke('gate-credentials-save', payload),
  gateCredentialsClear: (): Promise<{ configured: boolean; encryptionAvailable: boolean }> =>
    ipcRenderer.invoke('gate-credentials-clear'),
  /** 云同步口令：存在主进程（系统钥匙串），渲染层只拿回显示用的副本 */
  syncSecretsLoad: (): Promise<{ workerToken: string; encryptionPassword: string; remembered: boolean; available: boolean }> =>
    ipcRenderer.invoke('sync-secrets-load'),
  syncSecretsSave: (payload: { workerToken?: string; encryptionPassword?: string; remember?: boolean }): Promise<{ remembered: boolean; available: boolean }> =>
    ipcRenderer.invoke('sync-secrets-save', payload),
  syncSecretsClear: (): Promise<void> => ipcRenderer.invoke('sync-secrets-clear'),

  /** 可下载资源（内核 / 插件）：清单、手动下载与进度订阅 */
  resourcesList: (): Promise<ResourceStatus[]> => ipcRenderer.invoke('resources-list'),
  resourcesDownload: (id: string, force = false): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('resources-download', id, force),
  onResourcesProgress: (callback: (progress: ResourceProgress) => void) => {
    const listener = (_: unknown, progress: ResourceProgress) => callback(progress)
    ipcRenderer.on('resources:progress', listener)
    return () => {
      ipcRenderer.removeListener('resources:progress', listener)
    }
  },
  
  // Notifications
  showNotification: (title: string, body: string, options?: { focusMainWindow?: boolean }) =>
    ipcRenderer.invoke('show-notification', title, body, options),
  /** 对本地 Electron.app 做 ad-hoc 代码签名，用于修复 macOS 开发版系统通知无法弹出授权框的问题 */
  codesignElectronApp: () => ipcRenderer.invoke('codesign-electron-app'),

  // App info
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),

  // 开机自启（macOS / Windows 登录项）
  autoLaunchGet: (): Promise<AutoLaunchStatus> => ipcRenderer.invoke('auto-launch-get'),
  autoLaunchSet: (payload: {
    openAtLogin: boolean
    openAsHidden?: boolean
  }): Promise<AutoLaunchStatus> => ipcRenderer.invoke('auto-launch-set', payload),

  // 自动更新：手动检查、立即重启安装，获取当前状态及订阅状态推送
  checkForUpdates: () => ipcRenderer.invoke('update-check'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  getUpdateStatus: () => ipcRenderer.invoke('update-get-status'),
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => {
    const listener = (_: unknown, status: UpdateStatus) => callback(status)
    ipcRenderer.on('update:status', listener)
    return () => {
      ipcRenderer.removeListener('update:status', listener)
    }
  },

  // macOS 顶部菜单栏触发的应用内动作
  onMenuAction: (callback: (action: string) => void) => {
    const listener = (_: unknown, action: string) => callback(action)
    ipcRenderer.on('app:menu-action', listener)
    return () => {
      ipcRenderer.removeListener('app:menu-action', listener)
    }
  },

  // Store operations
  storeGet: (key: string) => ipcRenderer.invoke('store-get', key),
  storeSet: (key: string, value: any) => ipcRenderer.invoke('store-set', key, value),
  /** pagehide / 退出紧急同步写，替代昔日 localStorage 镜像 */
  storeSetSync: (key: string, value: any): boolean => {
    try {
      return Boolean(ipcRenderer.sendSync('store-set-sync', key, value))
    } catch {
      return false
    }
  },
  storeDelete: (key: string) => ipcRenderer.invoke('store-delete', key),
  /** preload 阶段同步读好的首屏键值（见 PRELOADED_STORE_KEYS） */
  preloadedStore,

  // 剪贴板读写(右键菜单的复制/粘贴使用)
  clipboardRead: () => ipcRenderer.invoke('clipboard-read'),
  clipboardWrite: (text: string) => ipcRenderer.invoke('clipboard-write', text),

  // 翻译 API 代理（绕过 CORS，走系统/手动代理）
  translateFetch: (options: {
    url: string
    method?: string
    headers?: Record<string, string>
    body?: string
    timeout?: number
  }) => ipcRenderer.invoke('translate-fetch', options),

  /* ---- 代理工作台（Proxies 子系统）：低频走 invoke，高频走 onProxyEvent ---- */
  proxyGetState: () => ipcRenderer.invoke('proxy:get-state'),
  proxyGetConfig: () => ipcRenderer.invoke('proxy:get-config'),
  proxyStart: () => ipcRenderer.invoke('proxy:start'),
  proxyStop: () => ipcRenderer.invoke('proxy:stop'),
  proxyRestart: () => ipcRenderer.invoke('proxy:restart'),
  proxySetRouteMode: (mode: string) => ipcRenderer.invoke('proxy:set-route-mode', mode),
  proxySetAutoStart: (enabled: boolean) => ipcRenderer.invoke('proxy:set-auto-start', enabled),
  proxyAddNodes: (links: string) => ipcRenderer.invoke('proxy:add-nodes', links),
  proxyRemoveNode: (id: string) => ipcRenderer.invoke('proxy:remove-node', id),
  proxyAddSubscription: (input: unknown) => ipcRenderer.invoke('proxy:add-subscription', input),
  proxyUpdateSubscription: (id: string, patch: unknown) => ipcRenderer.invoke('proxy:update-subscription', id, patch),
  proxySyncSubscription: (id: string) => ipcRenderer.invoke('proxy:sync-subscription', id),
  proxyRemoveSubscription: (id: string) => ipcRenderer.invoke('proxy:remove-subscription', id),
  proxySetActiveProfile: (id: string) => ipcRenderer.invoke('proxy:set-active-profile', id),
  proxyCreateProfile: (name: string) => ipcRenderer.invoke('proxy:create-profile', name),
  proxyUpdateProfile: (id: string, patch: unknown) => ipcRenderer.invoke('proxy:update-profile', id, patch),
  proxyDeleteProfile: (id: string) => ipcRenderer.invoke('proxy:delete-profile', id),
  proxySelectNode: (groupTag: string, nodeTag: string) => ipcRenderer.invoke('proxy:select-node', groupTag, nodeTag),
  proxyTestLatency: (target: string) => ipcRenderer.invoke('proxy:test-latency', target),
  proxyTestLatencyAll: (targets?: string[], runId?: string) => ipcRenderer.invoke('proxy:test-latency-all', targets, runId),
  proxyCancelLatencyTest: (runId?: string) => ipcRenderer.invoke('proxy:cancel-latency-test', runId),
  proxyCloseAllConnections: () => ipcRenderer.invoke('proxy:close-all-connections'),
  proxyTestRule: (input: unknown) => ipcRenderer.invoke('proxy:test-rule', input),
  proxySetLocalPort: (port: number) => ipcRenderer.invoke('proxy:set-local-port', port),
  proxySetTunEnabled: (enabled: boolean) => ipcRenderer.invoke('proxy:set-tun-enabled', enabled),
  proxyPickTunApp: () => ipcRenderer.invoke('proxy:pick-tun-app'),
  proxySetMitmEnabled: (enabled: boolean) => ipcRenderer.invoke('proxy:set-mitm-enabled', enabled),
  proxyGetMitmStatus: () => ipcRenderer.invoke('proxy:get-mitm-status'),
  proxyGenerateMitmCa: () => ipcRenderer.invoke('proxy:generate-mitm-ca'),
  proxyTrustMitmCa: () => ipcRenderer.invoke('proxy:trust-mitm-ca'),
  proxyRemoveMitmCa: () => ipcRenderer.invoke('proxy:remove-mitm-ca'),
  proxyExportMitmCa: () => ipcRenderer.invoke('proxy:export-mitm-ca'),
  proxyGetMitmSessions: () => ipcRenderer.invoke('proxy:get-mitm-sessions'),
  proxyGetMitmSession: (id: string) => ipcRenderer.invoke('proxy:get-mitm-session', id),
  proxyClearMitmSessions: () => ipcRenderer.invoke('proxy:clear-mitm-sessions'),
  proxySetVisible: (visible: boolean) => ipcRenderer.invoke('proxy:set-visible', visible),
  /* 流量统计（小时/日/周/月/年）：独立命名空间，采样常驻主进程，与工作台是否打开无关 */
  trafficStats: {
    get: (range: TrafficRange) => ipcRenderer.invoke('traffic-stats:get', range),
  },
  /* 局域网键鼠与剪贴板共享（对等模型 + Deskflow 传输层） */
  deskflow: {
    getConfig: (): Promise<DeskflowConfig> => ipcRenderer.invoke('deskflow:get-config'),
    saveConfig: (patch: Partial<DeskflowConfig>): Promise<DeskflowConfig> =>
      ipcRenderer.invoke('deskflow:save-config', patch),
    getState: (): Promise<DeskflowRuntimeState> => ipcRenderer.invoke('deskflow:get-state'),
    installCore: (force = false): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:install-core', force),
    selectCoreBinary: (): Promise<{ canceled: true } | { canceled: false; path: string }> =>
      ipcRenderer.invoke('deskflow:select-core-binary'),
    claimHost: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('deskflow:claim-host'),
    releaseHost: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('deskflow:release-host'),
    toggleHost: (): Promise<{ ok: boolean; mode: DeskflowSessionMode; error?: string }> =>
      ipcRenderer.invoke('deskflow:toggle-host'),
    pairPeer: (peerId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:pair-peer', peerId),
    pairByIp: (ip: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:pair-by-ip', ip),
    respondPair: (requestId: string, accept: boolean): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:respond-pair', requestId, accept),
    updatePairedDevice: (
      deviceId: string,
      patch: Partial<Pick<DeskflowPairedDevice, 'direction' | 'modifierPreset' | 'modifierMap'>>,
    ): Promise<DeskflowConfig> => ipcRenderer.invoke('deskflow:update-paired-device', deviceId, patch),
    unpairDevice: (deviceId: string): Promise<DeskflowConfig> =>
      ipcRenderer.invoke('deskflow:unpair-device', deviceId),
    dismissLegacyPending: (name: string): Promise<DeskflowConfig> =>
      ipcRenderer.invoke('deskflow:dismiss-legacy-pending', name),
    scanPeers: (): Promise<DeskflowRuntimeState> => ipcRenderer.invoke('deskflow:scan-peers'),
    setupFirewall: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:setup-firewall'),
    uninstallLegacyService: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('deskflow:uninstall-legacy-service'),
    getLogs: (): Promise<DeskflowLogEntry[]> => ipcRenderer.invoke('deskflow:get-logs'),
    clearLogs: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('deskflow:clear-logs'),
    previewConf: (): Promise<string> => ipcRenderer.invoke('deskflow:preview-conf'),
    openPermission: (kind: 'accessibility' | 'input-monitoring'): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('deskflow:open-permission', kind),
    onEvent: (callback: (event: DeskflowPushEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, payload: DeskflowPushEvent) => callback(payload)
      ipcRenderer.on('deskflow:push', listener)
      return () => ipcRenderer.removeListener('deskflow:push', listener)
    },
  },
  /** 订阅主进程实时推送（traffic / connections / log / mitm / state），返回取消函数 */
  onProxyEvent: (callback: (event: unknown) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: unknown) => callback(payload)
    void ipcRenderer.invoke('proxy:subscribe')
    ipcRenderer.on('proxy:push', listener)
    return () => ipcRenderer.removeListener('proxy:push', listener)
  },
  proxyClientState: () => ipcRenderer.invoke('proxy-client-state'),
  proxyClientAddNodes: (links: string) => ipcRenderer.invoke('proxy-client-add-nodes', links),
  proxyClientImportSubscription: (url: string) => ipcRenderer.invoke('proxy-client-import-subscription', url),
  proxyClientRemoveNode: (id: string) => ipcRenderer.invoke('proxy-client-remove-node', id),
  proxyClientSelectNode: (id: string) => ipcRenderer.invoke('proxy-client-select-node', id),
  proxyClientStart: () => ipcRenderer.invoke('proxy-client-start'),
  proxyClientStop: () => ipcRenderer.invoke('proxy-client-stop'),
  proxyClientTestLatency: (id: string) => ipcRenderer.invoke('proxy-client-test-latency', id),
  proxyClientSetPort: (port: number) => ipcRenderer.invoke('proxy-client-set-port', port),
  proxyClientSetMode: (mode: 'rule' | 'global' | 'direct') => ipcRenderer.invoke('proxy-client-set-mode', mode),
  getSystemProxy: (): Promise<{ enabled: boolean; host: string; port: number; protocol: 'http' | 'https' | 'socks5'; bypass: string }> => ipcRenderer.invoke('get-system-proxy'),
  setSystemProxy: (config: { enabled: boolean; host: string; port: number; protocol: 'http' | 'https' | 'socks5'; bypass: string }): Promise<{ enabled: boolean; host: string; port: number; protocol: 'http' | 'https' | 'socks5'; bypass: string }> => ipcRenderer.invoke('set-system-proxy', config),
  getProxyConfig: () => ipcRenderer.invoke('get-proxy-config'),
  setProxyConfig: (config: {
    mode: 'system' | 'manual' | 'direct'
    url?: string
  }) => ipcRenderer.invoke('set-proxy-config', config),
  testProxy: () => ipcRenderer.invoke('test-proxy'),

  // Markdown notes file IO
  notesOpenFile: () => ipcRenderer.invoke('notes-open-file'),
  notesSaveFile: (options: { content: string; defaultPath?: string }) =>
    ipcRenderer.invoke('notes-save-file', options),

  // 在系统默认浏览器中安全打开外部链接
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),

  /* 文件路径：拖拽进来的 File 对象需要用 webUtils 换成本地真实路径 */
  filePathsFromFiles: (files: File[]): string[] =>
    files.map((file) => webUtils.getPathForFile(file)).filter(Boolean),

  /* Speedtest® CLI（Ookla 官方） */
  speedtestStart: (options?: { useProxy?: boolean }): Promise<{ id: number }> =>
    ipcRenderer.invoke('speedtest-start', options),
  speedtestStop: (id: number): Promise<void> => ipcRenderer.invoke('speedtest-stop', id),
  onSpeedtestEvent: (callback: (event: SpeedtestIpcEvent) => void) => {
    const listener = (_: unknown, event: SpeedtestIpcEvent) => callback(event)
    ipcRenderer.on('speedtest:event', listener)
    return () => {
      ipcRenderer.removeListener('speedtest:event', listener)
    }
  },

  /* 网络探测 */
  netPingStart: (options: { host: string; count: number; intervalSec: number; timeoutSec: number; size: number }): Promise<{ id: number; host: string }> =>
    ipcRenderer.invoke('net-ping-start', options),
  netPingStop: (id: number): Promise<void> => ipcRenderer.invoke('net-ping-stop', id),
  netInfoInterfaces: (): Promise<LocalInterface[]> => ipcRenderer.invoke('netinfo-interfaces'),

  /* Git 工作台 */
  gitPickRepository: (): Promise<string | null> => ipcRenderer.invoke('git-pick-repository'),
  gitPickCloneDestination: (): Promise<string | null> => ipcRenderer.invoke('git-pick-clone-destination'),
  gitInspectRepository: (repoPath: string): Promise<import('../src/types/git').GitRepositoryInfo> =>
    ipcRenderer.invoke('git-inspect-repository', repoPath),
  gitInspectCommit: (repoPath: string, hash: string): Promise<import('../src/types/git').GitCommitDetail> =>
    ipcRenderer.invoke('git-inspect-commit', repoPath, hash),
  gitStagedDiff: (repoPath: string): Promise<string> => ipcRenderer.invoke('git-staged-diff', repoPath),
  gitRun: (request: import('../src/types/git').GitOperationRequest): Promise<import('../src/types/git').GitCommandResult> =>
    ipcRenderer.invoke('git-run', request),
  gitClone: (request: import('../src/types/git').GitCloneRequest): Promise<import('../src/types/git').GitCommandResult> =>
    ipcRenderer.invoke('git-clone', request),
  gitCancel: (requestId: string): Promise<boolean> => ipcRenderer.invoke('git-cancel', requestId),
  onGitProgress: (callback: (event: import('../src/types/git').GitProgressEvent) => void) => {
    const listener = (_: unknown, event: import('../src/types/git').GitProgressEvent) => callback(event)
    ipcRenderer.on('git:progress', listener)
    return () => ipcRenderer.removeListener('git:progress', listener)
  },

  /* 文件哈希 */
  hashPick: (): Promise<string[]> => ipcRenderer.invoke('hash-pick'),
  hashCompute: (payload: { paths: string[]; algorithms: string[]; requestId: number }): Promise<HashResult[]> =>
    ipcRenderer.invoke('hash-compute', payload),
  onHashProgress: (callback: (progress: HashProgress & { requestId: number }) => void) => {
    const listener = (_: unknown, progress: HashProgress & { requestId: number }) => callback(progress)
    ipcRenderer.on('hash:progress', listener)
    return () => {
      ipcRenderer.removeListener('hash:progress', listener)
    }
  },
  netInfoPublicIp: (mode: 'direct' | 'proxy'): Promise<PublicIpResult> =>
    ipcRenderer.invoke('netinfo-public-ip', mode),
  ipGeoLookup: (ip?: string): Promise<IpGeoLookupResult> =>
    ipcRenderer.invoke('ip-geo-lookup', ip ?? ''),
  ipGeoLookupBackup: (ip?: string): Promise<IpGeoLookupResult> =>
    ipcRenderer.invoke('ip-geo-lookup-backup', ip ?? ''),
  ipGeoProbe: (ip?: string): Promise<IpGeoProbeBundle> =>
    ipcRenderer.invoke('ip-geo-probe', ip ?? ''),
  calendarLocateAuto: (): Promise<GeoLocationResult> =>
    ipcRenderer.invoke('calendar-locate-auto'),
  calendarSearchCities: (query: string): Promise<CityCoord[]> =>
    ipcRenderer.invoke('calendar-search-cities', query),
  calendarFetchWeather: (payload: { city: string; lat: number; lon: number }): Promise<DetailedWeatherResult> =>
    ipcRenderer.invoke('calendar-fetch-weather', payload),
  netTcpProbe: (options: { host: string; port: number; timeoutMs: number }): Promise<TcpResult> =>
    ipcRenderer.invoke('net-tcp-probe', options),
  netHttpProbe: (options: { url: string; timeoutMs: number }): Promise<HttpResult> =>
    ipcRenderer.invoke('net-http-probe', options),
  onNetPingEvent: (callback: (event: PingEvent & { id: number }) => void) => {
    const listener = (_: unknown, event: PingEvent & { id: number }) => callback(event)
    ipcRenderer.on('net-ping:event', listener)
    return () => {
      ipcRenderer.removeListener('net-ping:event', listener)
    }
  },

  /* 局域网中转台 */
  lanStart: (): Promise<LanStatus> => ipcRenderer.invoke('lan-start'),
  lanStop: (): Promise<LanStatus> => ipcRenderer.invoke('lan-stop'),
  lanStatus: (): Promise<LanStatus> => ipcRenderer.invoke('lan-status'),
  lanInboxList: (): Promise<InboxEntry[]> => ipcRenderer.invoke('lan-inbox-list'),
  lanInboxThumb: (id: string): Promise<string | null> => ipcRenderer.invoke('lan-inbox-thumb', id),
  lanInboxImage: (id: string): Promise<LanImagePayload | null> => ipcRenderer.invoke('lan-inbox-image', id),
  lanRotateToken: (): Promise<LanStatus> => ipcRenderer.invoke('lan-rotate-token'),
  lanPeers: (): Promise<LanPeer[]> => ipcRenderer.invoke('lan-peers'),
  lanPeerRename: (id: string, alias: string): Promise<LanPeer[]> => ipcRenderer.invoke('lan-peer-rename', id, alias),
  lanPeerRemove: (id: string): Promise<LanPeer[]> => ipcRenderer.invoke('lan-peer-remove', id),
  lanInboxCopy: (id: string): Promise<boolean> => ipcRenderer.invoke('lan-inbox-copy', id),
  lanInboxReveal: (id: string): Promise<void> => ipcRenderer.invoke('lan-inbox-reveal', id),
  lanInboxUpdateText: (id: string, text: string): Promise<InboxEntry | null> =>
    ipcRenderer.invoke('lan-inbox-update-text', id, text),
  lanInboxDelete: (id: string): Promise<boolean> => ipcRenderer.invoke('lan-inbox-delete', id),
  lanInboxClear: (): Promise<void> => ipcRenderer.invoke('lan-inbox-clear'),
  lanOutboxList: (): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-list'),
  lanOutboxPick: (): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-pick'),
  lanOutboxAddFiles: (paths: string[]): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-add-files', paths),
  lanOutboxAddText: (text: string): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-add-text', text),
  lanOutboxUpdateText: (id: string, text: string): Promise<OutboxEntry[]> =>
    ipcRenderer.invoke('lan-outbox-update-text', id, text),
  lanOutboxRemove: (id: string): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-remove', id),
  lanOutboxClear: (): Promise<OutboxEntry[]> => ipcRenderer.invoke('lan-outbox-clear'),
  lanSetAutoCopy: (on: boolean): Promise<void> => ipcRenderer.invoke('lan-set-auto-copy', on),
  onLanInboxReceived: (callback: (entry: InboxEntry) => void) => {
    const listener = (_: unknown, entry: InboxEntry) => callback(entry)
    ipcRenderer.on('lan:inbox-received', listener)
    return () => {
      ipcRenderer.removeListener('lan:inbox-received', listener)
    }
  },
  onLanOutboxChanged: (callback: (entries: OutboxEntry[]) => void) => {
    const listener = (_: unknown, entries: OutboxEntry[]) => callback(entries)
    ipcRenderer.on('lan:outbox-changed', listener)
    return () => {
      ipcRenderer.removeListener('lan:outbox-changed', listener)
    }
  },

  // Markdown 文件关联:外部打开文件请求(双击 .md 文件)
  onOpenFileRequest: (callback: (payload: OpenFilePayload) => void) => {
    const listener = (_: unknown, payload: OpenFilePayload) => callback(payload)
    ipcRenderer.on('notes:open-file-request', listener)
    return () => {
      ipcRenderer.removeListener('notes:open-file-request', listener)
    }
  },
  notifyRendererReady: () => ipcRenderer.invoke('notes-renderer-ready'),

  /**
   * 主进程要求把未保存的笔记立刻落盘（退出前 / 窗口隐藏时）。
   * 返回取消订阅函数，与其它 on* 一致。
   */
  onNotesFlushRequest: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('notes:flush-request', listener)
    return () => {
      ipcRenderer.removeListener('notes:flush-request', listener)
    }
  },

  /**
   * 主进程在窗口隐藏足够久、且没有进行中的任务时，请求卸载非当前工具的
   * Keep-Alive 实例（见 main.ts 的 scheduleHiddenKeepAliveRelease）。
   * 返回取消订阅函数。
   */
  onKeepAliveReleaseRequest: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('keepalive:release-request', listener)
    return () => {
      ipcRenderer.removeListener('keepalive:release-request', listener)
    }
  },

  /**
   * 主进程每秒推来的提醒节拍：渲染层收到才做一次日历 / 定时任务的到点检查。
   * 主窗口开着后台节流，窗口隐藏时渲染层自己的定时器会被冻结，只有这条推送不受影响。
   * 返回取消订阅函数，与其它 on* 一致。
   */
  onReminderTick: (callback: () => void) => {
    const listener = () => callback()
    void ipcRenderer.invoke('reminder:subscribe')
    ipcRenderer.on('reminder:tick', listener)
    return () => {
      ipcRenderer.removeListener('reminder:tick', listener)
    }
  },

  // 全局快捷键：读配置、存配置（存完主进程会立刻重注册，返回注册失败的 id）
  getShortcuts: (): Promise<Record<string, string>> => ipcRenderer.invoke('get-shortcuts'),
  setShortcuts: (map: Record<string, string>): Promise<{ failed: string[] }> =>
    ipcRenderer.invoke('set-shortcuts', map),
  /** 录制期间暂停全局快捷键，免得按下的组合真的把窗口唤起 */
  setShortcutRecording: (recording: boolean): Promise<void> =>
    ipcRenderer.invoke('set-shortcut-recording', recording),

  /**
   * 主进程要求切到某个工具页（全局快捷键唤起窗口时用）。
   * 跟 onOpenFileRequest 一样返回取消订阅函数。
   */
  onToolOpenRequest: (
    callback: (toolId: string, options?: { suiteSubTool?: string; shareApp?: string }) => void,
  ) => {
    // 兼容旧的纯字符串指令：带子工具参数时主进程发 { toolId, suiteSubTool, shareApp }
    const listener = (
      _: unknown,
      payload: string | { toolId: string; suiteSubTool?: string; shareApp?: string },
    ) => {
      if (typeof payload === 'string') callback(payload)
      else if (payload && typeof payload.toolId === 'string') {
        const options =
          payload.suiteSubTool || payload.shareApp
            ? { suiteSubTool: payload.suiteSubTool, shareApp: payload.shareApp }
            : undefined
        callback(payload.toolId, options)
      }
    }
    ipcRenderer.on('tool:open-request', listener)
    return () => {
      ipcRenderer.removeListener('tool:open-request', listener)
    }
  },

  // 截图框选：遮罩窗口侧的接口
  startCapture: () => ipcRenderer.invoke('start-capture'),
  startScreenshot: () => ipcRenderer.invoke('start-screenshot'),
  screenshotSettingsGet: (): Promise<{ cornerRadius: number; shadow: boolean; shadowSize: number }> =>
    ipcRenderer.invoke('screenshot-settings-get'),
  screenshotSettingsSet: (patch: { cornerRadius?: number; shadow?: boolean; shadowSize?: number }): Promise<{ cornerRadius: number; shadow: boolean; shadowSize: number }> =>
    ipcRenderer.invoke('screenshot-settings-set', patch),
  requestCaptureSession: (): void => ipcRenderer.send('capture:session-request'),
  onCaptureSession: (callback: (payload: {
    sessionId: string
    displayId: string
    bounds: { x: number; y: number; width: number; height: number }
    imageWidth: number
    imageHeight: number
    shotUrl: string
    windows?: Array<{ x: number; y: number; width: number; height: number; title: string }>
    appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
    hideMainWindow?: boolean
  } | null) => void) => {
    const listener = (_: unknown, payload: Parameters<typeof callback>[0]) => callback(payload)
    ipcRenderer.on('capture:session', listener)
    return () => ipcRenderer.removeListener('capture:session', listener)
  },
  notifyCaptureReady: (sessionId: string): void => {
    ipcRenderer.send('capture:ready', sessionId)
  },
  setCaptureHideMainWindow: (enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke('capture:set-hide-main-window', enabled),
  commitCapture: (sessionId: string, png: ArrayBuffer, destination?: 'translate' | 'screenshot'): Promise<void> =>
    ipcRenderer.invoke('capture:commit', { sessionId, png, destination }),
  saveCapturePng: (png: ArrayBuffer): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('capture:save-png', png),
  getCaptureDesktopSource: (displayId: string): Promise<string | null> =>
    ipcRenderer.invoke('capture:get-desktop-source', displayId),
  saveCaptureRecording: (payload: {
    data: ArrayBuffer
    format: 'mp4' | 'webm' | 'gif'
    defaultName?: string
  }): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('capture:save-recording', payload),
  revealCaptureFile: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('capture:reveal-file', filePath),
  openCaptureRecordingPreview: (payload: {
    sessionId: string
    data: ArrayBuffer
    format: 'mp4' | 'webm' | 'gif'
    width: number
    height: number
    durationMs: number
    displayBounds?: { x: number; y: number; width: number; height: number }
  }): Promise<void> => ipcRenderer.invoke('capture:open-recording-preview', payload),
  openCaptureRecordingPreviewGifJob: (payload: {
    sessionId: string
    width: number
    height: number
    durationMs: number
    frames: Array<{ rgba: ArrayBuffer; delayMs: number }>
    displayBounds?: { x: number; y: number; width: number; height: number }
  }): Promise<void> => ipcRenderer.invoke('capture:open-recording-preview-gif-job', payload),
  requestRecordingPreviewData: (): void => ipcRenderer.send('recording-preview:request'),
  onRecordingPreviewData: (callback: (payload: {
    id: string
    mediaUrl: string | null
    format: 'mp4' | 'webm' | 'gif'
    width: number
    height: number
    durationMs: number
    sizeBytes: number
    pendingGifEncoding?: boolean
    frameCount?: number
    appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
  }) => void) => {
    const listener = (_: unknown, payload: Parameters<typeof callback>[0]) => callback(payload)
    ipcRenderer.on('recording-preview:data', listener)
    return () => ipcRenderer.removeListener('recording-preview:data', listener)
  },
  takeRecordingPreviewGifJob: (id: string): Promise<{
    width: number
    height: number
    frames: Array<{ rgba: Uint8Array; delayMs: number }>
  } | null> => ipcRenderer.invoke('recording-preview:take-gif-job', id),
  commitRecordingPreviewMedia: (payload: {
    id: string
    data: ArrayBuffer
    format: 'mp4' | 'webm' | 'gif'
  }): Promise<{
    id: string
    mediaUrl: string | null
    format: 'mp4' | 'webm' | 'gif'
    width: number
    height: number
    durationMs: number
    sizeBytes: number
    pendingGifEncoding?: boolean
    frameCount?: number
    appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
  } | null> => ipcRenderer.invoke('recording-preview:commit-media', payload),
  saveRecordingPreview: (): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('recording-preview:save'),
  copyRecordingPreview: (): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('recording-preview:copy'),
  revealRecordingPreviewFile: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('recording-preview:reveal', filePath),
  rerecordFromPreview: (): void => ipcRenderer.send('recording-preview:rerecord'),
  closeRecordingPreview: (): void => ipcRenderer.send('recording-preview:close'),
  pinCapture: (payload: { sessionId: string; png: ArrayBuffer; x: number; y: number; width: number; height: number }): Promise<void> =>
    ipcRenderer.invoke('capture:pin', payload),
  setCaptureMouseThrough: (enabled: boolean): void => {
    ipcRenderer.send('capture:mouse-through', enabled)
  },
  setCaptureExcludeFromShot: (enabled: boolean): void => {
    ipcRenderer.send('capture:exclude-from-shot', enabled)
  },
  grabCaptureRect: (rect: { x: number; y: number; width: number; height: number }): Promise<{ width: number; height: number; dataUrl: string } | null> =>
    ipcRenderer.invoke('capture:grab-rect', rect),
  sendCaptureScrollWheel: (payload: { x: number; y: number; deltaY: number }): Promise<boolean> =>
    ipcRenderer.invoke('capture:scroll-wheel', payload),
  cancelCaptureSession: (sessionId: string): void => {
    ipcRenderer.send('capture:cancel', sessionId)
  },
  // 旧接口保留一版，便于旧构建的渲染层平滑升级
  finishCapture: (dataUrl: string) => ipcRenderer.invoke('finish-capture', dataUrl),
  cancelCapture: () => ipcRenderer.invoke('cancel-capture'),
  onCaptureReady: (callback: (payload: unknown) => void) => {
    const listener = (_: unknown, payload: unknown) => callback(payload)
    ipcRenderer.on('capture:ready', listener)
    return () => ipcRenderer.removeListener('capture:ready', listener)
  },
  requestCaptureShot: () => ipcRenderer.invoke('request-capture-shot'),
  notifyCaptureShown: () => ipcRenderer.send('capture:shown'),

  /* 流式翻译：发起 + 中断 + 订阅分块推送 */
  startTranslateStream: (options: {
    requestId: string
    url: string
    method?: string
    headers?: Record<string, string>
    body?: string
    timeout?: number
  }): Promise<void> => ipcRenderer.invoke('translate-stream-start', options),
  abortTranslateStream: (requestId: string): Promise<void> =>
    ipcRenderer.invoke('translate-stream-abort', requestId),
  onTranslateStreamChunk: (
    callback: (payload: { requestId: string; chunk: string }) => void
  ) => {
    const listener = (_: unknown, payload: { requestId: string; chunk: string }) =>
      callback(payload)
    ipcRenderer.on('translate-stream-chunk', listener)
    return () => {
      ipcRenderer.removeListener('translate-stream-chunk', listener)
    }
  },
  onTranslateStreamEnd: (
    callback: (payload: { requestId: string; error?: string }) => void
  ) => {
    const listener = (_: unknown, payload: { requestId: string; error?: string }) =>
      callback(payload)
    ipcRenderer.on('translate-stream-end', listener)
    return () => {
      ipcRenderer.removeListener('translate-stream-end', listener)
    }
  },
  /** 主窗口侧：收到框选好的图，该去做 OCR 了 */
  onCaptureOcrRequest: (callback: (dataUrl: string) => void) => {
    const listener = (_: unknown, dataUrl: string) => callback(dataUrl)
    ipcRenderer.on('capture:ocr-request', listener)
    return () => {
      ipcRenderer.removeListener('capture:ocr-request', listener)
    }
  },
  onCaptureCancelled: (callback: () => void) => {
    const listener = () => callback()
    ipcRenderer.on('capture:cancelled', listener)
    return () => {
      ipcRenderer.removeListener('capture:cancelled', listener)
    }
  },
  /** 调试日志：即发即忘地写进本地日志文件（见 electron/debugLog.ts） */
  debugLog: (line: string): void => {
    ipcRenderer.send('debug-log', line)
  },
  /**
   * 告诉主进程「主窗口的截图订阅已经挂好了」。
   *
   * 主进程据此把推送改成「直推不留缓存」，并把冷启动 / 页面刷新期间暂存的
   * 那张截图补推过来。只发一次信号，不等回执 —— 图会顺着
   * capture:ocr-request 那条推送路回来。
   */
  notifyCaptureOcrReady: (): void => {
    ipcRenderer.send('capture:ocr-ready')
  },
  /**
   * light-ocr（PP-OCRv6 常驻子进程）识别一张图；依赖缺失时返回 unsupported。
   * provider 不传则由主进程默认钉 CPU（CoreML 在 macOS 上慢一倍，见 lightOcr.ts）。
   * requestId 只用于把 ocr:progress 推给发起方 —— 连截几张时不能串台。
   */
  lightOcr: (
    dataUrl: string,
    provider?: 'auto' | 'cpu' | 'apple',
    requestId?: number,
    stream?: boolean,
  ): Promise<
    | {
        status: 'ok'
        text: string
        lines?: Array<{ text: string; box: { x: number; y: number; width: number; height: number } }>
        imageWidth?: number
        imageHeight?: number
      }
    | { status: 'unsupported' }
    | { status: 'failed'; reason: string }
  > =>
    ipcRenderer.invoke('ocr-light-recognize', dataUrl, provider, requestId, stream),
  /** 流式 OCR 分块结果（每识别完一块即时推给截图覆盖层原位点亮） */
  onOcrChunk: (
    callback: (chunk: {
      requestId: number
      lines: Array<{ text: string; box: { x: number; y: number; width: number; height: number } }>
      imageWidth: number
      imageHeight: number
      progress: number
    }) => void,
  ) => {
    const listener = (_: unknown, chunk: Parameters<typeof callback>[0]) => callback(chunk)
    ipcRenderer.on('ocr:chunk', listener)
    return () => {
      ipcRenderer.removeListener('ocr:chunk', listener)
    }
  },
  /** 识别进度（起引擎 / 分析排版 / 逐行识别），按 requestId 过滤 */
  onOcrProgress: (callback: (progress: OcrProgressEvent) => void) => {
    const listener = (_: unknown, progress: OcrProgressEvent) => callback(progress)
    ipcRenderer.on('ocr:progress', listener)
    return () => {
      ipcRenderer.removeListener('ocr:progress', listener)
    }
  },
})

/** 识别进度事件。stage 只用于文案归类，value 是本阶段的进度（0~1） */
export interface OcrProgressEvent {
  requestId: number
  stage: 'engine' | 'detect' | 'recognize'
  value: number
  current?: number
  total?: number
}


// 外部打开文件的消息负载
export interface OpenFilePayload {
  path: string
  name: string
  content?: string
  mtimeMs?: number
  error?: string
}

/** 一条端口占用记录（与 electron/ports.ts 的 PortListener 对应） */
export interface PortListenerInfo {
  pid: number
  processName: string
  command: string
  port: number
  address: string
  protocol: 'TCP'
  /** 是 devNotes 自己占用时为 true，界面上禁止强杀 */
  self: boolean
}

/** 单个端口的排查结果 */
export interface PortInspectResult {
  port: number
  listeners: PortListenerInfo[]
  /** 查询本身失败（如系统缺 lsof）时的原因 */
  error?: string
}

// Type definitions for the exposed API
declare global {
  interface Window {
    electronAPI: {
      minimizeWindow: () => Promise<void>
      maximizeWindow: () => Promise<void>
      closeWindow: () => Promise<void>
      openTool: (toolName: string) => Promise<void>
      showNotification: (
        title: string,
        body: string,
        options?: { focusMainWindow?: boolean }
      ) => Promise<{ ok: boolean; reason?: string }>
      codesignElectronApp: () => Promise<{ ok: boolean; reason?: string }>
      getAppVersion: () => Promise<string>
      autoLaunchGet: () => Promise<AutoLaunchStatus>
      autoLaunchSet: (payload: {
        openAtLogin: boolean
        openAsHidden?: boolean
      }) => Promise<AutoLaunchStatus>
      checkForUpdates: () => Promise<unknown>
      installUpdate: () => Promise<void>
      getUpdateStatus: () => Promise<UpdateStatus | null>
      onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void
      onMenuAction: (callback: (action: string) => void) => () => void
      storeGet: (key: string) => Promise<any>
      storeSet: (key: string, value: any) => Promise<void>
      storeSetSync: (key: string, value: any) => boolean
      storeDelete: (key: string) => Promise<void>
      preloadedStore: Record<string, unknown>
      clipboardRead: () => Promise<string>
      clipboardWrite: (text: string) => Promise<void>
      translateFetch: (options: {
        url: string
        method?: string
        headers?: Record<string, string>
        body?: string
        timeout?: number
      }) => Promise<{ ok: boolean; status: number; text: string; error?: string }>
      getProxyConfig: () => Promise<{
        mode: 'system' | 'manual' | 'direct'
        url?: string
      }>
      setProxyConfig: (config: {
        mode: 'system' | 'manual' | 'direct'
        url?: string
      }) => Promise<{ mode: 'system' | 'manual' | 'direct'; url?: string }>
      testProxy: () => Promise<{
        ok: boolean
        proxy: string
        status: number
        error?: string
      }>
      gitPickRepository: () => Promise<string | null>
      gitPickCloneDestination: () => Promise<string | null>
      gitInspectRepository: (repoPath: string) => Promise<import('../src/types/git').GitRepositoryInfo>
      gitInspectCommit: (repoPath: string, hash: string) => Promise<import('../src/types/git').GitCommitDetail>
      gitStagedDiff: (repoPath: string) => Promise<string>
      gitRun: (request: import('../src/types/git').GitOperationRequest) => Promise<import('../src/types/git').GitCommandResult>
      gitClone: (request: import('../src/types/git').GitCloneRequest) => Promise<import('../src/types/git').GitCommandResult>
      gitCancel: (requestId: string) => Promise<boolean>
      onGitProgress: (callback: (event: import('../src/types/git').GitProgressEvent) => void) => () => void
      notesOpenFile: () => Promise<{
        path: string
        name: string
        content: string
      } | null>
      notesSaveFile: (options: {
        content: string
        defaultPath?: string
      }) => Promise<{
        path: string
        name: string
      } | null>
      onOpenFileRequest: (
        callback: (payload: OpenFilePayload) => void
      ) => () => void
      notifyRendererReady: () => Promise<void>
      onNotesFlushRequest: (callback: () => void) => () => void
      onKeepAliveReleaseRequest: (callback: () => void) => () => void

      /** 代理工作台（Proxies 子系统）：见 src/platform/proxyWorkbench.ts 的 ProxyWorkbenchApi */
      proxyGetState: () => Promise<unknown>
      proxyGetConfig: () => Promise<unknown>
      proxyStart: () => Promise<unknown>
      proxyStop: () => Promise<unknown>
      proxyRestart: () => Promise<unknown>
      proxySetRouteMode: (mode: string) => Promise<unknown>
      proxySetAutoStart: (enabled: boolean) => Promise<unknown>
      proxyAddNodes: (links: string) => Promise<unknown>
      proxyRemoveNode: (id: string) => Promise<unknown>
      proxyAddSubscription: (input: unknown) => Promise<unknown>
      proxyUpdateSubscription: (id: string, patch: unknown) => Promise<unknown>
      proxySyncSubscription: (id: string) => Promise<unknown>
      proxyRemoveSubscription: (id: string) => Promise<unknown>
      proxySetActiveProfile: (id: string) => Promise<unknown>
      proxyCreateProfile: (name: string) => Promise<unknown>
      proxyUpdateProfile: (id: string, patch: unknown) => Promise<unknown>
      proxyDeleteProfile: (id: string) => Promise<unknown>
      proxySelectNode: (groupTag: string, nodeTag: string) => Promise<unknown>
      proxyTestLatency: (target: string) => Promise<unknown>
      proxyTestLatencyAll: () => Promise<unknown>
      proxyCloseAllConnections: () => Promise<unknown>
      proxyTestRule: (input: unknown) => Promise<unknown>
      proxySetLocalPort: (port: number) => Promise<unknown>
      proxySetTunEnabled: (enabled: boolean) => Promise<unknown>
      proxySetMitmEnabled: (enabled: boolean) => Promise<unknown>
      proxyGetMitmStatus: () => Promise<unknown>
      proxyGenerateMitmCa: () => Promise<unknown>
      proxyTrustMitmCa: () => Promise<unknown>
      proxyRemoveMitmCa: () => Promise<unknown>
      proxyExportMitmCa: () => Promise<unknown>
      proxyGetMitmSessions: () => Promise<unknown>
      proxyGetMitmSession: (id: string) => Promise<unknown>
      proxyClearMitmSessions: () => Promise<unknown>
      proxySetVisible: (visible: boolean) => Promise<unknown>
      onProxyEvent: (callback: (event: unknown) => void) => () => void

      /** 流量统计：按维度取聚合好的序列（见 electron/proxy/trafficStats.ts） */
      trafficStats: {
        get: (range: TrafficRange) => Promise<TrafficStatsSnapshot>
      }

      /** 局域网键鼠与剪贴板共享（Deskflow Core Sidecar） */
      deskflow: {
        getConfig: () => Promise<DeskflowConfig>
        saveConfig: (patch: Partial<DeskflowConfig>) => Promise<DeskflowConfig>
        getState: () => Promise<DeskflowRuntimeState>
        installCore: (force?: boolean) => Promise<{ ok: boolean; error?: string }>
        selectCoreBinary: () => Promise<{ canceled: true } | { canceled: false; path: string }>
        start: () => Promise<{ ok: boolean; error?: string }>
        stop: () => Promise<{ ok: boolean }>
        restart: () => Promise<{ ok: boolean; error?: string }>
        getLogs: () => Promise<DeskflowLogEntry[]>
        clearLogs: () => Promise<{ ok: boolean }>
        previewConf: () => Promise<string>
        openPermission: (kind: 'accessibility' | 'input-monitoring') => Promise<{ ok: boolean }>
        scanPeers: () => Promise<DeskflowRuntimeState>
        stopDiscovery: () => Promise<{ ok: boolean }>
        dismissPendingClient: (name: string) => Promise<{ ok: boolean }>
        deployGetState: () => Promise<DeskflowDeployState>
        deployCachePackage: (target: DeskflowDeployTarget, force?: boolean) => Promise<{ ok: boolean; error?: string }>
        deployStartServer: () => Promise<{ ok: boolean; port: number; error?: string }>
        deployStopServer: () => Promise<{ ok: boolean }>
        serviceInstall: () => Promise<{ ok: boolean; error?: string }>
        serviceUninstall: () => Promise<{ ok: boolean; error?: string }>
        serviceRefresh: () => Promise<DeskflowRuntimeState>
        onEvent: (callback: (event: DeskflowPushEvent) => void) => () => void
      }

      /** 草稿纸置顶小窗 */
      scratchOpen: () => Promise<void>
      scratchClose: () => Promise<void>
      scratchPin: (pinned: boolean) => Promise<void>

      /** 端口占用排查 */
      portsCommon: () => Promise<number[]>
      portsInspect: (ports: number[]) => Promise<PortInspectResult[]>
      portsKill: (pid: number) => Promise<{ ok: boolean; pid: number; error?: string }>

      /** 电脑硬件配置与实时进程内存检测 */
      systemInfo: () => Promise<SystemHardwareInfo>
      systemProcessList: () => Promise<AppProcessMemory[]>
      systemKillProcess: (pid: number) => Promise<{ ok: boolean; pid: number; error?: string }>
      systemLive: () => Promise<SystemLive>
      systemLiveProcesses: () => Promise<LiveProcess[]>
      systemVolumes: () => Promise<DiskVolume[]>
      systemProcessIcons: (paths: string[]) => Promise<Record<string, string | null>>
      systemProcessSignal: (pids: number[], action: 'suspend' | 'resume') => Promise<{ ok: boolean; failed: number }>
      systemSpawn: (command: string) => Promise<{ ok: boolean; pid?: number; error?: string }>
      systemStartupList: () => Promise<StartupItem[]>
      systemStartupToggle: (id: string, enabled: boolean) => Promise<{ ok: boolean; error?: string }>
    }
  }
}
