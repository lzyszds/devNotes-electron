/*
 * Deskflow 局域网键鼠与剪贴板共享子系统的共享类型。
 *
 * 主进程、preload 与渲染层共用这份契约，避免 IPC 负载字段在三处各自漂移。
 */

export type DeskflowRole = 'server' | 'client'

/** 相对主机屏幕的四个方向槽位（十字拓扑：主机固定居中，四周最多放四台客户端） */
export type DeskflowDirection = 'left' | 'right' | 'up' | 'down'

/** Deskflow 支持的修饰键目标值 */
export type DeskflowModifierTarget = 'ctrl' | 'super' | 'alt' | 'meta' | 'shift' | 'none'

/** 自定义逐键修饰键映射（key 为主机发出的修饰键，value 为目标屏幕收到的修饰键） */
export interface DeskflowModifierMap {
  ctrl?: DeskflowModifierTarget
  super?: DeskflowModifierTarget
  alt?: DeskflowModifierTarget
}

/**
 * 跨平台修饰键映射预设：
 * - default：保持原生键位不互换（同系统互联推荐）
 * - mac-to-win：主机是 macOS、被控端是 Windows，把 Cmd(Super) 与 Ctrl 互换，顺手按 Cmd+C/V
 * - win-to-mac：主机是 Windows、被控端是 macOS，把 Ctrl 与 Super(Cmd) 互换
 * - custom：逐键自定义 Ctrl / Super(Cmd/Win) / Alt(Option) 的映射关系
 */
export type DeskflowModifierPreset = 'default' | 'mac-to-win' | 'win-to-mac' | 'custom'

export interface DeskflowPeerSlot {
  /** 唯一标识（与方向一一对应，便于 UI 稳定 key） */
  direction: DeskflowDirection
  /** 客户端屏幕名称（必须与对端 computerName 一致） */
  name: string
  /** 可选别名（例如对端 IP 或旧主机名，写入 section: aliases） */
  aliases?: string[]
  /** 跨平台修饰键映射预设 */
  modifierPreset: DeskflowModifierPreset
  /** 当 modifierPreset === 'custom' 时生效的逐键映射 */
  modifierMap?: DeskflowModifierMap
}

export interface DeskflowConfig {
  role: DeskflowRole
  /** 本机屏幕名（默认取主机名，去掉 .local 后缀） */
  computerName: string
  /** 通信端口，Deskflow 默认 24800 */
  port: number
  /** 服务端绑定网卡 IP，留空表示监听全部局域网接口 */
  bindInterface: string
  /** 客户端要连接的主机 IP 或主机名 */
  remoteHost: string
  /** 服务端四周放置的客户端屏幕 */
  peers: DeskflowPeerSlot[]
  /** 是否开启跨机剪贴板共享（文本 / 图片） */
  enableClipboard: boolean
  /** 剪贴板单次同步上限（KB，默认 3072 = 3MB） */
  clipboardSizeKb: number
  /** 是否开启 TLS 加密传输 */
  tlsEnabled: boolean
  /** 防止共享期间休眠 */
  preventSleep: boolean
  /** 相对鼠标移动（部分全屏/3D 场景需要） */
  relativeMouseMoves: boolean
  /** 是否启用边缘切换延迟，防止鼠标无意蹭到边缘误切屏 */
  enableSwitchDelay: boolean
  /** 边缘切换延迟毫秒数（默认 250ms） */
  switchDelayMs: number
  /** 客户端纵向滚轮反转（macOS 自然滚动连 Windows 时常用） */
  invertYScroll: boolean
  /** 客户端横向滚轮反转 */
  invertXScroll: boolean
  /** 同步键盘布局/输入法语言 */
  languageSync: boolean
  /** 用户手动指定的 deskflow-core 可执行文件路径（留空则自动探测/缓存） */
  customBinaryPath: string
  /** 登录系统后自动启动键鼠共享（「开机不手动点启动」） */
  autoStartOnBoot: boolean
}

export type DeskflowCoreSource = 'custom' | 'cached' | 'system' | 'missing'

export interface DeskflowDiscoveredPeer {
  id: string
  name: string
  ip: string
  port: number
  role: DeskflowRole
  platform: string
  lastSeen: number
}

/** 服务端日志中检测到尝试连接但尚未加入拓扑的陌生子机 */
export interface DeskflowPendingClient {
  name: string
  firstSeen: number
  lastSeen: number
  count: number
}

export interface DeskflowServiceState {
  /** 当前操作系统是否支持本机系统常驻服务（macOS / Windows） */
  supported: boolean
  /** 本机是否已安装 devNotes Deskflow 系统常驻服务 */
  installed: boolean
  /** 系统常驻服务当前是否正在运行 */
  running: boolean
  /** 系统服务配置文件中记录的主机地址 */
  remoteHost: string
  /** 系统服务配置文件中记录的本机屏幕名 */
  computerName: string
  /** 系统服务配置文件中记录的端口 */
  port: number
  /** 是否正在执行安装 / 卸载 / 重载提权操作 */
  busy: boolean
  /** 最近一次系统服务操作错误 */
  error: string
}

export interface DeskflowRuntimeState {
  coreInstalled: boolean
  coreSource: DeskflowCoreSource
  coreVersion: string
  coreBinaryPath: string
  downloading: boolean
  downloadPct: number
  downloadStage: string
  running: boolean
  /** 当前是否由系统常驻服务托管运行（而非应用内子进程） */
  managedByService: boolean
  role: DeskflowRole | null
  pid: number | null
  startedAt: number | null
  /** 服务端当前已连接的客户端屏幕名列表 */
  connectedPeers: string[]
  /** 当前鼠标焦点所在的屏幕名 */
  activeScreen: string
  /** 最近一次启动或运行错误 */
  lastError: string
  /** 本机局域网 IPv4 地址列表 */
  localIps: string[]
  /** 本机操作系统标识 */
  platform: string
  /** macOS 辅助功能权限是否已授予（非 macOS 恒为 true） */
  accessibilityTrusted: boolean
  /** 本机 TLS 证书 SHA-256 指纹（启用 TLS 后生成） */
  tlsFingerprint: string
  /** 局域网 UDP 发现的其他 devNotes 键鼠设备 */
  discoveredPeers: DeskflowDiscoveredPeer[]
  /** 正在向主机敲门但尚未配置到拓扑中的陌生子机 */
  pendingClients: DeskflowPendingClient[]
  /** 本机系统常驻服务状态（子机锁屏/更新不断联模式） */
  service: DeskflowServiceState
}

export interface DeskflowLogEntry {
  id: number
  ts: number
  level: 'info' | 'warn' | 'error' | 'debug'
  text: string
}

export type DeskflowDeployTarget = 'win-x64' | 'win-arm64' | 'macos-arm64' | 'macos-x86_64'

export interface DeskflowDeployTargetInfo {
  id: DeskflowDeployTarget
  label: string
  os: 'windows' | 'macos'
  asset: string
  cached: boolean
  sizeBytes: number
}

export interface DeskflowDeployState {
  serverRunning: boolean
  port: number
  localIps: string[]
  downloadingTarget: DeskflowDeployTarget | null
  downloadPct: number
  downloadStage: string
  lastError: string
  targets: DeskflowDeployTargetInfo[]
}

export type DeskflowPushEvent =
  | { type: 'state'; state: DeskflowRuntimeState }
  | { type: 'log'; entry: DeskflowLogEntry }
  | { type: 'deploy'; deploy: DeskflowDeployState }
