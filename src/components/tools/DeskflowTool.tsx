/*
 * 局域网键鼠与剪贴板共享工作台（Deskflow Core Sidecar）。
 *
 * 架构分层：
 * - 主进程（electron/deskflow/）托管 deskflow-core 二进制、生成配置、运行 UDP 局域网发现；
 * - 本组件只做状态展示与拓扑编辑，所有配置改动实时持久化，若服务正在运行则提示或一键重载。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Clipboard,
  Code2,
  Download,
  FolderOpen,
  Laptop,
  Loader2,
  Monitor,
  MousePointerClick,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  RotateCw,
  Shield,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react'
import { platform } from '../../platform'
import {
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  Progress,
  Select,
  SpringSegmented,
  Switch,
  TactileSwitch,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolNotice,
  ToolShell,
  ToolTag,
} from '../ui'
import { useToast } from '../ui/Toast'

const DIRECTION_META: Record<DeskflowDirection, { label: string; hint: string }> = {
  left: { label: '左侧', hint: '鼠标滑向本机左边缘' },
  right: { label: '右侧', hint: '鼠标滑向本机右边缘' },
  up: { label: '上方', hint: '鼠标滑向本机上边缘' },
  down: { label: '下方', hint: '鼠标滑向本机下边缘' },
}

const MODIFIER_OPTIONS: Array<{ value: DeskflowModifierPreset; label: string }> = [
  { value: 'default', label: '保持原生键位（同系统推荐）' },
  { value: 'mac-to-win', label: 'Mac 主机控制 Windows（Cmd 与 Ctrl 互换）' },
  { value: 'win-to-mac', label: 'Win 主机控制 macOS（Ctrl 与 Cmd 互换）' },
]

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

export default function DeskflowTool() {
  const { showToast } = useToast()
  const isElectron = platform.kind === 'electron'

  const [config, setConfig] = useState<DeskflowConfig | null>(null)
  const [state, setState] = useState<DeskflowRuntimeState | null>(null)
  const [logs, setLogs] = useState<DeskflowLogEntry[]>([])
  const [busyToggle, setBusyToggle] = useState(false)
  const [dirtyWhileRunning, setDirtyWhileRunning] = useState(false)

  // 添加/编辑某方向屏幕的弹窗状态
  const [slotDialogDir, setSlotDialogDir] = useState<DeskflowDirection | null>(null)
  const [slotNameDraft, setSlotNameDraft] = useState('')
  const [slotAliasesDraft, setSlotAliasesDraft] = useState('')
  const [slotModifierDraft, setSlotModifierDraft] = useState<DeskflowModifierPreset>('default')

  // 配置预览弹窗
  const [confPreviewOpen, setConfPreviewOpen] = useState(false)
  const [confPreviewText, setConfPreviewText] = useState('')

  // 子机局域网一键部署弹窗
  const [deployOpen, setDeployOpen] = useState(false)
  const [deployState, setDeployState] = useState<DeskflowDeployState | null>(null)
  const [deployTarget, setDeployTarget] = useState<DeskflowDeployTarget>('win-x64')
  const [deployClientName, setDeployClientName] = useState('')

  const logEndRef = useRef<HTMLDivElement | null>(null)

  const deskflowApi = isElectron ? platform.native.deskflow : null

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

  useEffect(() => {
    if (!deskflowApi) return
    void refreshAll()
    void deskflowApi.scanPeers()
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
  }, [deskflowApi, refreshAll])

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
    logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [logs.length])

  const patchConfig = useCallback(
    async (patch: Partial<DeskflowConfig>) => {
      if (!deskflowApi) return
      const next = await deskflowApi.saveConfig(patch)
      setConfig(next)
      if (state?.running) setDirtyWhileRunning(true)
    },
    [deskflowApi, state?.running],
  )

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
        showToast('配置已应用并重启核心', 'success')
      }
    } finally {
      setBusyToggle(false)
    }
  }, [deskflowApi, busyToggle, showToast])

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
      return 'Unregister-ScheduledTask -TaskName "devNotes-Deskflow-Client" -Confirm:$false; Stop-Process -Name "deskflow-core" -Force -ErrorAction SilentlyContinue'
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
      },
    ]
    await patchConfig({ peers: nextPeers })
    setSlotDialogDir(null)
    showToast(`已将 ${trimmed} 放到${DIRECTION_META[slotDialogDir].label}`, 'success')
  }

  const removeSlot = async (dir: DeskflowDirection) => {
    if (!config) return
    await patchConfig({ peers: config.peers.filter((p) => p.direction !== dir) })
  }

  const quickAttachDiscoveredPeer = async (peer: DeskflowDiscoveredPeer) => {
    if (!config) return
    if (config.role === 'client') {
      await patchConfig({ remoteHost: peer.ip, port: peer.port })
      showToast(`已填入主机 ${peer.name}（${peer.ip}）`, 'success')
      return
    }
    // 主机模式：找第一个空方向自动挂上，若全满则打开右侧编辑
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

  if (!isElectron) {
    return (
      <ToolShell icon={MousePointerClick} title="键鼠共享" badge={<ToolBadge tone="amber">仅桌面端</ToolBadge>}>
        <div className="p-6">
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

  const role: DeskflowRole = config?.role || 'server'
  const running = Boolean(state?.running)
  const coreReady = Boolean(state?.coreInstalled)
  const primaryIp = state?.localIps[0] || ''

  const statusBadge = running ? (
    <ToolBadge tone="emerald" pulse>
      {state?.role === 'server'
        ? `主机运行中 · 已连 ${state?.connectedPeers.length || 0} 台`
        : state?.connectedPeers.length
          ? '已连接主机'
          : '等待连接主机'}
    </ToolBadge>
  ) : state?.downloading ? (
    <ToolBadge tone="brand" pulse>
      正在安装核心 {state.downloadPct}%
    </ToolBadge>
  ) : coreReady ? (
    <ToolBadge tone="amber" dot>
      未启动
    </ToolBadge>
  ) : (
    <ToolBadge tone="rose" dot>
      未安装核心
    </ToolBadge>
  )

  const renderSlotCard = (dir: DeskflowDirection) => {
    const peer = peerByDirection[dir]
    const connected = Boolean(peer && state?.connectedPeers.some((n) => n.toLowerCase() === peer.name.toLowerCase()))
    const isFocused = Boolean(peer && state?.activeScreen && state.activeScreen.toLowerCase() === peer.name.toLowerCase())
    const DirIcon = dir === 'left' ? ArrowLeft : dir === 'right' ? ArrowRight : dir === 'up' ? ArrowUp : ArrowDown

    if (!peer) {
      return (
        <button
          type="button"
          onClick={() => openSlotDialog(dir)}
          className="group flex h-24 w-full flex-col items-center justify-center gap-1 rounded-[11px] border border-dashed border-line bg-wash/40 px-3 text-center transition-colors hover:border-cobalt/60 hover:bg-cobalt-wash/40"
        >
          <span className="flex items-center gap-1 text-xs font-medium text-ink-muted group-hover:text-cobalt">
            <Plus className="h-3.5 w-3.5" />
            添加{DIRECTION_META[dir].label}屏幕
          </span>
          <span className="text-[11px] text-faint">{DIRECTION_META[dir].hint}</span>
        </button>
      )
    }

    return (
      <div
        className={`relative flex h-24 w-full flex-col justify-between rounded-[11px] border p-3 transition-colors ${
          isFocused
            ? 'border-cobalt bg-cobalt-wash/60'
            : connected
              ? 'border-jade/50 bg-jade-wash/40'
              : 'border-line bg-sheet'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Laptop className={`h-3.5 w-3.5 shrink-0 ${connected ? 'text-jade' : 'text-ink-muted'}`} />
            <span className="truncate text-xs font-semibold text-ink">{peer.name}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => openSlotDialog(dir)}>
              编辑
            </Button>
            <Button
              size="xs"
              variant="ghost"
              className="text-danger hover:text-danger"
              onClick={() => void removeSlot(dir)}
              aria-label="移除屏幕"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 text-ink-muted">
            <DirIcon className="h-3 w-3" />
            {DIRECTION_META[dir].label}
            {peer.modifierPreset !== 'default' ? ' · Cmd/Ctrl 互换' : ''}
          </span>
          <ToolTag tone={connected ? 'emerald' : 'slate'}>{connected ? '已连' : '待连'}</ToolTag>
        </div>
      </div>
    )
  }

  return (
    <ToolShell
      icon={MousePointerClick}
      title="键鼠共享"
      badge={statusBadge}
      actions={
        <div className="flex items-center gap-1.5">
          {role === 'server' && (
            <>
              <Button size="xs" variant="outline" onClick={() => void handleOpenDeploy()}>
                <Rocket className="h-3.5 w-3.5" />
                子机局域网部署
              </Button>
              <Button size="xs" variant="ghost" onClick={() => void handleOpenPreview()}>
                <Code2 className="h-3.5 w-3.5" />
                配置预览
              </Button>
            </>
          )}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void deskflowApi?.scanPeers().then(setState)}
            title="重新扫描局域网内的 devNotes 设备"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            扫描设备
          </Button>
        </div>
      }
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-5">
        {/* 顶部异常 / 权限 / 未安装核心提示条 */}
        {state && state.platform === 'darwin' && !state.accessibilityTrusted && (
          <ToolNotice tone="warn" icon={AlertTriangle}>
            <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold">需要授予 macOS 辅助功能与输入监控权限</div>
                <div className="mt-0.5">
                  macOS 拦截与注入跨屏键鼠必须开启「辅助功能」和「输入监控」，授权后重新开关一次服务即可生效。
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button size="xs" variant="outline" onClick={() => void deskflowApi?.openPermission('accessibility')}>
                  打开辅助功能
                </Button>
                <Button size="xs" variant="outline" onClick={() => void deskflowApi?.openPermission('input-monitoring')}>
                  打开输入监控
                </Button>
              </div>
            </div>
          </ToolNotice>
        )}

        {state && !coreReady && (
          <ToolCard>
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Download className="h-4 w-4 text-cobalt" />
                  <span>安装 Deskflow 核心（v1.27.0）</span>
                </div>
                <p className="text-xs text-ink-muted">
                  复用开源 Deskflow 内核提供低延迟局域网键鼠穿越与剪贴板同步（支持与原生 Deskflow 客户端互通）。首次使用按需下载一次并常驻本地缓存，也可直接关联电脑上已安装的 Deskflow。
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  disabled={state.downloading}
                  onClick={() => void handleInstallCore(false)}
                >
                  {state.downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  {state.downloading ? '安装中…' : '一键下载安装'}
                </Button>
                <Button size="sm" variant="outline" disabled={state.downloading} onClick={() => void handleSelectBinary()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  手动指定路径
                </Button>
              </div>
            </div>
            {state.downloading && (
              <div className="border-t border-line-soft px-4 py-3">
                <div className="mb-1.5 flex items-center justify-between text-xs text-ink-muted">
                  <span>{state.downloadStage || '正在下载…'}</span>
                  <span className="font-mono">{state.downloadPct}%</span>
                </div>
                <Progress value={state.downloadPct} />
              </div>
            )}
          </ToolCard>
        )}

        {state?.lastError && (
          <ToolNotice tone="error" icon={AlertTriangle}>
            <div>
              <div className="font-semibold">核心运行提示</div>
              <div className="mt-0.5">{state.lastError}</div>
            </div>
          </ToolNotice>
        )}

        {dirtyWhileRunning && running && (
          <ToolNotice tone="info" icon={RotateCw}>
            <div className="flex flex-1 items-center justify-between gap-2">
              <div>
                <div className="font-semibold">配置已修改，尚未应用到运行中的核心</div>
                <div className="mt-0.5">重启 Deskflow 核心以让新的屏幕拓扑或端口设置生效。</div>
              </div>
              <Button size="xs" onClick={() => void handleRestart()} disabled={busyToggle}>
                <RotateCw className="h-3 w-3" />
                立即重载
              </Button>
            </div>
          </ToolNotice>
        )}

        {/* 主控制条：角色切换 + 本机信息 + 实体电源开关 */}
        <ToolCard>
          <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <SpringSegmented
                value={role}
                onChange={(next) => void patchConfig({ role: next as DeskflowRole })}
                options={[
                  { value: 'server', label: '主机（分享本机键鼠）' },
                  { value: 'client', label: '被控端（接收键鼠）' },
                ]}
              />
              {primaryIp && (
                <div className="flex items-center gap-1.5 rounded-[9px] border border-line-soft bg-wash/70 px-2.5 py-1 text-xs">
                  <Wifi className="h-3.5 w-3.5 text-cobalt" />
                  <span className="text-ink-muted">本机 IP</span>
                  <span className="font-mono font-medium text-ink">{primaryIp}</span>
                  <CopyButton value={primaryIp} toast="已复制本机 IP" />
                </div>
              )}
              {coreReady && state && (
                <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <CheckCircle2 className="h-3.5 w-3.5 text-jade" />
                  <span>
                    核心 {state.coreVersion ? `v${state.coreVersion}` : '就绪'}（{coreSourceLabel(state.coreSource)}）
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 self-end lg:self-auto">
              <div className="text-right">
                <div className="text-xs font-medium text-ink">{running ? '共享服务运行中' : '点击开关启动共享'}</div>
                <div className="text-[11px] text-ink-muted">
                  {running ? `端口 ${config?.port || 24800} · PID ${state?.pid ?? '-'}` : '两台设备需在同一局域网'}
                </div>
              </div>
              <TactileSwitch
                checked={running}
                disabled={busyToggle || !coreReady || Boolean(state?.downloading)}
                label={running ? '停止键鼠共享' : '启动键鼠共享'}
                onChange={(next) => void handleToggleRunning(next)}
              />
            </div>
          </div>
        </ToolCard>

        {/* 主体双栏 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* 左栏：拓扑配置（主机）或连接主机（被控端）+ 局域网发现 */}
          <div className="flex flex-col gap-4 lg:col-span-7">
            {role === 'server' ? (
              <ToolCard>
                <ToolCardHeader
                  title="屏幕相对位置（主机居中）"
                  sublabel="鼠标滑出本机边缘时自动穿越到对应方向的电脑"
                />
                <div className="p-4">
                  {/* 3x3 十字拓扑画布 */}
                  <div className="grid grid-cols-3 items-center gap-2.5">
                    <div />
                    <div>{renderSlotCard('up')}</div>
                    <div />

                    <div>{renderSlotCard('left')}</div>
                    <div
                      className={`flex h-24 flex-col justify-between rounded-[11px] border-2 p-3 ${
                        running && state?.activeScreen?.toLowerCase() === (config?.computerName || '').toLowerCase()
                          ? 'border-cobalt bg-cobalt-wash/70'
                          : 'border-cobalt/50 bg-cobalt-wash/35'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Monitor className="h-4 w-4 shrink-0 text-cobalt" />
                        <span className="truncate text-xs font-semibold text-ink">
                          {config?.computerName || '本机'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-cobalt">本机（主机）</span>
                        <span className="font-mono text-ink-muted">:{config?.port || 24800}</span>
                      </div>
                    </div>
                    <div>{renderSlotCard('right')}</div>

                    <div />
                    <div>{renderSlotCard('down')}</div>
                    <div />
                  </div>
                </div>
              </ToolCard>
            ) : (
              <ToolCard>
                <ToolCardHeader
                  title="连接到共享主机"
                  sublabel="填写主机局域网 IP，并确保主机拓扑中已添加本机屏幕名"
                />
                <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-ink-2">主机 IP 或主机名</label>
                    <Input
                      value={config?.remoteHost || ''}
                      placeholder="例如 192.168.1.100"
                      onChange={(e) => void patchConfig({ remoteHost: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink-2">端口</label>
                    <Input
                      type="number"
                      value={config?.port ?? 24800}
                      onChange={(e) => void patchConfig({ port: Number(e.target.value) || 24800 })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 border-t border-line-soft p-4 sm:grid-cols-3">
                  <Switch
                    checked={Boolean(config?.invertYScroll)}
                    onChange={(v) => void patchConfig({ invertYScroll: v })}
                    label="反转纵向滚轮"
                  />
                  <Switch
                    checked={Boolean(config?.invertXScroll)}
                    onChange={(v) => void patchConfig({ invertXScroll: v })}
                    label="反转横向滚轮"
                  />
                  <Switch
                    checked={config?.languageSync ?? true}
                    onChange={(v) => void patchConfig({ languageSync: v })}
                    label="同步键盘布局"
                  />
                </div>
              </ToolCard>
            )}

            {/* 局域网自动发现的 devNotes 设备 */}
            <ToolCard>
              <ToolCardHeader
                title="局域网发现的设备"
                sublabel="同局域网打开 devNotes 键鼠共享页的设备会自动出现"
                actions={
                  <ToolTag tone="brand">{state?.discoveredPeers.length || 0} 台在线</ToolTag>
                }
              />
              <div className="p-4">
                {!state?.discoveredPeers.length ? (
                  <div className="flex items-center gap-2 rounded-[11px] bg-wash/60 px-3.5 py-3 text-xs text-ink-muted">
                    <Radio className="h-4 w-4 shrink-0 text-faint" />
                    <span>
                      暂未发现其他设备。在另一台电脑打开 devNotes 键鼠共享页，或直接手动填写屏幕名与 IP（也支持连原版 Deskflow）。
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {state.discoveredPeers.map((peer) => (
                      <div
                        key={peer.id}
                        className="flex items-center justify-between gap-3 rounded-[11px] border border-line-soft bg-wash/50 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-ink">{peer.name}</span>
                            <ToolTag tone={peer.role === 'server' ? 'brand' : 'slate'}>
                              {peer.role === 'server' ? '主机' : '被控端'}
                            </ToolTag>
                            <span className="text-[11px] text-ink-muted">{platformLabel(peer.platform)}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-ink-muted">
                            {peer.ip}:{peer.port}
                          </div>
                        </div>
                        <Button size="xs" variant="outline" onClick={() => void quickAttachDiscoveredPeer(peer)}>
                          {role === 'server' ? '加入拓扑' : '设为连接主机'}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ToolCard>
          </div>

          {/* 右栏：通用与剪贴板设置 + 实时核心日志 */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            <ToolCard>
              <ToolCardHeader title="本机与共享设置" />
              <div className="flex flex-col gap-3.5 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-ink-2">本机屏幕名</label>
                    <Input
                      value={config?.computerName || ''}
                      placeholder="例如 MacBook-Pro"
                      onChange={(e) => void patchConfig({ computerName: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-ink-2">监听端口</label>
                    <Input
                      type="number"
                      value={config?.port ?? 24800}
                      onChange={(e) => void patchConfig({ port: Number(e.target.value) || 24800 })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 border-t border-line-soft pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <Switch
                      checked={config?.enableClipboard ?? true}
                      onChange={(v) => void patchConfig({ enableClipboard: v })}
                      label="同步跨机剪贴板（文字与图片）"
                    />
                    <Clipboard className="h-3.5 w-3.5 text-ink-muted" />
                  </div>

                  {config?.enableClipboard && (
                    <div className="flex items-center justify-between gap-3 pl-1">
                      <span className="text-xs text-ink-muted">单次剪贴板上限</span>
                      <div className="w-36">
                        <Select
                          value={String(config.clipboardSizeKb || 3072)}
                          onChange={(val) => void patchConfig({ clipboardSizeKb: Number(val) || 3072 })}
                          options={CLIPBOARD_SIZE_OPTIONS}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <Switch
                      checked={Boolean(config?.tlsEnabled)}
                      onChange={(v) => void patchConfig({ tlsEnabled: v })}
                      label="TLS 加密传输（自动生成自签名证书）"
                    />
                    <Shield className="h-3.5 w-3.5 text-ink-muted" />
                  </div>

                  <Switch
                    checked={config?.preventSleep ?? true}
                    onChange={(v) => void patchConfig({ preventSleep: v })}
                    label="共享期间阻止系统休眠"
                  />

                  {role === 'server' && (
                    <>
                      <Switch
                        checked={Boolean(config?.enableSwitchDelay)}
                        onChange={(v) => void patchConfig({ enableSwitchDelay: v })}
                        label="边缘防误触延迟（250ms）"
                      />
                      <Switch
                        checked={Boolean(config?.relativeMouseMoves)}
                        onChange={(v) => void patchConfig({ relativeMouseMoves: v })}
                        label="相对鼠标移动（适配部分全屏/3D 场景）"
                      />
                    </>
                  )}
                </div>

                {/* 核心管理小条 */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3 text-xs">
                  <span className="truncate text-ink-muted" title={state?.coreBinaryPath || ''}>
                    核心路径：{state?.coreBinaryPath ? coreSourceLabel(state.coreSource) : '未安装'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" onClick={() => void handleSelectBinary()}>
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
            </ToolCard>

            {/* 实时核心日志 */}
            <ToolCard className="flex flex-col">
              <ToolCardHeader
                title="核心运行日志"
                actions={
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
                }
              />
              <div className="h-56 overflow-y-auto bg-wash/40 p-3 font-mono text-[11px] leading-relaxed">
                {logs.length === 0 ? (
                  <div className="flex h-full items-center justify-center gap-1.5 text-faint">
                    <Terminal className="h-3.5 w-3.5" />
                    <span>启动核心后，连接状态与切屏日志将实时显示在此</span>
                  </div>
                ) : (
                  logs.map((entry) => (
                    <div
                      key={entry.id}
                      className={`break-all ${
                        entry.level === 'error'
                          ? 'text-danger'
                          : entry.level === 'warn'
                            ? 'text-ochre'
                            : 'text-ink-2'
                      }`}
                    >
                      <span className="mr-2 text-faint">{formatTime(entry.ts)}</span>
                      <span>{entry.text}</span>
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>
            </ToolCard>
          </div>
        </div>
      </div>

      {/* 添加/编辑方向屏幕弹窗 */}
      <Dialog open={slotDialogDir !== null} onOpenChange={(open) => !open && setSlotDialogDir(null)}>
        <DialogContent className="max-w-md">
          <DialogTitle>
            {slotDialogDir ? `配置${DIRECTION_META[slotDialogDir].label}屏幕` : '配置屏幕'}
          </DialogTitle>
          <div className="mt-3 flex flex-col gap-3">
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
            </div>
            <div className="flex items-center gap-1.5 rounded-[9px] bg-wash/70 px-2.5 py-2 text-[11px] text-ink-muted">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-ochre" />
              <span>屏幕名必须与被控端设置里的「本机屏幕名」完全一致，否则主机将拒绝连接。</span>
            </div>
            <div className="mt-1 flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setSlotDialogDir(null)}>
                取消
              </Button>
              <Button size="sm" onClick={() => void saveSlotDialog()}>
                保存屏幕
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 生成的 deskflow-server.conf 预览弹窗 */}
      <Dialog open={confPreviewOpen} onOpenChange={setConfPreviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogTitle>生成的 deskflow-server.conf</DialogTitle>
          <pre className="mt-2 max-h-80 overflow-auto rounded-[11px] border border-line-soft bg-wash/60 p-3 font-mono text-xs text-ink">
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

      {/* 子机局域网一键部署弹窗（主机预缓存 + 本地 HTTP 分发 + 锁屏可用开机自启） */}
      <Dialog open={deployOpen} onOpenChange={setDeployOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>子机局域网一键部署（含开机锁屏自启）</DialogTitle>
          <div className="mt-3 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-3 rounded-[11px] border border-line-soft bg-wash/60 px-3 py-2.5">
              <div className="min-w-0 text-xs">
                <div className="font-medium text-ink">
                  局域网分发服务：{deployState?.serverRunning ? `运行中（:${deployState.port}）` : '已停止'}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted">
                  主机先缓存安装包，子机直接从本机局域网拉取，无需外网和代理。
                </div>
              </div>
              <Switch
                checked={Boolean(deployState?.serverRunning)}
                onChange={(v) => void handleToggleDeployServer(v)}
                label=""
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">目标子机系统</label>
                <Select
                  value={deployTarget}
                  onChange={(v) => setDeployTarget(v as DeskflowDeployTarget)}
                  options={(deployState?.targets || []).map((t) => ({
                    value: t.id,
                    label: `${t.label}${t.cached ? `（已缓存 ${(t.sizeBytes / 1024 / 1024).toFixed(1)} MB）` : ''}`,
                  }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">子机屏幕名（可选）</label>
                <Input
                  value={deployClientName}
                  placeholder="留空则自动使用子机主机名"
                  onChange={(e) => setDeployClientName(e.target.value)}
                />
              </div>
            </div>

            {/* 安装包缓存状态与预下载 */}
            <div className="flex flex-col gap-2 rounded-[11px] border border-line-soft bg-sheet p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="font-medium text-ink">主机本地安装包：</span>
                  {selectedDeployTargetInfo?.cached ? (
                    <span className="text-jade">
                      已缓存（{(selectedDeployTargetInfo.sizeBytes / 1024 / 1024).toFixed(1)} MB）
                    </span>
                  ) : (
                    <span className="text-ochre">尚未缓存（需先下载到本机）</span>
                  )}
                </div>
                <Button
                  size="xs"
                  variant={selectedDeployTargetInfo?.cached ? 'outline' : 'default'}
                  disabled={Boolean(deployState?.downloadingTarget)}
                  onClick={() => void handleCacheDeployPkg(deployTarget, Boolean(selectedDeployTargetInfo?.cached))}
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
                      : '主机预下载安装包'}
                </Button>
              </div>
              {deployState?.downloadingTarget && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-ink-muted">
                    <span>{deployState.downloadStage}</span>
                    <span className="font-mono">{deployState.downloadPct}%</span>
                  </div>
                  <Progress value={deployState.downloadPct} />
                </div>
              )}
              {deployState?.lastError && (
                <div className="text-[11px] text-danger">{deployState.lastError}</div>
              )}
            </div>

            {/* 一行局域网部署命令 */}
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-ink-2">
                  {deployTarget.startsWith('win-')
                    ? '在子机【管理员 PowerShell】中粘贴执行：'
                    : '在子机【终端】中粘贴执行：'}
                </span>
                <CopyButton value={deployOneLiner} toast="已复制子机局域网部署命令" />
              </div>
              <pre className="overflow-x-auto rounded-[11px] border border-line-soft bg-wash/70 p-2.5 font-mono text-xs text-ink">
                {deployOneLiner}
              </pre>
            </div>

            <div className="rounded-[11px] bg-wash/60 px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
              {deployTarget.startsWith('win-') ? (
                <>
                  Windows 脚本会静默安装 Deskflow 并注册 <span className="font-mono text-ink">SYSTEM</span> 级开机启动任务，重启未登录、锁屏界面及 UAC 弹窗均可直接用主机键鼠操作。部署完成后记得把子机屏幕名添加到主机拓扑里。
                </>
              ) : (
                <>
                  macOS 脚本会安装到 <span className="font-mono text-ink">/Applications/Deskflow.app</span> 并注册覆盖登录窗口与桌面的 LaunchAgent（首次需在系统设置授予辅助功能权限；若开启了 FileVault 全盘加密，冷开机预启动界面无法联网）。
                </>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2.5 text-[11px] text-ink-muted">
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
