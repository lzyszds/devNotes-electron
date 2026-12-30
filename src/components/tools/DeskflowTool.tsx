/*
 * 局域网键鼠与剪贴板共享工作台（云宫拓扑 · Tiangong Celestial Topology）。
 *
 * 视觉与交互设计（源自 devnotes (7).html，完全接入 devNotes --cf-* 主题与对等协议）：
 * - 舞台左上角圆角 20px（border-top-left-radius: 20px），背景铺设浑天仪旋转双星环与慢漂祥云剪影；
 * - 右上角保持原有悬浮工具胶囊（扫描 / 诊断 / 偏好 / 日志），偏好与日志按需弹窗不占常驻栏位；
 * - 中央为「凌霄主枢」与左右星宿节点（四角金线角饰），以金翠双轨贝塞尔光缆相连，接管/扫描时触发金环脉冲波；
 * - 底部内嵌「云宫迅音 · HID 灵波」双轨（翡翠+鎏金）60fps 示波器与全局切换快捷键，支持一键播放五声电子律动彩蛋。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  Code2,
  Download,
  FolderOpen,
  HelpCircle,
  Keyboard,
  Laptop,
  Loader2,
  Monitor,
  Music2,
  RefreshCw,
  Settings2,
  Shield,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import { getShortcutMap } from '../../utils/shortcutSettings'
import {
  AstrolabeCanvas,
  BreathingEmptyState,
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogTitle,
  ExpandablePanel,
  InlineConfirm,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Progress,
  Select,
  SpringSegmented,
  Switch,
  ToolNotice,
  ToolShell,
  ToolTag,
} from '../ui'
import { useToast } from '../ui/Toast'
import './deskflow-stage.css'

type LogFilter = 'all' | 'issues'

const DIRECTION_OPTIONS: Array<{ value: DeskflowDirection; label: string }> = [
  { value: 'left', label: '在本机左侧' },
  { value: 'right', label: '在本机右侧' },
  { value: 'up', label: '在本机上方' },
  { value: 'down', label: '在本机下方' },
]

const DIRECTION_SHORT: Record<DeskflowDirection, string> = {
  left: '左侧',
  right: '右侧',
  up: '上方',
  down: '下方',
}

const MODIFIER_OPTIONS: Array<{ value: DeskflowModifierPreset; label: string }> = [
  { value: 'default', label: '原生键位（同系统）' },
  { value: 'mac-to-win', label: 'Mac 控制 Win（Cmd/Ctrl 互换）' },
  { value: 'win-to-mac', label: 'Win 控制 Mac（Ctrl/Cmd 互换）' },
  { value: 'custom', label: '自定义修饰键' },
]

const MODIFIER_TARGET_OPTIONS: Array<{ value: DeskflowModifierTarget; label: string }> = [
  { value: 'ctrl', label: 'Ctrl' },
  { value: 'super', label: 'Cmd / Win' },
  { value: 'alt', label: 'Option / Alt' },
  { value: 'shift', label: 'Shift' },
  { value: 'meta', label: 'Meta' },
  { value: 'none', label: '禁用' },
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
  return plat || '未知系统'
}

function platformCode(plat: string): string {
  if (plat === 'darwin') return 'MACOS'
  if (plat === 'win32') return 'WINDOWS'
  if (plat === 'linux') return 'LINUX'
  return 'DEVICE'
}

function coreSourceLabel(source: DeskflowCoreSource): string {
  if (source === 'cached') return '内置缓存'
  if (source === 'system') return '系统已安装'
  if (source === 'custom') return '自定义路径'
  return '未安装'
}

function discoverySourceLabel(source: DeskflowDiscoveredPeer['source']): string {
  if (source === 'both') return 'UDP + mDNS'
  if (source === 'mdns') return 'mDNS'
  return 'UDP'
}

function CornerFiligree() {
  return (
    <>
      <span className="tg-corner tg-corner-tl" aria-hidden="true" />
      <span className="tg-corner tg-corner-tr" aria-hidden="true" />
      <span className="tg-corner tg-corner-bl" aria-hidden="true" />
      <span className="tg-corner tg-corner-br" aria-hidden="true" />
    </>
  )
}

function SettingRow({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-medium text-ink">{title}</div>
        {hint && <div className="mt-0.5 text-[11px] text-ink-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

interface CableSegment {
  id: string
  d: string
  linked: boolean
  active: boolean
}

export default function DeskflowTool({ isActive = true }: { isActive?: boolean }) {
  const { showToast, showErrorToast } = useToast()
  const api = window.electronAPI?.deskflow

  const [config, setConfig] = useState<DeskflowConfig | null>(null)
  const [state, setState] = useState<DeskflowRuntimeState | null>(null)
  const [logs, setLogs] = useState<DeskflowLogEntry[]>([])
  const [logFilter, setLogFilter] = useState<LogFilter>('all')
  const [dismissedError, setDismissedError] = useState('')
  const [nameDraft, setNameDraft] = useState('')
  const [delayDraft, setDelayDraft] = useState('250')
  const [manualIp, setManualIp] = useState('')
  const [manualPairing, setManualPairing] = useState(false)
  const [pairingId, setPairingId] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [fwBusy, setFwBusy] = useState(false)
  const [riffPlaying, setRiffPlaying] = useState(false)
  const [pulses, setPulses] = useState<number[]>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const [confPreview, setConfPreview] = useState<string | null>(null)
  const [shortcutLabel, setShortcutLabel] = useState('Ctrl+Alt+Shift+K')
  const [cables, setCables] = useState<CableSegment[]>([])

  /* 拓扑 SVG 光缆测量引用 */
  const topologyRef = useRef<HTMLDivElement>(null)
  const centerNodeRef = useRef<HTMLDivElement>(null)
  const peerNodeRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  /* 双轨灵波示波器 + Web Audio 五声律动 */
  const waveCanvasRef = useRef<HTMLCanvasElement>(null)
  const hzTextRef = useRef<HTMLDivElement>(null)
  const waveEnergyRef = useRef(0.16)
  const modeRef = useRef<DeskflowSessionMode>('idle')
  const audioCtxRef = useRef<AudioContext | null>(null)
  const riffTimerRef = useRef<number | null>(null)
  const pulseSeqRef = useRef(1)
  const logsBufferRef = useRef<DeskflowLogEntry[]>([])
  const logsOpenRef = useRef(false)
  logsOpenRef.current = logsOpen

  const getAudioCtx = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (AC) audioCtxRef.current = new AC()
      }
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume()
      }
      return audioCtxRef.current
    } catch {
      return null
    }
  }, [])

  const playChime = useCallback(
    (freqs: number[] = [587.33, 783.99, 1174.66], dur = 0.2) => {
      const ctx = getAudioCtx()
      if (!ctx) return
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        const t0 = ctx.currentTime + idx * 0.045
        osc.frequency.setValueAtTime(f, t0)
        gain.gain.setValueAtTime(0.06, t0)
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(t0)
        osc.stop(t0 + dur)
      })
    },
    [getAudioCtx],
  )

  const spawnPulse = useCallback(() => {
    const id = ++pulseSeqRef.current
    setPulses((prev) => [...prev, id])
    window.setTimeout(() => {
      setPulses((prev) => prev.filter((x) => x !== id))
    }, 1150)
  }, [])

  const toggleCelestialRiff = useCallback(() => {
    if (riffTimerRef.current !== null) {
      window.clearInterval(riffTimerRef.current)
      riffTimerRef.current = null
      setRiffPlaying(false)
      return
    }
    const ctx = getAudioCtx()
    if (!ctx) return
    setRiffPlaying(true)
    const notes = [587.33, 659.25, 783.99, 880, 783.99, 659.25, 987.77, 1174.66, 880, 783.99, 659.25, 587.33]
    let step = 0
    const hit = () => {
      const f = notes[step % notes.length]
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = step % 4 === 0 ? 'sawtooth' : 'triangle'
      osc.frequency.setValueAtTime(f, ctx.currentTime)
      gain.gain.setValueAtTime(0.045, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.17)
      waveEnergyRef.current = Math.min(1, waveEnergyRef.current + 0.52)
      step += 1
      if (step >= 24 && riffTimerRef.current !== null) {
        window.clearInterval(riffTimerRef.current)
        riffTimerRef.current = null
        setRiffPlaying(false)
      }
    }
    hit()
    riffTimerRef.current = window.setInterval(hit, 155)
  }, [getAudioCtx])

  useEffect(() => {
    return () => {
      if (riffTimerRef.current !== null) {
        window.clearInterval(riffTimerRef.current)
        riffTimerRef.current = null
      }
    }
  }, [])

  const refreshAll = useCallback(async () => {
    if (!api) return
    const [cfg, st, lg] = await Promise.all([api.getConfig(), api.getState(), api.getLogs()])
    setConfig(cfg)
    setState(st)
    logsBufferRef.current = lg
    setLogs(lg)
    setNameDraft(cfg.computerName)
    setDelayDraft(String(cfg.switchDelayMs || 250))
    const map = getShortcutMap()
    setShortcutLabel(map['deskflow-toggle-host'] || cfg.toggleHostShortcut || 'Ctrl+Alt+Shift+K')
  }, [api])

  useEffect(() => {
    if (!api) return
    void refreshAll()
    let logFlushTimer: number | null = null
    const off = api.onEvent((event) => {
      if (event.type === 'state') {
        setState(event.state)
        if (!event.state.lastError) setDismissedError('')
      } else if (event.type === 'log') {
        const buf = logsBufferRef.current
        buf.push(event.entry)
        if (buf.length > 400) buf.splice(0, buf.length - 400)
        // 日志弹窗没打开时不触发整页 React 重渲染，避免底层高频日志把界面拖卡
        if (logsOpenRef.current && logFlushTimer === null) {
          logFlushTimer = window.setTimeout(() => {
            logFlushTimer = null
            setLogs([...logsBufferRef.current])
          }, 250)
        }
      } else if (event.type === 'notice') {
        void api.getConfig().then((cfg) => setConfig(cfg))
        showToast(
          event.message,
          event.level === 'error' ? 'error' : event.level === 'warn' ? 'warning' : 'info',
        )
      }
    })
    return () => {
      if (logFlushTimer !== null) window.clearTimeout(logFlushTimer)
      off()
    }
  }, [api, refreshAll, showToast])

  useEffect(() => {
    if (!api || !isActive) return
    void api.scanPeers().then((st) => setState(st))
  }, [api, isActive])

  useEffect(() => {
    modeRef.current = state?.mode || 'idle'
  }, [state?.mode])

  const pairedIds = useMemo(
    () => new Set((config?.pairedDevices || []).map((d) => d.id)),
    [config?.pairedDevices],
  )

  const unpairedDiscovered = useMemo(
    () => (state?.discoveredPeers || []).filter((p) => !pairedIds.has(p.id)),
    [state?.discoveredPeers, pairedIds],
  )

  const onlinePairedCount = useMemo(() => {
    if (!config || !state) return 0
    return config.pairedDevices.filter((d) => state.peerStatuses[d.id]?.online).length
  }, [config, state])

  const filteredLogs = useMemo(() => {
    if (logFilter === 'all') return logs
    return logs.filter((item) => item.level === 'warn' || item.level === 'error')
  }, [logs, logFilter])

  /* 左右星宿节点分配（左/上在左列，右/下在右列） */
  const { leftNodes, rightNodes } = useMemo(() => {
    const left: Array<
      | { kind: 'paired'; device: DeskflowPairedDevice }
      | { kind: 'nearby'; peer: DeskflowDiscoveredPeer }
    > = []
    const right: Array<
      | { kind: 'paired'; device: DeskflowPairedDevice }
      | { kind: 'nearby'; peer: DeskflowDiscoveredPeer }
    > = []

    for (const dev of config?.pairedDevices || []) {
      if (dev.direction === 'left' || dev.direction === 'up') {
        left.push({ kind: 'paired', device: dev })
      } else {
        right.push({ kind: 'paired', device: dev })
      }
    }

    for (const peer of unpairedDiscovered) {
      if (left.length <= right.length) {
        left.push({ kind: 'nearby', peer })
      } else {
        right.push({ kind: 'nearby', peer })
      }
    }

    return { leftNodes: left, rightNodes: right }
  }, [config?.pairedDevices, unpairedDiscovered])

  /* 计算中心主枢与各对端节点之间的贝塞尔光缆路径 */
  const recomputeCables = useCallback(() => {
    const container = topologyRef.current
    const center = centerNodeRef.current
    if (!container || !center) {
      setCables([])
      return
    }
    const cRect = container.getBoundingClientRect()
    const centerRect = center.getBoundingClientRect()
    if (cRect.width === 0 || centerRect.width === 0) return

    const cx = centerRect.left + centerRect.width / 2 - cRect.left
    const cy = centerRect.top + centerRect.height / 2 - cRect.top

    const next: CableSegment[] = []
    for (const [id, el] of peerNodeRefs.current.entries()) {
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0) continue
      const px = r.left + r.width / 2 - cRect.left
      const py = r.top + r.height / 2 - cRect.top
      const mx = (px + cx) / 2
      const my = (py + cy) / 2 + 28
      const d = `M ${px.toFixed(1)} ${py.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)}`
      const live = state?.peerStatuses[id]
      next.push({
        id,
        d,
        linked: Boolean(live?.dataConnected),
        active: Boolean(live?.online),
      })
    }
    setCables(next)
  }, [state?.peerStatuses])

  useEffect(() => {
    const raf = requestAnimationFrame(recomputeCables)
    const onResize = () => recomputeCables()
    window.addEventListener('resize', onResize)
    let ro: ResizeObserver | null = null
    if (topologyRef.current && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => recomputeCables())
      ro.observe(topologyRef.current)
    }
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [recomputeCables, leftNodes.length, rightNodes.length, isActive])

  /* 60fps 金翠双轨 HID 灵波示波器 */
  useEffect(() => {
    if (!isActive) return
    let rafId = 0
    let phase = 0

    const draw = () => {
      const canvas = waveCanvasRef.current
      if (canvas) {
        const ctx = canvas.getContext('2d')
        const rect = canvas.getBoundingClientRect()
        const targetW = Math.max(120, Math.floor(rect.width))
        const targetH = Math.max(32, Math.floor(rect.height))
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }
        if (ctx) {
          const w = canvas.width
          const h = canvas.height
          ctx.clearRect(0, 0, w, h)
          const cs = getComputedStyle(document.documentElement)
          const jadeCol = cs.getPropertyValue('--cf-jade').trim() || '#1F7A68'
          const goldCol = cs.getPropertyValue('--cf-ochre').trim() || '#9A6A14'

          // 主轨：翡翠灵波
          ctx.beginPath()
          const amp1 = h * 0.38 * waveEnergyRef.current
          for (let x = 0; x <= w; x += 3) {
            const env = Math.sin((x / w) * Math.PI)
            const y = h / 2 + Math.sin(x * 0.042 + phase) * amp1 * env
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = jadeCol
          ctx.lineWidth = 2
          ctx.lineCap = 'round'
          ctx.stroke()

          // 副轨：鎏金泛音
          ctx.beginPath()
          const amp2 = h * 0.26 * waveEnergyRef.current
          for (let x = 0; x <= w; x += 4) {
            const env = Math.sin((x / w) * Math.PI)
            const y = h / 2 + Math.cos(x * 0.068 - phase * 1.25) * amp2 * env
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = goldCol
          ctx.globalAlpha = 0.7
          ctx.lineWidth = 1.4
          ctx.stroke()
          ctx.globalAlpha = 1
        }
      }
      phase += 0.14
      waveEnergyRef.current = Math.max(0.14, waveEnergyRef.current * 0.94)
      rafId = requestAnimationFrame(draw)
    }

    rafId = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(rafId)
  }, [isActive])

  const handleArenaMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const speed = Math.hypot(e.movementX || 0, e.movementY || 0)
    waveEnergyRef.current = Math.min(1, waveEnergyRef.current + speed * 0.015)
    if (hzTextRef.current) {
      const hz = Math.min(1000, Math.round(125 + speed * 12))
      const tag =
        modeRef.current === 'hosting'
          ? '灵脉同步中'
          : modeRef.current === 'controlled'
            ? '被控响应中'
            : '待命监听'
      hzTextRef.current.textContent = `${hz} Hz · ${tag}`
    }
  }, [])

  const handleToggleUseHere = async () => {
    if (!api) return
    setDismissedError('')
    waveEnergyRef.current = 0.95
    if (state?.mode === 'hosting') {
      playChime([659.25, 440], 0.16)
      await api.releaseHost()
    } else {
      spawnPulse()
      playChime([587.33, 783.99, 1174.66])
      const res = await api.claimHost()
      if (!res.ok) showToast(res.error || '切换使用端失败', 'error')
    }
  }

  const handleScan = async () => {
    if (!api || scanning) return
    setScanning(true)
    spawnPulse()
    waveEnergyRef.current = 0.9
    playChime([659.25, 880], 0.14)
    try {
      const st = await api.scanPeers()
      setState(st)
      showToast('已向局域网物理网卡与 mDNS 发送发现探测', 'info')
    } finally {
      setTimeout(() => setScanning(false), 650)
    }
  }

  const handlePair = async (peer: DeskflowDiscoveredPeer) => {
    if (!api || pairingId) return
    setPairingId(peer.id)
    try {
      const res = await api.pairPeer(peer.id)
      if (!res.ok) showToast(res.error || '配对失败', 'error')
      else {
        spawnPulse()
        playChime([523.25, 659.25, 880])
        showToast(`已引线配对 ${peer.name}`, 'success')
        const cfg = await api.getConfig()
        setConfig(cfg)
      }
    } finally {
      setPairingId(null)
    }
  }

  const handlePairByIp = async () => {
    const ip = manualIp.trim()
    if (!api || !ip || manualPairing) return
    setManualPairing(true)
    try {
      const res = await api.pairByIp(ip)
      if (!res.ok) {
        showToast(res.error || '通过 IP 配对失败', 'error')
      } else {
        spawnPulse()
        playChime([523.25, 659.25, 880])
        showToast(`已与 ${ip} 完成配对`, 'success')
        setManualIp('')
        setDiagOpen(false)
        const cfg = await api.getConfig()
        setConfig(cfg)
      }
    } finally {
      setManualPairing(false)
    }
  }

  const handleRespondPair = async (requestId: string, accept: boolean) => {
    if (!api) return
    const res = await api.respondPair(requestId, accept)
    if (!res.ok) showToast(res.error || '处理配对请求失败', 'error')
    else {
      if (accept) {
        spawnPulse()
        playChime([523.25, 659.25, 880])
      }
      showToast(accept ? '已接受配对' : '已拒绝配对', accept ? 'success' : 'info')
      const cfg = await api.getConfig()
      setConfig(cfg)
    }
  }

  const handleUpdatePaired = async (
    deviceId: string,
    patch: Partial<Pick<DeskflowPairedDevice, 'direction' | 'modifierPreset' | 'modifierMap'>>,
  ) => {
    if (!api) return
    const next = await api.updatePairedDevice(deviceId, patch)
    setConfig(next)
  }

  const handleUnpair = async (deviceId: string, name: string) => {
    if (!api) return
    const next = await api.unpairDevice(deviceId)
    setConfig(next)
    showToast(`已取消与 ${name} 的配对`, 'info')
  }

  const handleSaveConfig = async (patch: Partial<DeskflowConfig>) => {
    if (!api) return
    const next = await api.saveConfig(patch)
    setConfig(next)
  }

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim()
    if (!trimmed) return
    await handleSaveConfig({ computerName: trimmed })
    showToast('已更新本机名称', 'success')
  }

  const handleInstallCore = async (force = false) => {
    if (!api) return
    const res = await api.installCore(force)
    if (res.canceled) return
    if (!res.ok) showToast(res.error || '安装核心失败', 'error')
    else showToast('Deskflow 核心安装完成', 'success')
  }

  const handleManualDownload = async () => {
    const url = state?.coreDownloadUrl
    if (!url) return
    try {
      if (!window.electronAPI?.openExternal) throw new Error('无法打开浏览器')
      await window.electronAPI.openExternal(url)
    } catch {
      showToast('无法打开浏览器，请复制下载链接后手动打开。', 'error')
    }
  }

  const handleSelectBinary = async () => {
    if (!api) return
    try {
      const res = await api.selectCoreBinary()
      if (res.canceled) return
      await refreshAll()
      showToast(state?.coreRunning ? '路径已保存，下次启动键鼠共享时生效' : '已验证并保存 Deskflow 核心路径', 'success')
    } catch (err) {
      showErrorToast(err)
    }
  }

  const handleSetupFirewall = async () => {
    if (!api || fwBusy) return
    setFwBusy(true)
    try {
      const res = await api.setupFirewall()
      if (res.ok) showToast('已添加 Windows 防火墙入站放行规则', 'success')
      else showToast(res.error || '添加防火墙规则失败', 'error')
    } finally {
      setFwBusy(false)
    }
  }

  const handleUninstallLegacyService = async () => {
    if (!api) return
    const res = await api.uninstallLegacyService()
    if (res.ok) showToast('已卸载旧版系统常驻服务', 'success')
    else showToast(res.error || '卸载旧版系统服务失败', 'error')
  }

  const handleOpenPreview = async () => {
    if (!api) return
    const text = await api.previewConf()
    setConfPreview(text)
  }

  const setPeerRef = useCallback((id: string) => {
    return (el: HTMLDivElement | null) => {
      if (el) peerNodeRefs.current.set(id, el)
      else peerNodeRefs.current.delete(id)
    }
  }, [])

  if (!api) {
    return (
      <ToolShell icon={Monitor} title="键鼠共享" showHeader={false}>
        <div className="flex h-full items-center justify-center p-6">
          <BreathingEmptyState
            icon={Monitor}
            title="仅桌面端可用"
            hint="键鼠共享依赖本地 Deskflow 传输核心与局域网发现，请在桌面版 devNotes 中使用。"
          />
        </div>
      </ToolShell>
    )
  }

  const isHosting = state?.mode === 'hosting'
  const isControlled = state?.mode === 'controlled'
  const stageMode = state?.mode || 'idle'
  const primaryIp = state?.diagnostics.localIps[0] || '未获取'
  const showError = Boolean(state?.lastError && state.lastError !== dismissedError)
  const manualHint = state?.platform === 'darwin'
    ? '打开 DMG，将 Deskflow.app 拖到「应用程序」，再点「指定路径」选择该应用。'
    : state?.platform === 'win32'
      ? '完整解压 ZIP，保留同目录的依赖文件，再点「指定路径」选择 deskflow-core.exe。'
      : '请先安装 Deskflow，再点「指定路径」选择 deskflow-core。'
  const manualActions = (
    <>
      {state?.coreDownloadUrl && (
        <>
          <Button size="xs" variant="outline" onClick={() => void handleManualDownload()} aria-label="手动下载 Deskflow 安装包（在浏览器中打开）">
            <Download className="h-3 w-3" />
            手动下载
          </Button>
          <CopyButton value={state.coreDownloadUrl} size={12} label="复制下载链接" toast="已复制 Deskflow 下载链接" />
        </>
      )}
      <Button size="xs" variant="outline" onClick={() => void handleSelectBinary()}>
        <FolderOpen className="h-3 w-3" />
        指定路径
      </Button>
    </>
  )

  const renderNodeCard = (
    item:
      | { kind: 'paired'; device: DeskflowPairedDevice }
      | { kind: 'nearby'; peer: DeskflowDiscoveredPeer },
  ) => {
    if (item.kind === 'nearby') {
      const { peer } = item
      const isBusy = pairingId === peer.id
      return (
        <div
          key={peer.id}
          ref={setPeerRef(peer.id)}
          title={`发现方式：${discoverySourceLabel(peer.source)}`}
          className="df-tiangong-node w-[236px] rounded-[20px] p-5"
          data-nearby="true"
        >
          <CornerFiligree />
          <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
            <span className="font-semibold text-ochre">○ 发现星宿</span>
            <span className="text-ink-muted">{discoverySourceLabel(peer.source)}</span>
          </div>
          <div className="truncate text-[14.5px] font-bold text-ink">{peer.name}</div>
          <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
            {peer.ip} · {platformLabel(peer.platform)}
          </div>
          <div className="mt-3">
            <Button
              size="xs"
              className="w-full"
              disabled={Boolean(pairingId || state?.outgoingPair)}
              onClick={() => void handlePair(peer)}
            >
              {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              {isBusy ? '引线配对中...' : '+ 点击引线通灵'}
            </Button>
          </div>
        </div>
      )
    }

    const { device: dev } = item
    const live = state?.peerStatuses[dev.id]
    const online = Boolean(live?.online)
    const connected = Boolean(live?.dataConnected)
    const isDevHost = live?.mode === 'hosting' || (isControlled && state?.activeHostId === dev.id)

    return (
      <Popover key={dev.id}>
        <PopoverTrigger asChild>
          <div
            ref={setPeerRef(dev.id)}
            role="button"
            tabIndex={0}
            className="df-tiangong-node w-[236px] cursor-pointer rounded-[20px] p-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-cobalt/50"
            data-linked={connected ? 'true' : 'false'}
            data-role={isDevHost ? 'controlled' : undefined}
          >
            <CornerFiligree />
            <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
              <span
                className={
                  connected
                    ? 'font-semibold text-jade'
                    : isDevHost
                      ? 'font-semibold text-cobalt'
                      : online
                        ? 'font-semibold text-ochre'
                        : 'text-ink-muted'
                }
              >
                {connected
                  ? '✦ 灵脉已通'
                  : isDevHost
                    ? '✦ 当前主枢'
                    : online
                      ? '● 星宿在线'
                      : '○ 候命星宿'}
              </span>
              <span className="text-ochre">{DIRECTION_SHORT[dev.direction]}</span>
            </div>
            <div className="truncate text-[14.5px] font-bold text-ink">{dev.name}</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
              {live?.ip || dev.lastIp || '等待发现'} · {platformLabel(dev.platform)}
            </div>
            <div
              className={`mt-3 text-[11.5px] font-medium ${
                connected ? 'text-jade' : 'text-ink-muted'
              }`}
            >
              {connected ? '光缆已通 · 点击调整配置' : '点击调整方位与修饰键'}
            </div>
          </div>
        </PopoverTrigger>
        <PopoverContent className="w-64 space-y-3 p-3.5" align="center">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-ink">{dev.name}</div>
              <div className="font-mono text-[10px] text-ink-muted">指纹 {dev.fingerprint}</div>
            </div>
            <InlineConfirm
              size="xs"
              label="解除"
              confirmLabel="确认"
              onConfirm={() => void handleUnpair(dev.id, dev.name)}
            />
          </div>

          <div className="space-y-2 border-t border-line-soft pt-2.5">
            <div className="space-y-1">
              <div className="text-[11px] text-ink-muted">相对本机位置</div>
              <Select
                size="xs"
                value={dev.direction}
                options={DIRECTION_OPTIONS}
                onChange={(val) =>
                  void handleUpdatePaired(dev.id, { direction: val as DeskflowDirection })
                }
              />
            </div>

            <div className="space-y-1">
              <div className="text-[11px] text-ink-muted">修饰键映射</div>
              <Select
                size="xs"
                value={dev.modifierPreset}
                options={MODIFIER_OPTIONS}
                onChange={(val) =>
                  void handleUpdatePaired(dev.id, {
                    modifierPreset: val as DeskflowModifierPreset,
                  })
                }
              />
            </div>

            {dev.modifierPreset === 'custom' && (
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {(['ctrl', 'super', 'alt'] as const).map((keyName) => (
                  <div key={keyName} className="space-y-1">
                    <div className="text-[10px] uppercase text-ink-muted">{keyName}</div>
                    <Select
                      size="xs"
                      value={dev.modifierMap?.[keyName] || keyName}
                      options={MODIFIER_TARGET_OPTIONS}
                      onChange={(val) =>
                        void handleUpdatePaired(dev.id, {
                          modifierMap: {
                            ...dev.modifierMap,
                            [keyName]: val as DeskflowModifierTarget,
                          },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <ToolShell icon={Monitor} title="键鼠共享" showHeader={false} scroll={false}>
      <div
        className="df-celestial-stage flex min-h-0 flex-1 flex-col justify-between overflow-hidden px-5 pb-4 pt-1.5"
        data-mode={stageMode}
        onMouseMove={handleArenaMouseMove}
      >
        {/* 云宫背景动效层：复用公共 AstrolabeCanvas + 金环脉冲波 */}
        <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
          <AstrolabeCanvas showGrid={false} intensity="ceremonial" />
          {pulses.map((id) => (
            <span key={id} className="df-pulse-ring" />
          ))}
        </div>

        {/* 顶部栏：左侧云宫标牌 + 右上角悬浮工具胶囊（保持不动） */}
        <div className="relative z-20 shrink-0 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-glass-line bg-glass-strong/85 px-3.5 py-1.5 shadow-float backdrop-blur-xl">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  isHosting ? 'bg-jade shadow-[0_0_10px_var(--cf-jade)]' : 'bg-ochre'
                }`}
              />
              <span className="df-celestial-serif text-[14px] font-bold tracking-wider text-ochre">
                云宫拓扑
              </span>
              <span className="hidden font-mono text-[11px] text-ink-muted sm:inline">
                {config && config.pairedDevices.length > 0
                  ? `已配对 ${config.pairedDevices.length} · 在线 ${onlinePairedCount}`
                  : `DESKFLOW v${state?.coreVersion || '1.27.0'}`}
              </span>
              <Button
                size="xs"
                variant="ghost"
                className="text-ochre hover:text-ochre"
                onClick={toggleCelestialRiff}
              >
                <Music2 className="h-3 w-3" />
                {riffPlaying ? '奏乐中' : '云宫律动'}
              </Button>
            </div>

            {/* 右上角悬浮工具胶囊（保持原样） */}
            <div className="inline-flex items-center gap-1 rounded-full border border-glass-line bg-glass-strong/85 p-1 shadow-float backdrop-blur-xl">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => void handleScan()}
                disabled={scanning}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                扫描
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setDiagOpen(true)}>
                <HelpCircle className="h-3.5 w-3.5" />
                诊断
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setSettingsOpen(true)}>
                <Settings2 className="h-3.5 w-3.5" />
                偏好
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setLogs([...logsBufferRef.current])
                  setLogsOpen(true)
                }}
              >
                <Terminal className="h-3.5 w-3.5" />
                日志
              </Button>
            </div>
          </div>

          {/* 条件性提醒浮条 */}
          <div className="mx-auto max-w-2xl space-y-2">
            {state && !state.coreInstalled && (
              <div className="rounded-[14px] border border-glass-line bg-glass-strong/95 p-3 shadow-float backdrop-blur-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px]">
                    <Download className="h-4 w-4 shrink-0 text-cobalt" />
                    <span className="font-semibold text-ink">尚未安装 Deskflow 传输核心</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {state.coreDownloadUrl && (
                      <Button size="xs" onClick={() => void handleInstallCore(false)} disabled={state.downloading}>
                        {state.downloading ? '安装中...' : '一键安装'}
                      </Button>
                    )}
                    {manualActions}
                  </div>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">{manualHint}</p>
                {state.downloading && (
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between text-[11px] text-ink-muted">
                      <span>{state.downloadStage || '正在下载...'}</span>
                      <span className="font-mono">{state.downloadPct}%</span>
                    </div>
                    <Progress value={state.downloadPct} />
                  </div>
                )}
              </div>
            )}

            {state && state.platform === 'darwin' && !state.accessibilityTrusted && (
              <ToolNotice tone="warn">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>macOS 尚未授予「辅助功能」权限，鼠标与键盘无法跨屏接管。</span>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void api.openPermission('accessibility')}
                  >
                    前往系统设置
                  </Button>
                </div>
              </ToolNotice>
            )}

            {state?.legacyService.installed && (
              <ToolNotice tone="warn">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>检测到旧版系统常驻服务仍在系统中，建议卸载以免与新版冲突。</span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={state.legacyService.busy}
                    onClick={() => void handleUninstallLegacyService()}
                  >
                    {state.legacyService.busy ? '卸载中...' : '一键卸载旧服务'}
                  </Button>
                </div>
              </ToolNotice>
            )}

            {showError && state?.lastError && (
              <div className="flex items-center justify-between gap-2 rounded-[12px] border border-danger/30 bg-danger-wash/95 px-3.5 py-2 text-[12px] text-danger shadow-float">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{state.lastError}</span>
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setDismissedError(state.lastError)}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
            )}

            {state && state.incomingPairRequests.length > 0 && (
              <div className="space-y-2">
                {state.incomingPairRequests.map((req) => (
                  <div
                    key={req.requestId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-cobalt/45 bg-glass-strong/96 px-4 py-2.5 shadow-float backdrop-blur-xl"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-cobalt" />
                      <div className="min-w-0 text-[12px]">
                        <span className="font-semibold text-ink">{req.fromName}</span>
                        <span className="text-ink-muted">
                          （{platformLabel(req.platform)} · {req.fromIp}）请求配对，指纹：
                        </span>
                        <span className="ml-1 font-mono font-semibold text-cobalt">
                          {req.fingerprint}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        onClick={() => void handleRespondPair(req.requestId, true)}
                      >
                        <Check className="h-3 w-3" />
                        接受
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void handleRespondPair(req.requestId, false)}
                      >
                        <X className="h-3 w-3" />
                        拒绝
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {state?.outgoingPair && (
              <ToolNotice tone="info">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span>
                    等待 <strong>{state.outgoingPair.targetName}</strong> 确认配对（核对指纹{' '}
                    <span className="font-mono font-semibold">{state.outgoingPair.fingerprint}</span>）
                  </span>
                </div>
              </ToolNotice>
            )}
          </div>
        </div>

        {/* 中央云宫拓扑节点与金翠双光缆 */}
        <div
          ref={topologyRef}
          className="relative z-10 mx-auto flex min-h-0 w-full max-w-[1000px] flex-1 items-center justify-center py-4"
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          >
            {cables.map((c) => (
              <g key={c.id}>
                {c.linked ? (
                  <>
                    <path
                      d={c.d}
                      fill="none"
                      stroke="var(--cf-jade)"
                      strokeOpacity="0.18"
                      strokeWidth="7"
                      strokeLinecap="round"
                    />
                    <path
                      d={c.d}
                      fill="none"
                      stroke="var(--cf-jade)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      className="df-cable-jade"
                    />
                    <path
                      d={c.d}
                      fill="none"
                      stroke="var(--cf-ochre)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      className="df-cable-gold"
                    />
                  </>
                ) : (
                  <path
                    d={c.d}
                    fill="none"
                    stroke={c.active ? 'var(--cf-ochre)' : 'var(--cf-line-strong)'}
                    strokeOpacity={c.active ? 0.55 : 0.7}
                    strokeWidth="1.4"
                    strokeDasharray="4 7"
                  />
                )}
              </g>
            ))}
          </svg>

          <div className="relative z-10 flex w-full flex-col items-center justify-between gap-6 px-2 md:flex-row md:gap-4">
            {/* 左侧星宿槽位 */}
            <div className="flex min-w-[236px] flex-col items-center gap-3">
              {leftNodes.length > 0 ? (
                leftNodes.map((item) => renderNodeCard(item))
              ) : (
                <div className="df-tiangong-node w-[236px] rounded-[20px] p-5 text-left opacity-80">
                  <CornerFiligree />
                  <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
                    <span className="text-ink-muted">○ 候命星宿</span>
                    <span className="text-ochre">左侧</span>
                  </div>
                  <div className="text-[13.5px] font-semibold text-ink-2">等待左侧设备</div>
                  <div className="mt-1 text-[11px] text-ink-muted">
                    另一台电脑打开 devNotes 自动浮现
                  </div>
                </div>
              )}
            </div>

            {/* 中央凌霄主枢 */}
            <div
              ref={centerNodeRef}
              className="df-tiangong-node w-[308px] rounded-[24px] p-6 text-center"
              data-linked={isHosting ? 'true' : 'false'}
              data-role={isControlled ? 'controlled' : undefined}
            >
              <CornerFiligree />

              <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-ochre-wash px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-ochre">
                <span>凌霄主枢 // {platformCode(state?.platform || 'darwin')} LOCAL</span>
              </div>

              <div className="truncate text-[19px] font-bold tracking-tight text-ink">
                {config?.computerName || '...'}
              </div>

              <div className="mt-1 inline-flex items-center justify-center gap-1.5 font-mono text-[12px] text-ink-muted">
                <span>{primaryIp} · UDP 24801</span>
                {primaryIp !== '未获取' && <CopyButton value={primaryIp} size={12} />}
              </div>

              {isControlled && (
                <div className="mt-2 text-[11px] font-medium text-cobalt">
                  当前正由 {state?.activeHostName || '对端'} 控制键鼠
                </div>
              )}

              <div className="mt-4">
                <Button
                  size="lg"
                  variant="ghost"
                  data-state={state?.switching ? 'switching' : isHosting ? 'hosting' : 'idle'}
                  className="df-engage-btn w-full font-bold tracking-wide"
                  disabled={Boolean(!state?.coreInstalled || state?.switching)}
                  onClick={() => void handleToggleUseHere()}
                >
                  {state?.switching ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{isHosting ? '正在切回待命...' : '正在接管键鼠...'}</span>
                    </>
                  ) : isHosting ? (
                    '✦ 凌霄已接管 · 点击待命'
                  ) : (
                    '启动天宫接管'
                  )}
                </Button>
              </div>

              <div className="mt-2.5 text-[11px] text-ink-muted">
                {isHosting
                  ? '已接管本机键鼠 · 滑出边缘即刻穿云跨屏'
                  : '开启后滑出屏幕边缘，键鼠与剪贴板即刻直达'}
              </div>

              {config && config.legacyPendingDevices.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1">
                  {config.legacyPendingDevices.map((item) => (
                    <span
                      key={item.name}
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-wash px-2 py-0.5 text-[10px] text-ink-muted"
                    >
                      待配对：{item.name}
                      <button
                        type="button"
                        className="hover:text-ink"
                        onClick={() => void api.dismissLegacyPending(item.name).then(setConfig)}
                        aria-label={`忽略 ${item.name}`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 右侧星宿槽位 */}
            <div className="flex min-w-[236px] flex-col items-center gap-3">
              {rightNodes.length > 0 ? (
                rightNodes.map((item) => renderNodeCard(item))
              ) : (
                <div className="df-tiangong-node w-[236px] rounded-[20px] p-5 text-left opacity-80">
                  <CornerFiligree />
                  <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
                    <span className="text-ink-muted">○ 候命星宿</span>
                    <span className="text-ochre">右侧</span>
                  </div>
                  <div className="text-[13.5px] font-semibold text-ink-2">等待右侧设备</div>
                  <div className="mt-1 text-[11px] text-ink-muted">
                    UDP 24801 + mDNS + TCP 自动发现
                  </div>
                  <div className="mt-2.5">
                    <Button size="xs" variant="outline" onClick={() => setDiagOpen(true)}>
                      输入 IP 直连配对
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 底部双轨灵波示波器条 */}
        <div className="df-osc-bar relative z-20 mx-auto flex w-full max-w-[1000px] shrink-0 items-center gap-4 rounded-[18px] px-4 py-2.5">
          <div className="shrink-0">
            <div className="font-mono text-[10.5px] uppercase tracking-wider text-ochre">
              云宫迅音 · HID 灵波
            </div>
            <div ref={hzTextRef} className="mt-0.5 font-mono text-[12.5px] font-bold text-jade">
              移动鼠标或点「云宫律动」
            </div>
          </div>

          <div className="relative h-[40px] min-w-0 flex-1">
            <canvas ref={waveCanvasRef} className="block h-full w-full" />
          </div>

          <div className="hidden shrink-0 items-center gap-2 sm:flex">
            <Keyboard className="h-3.5 w-3.5 text-ochre" />
            <kbd className="rounded-[7px] border border-line bg-wash px-2 py-0.5 font-mono text-[11px] text-ink">
              {shortcutLabel}
            </kbd>
          </div>
        </div>
      </div>

      {/* 按需弹窗 1：偏好设置 */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle>键鼠共享偏好设置</DialogTitle>
          {config && (
            <div className="mt-3 max-h-[68vh] space-y-3.5 overflow-y-auto pr-1">
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-ink-muted">本机名称</div>
                <div className="flex items-center gap-2">
                  <Input
                    inputSize="sm"
                    className="flex-1"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveName()
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={nameDraft.trim() === config.computerName || !nameDraft.trim()}
                    onClick={() => void handleSaveName()}
                  >
                    保存
                  </Button>
                </div>
              </div>

              <div className="divide-y divide-line-soft rounded-[12px] border border-line-soft bg-wash/50 px-3 py-1">
                <SettingRow title="跨机剪贴板共享" hint="自动同步文本、截图与文件">
                  <Switch
                    size="sm"
                    checked={config.enableClipboard}
                    onChange={(checked) => void handleSaveConfig({ enableClipboard: checked })}
                  />
                </SettingRow>
                {config.enableClipboard && (
                  <SettingRow title="单次同步上限">
                    <div className="w-28">
                      <Select
                        size="xs"
                        value={String(config.clipboardSizeKb)}
                        options={CLIPBOARD_SIZE_OPTIONS}
                        onChange={(val) => void handleSaveConfig({ clipboardSizeKb: Number(val) })}
                      />
                    </div>
                  </SettingRow>
                )}
                <SettingRow title="边缘切换延迟" hint="防止光标无意碰到边缘切屏">
                  <Switch
                    size="sm"
                    checked={config.enableSwitchDelay}
                    onChange={(checked) => void handleSaveConfig({ enableSwitchDelay: checked })}
                  />
                </SettingRow>
                {config.enableSwitchDelay && (
                  <SettingRow title="延迟毫秒数">
                    <div className="flex items-center gap-1">
                      <Input
                        inputSize="xs"
                        type="number"
                        className="w-16 font-mono"
                        value={delayDraft}
                        onChange={(e) => setDelayDraft(e.target.value)}
                        onBlur={() => {
                          const ms = Math.max(0, Math.min(2000, Number(delayDraft) || 250))
                          setDelayDraft(String(ms))
                          void handleSaveConfig({ switchDelayMs: ms })
                        }}
                      />
                      <span className="text-[11px] text-ink-muted">ms</span>
                    </div>
                  </SettingRow>
                )}
                <SettingRow title="被控时反转纵向滚轮">
                  <Switch
                    size="sm"
                    checked={config.invertYScroll}
                    onChange={(checked) => void handleSaveConfig({ invertYScroll: checked })}
                  />
                </SettingRow>
                <SettingRow title="被控时反转横向滚轮">
                  <Switch
                    size="sm"
                    checked={config.invertXScroll}
                    onChange={(checked) => void handleSaveConfig({ invertXScroll: checked })}
                  />
                </SettingRow>
                <SettingRow title="共享期间防止休眠">
                  <Switch
                    size="sm"
                    checked={config.preventSleep}
                    onChange={(checked) => void handleSaveConfig({ preventSleep: checked })}
                  />
                </SettingRow>
                <SettingRow title="开机自动启动应用" hint="登录后后台自动保持可发现">
                  <Switch
                    size="sm"
                    checked={config.autoStartOnBoot}
                    onChange={(checked) => void handleSaveConfig({ autoStartOnBoot: checked })}
                  />
                </SettingRow>
              </div>

              <ExpandablePanel
                title="高级与传输核心"
                meta={state?.coreVersion ? `v${state.coreVersion}` : '未安装'}
              >
                <div className="space-y-2">
                  <div className="divide-y divide-line-soft">
                    <SettingRow title="相对鼠标移动" hint="全屏 3D 场景防漂移">
                      <Switch
                        size="sm"
                        checked={config.relativeMouseMoves}
                        onChange={(checked) =>
                          void handleSaveConfig({ relativeMouseMoves: checked })
                        }
                      />
                    </SettingRow>
                  </div>
                  <div className="flex items-center justify-between border-t border-line-soft pt-2 text-[11px] text-ink-muted">
                    <span>Deskflow 核心来源</span>
                    <span className="font-mono text-ink">
                      {state?.coreInstalled ? coreSourceLabel(state.coreSource) : '未安装'}
                    </span>
                  </div>
                  {state?.coreBinaryPath && (
                    <code className="block break-all text-[11px] text-ink-muted select-text">{state.coreBinaryPath}</code>
                  )}
                  <p className="text-[11px] leading-relaxed text-ink-muted">{manualHint}</p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {state?.coreDownloadUrl && (
                      <Button size="xs" variant="outline" disabled={state.downloading} onClick={() => void handleInstallCore(true)}>
                        重装核心
                      </Button>
                    )}
                    {manualActions}
                    {config.customBinaryPath && (
                      <Button size="xs" variant="ghost" onClick={() => void handleSaveConfig({ customBinaryPath: '' })}>
                        恢复自动检测
                      </Button>
                    )}
                    <Button size="xs" variant="outline" onClick={() => void handleOpenPreview()}>
                      <Code2 className="h-3 w-3" />
                      预览配置
                    </Button>
                  </div>
                </div>
              </ExpandablePanel>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 按需弹窗 2：运行日志 */}
      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <DialogContent className="max-w-2xl">
          <DialogTitle>运行日志（{logs.length}）</DialogTitle>
          <div className="mt-2 flex items-center justify-between gap-2">
            <SpringSegmented
              size="sm"
              ariaLabel="日志过滤"
              value={logFilter}
              onChange={(v) => setLogFilter(v as LogFilter)}
              options={[
                { value: 'all', label: '全部' },
                { value: 'issues', label: '告警与错误' },
              ]}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void api.clearLogs().then(() => {
                  logsBufferRef.current = []
                  setLogs([])
                })
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空
            </Button>
          </div>
          <div className="mt-2 h-80 overflow-y-auto rounded-[11px] border border-line-soft bg-wash/70 p-3 font-mono text-[11px] leading-relaxed">
            {filteredLogs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 text-ink-muted">
                <Laptop className="h-5 w-5 opacity-50" />
                <span className="font-sans">暂无运行日志</span>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredLogs.map((entry) => (
                  <div key={entry.id} className="break-all">
                    <span className="text-faint">{formatTime(entry.ts)} </span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-danger'
                          : entry.level === 'warn'
                            ? 'text-ochre'
                            : 'text-ink-2'
                      }
                    >
                      {entry.text}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* 按需弹窗 3：局域网发现与防火墙诊断 */}
      <Dialog open={diagOpen} onOpenChange={setDiagOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>局域网发现与连接诊断</DialogTitle>
          {state && (
            <div className="mt-3 space-y-3 text-[12px]">
              {/* 路由器禁广播或跨网段时的手动 IP 直连配对 */}
              <div className="rounded-[10px] border border-cobalt/30 bg-cobalt-wash/45 p-3 space-y-2">
                <div className="text-[12px] font-semibold text-ink">
                  通过 IP 直接配对（办公网禁广播 / 跨网段兜底）
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    inputSize="sm"
                    className="flex-1 font-mono"
                    placeholder="输入对端本机显示的 IP，如 192.168.110.24"
                    value={manualIp}
                    onChange={(e) => setManualIp(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handlePairByIp()
                    }}
                  />
                  <Button
                    size="sm"
                    disabled={!manualIp.trim() || manualPairing}
                    onClick={() => void handlePairByIp()}
                  >
                    {manualPairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {manualPairing ? '连接中...' : '直接配对'}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-[10px] border border-line-soft bg-wash/60 p-2.5">
                  <div className="text-[10px] text-ink-muted">UDP 子网广播</div>
                  <div className="mt-0.5 font-medium text-ink">
                    {state.diagnostics.udpBound ? '已监听 24801' : '未就绪'}
                  </div>
                </div>
                <div className="rounded-[10px] border border-line-soft bg-wash/60 p-2.5">
                  <div className="text-[10px] text-ink-muted">mDNS 组播</div>
                  <div className="mt-0.5 font-medium text-ink">
                    {state.diagnostics.mdnsBound ? '已加入 5353' : '已回退 UDP'}
                  </div>
                </div>
                <div className="rounded-[10px] border border-line-soft bg-wash/60 p-2.5">
                  <div className="text-[10px] text-ink-muted">控制通道 TCP</div>
                  <div className="mt-0.5 font-medium text-ink">
                    {state.diagnostics.ctrlPortListening
                      ? `监听 ${state.diagnostics.ctrlPort}`
                      : '未监听'}
                  </div>
                </div>
                <div className="rounded-[10px] border border-line-soft bg-wash/60 p-2.5">
                  <div className="text-[10px] text-ink-muted">最近收到对端包</div>
                  <div className="mt-0.5 truncate font-medium text-ink">
                    {state.diagnostics.lastPacketReceivedAt
                      ? formatTime(state.diagnostics.lastPacketReceivedAt)
                      : '尚未收到'}
                  </div>
                </div>
              </div>

              {state.diagnostics.lastPacketFrom && (
                <div className="text-[11px] text-ink-muted">
                  最近来源：<span className="font-mono text-ink">{state.diagnostics.lastPacketFrom}</span>
                </div>
              )}

              {state.platform === 'win32' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line-soft bg-wash/60 p-2.5">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 shrink-0 text-cobalt" />
                    <div>
                      <div className="text-[12px] font-medium text-ink">Windows 防火墙规则</div>
                      <div className="text-[11px] text-ink-muted">
                        {state.diagnostics.firewallMessage}
                      </div>
                    </div>
                  </div>
                  {state.diagnostics.firewallStatus !== 'ok' && (
                    <Button
                      size="xs"
                      disabled={fwBusy}
                      onClick={() => void handleSetupFirewall()}
                    >
                      {fwBusy ? '正在放行...' : '一键添加规则'}
                    </Button>
                  )}
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-muted">
                  <span>本机检测到的 IPv4 网卡（自动跳过虚拟 / 代理 TUN 网卡）</span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={scanning}
                    onClick={() => void handleScan()}
                  >
                    <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
                    重新探测
                  </Button>
                </div>
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {state.diagnostics.interfaces.map((iface) => (
                    <div
                      key={`${iface.name}-${iface.address}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-line-soft px-2.5 py-1.5 font-mono text-[11px]"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-sans font-medium text-ink">{iface.name}</span>
                        {iface.isVirtual ? (
                          <ToolTag tone="slate">虚拟网卡（已跳过）</ToolTag>
                        ) : (
                          <ToolTag tone="emerald">广播中</ToolTag>
                        )}
                      </div>
                      <div className="text-ink-muted">
                        IP {iface.address} · 广播 {iface.broadcast}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 底层配置预览弹窗 */}
      <Dialog open={confPreview !== null} onOpenChange={(open) => !open && setConfPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogTitle>当前生成的 Deskflow 底层配置</DialogTitle>
          <pre className="mt-2 max-h-[60vh] overflow-auto rounded-[11px] border border-line-soft bg-wash p-3 font-mono text-[11px] leading-relaxed text-ink">
            {confPreview || ''}
          </pre>
        </DialogContent>
      </Dialog>
    </ToolShell>
  )
}
