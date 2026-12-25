/*
 * 局域网键鼠与剪贴板共享工作台（Deskflow Core Sidecar）。
 *
 * 架构分层与交互取舍：
 * - 主进程（electron/deskflow/）托管 deskflow-core 二进制、生成配置、运行 UDP 局域网发现与 HTTP 子机部署；
 * - 左栏采用开放式空间台面 + 底部居中悬浮毛玻璃控制坞（FloatingDock），把高频电源开关、本机 IP 复制与
 *   实时焦点屏幕收进单条浮坞，避免传统页脚横条割裂空间舞台；
 * - 主机与被控端以拟物显示器边框 + 玻璃屏面呈现，空置方向收敛为磁吸虚线幽灵槽位，减少空态留白的空旷感；
 * - 右栏保持液态三页签渐进披露（设备 / 设置 / 日志），消除与顶栏重复的控件噪音。
 * - 模块私有的显示器瓷片、磁吸槽位与设置行仅服务本页拓扑与排版，不进公共组件库。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Clipboard,
  Code2,
  Copy,
  Download,
  FolderOpen,
  Laptop,
  Loader2,
  Monitor,
  MousePointerClick,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  RotateCw,
  Server,
  Shield,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react'
import { platform } from '../../platform'
import { copyText } from '../../utils/clipboard'
import {
  BreathingEmptyState,
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogTitle,
  FloatingDock,
  InlineConfirm,
  Input,
  Progress,
  RollingValue,
  Select,
  SpringSegmented,
  StatusShimmerPill,
  Switch,
  TactileSwitch,
  ToolNotice,
  ToolShell,
  ToolTag,
} from '../ui'
import { useToast } from '../ui/Toast'

type InspectorTab = 'devices' | 'settings' | 'logs'
type LogFilter = 'all' | 'issues'

const DIRECTION_META: Record<DeskflowDirection, { label: string; short: string; hint: string }> = {
  left: { label: '左侧', short: '左', hint: '鼠标滑向本机左边缘切换' },
  right: { label: '右侧', short: '右', hint: '鼠标滑向本机右边缘切换' },
  up: { label: '上方', short: '上', hint: '鼠标滑向本机上边缘切换' },
  down: { label: '下方', short: '下', hint: '鼠标滑向本机下边缘切换' },
}

const MODIFIER_OPTIONS: Array<{ value: DeskflowModifierPreset; label: string }> = [
  { value: 'default', label: '保持原生键位（同系统推荐）' },
  { value: 'mac-to-win', label: 'Mac 主机控制 Windows（Cmd 与 Ctrl 互换）' },
  { value: 'win-to-mac', label: 'Win 主机控制 macOS（Ctrl 与 Cmd 互换）' },
  { value: 'custom', label: '自定义修饰键映射（Ctrl / Win / Alt 逐键指定）' },
]

const MODIFIER_TARGET_OPTIONS: Array<{ value: DeskflowModifierTarget; label: string }> = [
  { value: 'ctrl', label: 'Ctrl' },
  { value: 'super', label: 'Cmd / Win (Super)' },
  { value: 'alt', label: 'Option / Alt' },
  { value: 'shift', label: 'Shift' },
  { value: 'meta', label: 'Meta' },
  { value: 'none', label: '禁用（不传递）' },
]

function modifierSummary(peer: DeskflowPeerSlot): string {
  if (peer.modifierPreset === 'mac-to-win' || peer.modifierPreset === 'win-to-mac') {
    return 'Cmd / Ctrl 互换'
  }
  if (peer.modifierPreset === 'custom') {
    return '自定义键位'
  }
  return '原生键位'
}

const CLIPBOARD_SIZE_OPTIONS = [
  { value: '1024', label: '1 MB' },
  { value: '3072', label: '3 MB（推荐）' },
  { value: '10240', label: '10 MB' },
  { value: '30720', label: '30 MB' },
]

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}

function platformLabel(plat: string): string {
  if (plat === 'darwin') return 'macOS'
  if (plat === 'win32') return 'Windows'
  if (plat === 'linux') return 'Linux'
  return plat
}

function coreSourceLabel(source: DeskflowRuntimeState['coreSource']): string {
  if (source === 'cached') return '内置缓存'
  if (source === 'system') return '系统已安装'
  if (source === 'custom') return '自定义路径'
  return '未安装'
}

function DirectionArrow({ dir, className }: { dir: DeskflowDirection; className?: string }) {
  if (dir === 'left') return <ArrowLeft className={className} />
  if (dir === 'right') return <ArrowRight className={className} />
  if (dir === 'up') return <ArrowUp className={className} />
  return <ArrowDown className={className} />
}

/**
 * 拓扑方向连接桥：已连接时用实线 + 呼吸节点表达实时链路，待连接用虚线，空置槽位仅留极淡引导发丝线。
 */
function EdgeConnector({
  orientation,
  status,
}: {
  orientation: 'horizontal' | 'vertical'
  status: 'connected' | 'waiting' | 'empty'
}) {
  const isHoriz = orientation === 'horizontal'
  const lineTone =
    status === 'connected'
      ? 'bg-jade/75'
      : status === 'waiting'
        ? isHoriz
          ? 'border-t border-dashed border-cobalt/50'
          : 'border-l border-dashed border-cobalt/50'
        : isHoriz
          ? 'border-t border-dashed border-line-strong/35'
          : 'border-l border-dashed border-line-strong/35'

  return (
    <div
      aria-hidden="true"
      className={`relative flex shrink-0 items-center justify-center ${
        isHoriz ? 'h-4 w-4 @[560px]:w-7' : 'h-4 w-4 @[560px]:h-6'
      }`}
    >
      <span
        className={`${
          isHoriz
            ? status === 'connected'
              ? 'h-[2px] w-full rounded-full'
              : 'h-0 w-full'
            : status === 'connected'
              ? 'h-full w-[2px] rounded-full'
              : 'h-full w-0'
        } ${lineTone}`}
      />
      {status === 'connected' && (
        <span className="absolute h-2 w-2 rounded-full border border-sheet bg-jade shadow-[0_0_0_3px_rgba(31,122,104,0.20)]" />
      )}
      {status === 'waiting' && (
        <span className="absolute h-1.5 w-1.5 rounded-full bg-cobalt/65" />
      )}
    </div>
  )
}

/**
 * 空间台面中央的主机显示器：外框凹陷边框 + 内嵌玻璃屏面 + 底座剪影，
 * 焦点停留在本机时点亮靛蓝光晕，使「物理桌面多屏」的空间语义一眼可辨。
 */
function HostMonitorTile({
  computerName,
  primaryIp,
  port,
  platformName,
  running,
  isFocused,
  connectedCount,
  onCopyIp,
}: {
  computerName: string
  primaryIp: string
  port: number
  platformName: string
  running: boolean
  isFocused: boolean
  connectedCount: number
  onCopyIp?: () => void
}) {
  return (
    <div className="flex flex-col items-center">
      {/* 显示器外壳边框 */}
      <div
        className={`relative w-[172px] rounded-[17px] border p-[5px] transition-all duration-300 ease-[var(--ease)] @[560px]:w-[218px] @[720px]:w-[244px] ${
          running && isFocused
            ? 'border-cobalt/55 bg-cobalt-wash/55 shadow-glow'
            : running
              ? 'border-jade/45 bg-jade-wash/45 shadow-tile'
              : 'border-line-strong/45 bg-wash/85 shadow-tile'
        }`}
      >
        {/* 屏幕内玻璃面 */}
        <div className="relative flex aspect-[16/10] w-full flex-col justify-between overflow-hidden rounded-[12px] border border-line-soft bg-sheet p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] @[560px]:p-3 @[720px]:p-3.5">
          {/* 左上微弱屏幕反光，增强材质层次但不抢正文 */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-8 -top-8 h-24 w-24 rounded-full bg-cobalt-wash/60 blur-xl"
          />

          <div className="relative flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <span className="flex h-5 w-5 items-center justify-center rounded-[7px] bg-cobalt-wash text-cobalt @[560px]:h-6 @[560px]:w-6">
                <Monitor className="h-3 w-3 @[560px]:h-3.5 @[560px]:w-3.5" />
              </span>
              <span className="rounded-full bg-cobalt-wash px-1.5 py-0.5 text-[10px] font-semibold text-cobalt">
                主机
              </span>
              <span className="hidden text-[10px] text-faint @[560px]:inline">{platformName}</span>
            </div>

            {running ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                  isFocused ? 'bg-cobalt-wash text-cobalt' : 'bg-jade-wash text-jade'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isFocused ? 'bg-cobalt animate-pulse' : 'bg-jade'
                  }`}
                />
                {isFocused ? '焦点' : `已连 ${connectedCount}`}
              </span>
            ) : (
              <span className="rounded-full bg-wash px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                待机
              </span>
            )}
          </div>

          <div className="relative min-w-0">
            <div className="truncate text-[12.5px] font-bold tracking-tight text-ink @[560px]:text-[13.5px]">
              {computerName || '本机'}
            </div>
            {primaryIp ? (
              <button
                type="button"
                onClick={onCopyIp}
                title="点击复制本机 IP"
                className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate font-mono text-[10px] text-ink-muted transition-colors hover:text-cobalt cursor-pointer @[560px]:text-[10.5px]"
              >
                <span className="truncate">
                  {primaryIp}:{port}
                </span>
              </button>
            ) : (
              <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">:{port}</div>
            )}
          </div>
        </div>
      </div>

      {/* 底座剪影：双段支架 + 圆角底座 */}
      <div aria-hidden="true" className="flex flex-col items-center">
        <div className="h-2 w-5 rounded-b-[3px] bg-line-strong/40" />
        <div className="h-[3.5px] w-14 rounded-full bg-line-strong/35 shadow-[0_2px_4px_rgba(17,21,28,0.08)]" />
      </div>
    </div>
  )
}

/**
 * 四周被控端槽位：已配置时渲染匹配比例的显示器瓷片；空置时渲染磁吸幽灵轮廓，
 * 避免传统小胶囊按钮在宽阔台面上显得零散孤立。
 */
function PeerSlotNode({
  dir,
  peer,
  connected,
  isFocused,
  onClick,
}: {
  dir: DeskflowDirection
  peer?: DeskflowPeerSlot
  connected: boolean
  isFocused: boolean
  onClick: () => void
}) {
  const isVertical = dir === 'up' || dir === 'down'

  if (!peer) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={DIRECTION_META[dir].hint}
        className={`group flex items-center justify-center gap-2 rounded-[14px] border border-dashed border-line-strong/55 bg-sheet/50 text-ink-muted transition-all duration-200 ease-[var(--ease)] hover:-translate-y-0.5 hover:border-cobalt/55 hover:bg-sheet/95 hover:text-cobalt hover:shadow-tile cursor-pointer ${
          isVertical
            ? 'h-[42px] w-[140px] px-3 @[560px]:h-[46px] @[560px]:w-[172px]'
            : 'h-[66px] w-[96px] flex-col gap-1 px-2 @[560px]:h-[84px] @[560px]:w-[126px] @[720px]:h-[94px] @[720px]:w-[144px]'
        }`}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-wash text-ink-muted transition-colors duration-200 group-hover:bg-cobalt-wash group-hover:text-cobalt">
          <Plus className="h-3.5 w-3.5" />
        </span>
        <span className="text-[11px] font-medium whitespace-nowrap @[560px]:text-[11.5px]">
          {isVertical ? `添加${DIRECTION_META[dir].label}屏幕` : `${DIRECTION_META[dir].label}屏幕`}
        </span>
      </button>
    )
  }

  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={onClick}
        title={`点击编辑 ${peer.name}（${DIRECTION_META[dir].hint}）`}
        className={`group relative w-[128px] rounded-[15px] border p-[4px] text-left transition-all duration-200 ease-[var(--ease)] hover:-translate-y-0.5 cursor-pointer @[560px]:w-[164px] @[720px]:w-[184px] ${
          isFocused
            ? 'border-cobalt/55 bg-cobalt-wash/55 shadow-glow'
            : connected
              ? 'border-jade/50 bg-jade-wash/45 shadow-tile'
              : 'border-line-strong/40 bg-wash/80 shadow-tile hover:border-cobalt-line'
        }`}
      >
        <div className="flex aspect-[16/10] w-full flex-col justify-between rounded-[11px] border border-line-soft bg-sheet p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] @[560px]:p-2.5">
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-muted">
              <DirectionArrow dir={dir} className="h-2.5 w-2.5 text-faint @[560px]:h-3 @[560px]:w-3" />
              <span>{DIRECTION_META[dir].label}</span>
            </span>
            <div className="flex items-center gap-1">
              <Pencil className="h-2.5 w-2.5 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold ${
                  connected ? 'bg-jade-wash text-jade' : 'bg-wash text-ink-muted'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isFocused ? 'bg-cobalt animate-pulse' : connected ? 'bg-jade' : 'bg-line-strong'
                  }`}
                />
                {connected ? '已连' : '待连'}
              </span>
            </div>
          </div>

          <div className="min-w-0">
            <div className="truncate text-[11.5px] font-semibold text-ink @[560px]:text-[12.5px]">
              {peer.name}
            </div>
            <div className="mt-0.5 truncate text-[10px] text-ink-muted">
              {peer.modifierPreset !== 'default'
                ? modifierSummary(peer)
                : peer.aliases?.length
                  ? `别名 ${peer.aliases[0]}`
                  : '原生键位'}
            </div>
          </div>
        </div>
      </button>
      <div aria-hidden="true" className="mt-[2px] h-[3px] w-10 rounded-full bg-line-strong/30" />
    </div>
  )
}

