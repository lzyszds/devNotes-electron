/*
 * 键鼠共享（对等模型，Deskflow Core 作为传输层）的共享类型定义。
 *
 * 主进程、preload 与渲染层共用这份契约：
 * - 用户侧只看到「我的设备」与「在这台电脑上使用键鼠」开关，不暴露主机/子机、IP、端口、TLS 等底层细节；
 * - 底层 Deskflow 启动参数由 coordinator.ts 实时推导为 DeskflowCoreConfig 传给 configBuilder.ts。
 */

export type DeskflowRole = 'server' | 'client'

/** 对等会话状态机：空闲 / 本机正在控制键鼠（server）/ 本机正被对端控制（client） */
export type DeskflowSessionMode = 'idle' | 'hosting' | 'controlled'

/** 相对本机屏幕的四个方向槽位 */
export type DeskflowDirection = 'left' | 'right' | 'up' | 'down'

/** Deskflow 支持的修饰键目标值 */
export type DeskflowModifierTarget = 'ctrl' | 'super' | 'alt' | 'meta' | 'shift' | 'none'

/** 自定义逐键修饰键映射（key 为当前操作端发出的修饰键，value 为目标屏幕收到的修饰键） */
export interface DeskflowModifierMap {
  ctrl?: DeskflowModifierTarget
  super?: DeskflowModifierTarget
  alt?: DeskflowModifierTarget
}

/**
 * 跨平台修饰键映射预设：
 * - default：保持原生键位不互换（同系统互联推荐）
 * - mac-to-win：Mac 控制 Windows 时，把 Cmd(Super) 与 Ctrl 互换
 * - win-to-mac：Windows 控制 Mac 时，把 Ctrl 与 Super(Cmd) 互换
 * - custom：逐键自定义 Ctrl / Super(Cmd/Win) / Alt(Option) 的映射关系
 */
export type DeskflowModifierPreset = 'default' | 'mac-to-win' | 'win-to-mac' | 'custom'

/** 传给 configBuilder.ts 的单个对端拓扑槽位 */
export interface DeskflowPeerSlot {
  direction: DeskflowDirection
  name: string
  aliases?: string[]
  modifierPreset: DeskflowModifierPreset
  modifierMap?: DeskflowModifierMap
}

/**
 * 传给 configBuilder.ts 与 core.ts 的底层运行配置（由 coordinator.ts 运行时推导，不直接持久化）。
 */
export interface DeskflowCoreConfig {
  role: DeskflowRole
  computerName: string
  port: number
  bindInterface: string
  remoteHost: string
  peers: DeskflowPeerSlot[]
  enableClipboard: boolean
  clipboardSizeKb: number
  tlsEnabled: boolean
  preventSleep: boolean
  relativeMouseMoves: boolean
  enableSwitchDelay: boolean
  switchDelayMs: number
  invertYScroll: boolean
  invertXScroll: boolean
  languageSync: boolean
  customBinaryPath: string
}

/** 已配对设备（持久化在配置中，共享密钥单独加密落盘，不进入此结构） */
export interface DeskflowPairedDevice {
  /** 对端稳定的设备唯一 ID */
  id: string
  /** 对端显示名称 */
  name: string
  /** 对端对称生成的 Deskflow 屏幕名（deviceId前6位-短名） */
  screenName: string
  /** 对端操作系统（darwin / win32 / linux） */
  platform: string
  /** 对端相对本机的方位 */
  direction: DeskflowDirection
  /** 本机控制该设备时使用的修饰键预设 */
  modifierPreset: DeskflowModifierPreset
  /** 自定义修饰键映射 */
  modifierMap?: DeskflowModifierMap
  /** 配对指纹（8 位十六进制短指纹，便于用户核对） */
  fingerprint: string
  /** 最近一次可达的 IP 地址 */
  lastIp: string
  /** 对端控制通道端口 */
  ctrlPort: number
  /** 对端 Deskflow 数据端口 */
  dataPort: number
  /** 配对完成时间戳 */
  pairedAt: number
  /** 最近一次心跳或发现时间戳 */
  lastSeen: number
}

/** 从旧版配置迁移过来的「待配对设备」提示项 */
export interface DeskflowLegacyPendingDevice {
  name: string
  direction: DeskflowDirection
  modifierPreset: DeskflowModifierPreset
  modifierMap?: DeskflowModifierMap
}

/**
 * 持久化的用户配置：只保留本机名称、已配对设备、剪贴板与交互偏好；
 * 角色、对端 IP、拓扑均由会话协调器自动处理。
 */