/**
 * 右栏设置项标准行：标题 + 简短说明 + 右侧开关，替代光秃秃的独立 Switch 堆叠，提升扫读清晰度。
 */
function SettingRow({
  title,
  hint,
  checked,
  onChange,
  icon,
}: {
  title: string
  hint: string
  checked: boolean
  onChange: (next: boolean) => void
  icon?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
          <span className="truncate">{title}</span>
          {icon}
        </div>
        <p className="mt-0.5 truncate text-[10.5px] text-ink-muted">{hint}</p>
      </div>
      <Switch size="sm" checked={checked} onChange={onChange} ariaLabel={title} />
    </div>
  )
}

export default function DeskflowTool({ isActive = true }: { isActive?: boolean }) {
  const { showToast } = useToast()
  const isElectron = platform.kind === 'electron'

  const [config, setConfig] = useState<DeskflowConfig | null>(null)
  const [state, setState] = useState<DeskflowRuntimeState | null>(null)
  const [logs, setLogs] = useState<DeskflowLogEntry[]>([])
  const [busyToggle, setBusyToggle] = useState(false)
  const [busyService, setBusyService] = useState(false)
  const [dirtyWhileRunning, setDirtyWhileRunning] = useState(false)
  const [ipCopied, setIpCopied] = useState(false)

  // 右栏液态分组页签 & 日志筛选
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('devices')
  const [logFilter, setLogFilter] = useState<LogFilter>('all')

  // 添加/编辑某方向屏幕的弹窗状态
  const [slotDialogDir, setSlotDialogDir] = useState<DeskflowDirection | null>(null)
  const [slotNameDraft, setSlotNameDraft] = useState('')
  const [slotAliasesDraft, setSlotAliasesDraft] = useState('')
  const [slotModifierDraft, setSlotModifierDraft] = useState<DeskflowModifierPreset>('default')
  const [slotModifierMapDraft, setSlotModifierMapDraft] = useState<DeskflowModifierMap>({
    ctrl: 'ctrl',
    super: 'super',
    alt: 'alt',
  })

  // 配置预览弹窗
  const [confPreviewOpen, setConfPreviewOpen] = useState(false)
  const [confPreviewText, setConfPreviewText] = useState('')

  // 子机局域网一键部署弹窗
  const [deployOpen, setDeployOpen] = useState(false)
  const [deployState, setDeployState] = useState<DeskflowDeployState | null>(null)
  const [deployTarget, setDeployTarget] = useState<DeskflowDeployTarget>('win-x64')
  const [deployClientName, setDeployClientName] = useState('')

  const logEndRef = useRef<HTMLDivElement | null>(null)
  const ipCopyTimerRef = useRef<number | null>(null)
  const deskflowApi = isElectron ? platform.native.deskflow : null

  useEffect(
    () => () => {
      if (ipCopyTimerRef.current !== null) window.clearTimeout(ipCopyTimerRef.current)
    },
    [],
  )

  const refreshAll = useCallback(async () => {
    if (!deskflowApi) return
    const [cfg, st, initialLogs, dep] = await Promise.all([
      deskflowApi.getConfig(),
      deskflowApi.getState(),
      deskflowApi.getLogs(),
      deskflowApi.deployGetState(),
    ])
    setConfig(cfg)
    setState(st)
    setLogs(initialLogs)
    setDeployState(dep)
  }, [deskflowApi])

  // 事件流常驻订阅：切到互传时键鼠共享可能还在后台运行，连接状态与日志不能断
  useEffect(() => {
    if (!deskflowApi) return
    const off = deskflowApi.onEvent((event) => {
      if (event.type === 'state') {
        setState(event.state)
      } else if (event.type === 'log') {
        setLogs((prev) => {
          const next = [...prev, event.entry]
          return next.length > 400 ? next.slice(next.length - 400) : next
        })
      } else if (event.type === 'deploy') {
        setDeployState(event.deploy)
      }
    })
    return () => {
      off()
      void deskflowApi.stopDiscovery()
    }
  }, [deskflowApi])

  // 局域网设备扫描只在子应用可见时进行：隐藏时停掉，切回来立刻重扫一次
  useEffect(() => {
    if (!deskflowApi || !isActive) return
    void refreshAll()
    void deskflowApi.scanPeers()
    return () => {
      void deskflowApi.stopDiscovery()
    }
  }, [deskflowApi, isActive, refreshAll])

  // macOS 权限可能由用户在系统设置勾选后切回窗口生效：窗口重新聚焦时刷新状态
  useEffect(() => {
    if (!deskflowApi) return
    const onFocus = () => {
      void deskflowApi.getState().then(setState)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [deskflowApi])

  useEffect(() => {
    if (inspectorTab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [logs.length, inspectorTab])

  const patchConfig = useCallback(
    async (patch: Partial<DeskflowConfig>) => {
      if (!deskflowApi) return
      const next = await deskflowApi.saveConfig(patch)
      setConfig(next)
      if (state?.running) setDirtyWhileRunning(true)
    },
    [deskflowApi, state?.running],
  )

  const handleCopyPrimaryIp = useCallback(async () => {
    const ip = state?.localIps[0]
    if (!ip) return
    const ok = await copyText(ip)
    if (!ok) {
      showToast('复制本机 IP 失败', 'error')
      return
    }
    setIpCopied(true)
    if (ipCopyTimerRef.current !== null) window.clearTimeout(ipCopyTimerRef.current)
    ipCopyTimerRef.current = window.setTimeout(() => setIpCopied(false), 1400)
    showToast('已复制本机 IP')
  }, [state?.localIps, showToast])

  const handleToggleRunning = useCallback(
    async (wantRun: boolean) => {
      if (!deskflowApi || busyToggle) return
      setBusyToggle(true)
      try {
        if (wantRun) {
          const res = await deskflowApi.start()
          if (!res.ok) {
            showToast(res.error || '启动 Deskflow 核心失败', 'error')
          } else {
            setDirtyWhileRunning(false)
            showToast(config?.role === 'server' ? '已启动键鼠共享主机' : '已启动被控端连接', 'success')
          }
        } else {
          await deskflowApi.stop()
          setDirtyWhileRunning(false)
          showToast('已停止键鼠共享', 'info')
        }
      } finally {
        setBusyToggle(false)
      }
    },
    [deskflowApi, busyToggle, config?.role, showToast],
  )

  const handleRestart = useCallback(async () => {
    if (!deskflowApi || busyToggle) return
    setBusyToggle(true)
    try {
      const res = await deskflowApi.restart()
      if (!res.ok) {
        showToast(res.error || '重启失败', 'error')
      } else {
        setDirtyWhileRunning(false)
        showToast(
          state?.service?.installed && config?.role === 'client'
            ? '配置已同步并重载系统常驻服务'
            : '配置已应用并重启核心',
          'success',
        )
      }
    } finally {
      setBusyToggle(false)
    }
  }, [deskflowApi, busyToggle, state?.service?.installed, config?.role, showToast])

  const handleInstallOrSyncService = useCallback(async () => {
    if (!deskflowApi || busyService) return
    if (!config?.remoteHost.trim()) {
      showToast('请先填写主机 IP 地址再安装系统常驻服务', 'error')
      return
    }
    setBusyService(true)
    try {
      const res = await deskflowApi.serviceInstall()
      if (!res.ok) {
        showToast(res.error || '安装系统常驻服务失败', 'error')
      } else {
        setDirtyWhileRunning(false)
        showToast(
          state?.service?.installed
            ? '已同步配置并重载系统常驻服务'
            : '系统常驻服务已启用：锁屏与更新期间键鼠不断联',
          'success',
        )
        void refreshAll()
      }
    } finally {
      setBusyService(false)
    }
  }, [deskflowApi, busyService, config?.remoteHost, state?.service?.installed, refreshAll, showToast])

  const handleUninstallService = useCallback(async () => {
    if (!deskflowApi || busyService) return
    setBusyService(true)
    try {
      const res = await deskflowApi.serviceUninstall()
      if (!res.ok) {
        showToast(res.error || '卸载系统常驻服务失败', 'error')
      } else {
        setDirtyWhileRunning(false)
        showToast('已卸载系统常驻服务，已切回应用内托管模式', 'info')
        void refreshAll()
      }
    } finally {
      setBusyService(false)
    }
  }, [deskflowApi, busyService, refreshAll, showToast])

  const handleInstallCore = useCallback(
    async (force = false) => {
      if (!deskflowApi) return
      const res = await deskflowApi.installCore(force)
      if (res.ok) {
        showToast('Deskflow 核心已就绪', 'success')
        void refreshAll()
      } else {
        showToast(res.error || '核心安装失败', 'error')
      }
    },
    [deskflowApi, refreshAll, showToast],
  )

  const handleSelectBinary = useCallback(async () => {
    if (!deskflowApi) return
    const res = await deskflowApi.selectCoreBinary()
    if (!res.canceled) {
      showToast('已关联自定义 deskflow-core 路径', 'success')
      void refreshAll()
    }
  }, [deskflowApi, refreshAll, showToast])

  const handleOpenPreview = useCallback(async () => {
    if (!deskflowApi) return
    const text = await deskflowApi.previewConf()
    setConfPreviewText(text)
    setConfPreviewOpen(true)
  }, [deskflowApi])

  const handleOpenDeploy = useCallback(async () => {
    if (!deskflowApi) return
    setDeployOpen(true)
    const dep = await deskflowApi.deployGetState()
    setDeployState(dep)
    if (!dep.serverRunning) {
      const res = await deskflowApi.deployStartServer()
      if (!res.ok) showToast(res.error || '启动局域网分发服务失败', 'error')
    }
  }, [deskflowApi, showToast])

  const handleCacheDeployPkg = useCallback(
    async (target: DeskflowDeployTarget, force = false) => {
      if (!deskflowApi) return
      const res = await deskflowApi.deployCachePackage(target, force)
      if (res.ok) {
        showToast('子机安装包已缓存到主机，可局域网极速分发', 'success')
      } else {
        showToast(res.error || '缓存子机安装包失败', 'error')
      }
    },
    [deskflowApi, showToast],
  )

  const handleToggleDeployServer = useCallback(
    async (wantRun: boolean) => {
      if (!deskflowApi) return
      if (wantRun) {
        const res = await deskflowApi.deployStartServer()
        if (!res.ok) showToast(res.error || '启动分发服务失败', 'error')
      } else {
        await deskflowApi.deployStopServer()
      }
    },
    [deskflowApi, showToast],
  )

  const selectedDeployTargetInfo = useMemo(
    () => deployState?.targets.find((t) => t.id === deployTarget) || null,
    [deployState, deployTarget],
  )

  const deployOneLiner = useMemo(() => {
    const ip = deployState?.localIps[0] || state?.localIps[0] || '127.0.0.1'
    const port = deployState?.port || 24802
    const params = new URLSearchParams({ target: deployTarget })
    if (deployClientName.trim()) params.set('name', deployClientName.trim())
    const query = params.toString()
    if (deployTarget.startsWith('win-')) {
      return `irm "http://${ip}:${port}/install.ps1?${query}" | iex`
    }
    return `curl -fsSL "http://${ip}:${port}/install.sh?${query}" | sudo bash`
  }, [deployState, state?.localIps, deployTarget, deployClientName])

  const deployUninstallCmd = useMemo(() => {
    if (deployTarget.startsWith('win-')) {
      return 'Stop-Service -Name "Deskflow" -Force -ErrorAction SilentlyContinue; sc.exe delete Deskflow; Stop-ScheduledTask -TaskName "devNotes-Deskflow-Client" -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName "devNotes-Deskflow-Client" -Confirm:$false -ErrorAction SilentlyContinue; Stop-Process -Name "deskflow-daemon", "deskflow-core" -Force -ErrorAction SilentlyContinue'
    }
    return 'sudo launchctl bootout "gui/$(stat -f %u /dev/console)" /Library/LaunchAgents/com.devnotes.deskflow-client.plist 2>/dev/null; sudo rm -f /Library/LaunchAgents/com.devnotes.deskflow-client.plist'
  }, [deployTarget])

  const peerByDirection = useMemo(() => {
    const map: Partial<Record<DeskflowDirection, DeskflowPeerSlot>> = {}
    for (const p of config?.peers || []) {
      map[p.direction] = p
    }
    return map
  }, [config?.peers])

  const openSlotDialog = (dir: DeskflowDirection) => {
    const existing = peerByDirection[dir]
    setSlotDialogDir(dir)
    setSlotNameDraft(existing?.name || '')
    setSlotAliasesDraft((existing?.aliases || []).join(', '))
    setSlotModifierDraft(existing?.modifierPreset || 'default')
    setSlotModifierMapDraft({
      ctrl: existing?.modifierMap?.ctrl || 'ctrl',
      super: existing?.modifierMap?.super || 'super',
      alt: existing?.modifierMap?.alt || 'alt',
    })
  }

  const saveSlotDialog = async () => {
    if (!slotDialogDir || !config) return
    const trimmed = slotNameDraft.trim()
    if (!trimmed) {
      showToast('请填写对端屏幕名称（需与对方设备名一致）', 'error')
      return
    }
    const aliases = slotAliasesDraft
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const filtered = config.peers.filter((p) => p.direction !== slotDialogDir)
    const nextPeers: DeskflowPeerSlot[] = [
      ...filtered,
      {
        direction: slotDialogDir,
        name: trimmed,
        aliases,
        modifierPreset: slotModifierDraft,
        modifierMap: slotModifierDraft === 'custom' ? slotModifierMapDraft : undefined,
      },
    ]
    await patchConfig({ peers: nextPeers })
    setSlotDialogDir(null)
    showToast(`已将 ${trimmed} 放到${DIRECTION_META[slotDialogDir].label}`, 'success')
  }

  const removeSlot = async (dir: DeskflowDirection) => {
    if (!config) return
    await patchConfig({ peers: config.peers.filter((p) => p.direction !== dir) })
    setSlotDialogDir((prev) => (prev === dir ? null : prev))
  }

  /** 陌生子机在后台敲门时，用户点选方向即自动挂入拓扑并立即重载主机生效 */
  const admitPendingClient = async (clientName: string, dir: DeskflowDirection) => {
    if (!config || !deskflowApi) return
    const discoveredMatch = state?.discoveredPeers.find(
      (p) => p.name.toLowerCase() === clientName.toLowerCase(),
    )
    const looksLikeWin = /^(desktop|laptop|win)-/i.test(clientName) || discoveredMatch?.platform === 'win32'
    const looksLikeMac = /mac|mbp|imac/i.test(clientName) || discoveredMatch?.platform === 'darwin'
    const defaultMod: DeskflowModifierPreset =
      state?.platform === 'darwin' && looksLikeWin
        ? 'mac-to-win'
        : state?.platform === 'win32' && looksLikeMac
          ? 'win-to-mac'
          : 'default'

    const nextPeers: DeskflowPeerSlot[] = [
      ...config.peers.filter(
        (p) => p.direction !== dir && p.name.toLowerCase() !== clientName.toLowerCase(),
      ),
      {
        direction: dir,
        name: clientName,
        aliases: discoveredMatch?.ip ? [discoveredMatch.ip] : [],
        modifierPreset: defaultMod,
      },
    ]
    const saved = await deskflowApi.saveConfig({ peers: nextPeers })
    setConfig(saved)

    if (state?.running) {
      setBusyToggle(true)
      try {
        const res = await deskflowApi.restart()
        if (!res.ok) {
          setDirtyWhileRunning(true)
          showToast(res.error || '已添加屏幕，但重载失败，请手动重载', 'error')
        } else {
          setDirtyWhileRunning(false)
          showToast(`已将 ${clientName} 放到${DIRECTION_META[dir].label}并重载，子机将在数秒内自动连上`, 'success')
        }
      } finally {
        setBusyToggle(false)
      }
    } else {
      showToast(`已将 ${clientName} 放到${DIRECTION_META[dir].label}`, 'success')
    }
  }

  const quickAttachDiscoveredPeer = async (peer: DeskflowDiscoveredPeer) => {
    if (!config) return
    if (config.role === 'client') {
      await patchConfig({ remoteHost: peer.ip, port: peer.port })
      showToast(`已填入主机 ${peer.name}（${peer.ip}）`, 'success')
      return
    }
    const order: DeskflowDirection[] = ['right', 'left', 'up', 'down']
    const emptyDir = order.find((d) => !peerByDirection[d])
    const defaultMod: DeskflowModifierPreset =
      state?.platform === 'darwin' && peer.platform === 'win32'
        ? 'mac-to-win'
        : state?.platform === 'win32' && peer.platform === 'darwin'
          ? 'win-to-mac'
          : 'default'

    if (emptyDir) {
      const nextPeers = [
        ...config.peers.filter((p) => p.name.toLowerCase() !== peer.name.toLowerCase()),
        {
          direction: emptyDir,
          name: peer.name,
          aliases: [peer.ip],
          modifierPreset: defaultMod,
        },
      ]
      await patchConfig({ peers: nextPeers })
      showToast(`已将 ${peer.name} 放到${DIRECTION_META[emptyDir].label}`, 'success')
    } else {
      setSlotDialogDir('right')
      setSlotNameDraft(peer.name)
      setSlotAliasesDraft(peer.ip)
      setSlotModifierDraft(defaultMod)
    }
  }

  const role: DeskflowRole = config?.role || 'server'
  const running = Boolean(state?.running)
  const serviceInfo = state?.service
  const managedByService = Boolean(state?.managedByService)
  const serviceInstalled = Boolean(serviceInfo?.installed)
  const serviceConfigOutOfSync = Boolean(
    role === 'client' &&
      serviceInstalled &&
      config &&
      (serviceInfo?.remoteHost.trim() !== config.remoteHost.trim() ||
        serviceInfo?.port !== config.port ||
        (serviceInfo?.computerName &&
          serviceInfo.computerName.toLowerCase() !== config.computerName.trim().toLowerCase())),
  )
  const coreReady = Boolean(state?.coreInstalled || (role === 'client' && serviceInstalled))
  const primaryIp = state?.localIps[0] || ''
  const connectedCount = state?.connectedPeers.length || 0
  const hasLogError = Boolean(state?.lastError) || logs.some((l) => l.level === 'error')
  const deployTargets = deployState?.targets || []
  const cachedDeployCount = useMemo(
    () => deployTargets.filter((t) => t.cached).length,
    [deployTargets],
  )
  const filteredLogs = useMemo(
    () => (logFilter === 'issues' ? logs.filter((l) => l.level === 'error' || l.level === 'warn') : logs),
    [logs, logFilter],
  )
  const allLogsText = useMemo(
    () => logs.map((l) => `[${formatTime(l.ts)}] ${l.text}`).join('\n'),
    [logs],
  )

  if (!isElectron) {
    return (
      <ToolShell icon={MousePointerClick} title="键鼠共享" iconTone="muted">
        <div className="mx-auto max-w-xl p-6">
          <ToolNotice tone="warn" icon={AlertTriangle}>
            <div>
              <div className="font-semibold">此工具需要桌面客户端</div>
              <div className="mt-0.5">
                局域网键鼠与剪贴板共享依赖系统级输入钩子与 Deskflow 核心进程，请在 macOS 或 Windows 桌面版 devNotes 中使用。
              </div>
            </div>
          </ToolNotice>
        </div>
      </ToolShell>
    )
  }

  const pillText = running
    ? state?.role === 'server'
      ? `共享中 · ${connectedCount} 台`
      : managedByService
        ? connectedCount > 0
          ? '系统服务 · 已连主机'
          : '系统服务 · 等待主机'
        : connectedCount > 0
          ? '已连接主机'
          : '等待主机'
    : state?.downloading
      ? `安装 ${state.downloadPct}%`
      : serviceInstalled && role === 'client'
        ? '系统服务已暂停'
        : coreReady
          ? '未启动'
          : '未安装核心'

  const pillColor = running
    ? 'var(--cf-jade)'
    : state?.downloading
      ? 'var(--cf-accent)'
      : state?.lastError
        ? 'var(--cf-danger)'
        : 'var(--cf-ochre)'

  const normalizeScreenKey = (raw: string) =>
    raw
      .trim()
      .replace(/\.local$/i, '')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase()

  const matchesPeer = (peer: DeskflowPeerSlot, screenName: string) => {
    const target = screenName.trim().toLowerCase()
    const targetNorm = normalizeScreenKey(screenName)
    if (!target && !targetNorm) return false
    const candidates = [peer.name, ...(peer.aliases || [])]
    return candidates.some((c) => {
      const lower = c.trim().toLowerCase()
      return lower === target || (targetNorm && normalizeScreenKey(c) === targetNorm)
    })
  }

  const isPeerConnected = (peer?: DeskflowPeerSlot) =>
    Boolean(peer && state?.connectedPeers.some((n) => matchesPeer(peer, n)))

  const isPeerFocused = (peer?: DeskflowPeerSlot) =>
    Boolean(peer && running && state?.activeScreen && matchesPeer(peer, state.activeScreen))

  const slotStatusOf = (peer?: DeskflowPeerSlot): 'connected' | 'waiting' | 'empty' => {
    if (!peer) return 'empty'
    return isPeerConnected(peer) ? 'connected' : 'waiting'
  }

  const hostFocused =
    running &&
    (!state?.activeScreen ||
      normalizeScreenKey(state.activeScreen) === normalizeScreenKey(config?.computerName || ''))

  return (
    <ToolShell
      icon={MousePointerClick}
      title="键鼠共享"
      scroll={false}
      badge={
        <StatusShimmerPill
          text={pillText}
          color={pillColor}
          busy={running || Boolean(state?.downloading)}
          disabled={busyToggle || !coreReady || Boolean(state?.downloading)}
          title={coreReady ? (running ? '点击停止键鼠共享' : '点击启动键鼠共享') : '请先安装 Deskflow 核心'}
          onClick={coreReady ? () => void handleToggleRunning(!running) : undefined}
        />
      }
      actions={
        <div className="flex items-center gap-1.5">
          <SpringSegmented
            size="sm"
            motion="liquid"
            value={role}
            onChange={(next) => void patchConfig({ role: next as DeskflowRole })}
            ariaLabel="切换角色"
            options={[
              { value: 'server', label: '主机' },
              { value: 'client', label: '被控端' },
            ]}
          />
          {role === 'server' && (
            <Button size="sm" variant="outline" onClick={() => void handleOpenDeploy()}>
              <Rocket className="h-3.5 w-3.5" />
              子机部署
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => void deskflowApi?.scanPeers().then(setState)}
            title="重新扫描局域网内的 devNotes 设备"
            aria-label="扫描局域网设备"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      }
    >
      {/* 独立双栏悬浮工作台：左栏开放式空间台面 + 底部悬浮毛玻璃控制坞，右栏紧凑检验面板 */}
      <div className="@container flex-1 min-h-0 w-full overflow-hidden">
        <div className="mx-auto grid h-full w-full max-w-[1280px] grid-cols-1 auto-rows-max gap-3.5 overflow-y-auto px-3.5 py-3 @[680px]:auto-rows-auto @[680px]:grid-cols-[minmax(0,1fr)_282px] @[680px]:overflow-hidden @[1020px]:grid-cols-[minmax(0,1fr)_320px] @[1020px]:gap-4 @[1020px]:px-5">
          {/* 左栏：空间桌面舞台 */}
          <section className="relative flex min-h-[460px] flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/88 shadow-float @[680px]:min-h-0">
            {/* 条件提示条：缺权限、报错、主机与子机系统服务冲突或陌生子机敲门时出现 */}
            {((state && state.platform === 'darwin' && !state.accessibilityTrusted) ||
              Boolean(state?.lastError) ||
              (role === 'server' && Boolean(serviceInfo?.running)) ||
              (role === 'server' && Boolean(state?.pendingClients?.length))) && (
              <div className="z-10 flex shrink-0 flex-col gap-2 border-b border-line-soft bg-sheet/92 px-4 py-2.5">
                {role === 'server' && Boolean(serviceInfo?.running) && (
                  <ToolNotice tone="warn" icon={Server}>
                    <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <span>
                        本机后台仍在运行子机系统常驻服务（指向 {serviceInfo?.remoteHost || '主机'}），作为主机使用时建议先卸载子机服务避免冲突。
                      </span>
                      <InlineConfirm
                        size="xs"
                        label="卸载子机服务"
                        confirmLabel="确认卸载"
                        cancelLabel="取消"
                        confirmedLabel="已卸载"
                        onConfirm={() => void handleUninstallService()}
                      />
                    </div>
                  </ToolNotice>
                )}
                {state && state.platform === 'darwin' && !state.accessibilityTrusted && (
                  <ToolNotice tone="warn" icon={AlertTriangle}>
                    <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <span>macOS 跨屏输入需开启「辅助功能」与「输入监控」权限</span>
                      <div className="flex items-center gap-1.5">
                        <Button size="xs" variant="outline" onClick={() => void deskflowApi?.openPermission('accessibility')}>
                          辅助功能
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => void deskflowApi?.openPermission('input-monitoring')}>
                          输入监控
                        </Button>
                      </div>
                    </div>
                  </ToolNotice>
                )}

                {role === 'server' &&
                  state?.pendingClients?.map((pending) => {
                    const emptyDirs = (['left', 'right', 'up', 'down'] as DeskflowDirection[]).filter(
                      (d) => !peerByDirection[d],
                    )
                    return (
                      <ToolNotice key={pending.name} tone="info" icon={Radio}>
                        <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0">
                            发现未配置子机{' '}
                            <span className="font-mono font-semibold text-ink">{pending.name}</span>{' '}
                            正在请求连接，点击一键放到对应方向：
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            {emptyDirs.length > 0 ? (
                              emptyDirs.map((dir) => (
                                <Button
                                  key={dir}
                                  size="xs"
                                  variant="outline"
                                  disabled={busyToggle}
                                  onClick={() => void admitPendingClient(pending.name, dir)}
                                >
                                  {DIRECTION_META[dir].label}
                                </Button>
                              ))
                            ) : (
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => {
                                  setSlotDialogDir('right')
                                  setSlotNameDraft(pending.name)
                                  setSlotAliasesDraft('')
                                  setSlotModifierDraft(
                                    state.platform === 'darwin' && /^(desktop|laptop|win)-/i.test(pending.name)
                                      ? 'mac-to-win'
                                      : 'default',
                                  )
                                }}
                              >
                                替换槽位
                              </Button>
                            )}
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => void deskflowApi?.dismissPendingClient(pending.name)}
                            >
                              忽略
                            </Button>
                          </div>
                        </div>
                      </ToolNotice>
                    )
                  })}

                {state?.lastError && (
                  <ToolNotice tone="error" icon={AlertTriangle}>
                    <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
                      <span className="truncate">{state.lastError}</span>
                      <Button size="xs" variant="outline" onClick={() => setInspectorTab('logs')}>
                        查看日志
                      </Button>
                    </div>
                  </ToolNotice>
                )}
              </div>
            )}

            {/* 开放式点阵台面：中心铺极淡光晕锚定视线，底部为悬浮控制坞预留 76px 安全区 */}
            <div
              className="@container relative flex flex-1 min-h-[340px] flex-col items-center justify-center overflow-auto bg-wash/30 px-4 pt-12 pb-20 @[560px]:px-6"
              style={{
                backgroundImage:
                  'radial-gradient(color-mix(in srgb, var(--cf-ink) 8.5%, transparent) 1px, transparent 1px)',
                backgroundSize: '20px 20px',
              }}
            >
              {/* 台面中心氛围光斑：运行时微微泛翡翠绿，待机时维持克制靛蓝 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 h-[320px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl transition-opacity duration-500"
                style={{
                  background: running
                    ? 'radial-gradient(circle, color-mix(in srgb, var(--cf-jade) 14%, transparent) 0%, transparent 70%)'
                    : 'radial-gradient(circle, color-mix(in srgb, var(--cf-accent) 12%, transparent) 0%, transparent 70%)',
                }}
              />

              {/* 台面顶部轻状态栏：左端一句空间语义，右端能力微标（剪贴板 / TLS） */}
              <div className="pointer-events-none absolute inset-x-4 top-3.5 z-10 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-sheet/88 px-2.5 py-1 text-[11px] font-medium text-ink-muted shadow-[0_1px_2px_rgba(17,21,28,0.03)]">
                  <span className={`h-1.5 w-1.5 rounded-full ${running ? 'bg-jade' : 'bg-cobalt/70'}`} />
                  <span>
                    {!coreReady
                      ? '核心初始化'
                      : role === 'server'
                        ? '鼠标滑出对应边缘即可穿越屏幕'
                        : '被控端直连 · 接收主机键鼠与剪贴板'}
                  </span>
                </div>

                {coreReady && (
                  <div className="hidden items-center gap-1.5 sm:flex">
                    {config?.enableClipboard && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-sheet/88 px-2 py-0.5 text-[10.5px] font-medium text-ink-muted">
                        <Clipboard className="h-3 w-3 text-cobalt" />
                        剪贴板同步
                      </span>
                    )}
                    {config?.tlsEnabled && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-sheet/88 px-2 py-0.5 text-[10.5px] font-medium text-jade">
                        <Shield className="h-3 w-3" />
                        TLS
                      </span>
                    )}
                  </div>
                )}
              </div>

              {!coreReady ? (
                <div className="relative z-10 w-full max-w-md rounded-[18px] border border-line bg-sheet p-6 text-center shadow-tile">
                  <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-[14px] border border-cobalt-line bg-cobalt-wash text-cobalt">
                    <Download className="h-5 w-5" />
                  </div>
                  <h3 className="text-[14.5px] font-bold tracking-tight text-ink">
                    安装 Deskflow 核心（v1.27.0）
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                    基于开源 Deskflow 内核实现低延迟跨机键鼠穿越与剪贴板共享。点击下载后自动缓存到本地，也可直接关联系统已安装的程序。
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      size="sm"
                      disabled={Boolean(state?.downloading)}
                      onClick={() => void handleInstallCore(false)}
                    >
                      {state?.downloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {state?.downloading ? '正在安装…' : '一键下载安装'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(state?.downloading)}
                      onClick={() => void handleSelectBinary()}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      手动指定路径
                    </Button>
                  </div>
                  {state?.downloading && (
                    <div className="mt-4 border-t border-line-soft pt-3.5 text-left">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-muted">
                        <span>{state.downloadStage || '正在下载…'}</span>
                        <span className="font-mono tabular-nums">{state.downloadPct}%</span>
                      </div>
                      <Progress value={state.downloadPct} />
                    </div>
                  )}
                </div>
              ) : role === 'server' ? (
                <div className="relative z-10 grid w-full max-w-[680px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[auto_auto_auto] items-center justify-items-center gap-y-1">
                  {/* 上方 */}
                  <div />
                  <div className="flex flex-col items-center">
                    <PeerSlotNode
                      dir="up"
                      peer={peerByDirection.up}
                      connected={isPeerConnected(peerByDirection.up)}
                      isFocused={isPeerFocused(peerByDirection.up)}
                      onClick={() => openSlotDialog('up')}
                    />
                    <EdgeConnector orientation="vertical" status={slotStatusOf(peerByDirection.up)} />
                  </div>
                  <div />

                  {/* 中行：左 + 主机 + 右 */}
                  <div className="flex w-full items-center justify-end">
                    <PeerSlotNode
                      dir="left"
                      peer={peerByDirection.left}
                      connected={isPeerConnected(peerByDirection.left)}
                      isFocused={isPeerFocused(peerByDirection.left)}
                      onClick={() => openSlotDialog('left')}
                    />
                    <EdgeConnector orientation="horizontal" status={slotStatusOf(peerByDirection.left)} />
                  </div>

                  <HostMonitorTile
                    computerName={config?.computerName || '本机'}
                    primaryIp={primaryIp}
                    port={config?.port || 24800}
                    platformName={platformLabel(state?.platform || 'darwin')}
                    running={running}
                    isFocused={hostFocused}
                    connectedCount={connectedCount}
                    onCopyIp={() => void handleCopyPrimaryIp()}
                  />

                  <div className="flex w-full items-center justify-start">
                    <EdgeConnector orientation="horizontal" status={slotStatusOf(peerByDirection.right)} />
                    <PeerSlotNode
                      dir="right"
                      peer={peerByDirection.right}
                      connected={isPeerConnected(peerByDirection.right)}
                      isFocused={isPeerFocused(peerByDirection.right)}
                      onClick={() => openSlotDialog('right')}
                    />
                  </div>

                  {/* 下方 */}
                  <div />
                  <div className="flex flex-col items-center">
                    <EdgeConnector orientation="vertical" status={slotStatusOf(peerByDirection.down)} />
                    <PeerSlotNode
                      dir="down"
                      peer={peerByDirection.down}
                      connected={isPeerConnected(peerByDirection.down)}
                      isFocused={isPeerFocused(peerByDirection.down)}
                      onClick={() => openSlotDialog('down')}
                    />
                  </div>
                  <div />
                </div>
              ) : (
                <div className="relative z-10 flex w-full max-w-[540px] flex-col gap-5">
                  {/* 被控端双机连接桥：与主机模式保持同一套显示器边框材质语言 */}
                  <div className="flex items-center justify-center gap-2 @[560px]:gap-3">
                    <div className="flex flex-col items-center">
                      <div
                        className={`w-[152px] rounded-[15px] border p-[4px] transition-all @[560px]:w-[196px] ${
                          running && connectedCount > 0
                            ? 'border-jade/55 bg-jade-wash/45 shadow-tile'
                            : 'border-line-strong/40 bg-wash/80 shadow-tile'
                        }`}
                      >
                        <div className="flex aspect-[16/10] w-full flex-col justify-between rounded-[11px] border border-line-soft bg-sheet p-2.5">
                          <div className="flex items-center justify-between">
                            <ToolTag tone={running && connectedCount > 0 ? 'emerald' : 'brand'}>主机</ToolTag>
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                running && connectedCount > 0 ? 'bg-jade animate-pulse' : 'bg-line-strong'
                              }`}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-semibold text-ink">
                              {config?.remoteHost.trim() || '未填写主机 IP'}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-ink-muted">
                              端口 {config?.port || 24800}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div aria-hidden="true" className="mt-[2px] h-[3px] w-11 rounded-full bg-line-strong/30" />
                    </div>

                    <div className="flex w-16 flex-col items-center gap-1.5 @[560px]:w-20">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                          running && connectedCount > 0
                            ? 'bg-jade-wash text-jade'
                            : running
                              ? 'bg-cobalt-wash text-cobalt'
                              : 'bg-wash text-ink-muted'
                        }`}
                      >
                        {running ? (connectedCount > 0 ? '已接管' : '连接中') : '待连接'}
                      </span>
                      <div
                        className={`h-[2px] w-full rounded-full ${
                          running && connectedCount > 0
                            ? 'bg-jade/75'
                            : 'border-t border-dashed border-cobalt/50 bg-transparent'
                        }`}
                      />
                    </div>

                    <div className="flex flex-col items-center">
                      <div className="w-[152px] rounded-[15px] border border-cobalt-line bg-cobalt-wash/45 p-[4px] shadow-tile @[560px]:w-[196px]">
                        <div className="flex aspect-[16/10] w-full flex-col justify-between rounded-[11px] border border-line-soft bg-sheet p-2.5">
                          <div className="flex items-center justify-between">
                            <span className="flex h-5 w-5 items-center justify-center rounded-[6px] bg-cobalt-wash text-cobalt">
                              <Laptop className="h-3 w-3" />
                            </span>
                            <ToolTag tone="slate">本机</ToolTag>
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-ink">
                              {config?.computerName || '本机'}
                            </div>
                            <div className="mt-0.5 text-[10px] text-ink-muted">接收共享键鼠</div>
                          </div>
                        </div>
                      </div>
                      <div aria-hidden="true" className="mt-[2px] h-[3px] w-11 rounded-full bg-line-strong/30" />
                    </div>
                  </div>

                  {/* 被控端连接配置卡 */}
                  <div className="rounded-[16px] border border-line bg-sheet/95 p-4 shadow-tile">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11.5px] font-medium text-ink-2">
                          主机 IP 或主机名
                        </label>
                        <Input
                          value={config?.remoteHost || ''}
                          placeholder="例如 192.168.1.100"
                          onChange={(e) => void patchConfig({ remoteHost: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] font-medium text-ink-2">端口</label>
                        <Input
                          type="number"
                          value={config?.port ?? 24800}
                          className="font-mono"
                          onChange={(e) => void patchConfig({ port: Number(e.target.value) || 24800 })}
                        />
                      </div>
                    </div>

                    {Boolean(state?.discoveredPeers.length) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-ink-muted">局域网主机：</span>
                        {state?.discoveredPeers.map((peer) => (
                          <Button
                            key={peer.id}
                            size="xs"
                            variant="outline"
                            onClick={() => void quickAttachDiscoveredPeer(peer)}
                          >
                            {peer.name} ({peer.ip})
                          </Button>
                        ))}
                      </div>
                    )}

                    <div className="mt-3.5 grid grid-cols-1 gap-2.5 border-t border-line-soft pt-3 sm:grid-cols-3">
                      <Switch
                        size="sm"
                        checked={Boolean(config?.invertYScroll)}
                        onChange={(v) => void patchConfig({ invertYScroll: v })}
                        label="反转纵滚轮"
                      />
                      <Switch
                        size="sm"
                        checked={Boolean(config?.invertXScroll)}
                        onChange={(v) => void patchConfig({ invertXScroll: v })}
                        label="反转横滚轮"
                      />
                      <Switch
                        size="sm"
                        checked={config?.languageSync ?? true}
                        onChange={(v) => void patchConfig({ languageSync: v })}
                        label="同步输入法"
                      />
                    </div>
                  </div>

                  {/* 子机系统常驻服务卡片：脱离 devNotes 生命周期，覆盖锁屏/登录界面与更新重启 */}
                  {serviceInfo?.supported && (
                    <div
                      className={`rounded-[16px] border p-3.5 shadow-tile transition-colors ${
                        serviceInstalled
                          ? 'border-jade/45 bg-jade-wash/30'
                          : 'border-cobalt-line bg-sheet/95'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] ${
                              serviceInstalled
                                ? 'bg-jade-wash text-jade'
                                : 'bg-cobalt-wash text-cobalt'
                            }`}
                          >
                            <Server className="h-3.5 w-3.5" />
                          </span>
                          <span className="text-xs font-semibold text-ink">系统常驻服务</span>
                          <ToolTag
                            tone={
                              serviceInstalled
                                ? serviceInfo.running
                                  ? 'emerald'
                                  : 'amber'
                                : 'brand'
                            }
                          >
                            {serviceInstalled
                              ? serviceInfo.running
                                ? '托管运行中'
                                : '已安装 · 已暂停'
                              : '推荐开启'}
                          </ToolTag>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {serviceInstalled ? (
                            <>
                              <Button
                                size="xs"
                                variant={serviceConfigOutOfSync || dirtyWhileRunning ? 'default' : 'outline'}
                                className={
                                  serviceConfigOutOfSync || dirtyWhileRunning ? '' : 'bg-sheet'
                                }
                                disabled={busyService || serviceInfo.busy}
                                onClick={() => void handleInstallOrSyncService()}
                              >
                                {busyService || serviceInfo.busy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCw className="h-3 w-3" />
                                )}
                                {serviceConfigOutOfSync || dirtyWhileRunning
                                  ? '同步配置并重启'
                                  : '重载服务'}
                              </Button>
                              <InlineConfirm
                                size="xs"
                                label="卸载服务"
                                confirmLabel="确认卸载"
                                cancelLabel="取消"
                                confirmedLabel="已卸载"
                                onConfirm={() => void handleUninstallService()}
                              />
                            </>
                          ) : (
                            <Button
                              size="xs"
                              disabled={busyService || serviceInfo.busy || !config?.remoteHost.trim()}
                              onClick={() => void handleInstallOrSyncService()}
                            >
                              {busyService || serviceInfo.busy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Rocket className="h-3 w-3" />
                              )}
                              安装为系统常驻服务
                            </Button>
                          )}
                        </div>
                      </div>

                      <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                        {serviceInstalled ? (
                          <>
                            当前服务目标{' '}
                            <span className="font-mono font-semibold text-ink">
                              {serviceInfo.remoteHost || '未设置'}:{serviceInfo.port}
                            </span>
                            （屏幕名{' '}
                            <span className="font-mono text-ink">
                              {serviceInfo.computerName || config?.computerName}
                            </span>
                            ）。devNotes 更新、重启或关闭时键鼠不会中断，开机锁屏界面可直接控制。
                          </>
                        ) : (
                          <>
                            脱离 devNotes 进程独立常驻：开机/锁屏输入密码界面即可直接控制，且 devNotes 更新或关闭时键鼠不断联。
                          </>
                        )}
                      </p>

                      {serviceConfigOutOfSync && (
                        <div className="mt-2 rounded-[9px] bg-ochre-wash/75 px-2.5 py-1.5 text-[11px] text-ink-2">
                          上方主机地址或屏幕名已修改，尚未写入系统服务，请点击「同步配置并重启」使其生效。
                        </div>
                      )}

                      <div className="mt-2 text-[10.5px] text-faint">
                        {state?.platform === 'darwin'
                          ? 'macOS 首次启用请在系统设置 -> 辅助功能勾选 deskflow-core；若开启 FileVault，冷开机首次磁盘解锁界面除外。'
                          : 'Windows 以 LocalSystem 服务运行，覆盖 Winlogon 登录输密码界面与 UAC 提权弹窗。'}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 底部居中悬浮毛玻璃控制坞：收拢 IP、焦点滚翻、热重载与实体电源开关 */}
            <div className="pointer-events-none absolute inset-x-3 bottom-3.5 z-20 flex justify-center">
              <FloatingDock
                placement="inline"
                ariaLabel="键鼠共享控制坞"
                className="pointer-events-auto max-w-full flex-wrap justify-center gap-2 px-3 py-1.5"
              >
                {primaryIp && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPrimaryIp()}
                    title="点击复制本机 IP"
                    className="inline-flex h-7 items-center gap-1.5 rounded-full bg-wash/80 px-2.5 text-[11.5px] transition-colors hover:bg-cobalt-wash hover:text-cobalt cursor-pointer"
                  >
                    <Wifi className="h-3.5 w-3.5 text-cobalt" />
                    <span className="font-mono font-semibold text-ink">{primaryIp}</span>
                    {ipCopied ? (
                      <Check className="h-3 w-3 text-jade" />
                    ) : (
                      <Copy className="h-3 w-3 text-ink-muted" />
                    )}
                  </button>
                )}

                <span aria-hidden="true" className="hidden h-4 w-px bg-line-strong/60 sm:block" />

                <div className="hidden items-center gap-1.5 text-[11.5px] text-ink-muted sm:flex">
                  {running ? (
                    <>
                      <span className="shrink-0">焦点</span>
                      <span className="inline-grid max-w-[168px] items-center">
                        <span className="invisible col-start-1 row-start-1 truncate font-mono text-[11.5px] font-semibold">
                          {state?.activeScreen || config?.computerName || '本机'}
                        </span>
                        <RollingValue
                          text={state?.activeScreen || config?.computerName || '本机'}
                          align="left"
                          className="col-start-1 row-start-1 !w-full !min-w-0 font-mono text-[11.5px] font-semibold text-ink"
                        />
                      </span>
                    </>
                  ) : (
                    <span className="font-mono text-[11px]">
                      {coreReady ? `:${config?.port || 24800}` : '需先安装核心'}
                    </span>
                  )}
                </div>

                {(dirtyWhileRunning || serviceConfigOutOfSync) && running && (
                  <Button
                    size="xs"
                    onClick={() => void handleRestart()}
                    disabled={busyToggle || busyService}
                    className="rounded-full px-2.5"
                  >
                    <RotateCw className="h-3 w-3" />
                    {managedByService ? '同步服务' : '重载生效'}
                  </Button>
                )}

                <span aria-hidden="true" className="h-4 w-px bg-line-strong/60" />

                <div className="flex items-center gap-2 pl-0.5">
                  <span className="text-[11.5px] font-semibold text-ink whitespace-nowrap">
                    {running ? (managedByService ? '系统服务' : '共享中') : '启动共享'}
                  </span>
                  <TactileSwitch
                    size="sm"
                    checked={running}
                    disabled={busyToggle || busyService || !coreReady || Boolean(state?.downloading)}
                    label={running ? '停止键鼠共享' : '启动键鼠共享'}
                    onChange={(next) => void handleToggleRunning(next)}
                  />
                </div>
              </FloatingDock>
            </div>
          </section>

          {/* 右栏悬浮检验胶囊：液态三页签渐进披露（设备 / 设置 / 日志） */}
          <aside className="flex min-h-[380px] flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/92 shadow-float @[680px]:min-h-0">
            <div className="shrink-0 border-b border-line-soft px-3 pt-3 pb-2.5">
              <SpringSegmented
                size="sm"
                motion="liquid"
                value={inspectorTab}
                onChange={(v) => setInspectorTab(v as InspectorTab)}
                ariaLabel="切换检验面板"
                className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
                options={[
                  { value: 'devices', label: '设备' },
                  { value: 'settings', label: '设置' },
                  {
                    value: 'logs',
                    label: (
                      <span className="inline-flex items-center gap-1">
                        <span>日志</span>
                        {hasLogError && <span className="h-1.5 w-1.5 rounded-full bg-danger" />}
                      </span>
                    ),
                  },
                ]}
              />
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {inspectorTab === 'devices' && (
                <>
                  {/* 1. 本机身份紧凑卡 */}
                  <div className="flex flex-col gap-2.5 rounded-[14px] border border-line-soft bg-wash/55 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-ink-muted">本机身份</span>
                      <span className="rounded-full bg-sheet px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                        {platformLabel(state?.platform || 'darwin')}
                      </span>
                    </div>
                    <div className="grid grid-cols-[minmax(0,1fr)_78px] gap-2">
                      <div>
                        <label className="mb-1 block text-[10.5px] text-ink-muted">屏幕名称</label>
                        <Input
                          inputSize="sm"
                          value={config?.computerName || ''}
                          placeholder="例如 MacBook-Pro"
                          className="bg-sheet"
                          onChange={(e) => void patchConfig({ computerName: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10.5px] text-ink-muted">端口</label>
                        <Input
                          inputSize="sm"
                          type="number"
                          value={config?.port ?? 24800}
                          className="bg-sheet px-2 text-center font-mono"
                          onChange={(e) => void patchConfig({ port: Number(e.target.value) || 24800 })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. 已挂载屏幕（主机模式） */}
                  {role === 'server' && (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between px-0.5">
                        <span className="text-[11px] font-semibold text-ink-muted">已配置屏幕</span>
                        <span className="font-mono text-[10.5px] text-faint">
                          {config?.peers.length || 0} / 4
                        </span>
                      </div>

                      {!config?.peers.length ? (
                        <div className="rounded-[12px] border border-dashed border-line-strong/45 px-3 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                          点击左侧台面四周任意幽灵槽位，或从下方局域网发现中一键加入设备。
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {config.peers.map((peer) => {
                            const conn = isPeerConnected(peer)
                            return (
                              <div
                                key={peer.direction}
                                className="flex items-center justify-between gap-2 rounded-[12px] border border-line-soft bg-wash/50 px-2.5 py-2 transition-colors hover:border-line hover:bg-sheet"
                              >
                                <button
                                  type="button"
                                  onClick={() => openSlotDialog(peer.direction)}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                                >
                                  <span
                                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-[10.5px] font-semibold ${
                                      conn
                                        ? 'bg-jade-wash text-jade'
                                        : 'bg-sheet text-ink-muted border border-line-soft'
                                    }`}
                                  >
                                    {DIRECTION_META[peer.direction].short}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-xs font-semibold text-ink">
                                        {peer.name}
                                      </span>
                                      {conn && (
                                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-jade" />
                                      )}
                                    </div>
                                    <div className="text-[10.5px] text-ink-muted">
                                      {modifierSummary(peer)}
                                    </div>
                                  </div>
                                </button>
                                <InlineConfirm
                                  size="xs"
                                  label="移除"
                                  confirmLabel="确认"
                                  cancelLabel="取消"
                                  confirmedLabel="已移"
                                  icon={<Trash2 className="h-3 w-3" />}
                                  onConfirm={() => void removeSlot(peer.direction)}
                                />
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 3. 局域网发现 */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between px-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-ink-muted">局域网发现</span>
                        <ToolTag tone={state?.discoveredPeers.length ? 'brand' : 'slate'}>
                          {state?.discoveredPeers.length || 0} 台
                        </ToolTag>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void deskflowApi?.scanPeers().then(setState)}
                        title="重新广播扫描"
                      >
                        <RefreshCw className="h-3 w-3" />
                        扫描
                      </Button>
                    </div>

                    {!state?.discoveredPeers.length ? (
                      <div className="flex items-center gap-2 rounded-[12px] bg-wash/60 px-3 py-2.5 text-[11px] text-ink-muted">
                        <Radio className="h-3.5 w-3.5 shrink-0 text-faint" />
                        <span>暂未发现同网段 devNotes 设备</span>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {state.discoveredPeers.map((peer) => (
                          <div
                            key={peer.id}
                            className="flex items-center justify-between gap-2 rounded-[12px] border border-line-soft bg-wash/50 px-2.5 py-2 transition-colors hover:border-cobalt-line hover:bg-sheet"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-ink">
                                  {peer.name}
                                </span>
                                <span className="shrink-0 text-[10px] text-ink-muted">
                                  {platformLabel(peer.platform)}
                                </span>
                              </div>
                              <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">
                                {peer.ip}:{peer.port}
                              </div>
                            </div>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => void quickAttachDiscoveredPeer(peer)}
                            >
                              {role === 'server' ? '加入' : '连接'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4. 子机快速部署入口（锚定底部，带 4 系统缓存进度点） */}
                  {role === 'server' && (
                    <div className="mt-auto flex flex-col gap-2.5 rounded-[14px] border border-cobalt-line bg-cobalt-wash/50 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                          <Rocket className="h-3.5 w-3.5 text-cobalt" />
                          <span>子机局域网部署</span>
                        </div>
                        <ToolTag tone={deployState?.serverRunning ? 'emerald' : 'slate'}>
                          {deployState?.serverRunning ? `:${deployState.port}` : '未开启'}
                        </ToolTag>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                        <span>免外网分发与开机自启</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                          {(deployTargets.length > 0 ? deployTargets : [0, 1, 2, 3]).map((item, idx) => {
                            const cached = typeof item === 'number' ? false : item.cached
                            return (
                              <span
                                key={idx}
                                className={`h-1.5 w-1.5 rounded-full ${
                                  cached ? 'bg-jade' : 'bg-line-strong/55'
                                }`}
                              />
                            )
                          })}
                          <span className="ml-0.5">{cachedDeployCount}/4</span>
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full bg-sheet"
                        onClick={() => void handleOpenDeploy()}
                      >
                        打开部署向导
                      </Button>
                    </div>
                  )}
                </>
              )}

              {inspectorTab === 'settings' && (
                <>
                  {/* 1. 剪贴板与安全 */}
                  <div className="flex flex-col gap-2">
                    <span className="text-[11px] font-semibold text-ink-muted">剪贴板与安全</span>
                    <SettingRow
                      title="跨机剪贴板同步"
                      hint="复制文本与图片后自动同步到对端"
                      checked={config?.enableClipboard ?? true}
                      onChange={(v) => void patchConfig({ enableClipboard: v })}
                    />
                    {/* 零跳动展开：开启剪贴板同步时平滑滑出上限选择 */}
                    <div className="tactile-collapse" data-open={Boolean(config?.enableClipboard)}>
                      <div>
                        <div className="mb-1 flex items-center justify-between gap-3 rounded-[11px] bg-wash/65 px-2.5 py-2">
                          <span className="text-[11.5px] text-ink-muted">单次同步上限</span>
                          <div className="w-32">
                            <Select
                              size="sm"
                              value={String(config?.clipboardSizeKb || 3072)}
                              onChange={(val) =>
                                void patchConfig({ clipboardSizeKb: Number(val) || 3072 })
                              }
                              options={CLIPBOARD_SIZE_OPTIONS}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <SettingRow
                      title="TLS 加密传输"
                      hint="对局域网内的键鼠与剪贴板数据加密"
                      checked={Boolean(config?.tlsEnabled)}
                      onChange={(v) => void patchConfig({ tlsEnabled: v })}
                      icon={<Shield className="h-3 w-3 shrink-0 text-faint" />}
                    />
                    <SettingRow
                      title="共享期间阻止休眠"
                      hint="防止屏幕熄灭导致跨屏链路断开"
                      checked={config?.preventSleep ?? true}
                      onChange={(v) => void patchConfig({ preventSleep: v })}
                    />
                  </div>

                  {/* 2. 边缘切屏与指针（仅主机） */}
                  {role === 'server' && (
                    <div className="flex flex-col gap-2 border-t border-line-soft pt-3.5">
                      <span className="text-[11px] font-semibold text-ink-muted">边缘切屏与指针</span>
                      <SettingRow
                        title="边缘防误触延迟"
                        hint="鼠标停靠屏幕边缘 250ms 后再切换"
                        checked={Boolean(config?.enableSwitchDelay)}
                        onChange={(v) => void patchConfig({ enableSwitchDelay: v })}
                      />
                      <SettingRow
                        title="相对鼠标移动"
                        hint="适配全屏应用或 3D 视角软件的指针捕捉"
                        checked={Boolean(config?.relativeMouseMoves)}
                        onChange={(v) => void patchConfig({ relativeMouseMoves: v })}
                      />
                    </div>
                  )}

                  {/* 3. 启动行为 */}
                  <div className="flex flex-col gap-2 border-t border-line-soft pt-3.5">
                    <span className="text-[11px] font-semibold text-ink-muted">启动行为</span>
                    {role === 'client' && serviceInstalled ? (
                      <div className="rounded-[12px] border border-jade/40 bg-jade-wash/35 px-3 py-2 text-[11px] leading-relaxed text-ink-2">
                        已由本机系统常驻服务接管开机自启（含锁屏界面与更新重启不中断），无需依赖 devNotes 应用自启。
                      </div>
                    ) : (
                      <SettingRow
                        title="开机自动启动共享"
                        hint="登录系统后自动开始共享（联动应用自启）"
                        checked={Boolean(config?.autoStartOnBoot)}
                        onChange={(v) => void patchConfig({ autoStartOnBoot: v })}
                      />
                    )}
                  </div>

                  {/* 4. 内核与配置文件 */}
                  <div className="flex flex-col gap-2 border-t border-line-soft pt-3.5">
                    <span className="text-[11px] font-semibold text-ink-muted">内核与配置文件</span>
                    <div className="rounded-[13px] border border-line-soft bg-wash/55 p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink">
                          deskflow-core v{state?.coreVersion || '1.27.0'}
                        </span>
                        <ToolTag tone={coreReady ? 'emerald' : 'slate'}>
                          {coreSourceLabel(state?.coreSource || 'missing')}
                        </ToolTag>
                      </div>
                      <p
                        className="mt-1.5 truncate rounded-[8px] bg-sheet/80 px-2 py-1 font-mono text-[10.5px] text-ink-muted"
                        title={state?.coreBinaryPath || ''}
                      >
                        {state?.coreBinaryPath || '尚未安装 deskflow-core'}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {role === 'server' && (
                          <Button size="xs" variant="outline" className="bg-sheet" onClick={() => void handleOpenPreview()}>
                            <Code2 className="h-3 w-3" />
                            配置预览
                          </Button>
                        )}
                        <Button size="xs" variant="outline" className="bg-sheet" onClick={() => void handleSelectBinary()}>
                          <FolderOpen className="h-3 w-3" />
                          指定路径
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={Boolean(state?.downloading)}
                          onClick={() => void handleInstallCore(true)}
                        >
                          重装核心
                        </Button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {inspectorTab === 'logs' && (
                <div className="flex min-h-0 flex-1 flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <SpringSegmented
                      size="sm"
                      value={logFilter}
                      onChange={(v) => setLogFilter(v as LogFilter)}
                      ariaLabel="日志过滤"
                      options={[
                        { value: 'all', label: `全部 ${logs.length}` },
                        { value: 'issues', label: '警告/错误' },
                      ]}
                    />
                    <div className="flex items-center gap-1">
                      <CopyButton value={allLogsText} toast="已复制全部日志" />
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          void deskflowApi?.clearLogs()
                          setLogs([])
                        }}
                      >
                        清空
                      </Button>
                    </div>
                  </div>

                  <div className="flex-1 min-h-[260px] overflow-y-auto rounded-[13px] border border-line-soft bg-wash/55 p-2.5 font-mono text-[11px] leading-[1.65]">
                    {filteredLogs.length === 0 ? (
                      <div className="flex h-full items-center justify-center">
                        <BreathingEmptyState
                          icon={Terminal}
                          title={logs.length === 0 ? '暂无运行日志' : '没有匹配的告警日志'}
                          hint={
                            logs.length === 0
                              ? '启动共享服务后，连接与切屏记录会实时显示在这里'
                              : '当前运行状态正常'
                          }
                          className="border-0 bg-transparent shadow-none"
                        />
                      </div>
                    ) : (
                      filteredLogs.map((entry) => (
                        <div
                          key={entry.id}
                          className={`break-all py-0.5 ${
                            entry.level === 'error'
                              ? 'text-danger'
                              : entry.level === 'warn'
                                ? 'text-ochre'
                                : 'text-ink-2'
                          }`}
                        >
                          <span className="mr-1.5 text-faint">{formatTime(entry.ts)}</span>
                          <span>{entry.text}</span>
                        </div>
                      ))
                    )}
                    <div ref={logEndRef} />
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {/* 添加/编辑方向屏幕弹窗 */}
      <Dialog open={slotDialogDir !== null} onOpenChange={(open) => !open && setSlotDialogDir(null)}>
        <DialogContent className="max-h-[88vh] max-w-md overflow-y-auto border-line bg-glass-strong">
          <div className="flex items-center gap-2">
            {slotDialogDir && (
              <span className="flex h-6 w-6 items-center justify-center rounded-[8px] bg-cobalt-wash text-cobalt">
                <DirectionArrow dir={slotDialogDir} className="h-3.5 w-3.5" />
              </span>
            )}
            <DialogTitle>
              {slotDialogDir ? `配置${DIRECTION_META[slotDialogDir].label}屏幕` : '配置屏幕'}
            </DialogTitle>
          </div>

          <div className="mt-3.5 flex flex-col gap-3">
            {Boolean(state?.discoveredPeers.length) && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-[11px] bg-wash/70 px-2.5 py-2">
                <span className="text-[11px] text-ink-muted">快捷填入：</span>
                {state?.discoveredPeers.map((dp) => (
                  <Button
                    key={dp.id}
                    size="xs"
                    variant="outline"
                    className="bg-sheet"
                    onClick={() => {
                      setSlotNameDraft(dp.name)
                      setSlotAliasesDraft(dp.ip)
                      setSlotModifierDraft(
                        state.platform === 'darwin' && dp.platform === 'win32'
                          ? 'mac-to-win'
                          : state.platform === 'win32' && dp.platform === 'darwin'
                            ? 'win-to-mac'
                            : 'default',
                      )
                    }}
                  >
                    {dp.name}
                  </Button>
                ))}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-2">对端屏幕名（必填）</label>
              <Input
                value={slotNameDraft}
                placeholder="例如 DESKTOP-WIN11（需与被控端本机屏幕名一致）"
                onChange={(e) => setSlotNameDraft(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-2">别名（可选，逗号分隔）</label>
              <Input
                value={slotAliasesDraft}
                placeholder="例如 192.168.1.105"
                onChange={(e) => setSlotAliasesDraft(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-2">跨平台修饰键映射</label>
              <Select
                value={slotModifierDraft}
                onChange={(v) => setSlotModifierDraft(v as DeskflowModifierPreset)}
                options={MODIFIER_OPTIONS}
              />
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
                若 Mac 系统设置已互换 Control 与 Command(Win)，选「Cmd 与 Ctrl 互换」即可在 Windows 端还原为原生 Ctrl / Win；若还互换了 Alt 或需要单向映射，请选「自定义修饰键映射」。
              </p>

              <div className="tactile-collapse" data-open={slotModifierDraft === 'custom'}>
                <div>
                  <div className="mt-2.5 flex flex-col gap-2 rounded-[12px] border border-line-soft bg-wash/65 p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10.5px] text-ink-muted">常用方案：</span>
                      <Button
                        size="xs"
                        variant="outline"
                        className="bg-sheet"
                        onClick={() =>
                          setSlotModifierMapDraft({ ctrl: 'super', super: 'ctrl', alt: 'alt' })
                        }
                      >
                        Ctrl 与 Cmd/Win 互换
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        className="bg-sheet"
                        onClick={() =>
                          setSlotModifierMapDraft({ ctrl: 'ctrl', super: 'alt', alt: 'super' })
                        }
                      >
                        Alt 与 Cmd/Win 互换
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        className="bg-sheet"
                        onClick={() =>
                          setSlotModifierMapDraft({ ctrl: 'ctrl', super: 'ctrl', alt: 'alt' })
                        }
                      >
                        Cmd/Win 映射为 Ctrl
                      </Button>
                    </div>

                    <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2">
                      <span className="text-[11.5px] font-medium text-ink-2">本机 Ctrl 发出</span>
                      <Select
                        size="sm"
                        value={slotModifierMapDraft.ctrl || 'ctrl'}
                        onChange={(v) =>
                          setSlotModifierMapDraft((prev) => ({
                            ...prev,
                            ctrl: v as DeskflowModifierTarget,
                          }))
                        }
                        options={MODIFIER_TARGET_OPTIONS}
                      />
                    </div>
                    <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2">
                      <span className="text-[11.5px] font-medium text-ink-2">本机 Cmd/Win 发出</span>
                      <Select
                        size="sm"
                        value={slotModifierMapDraft.super || 'super'}
                        onChange={(v) =>
                          setSlotModifierMapDraft((prev) => ({
                            ...prev,
                            super: v as DeskflowModifierTarget,
                          }))
                        }
                        options={MODIFIER_TARGET_OPTIONS}
                      />
                    </div>
                    <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2">
                      <span className="text-[11.5px] font-medium text-ink-2">本机 Alt/Option 发出</span>
                      <Select
                        size="sm"
                        value={slotModifierMapDraft.alt || 'alt'}
                        onChange={(v) =>
                          setSlotModifierMapDraft((prev) => ({
                            ...prev,
                            alt: v as DeskflowModifierTarget,
                          }))
                        }
                        options={MODIFIER_TARGET_OPTIONS}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2 rounded-[11px] bg-ochre-wash/70 px-3 py-2 text-[11px] leading-relaxed text-ink-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ochre" />
              <span>屏幕名必须与被控端设置里的「本机屏幕名」一致，否则主机将拒绝连接。</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-line-soft pt-3">
              <div>
                {slotDialogDir && peerByDirection[slotDialogDir] && (
                  <InlineConfirm
                    size="sm"
                    label="移除屏幕"
                    confirmLabel="确认移除"
                    cancelLabel="取消"
                    confirmedLabel="已移除"
                    onConfirm={() => void removeSlot(slotDialogDir)}
                  />
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setSlotDialogDir(null)}>
                  取消
                </Button>
                <Button size="sm" onClick={() => void saveSlotDialog()}>
                  保存屏幕
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 生成的 Deskflow 配置预览弹窗 */}
      <Dialog open={confPreviewOpen} onOpenChange={setConfPreviewOpen}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto border-line bg-glass-strong">
          <DialogTitle>生成的 Deskflow 配置</DialogTitle>
          <pre className="mt-3 max-h-80 w-full min-w-0 overflow-auto rounded-[12px] border border-line-soft bg-wash/65 p-3 font-mono text-xs leading-relaxed text-ink">
            {confPreviewText}
          </pre>
          <div className="mt-3 flex justify-end gap-2">
            <CopyButton value={confPreviewText} toast="已复制配置" />
            <Button size="sm" variant="outline" onClick={() => setConfPreviewOpen(false)}>
              关闭
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 子机局域网一键部署弹窗（主机预缓存 + 本地 HTTP 分发 + 开机自启） */}
      <Dialog open={deployOpen} onOpenChange={setDeployOpen}>
        <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto border-line bg-glass-strong">
          <DialogTitle>子机局域网一键部署（含开机自启）</DialogTitle>
          <div className="mt-3.5 flex min-w-0 flex-col gap-3.5">
            {/* 局域网分发服务状态行 */}
            <div className="flex items-center justify-between gap-3 rounded-[12px] border border-line-soft bg-wash/60 px-3.5 py-2.5">
              <div className="min-w-0 text-xs">
                <div className="flex items-center gap-2 font-semibold text-ink">
                  <span>局域网分发服务</span>
                  <ToolTag tone={deployState?.serverRunning ? 'emerald' : 'slate'}>
                    {deployState?.serverRunning ? `运行中 :${deployState.port}` : '已停止'}
                  </ToolTag>
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted">
                  主机先缓存安装包，子机直接从局域网拉取，无需外网和代理。
                </div>
              </div>
              <Switch
                size="sm"
                checked={Boolean(deployState?.serverRunning)}
                onChange={(v) => void handleToggleDeployServer(v)}
                ariaLabel="开关局域网分发服务"
              />
            </div>

            {/* 目标系统网格卡片选择：一眼看清各平台缓存状态 */}
            <div className="min-w-0">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-ink-2">目标子机系统</span>
                <span className="text-[11px] text-ink-muted">已缓存 {cachedDeployCount}/4</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {deployTargets.map((t) => {
                  const selected = deployTarget === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDeployTarget(t.id)}
                      className={`flex items-center justify-between gap-2 rounded-[11px] border px-3 py-2 text-left transition-all duration-150 cursor-pointer ${
                        selected
                          ? 'border-cobalt bg-cobalt-wash/55 shadow-tile'
                          : 'border-line bg-sheet/85 hover:border-line-strong'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-ink">{t.label}</div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-ink-muted">
                          {t.cached ? `${(t.sizeBytes / 1024 / 1024).toFixed(1)} MB` : '未缓存'}
                        </div>
                      </div>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          t.cached ? 'bg-jade' : 'bg-line-strong/60'
                        }`}
                        title={t.cached ? '已缓存' : '未缓存'}
                      />
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-xs font-medium text-ink-2">子机屏幕名（可选）</label>
              <Input
                value={deployClientName}
                placeholder="留空则自动使用子机主机名"
                onChange={(e) => setDeployClientName(e.target.value)}
              />
            </div>

            {/* 步骤 1：主机缓存安装包 */}
            <div className="flex min-w-0 flex-col gap-2 rounded-[12px] border border-line-soft bg-sheet p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cobalt-wash font-mono text-[11px] font-bold text-cobalt">
                    1
                  </span>
                  <span className="font-medium text-ink">主机本地安装包</span>
                  {selectedDeployTargetInfo?.cached ? (
                    <ToolTag tone="emerald">
                      已缓存 {(selectedDeployTargetInfo.sizeBytes / 1024 / 1024).toFixed(1)} MB
                    </ToolTag>
                  ) : (
                    <ToolTag tone="slate">尚未缓存</ToolTag>
                  )}
                </div>
                <Button
                  size="sm"
                  variant={selectedDeployTargetInfo?.cached ? 'outline' : 'default'}
                  disabled={Boolean(deployState?.downloadingTarget)}
                  onClick={() =>
                    void handleCacheDeployPkg(deployTarget, Boolean(selectedDeployTargetInfo?.cached))
                  }
                >
                  {deployState?.downloadingTarget === deployTarget ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  {deployState?.downloadingTarget === deployTarget
                    ? `下载中 ${deployState.downloadPct}%`
                    : selectedDeployTargetInfo?.cached
                      ? '重新缓存'
                      : '预下载安装包'}
                </Button>
              </div>
              {deployState?.downloadingTarget && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-ink-muted">
                    <span>{deployState.downloadStage}</span>
                    <span className="font-mono tabular-nums">{deployState.downloadPct}%</span>
                  </div>
                  <Progress value={deployState.downloadPct} />
                </div>
              )}
              {deployState?.lastError && (
                <div className="text-[11px] text-danger">{deployState.lastError}</div>
              )}
            </div>

            {/* 步骤 2：子机一行部署命令 */}
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-ink-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cobalt-wash font-mono text-[11px] font-bold text-cobalt">
                    2
                  </span>
                  <span className="truncate">
                    {deployTarget.startsWith('win-')
                      ? '在子机「管理员 PowerShell」中粘贴执行'
                      : '在子机「终端」中粘贴执行'}
                  </span>
                </div>
                <CopyButton value={deployOneLiner} toast="已复制子机局域网部署命令" />
              </div>
              <pre className="w-full min-w-0 max-w-full overflow-x-auto rounded-[11px] border border-line-soft bg-wash/70 px-3 py-2.5 font-mono text-xs text-ink">
                <span className="mr-2 select-none text-cobalt">
                  {deployTarget.startsWith('win-') ? 'PS>' : '$'}
                </span>
                {deployOneLiner}
              </pre>
            </div>

            <div className="rounded-[11px] bg-wash/60 px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
              {deployTarget.startsWith('win-') ? (
                <>
                  Windows 脚本会拉取官方 MSI 并纯文件解包（绕开 1603 安装报错），注册 <span className="font-mono text-ink">Deskflow</span> 系统服务（LocalSystem）开机自启，重启后在 Windows 锁屏/输入密码界面及 UAC 提权弹窗均可直接控制。部署完成后记得把子机屏幕名添加到主机拓扑里。
                </>
              ) : (
                <>
                  macOS 脚本会安装到 <span className="font-mono text-ink">/Applications/Deskflow.app</span> 并注册覆盖登录窗口与桌面的 LaunchAgent（首次需在系统设置授予辅助功能权限；若开启了 FileVault 全盘加密，冷开机预启动界面无法联网）。
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3 text-[11px] text-ink-muted">
              <span>需要取消子机开机自启？</span>
              <div className="flex items-center gap-2">
                <CopyButton value={deployUninstallCmd} toast="已复制卸载自启命令" />
                <Button size="sm" variant="outline" onClick={() => setDeployOpen(false)}>
                  关闭
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </ToolShell>
  )
}