export interface DeskflowConfig {
  /** 本机持久化设备 ID（首次启动自动生成，两端据此生成对称屏幕名） */
  deviceId: string
  /** 本机显示名称（默认取主机名，去掉 .local 后缀） */
  computerName: string
  /** 已配对的设备列表 */
  pairedDevices: DeskflowPairedDevice[]
  /** 从旧版配置迁移来的待配对设备（配对后自动移除） */
  legacyPendingDevices: DeskflowLegacyPendingDevice[]
  /** 是否开启跨机剪贴板共享（文本 / 图片 / 文件） */
  enableClipboard: boolean
  /** 剪贴板单次同步上限（KB，默认 3072 = 3MB） */
  clipboardSizeKb: number
  /** 防止共享期间休眠 */
  preventSleep: boolean
  /** 相对鼠标移动（部分全屏/3D 场景需要） */
  relativeMouseMoves: boolean
  /** 是否启用边缘切换延迟 */
  enableSwitchDelay: boolean
  /** 边缘切换延迟毫秒数（默认 250ms） */
  switchDelayMs: number
  /** 被控时纵向滚轮反转 */
  invertYScroll: boolean
  /** 被控时横向滚轮反转 */
  invertXScroll: boolean
  /** 同步键盘布局/输入法语言 */
  languageSync: boolean
  /** 登录后自动准备共享服务 */
  autoStartOnBoot: boolean
  /** 全局一键切换使用端快捷键（与主进程快捷键系统同步） */
  toggleHostShortcut: string
  /** 可选自定义 deskflow-core 路径（高级排障保留，默认自动探测/下载） */
  customBinaryPath: string
}

export type DeskflowCoreSource = 'custom' | 'cached' | 'system' | 'missing'

/** 局域网发现的设备（UDP 子网广播 + mDNS 双路聚合） */
export interface DeskflowDiscoveredPeer {
  id: string
  name: string
  screenName: string
  /** 该设备上报的全部可用局域网 IPv4 */
  ips: string[]
  /** 优选直连 IP（收包源地址优先） */
  ip: string
  ctrlPort: number
  dataPort: number
  platform: string
  /** 发现来源：udp 广播 / mdns / 两者兼有 */
  source: 'udp' | 'mdns' | 'both'
  lastSeen: number
}

/** 运行时已配对设备的在线视图（合并了控制通道心跳与发现状态） */
export interface DeskflowPeerLiveStatus {
  id: string
  online: boolean
  ip: string
  mode: DeskflowSessionMode
  /** 最近一次心跳或消息时间 */
  lastHeartbeatAt: number | null
  /** Deskflow 数据通道是否已连通 */
  dataConnected: boolean
}

/** 收到的配对请求（等待本机用户确认） */
export interface DeskflowIncomingPairRequest {
  requestId: string
  fromId: string
  fromName: string
  fromScreenName: string
  fromIp: string
  platform: string
  fingerprint: string
  receivedAt: number
}

/** 本机发起中等待对端确认的配对请求 */
export interface DeskflowOutgoingPairState {
  targetId: string
  targetName: string
  fingerprint: string
  startedAt: number
}

/** 单张网卡的诊断信息 */
export interface DeskflowNetInterfaceInfo {
  name: string
  address: string
  netmask: string
  broadcast: string
  isVirtual: boolean
}

/** 「找不到设备」时的网络与发现诊断快照 */
export interface DeskflowDiagnostics {
  localIps: string[]
  interfaces: DeskflowNetInterfaceInfo[]
  udpBound: boolean
  mdnsBound: boolean
  ctrlPortListening: boolean
  ctrlPort: number
  dataPort: number
  firewallStatus: 'ok' | 'missing' | 'unknown' | 'not-applicable'
  firewallMessage: string
  lastPacketReceivedAt: number | null
  lastPacketFrom: string
}

/** 旧版系统常驻服务检测状态（仅用于提示一键卸载） */
export interface DeskflowLegacyServiceInfo {
  installed: boolean
  running: boolean
  busy: boolean
  error: string
}

export interface DeskflowRuntimeState {
  /** 本机稳定设备 ID 与对称生成的 Deskflow 屏幕名 */
  deviceId: string
  screenName: string
  coreInstalled: boolean
  coreSource: DeskflowCoreSource
  coreVersion: string
  coreBinaryPath: string
  downloading: boolean
  downloadPct: number
  downloadStage: string
  /** 当前对等会话状态：idle / hosting / controlled */
  mode: DeskflowSessionMode
  /** 正在切换角色（停旧起新 / 通知对端） */
  switching: boolean
  /** 当前操作端设备 ID 与名称 */
  activeHostId: string | null
  activeHostName: string
  /** deskflow-core 子进程是否在运行 */
  coreRunning: boolean
  pid: number | null
  startedAt: number | null
  /** 当前鼠标焦点所在的屏幕名 */
  activeScreen: string
  /** 最近一次错误 */
  lastError: string
  /** 本机操作系统标识 */
  platform: string
  /** macOS 辅助功能权限是否已授予（非 macOS 恒为 true） */
  accessibilityTrusted: boolean
  /** 局域网发现的所有设备（含已配对和未配对） */
  discoveredPeers: DeskflowDiscoveredPeer[]
  /** 已配对设备的实时在线与会话状态表（key = deviceId） */
  peerStatuses: Record<string, DeskflowPeerLiveStatus>
  /** 待确认的入站配对请求 */
  incomingPairRequests: DeskflowIncomingPairRequest[]
  /** 正在等待对方确认的出站配对 */
  outgoingPair: DeskflowOutgoingPairState | null
  /** 网络发现与防火墙诊断 */
  diagnostics: DeskflowDiagnostics
  /** 旧版系统常驻服务检测（存在时提示一键卸载） */
  legacyService: DeskflowLegacyServiceInfo
}

export interface DeskflowLogEntry {
  id: number
  ts: number
  level: 'info' | 'warn' | 'error' | 'debug'
  text: string
}

export type DeskflowPushEvent =
  | { type: 'state'; state: DeskflowRuntimeState }
  | { type: 'log'; entry: DeskflowLogEntry }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; message: string }
