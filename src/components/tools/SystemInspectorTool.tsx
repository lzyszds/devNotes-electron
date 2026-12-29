import { platform } from '../../platform'
import { useEffect, useState, useMemo, useCallback, useRef, useId } from 'react'
import {
  Cpu,
  Database,
  Flame,
  HardDrive,
  Server,
  Layers,
  Activity,
  Zap,
  Search,
  Plus,
  XCircle,
  X,
  Pause,
  Play,
  Terminal,
  Cog,
  PauseCircle,
  PlayCircle,
  Sparkles,
} from 'lucide-react'
import type {
  SystemHardwareInfo,
  LiveProcess,
  SystemLive,
  DiskVolume,
  StartupItem,
} from '../../types/system'
import {
  Button,
  Input,
  SpringSegmented,
  SplitPane,
  ToolBadge,
  ToolEmpty,
  ToolShell,
  VirtualList,
  confirmAction,
} from '../ui'
import { useToast } from '../ui/Toast'
import { usePageVisible } from '../../hooks/usePageVisible'

/* ==================== 工具函数 ==================== */

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  return `${(bytes / Math.pow(k, i)).toFixed(i >= 3 ? 2 : 1)} ${sizes[i]}`
}

function formatRate(bps: number): string {
  return `${formatBytes(bps)}/s`
}

function formatUptimeClock(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  const hhmmss = [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
  return d > 0 ? `${d}天 ${hhmmss}` : hhmmss
}

const HISTORY_LEN = 36
const POLL_MS = 3000

const CARD = 'us-card us-card-compact rounded-[16px] border border-line bg-sheet/92 shadow-tile'

/** 迷你面积曲线：固定 0-100%，用稳定 useId 避免每次渲染生成新梯度 ID */
function Sparkline({ data, color = 'var(--cf-accent)' }: { data: number[]; color?: string }) {
  const gradId = useId()
  if (data.length < 2) {
    return (
      <div className="flex h-full w-full items-center">
        <div className="h-[1px] w-full bg-line-soft" />
      </div>
    )
  }
  const coords = data.map((v, i) => {
    const x = (i / (data.length - 1)) * 100
    const c = Math.max(2, Math.min(98, v))
    const y = 100 - (c / 100) * 86 - 7
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const line = `M ${coords.join(' L ')}`
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-hidden" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={`${line} L 100,100 L 0,100 Z`} fill={`url(#${gradId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function pushHistory(prev: number[], v: number): number[] {
  const next = [...prev, v]
  return next.length > HISTORY_LEN ? next.slice(-HISTORY_LEN) : next
}

type MainTab = 'processes' | 'performance' | 'storage' | 'startup'
type ProcFilter = 'all' | 'app' | 'background' | 'high'
type SortCol = 'name' | 'cpu' | 'ram' | 'count'

const isHighLoad = (p: LiveProcess) => p.cpu >= 15 || p.rssBytes >= 800 * 1024 ** 2

function pressureMeta(level: number | undefined, fallbackPercent: number): { label: string; tone: 'emerald' | 'amber' | 'rose'; color: string } {
  if (level != null) {
    if (level >= 3) return { label: '压力临界', tone: 'rose', color: 'var(--cf-danger)' }
    if (level === 2) return { label: '压力偏高', tone: 'amber', color: 'var(--cf-ochre)' }
    return { label: '压力正常', tone: 'emerald', color: 'var(--cf-jade)' }
  }
  if (fallbackPercent >= 90) return { label: '偏紧', tone: 'rose', color: 'var(--cf-danger)' }
  if (fallbackPercent >= 78) return { label: '较高', tone: 'amber', color: 'var(--cf-ochre)' }
  return { label: '正常', tone: 'emerald', color: 'var(--cf-jade)' }
}

function AppIcon({ src, name, active, path = '' }: { src?: string | null; name: string; active: boolean; path?: string }) {
  const isBundle = path.endsWith('.app')
  const isSystem = /^\/(System|usr|sbin|bin|Library)\//.test(path)
  const Fallback = isSystem ? Cog : Terminal
  return (
    <div
      className={`flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[8px] transition-colors ${
        src
          ? 'bg-transparent'
          : active
            ? 'bg-cobalt text-sheet'
            : 'border border-line-soft bg-wash text-ink-2'
      }`}
    >
      {src ? (
        <img src={src} alt="" className="h-7 w-7 object-contain" draggable={false} />
      ) : isBundle || !path ? (
        <span className="text-[11px] font-semibold">{name.slice(0, 1).toUpperCase()}</span>
      ) : (
        <Fallback className="h-3.5 w-3.5 text-faint" />
      )}
    </div>
  )
}

export default function SystemInspectorTool({ isActive = true }: { isActive?: boolean }) {
  const { showToast } = useToast()
  const pageVisible = usePageVisible()
  const [hardware, setHardware] = useState<SystemHardwareInfo | null>(null)
  const [live, setLive] = useState<SystemLive | null>(null)
  const [processes, setProcesses] = useState<LiveProcess[]>([])
  const [volumes, setVolumes] = useState<DiskVolume[]>([])
  const [startup, setStartup] = useState<StartupItem[]>([])
  const [icons, setIcons] = useState<Record<string, string | null>>({})
  const requestedIcons = useRef<Set<string>>(new Set())

  const [tab, setTab] = useState<MainTab>('processes')
  const [filter, setFilter] = useState<ProcFilter>('all')
  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState<SortCol>('cpu')
  const [sortDesc, setSortDesc] = useState(true)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [releasing, setReleasing] = useState(false)
  const [spawnOpen, setSpawnOpen] = useState(false)
  const [spawnCmd, setSpawnCmd] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const [cpuHist, setCpuHist] = useState<number[]>([])
  const [ramHist, setRamHist] = useState<number[]>([])
  const [gpuHist, setGpuHist] = useState<number[]>([])

  /* ---------------- 采集（带 in-flight 互斥锁，杜绝请求堆积卡顿） ---------------- */

  const tabRef = useRef<MainTab>('processes')
  const tickRef = useRef(0)
  const inFlightRef = useRef(false)
  useEffect(() => { tabRef.current = tab }, [tab])

  const fetchAll = useCallback(async () => {
    if (inFlightRef.current) return
    const api = platform.native
    if (api?.systemInfo && api?.systemLive && api?.systemLiveProcesses) {
      inFlightRef.current = true
      try {
        const withProcs = tabRef.current === 'processes' || tickRef.current++ % 4 === 0
        const [hw, lv, procs] = await Promise.all([
          api.systemInfo(),
          api.systemLive(),
          withProcs ? api.systemLiveProcesses() : Promise.resolve(null),
        ])
        setHardware(hw)
        setLive(lv)
        if (procs) setProcesses(procs)
        setCpuHist((h) => pushHistory(h, lv.cpu.total))
        setRamHist((h) => pushHistory(h, hw.memUsagePercent))
        if (lv.gpu.utilization != null) setGpuHist((h) => pushHistory(h, lv.gpu.utilization as number))
      } catch (err) {
        console.error('获取系统数据失败:', err)
      } finally {
        inFlightRef.current = false
      }
      return
    }
    // Web 预览环境示意数据
    const nav = window.navigator as Navigator & { deviceMemory?: number }
    const total = (nav.deviceMemory || 8) * 1024 ** 3
    const cores = nav.hardwareConcurrency || 8
    const cpuCores = Array.from({ length: cores }, () => 16 + Math.random() * 14)
    const used = total * 0.56
    setHardware({
      platform: 'web',
      platformName: 'Web 环境',
      arch: 'x64',
      osRelease: nav.userAgent,
      hostname: 'localhost',
      cpuModel: `${cores} 核心逻辑处理器`,
      cpuCores: cores,
      cpuSpeedMhz: 0,
      totalMemBytes: total,
      freeMemBytes: total - used,
      availableMemBytes: total - used,
      usedMemBytes: used,
      memUsagePercent: 56,
      uptimeSeconds: Math.floor(performance.now() / 1000) + 3600 * 5,
      diskTotalBytes: 512 * 1024 ** 3,
      diskUsedBytes: 292 * 1024 ** 3,
      diskFreeBytes: 220 * 1024 ** 3,
    })
    const lv: SystemLive = {
      cpu: { total: cpuCores.reduce((a, b) => a + b, 0) / cores, cores: cpuCores, speedMhz: 0 },
      gpu: { utilization: null, model: null, cores: null, memUsedBytes: null },
      diskIo: null,
    }
    setLive(lv)
    setProcesses([
      { key: 'Chrome', displayName: 'Google Chrome', iconPath: '', category: 'app', pids: [1001], cpu: 14.2, rssBytes: 1.4 * 1024 ** 3, memPercent: 18, suspended: false, isCurrentApp: false },
      { key: 'devNotes', displayName: 'devNotes', iconPath: '', category: 'app', pids: [1002], cpu: 4.1, rssBytes: 420 * 1024 ** 2, memPercent: 5, suspended: false, isCurrentApp: true },
      { key: 'Code', displayName: 'Code', iconPath: '', category: 'app', pids: [1003], cpu: 8.4, rssBytes: 980 * 1024 ** 2, memPercent: 12, suspended: false, isCurrentApp: false },
      { key: 'WindowServer', displayName: 'WindowServer', iconPath: '', category: 'background', pids: [1004], cpu: 6.2, rssBytes: 620 * 1024 ** 2, memPercent: 8, suspended: false, isCurrentApp: false },
    ])
    setCpuHist((h) => pushHistory(h, lv.cpu.total))
    setRamHist((h) => pushHistory(h, 56))
  }, [])

  const fetchVolumes = useCallback(async () => {
    const api = platform.native
    if (!api?.systemVolumes) return
    try {
      setVolumes(await api.systemVolumes())
    } catch {
      /* 忽略卷信息读取失败 */
    }
  }, [])

  const fetchStartup = useCallback(async () => {
    const api = platform.native
    if (!api?.systemStartupList) return
    try {
      setStartup(await api.systemStartupList())
    } catch {
      setStartup([])
    }
  }, [])

  useEffect(() => {
    void fetchAll()
    void fetchVolumes()
    void fetchStartup()
  }, [fetchAll, fetchVolumes, fetchStartup])

  useEffect(() => {
    if (!isActive || paused || !pageVisible) return
    const timer = setInterval(() => void fetchAll(), POLL_MS)
    return () => clearInterval(timer)
  }, [isActive, paused, pageVisible, fetchAll])

  useEffect(() => {
    if (!isActive || !pageVisible) return
    const timer = setInterval(() => void fetchVolumes(), 20000)
    return () => clearInterval(timer)
  }, [isActive, pageVisible, fetchVolumes])

  useEffect(() => {
    if (tab === 'storage') void fetchVolumes()
    if (tab === 'startup') void fetchStartup()
  }, [tab, fetchVolumes, fetchStartup])

  // 仅对 .app 包批量拉取图标（裸二进制没有图标，跳过可减少大量无效子进程）
  useEffect(() => {
    const api = platform.native
    if (!api?.systemProcessIcons) return
    const candidates = [
      ...processes.filter((p) => p.iconPath.endsWith('.app')).map((p) => p.iconPath),
      ...startup.filter((i) => i.iconPath.endsWith('.app')).map((i) => i.iconPath),
    ]
    const missing = [...new Set(candidates)].filter((p) => !requestedIcons.current.has(p)).slice(0, 40)
    if (missing.length === 0) return
    missing.forEach((p) => requestedIcons.current.add(p))
    api
      .systemProcessIcons(missing)
      .then((got) => setIcons((prev) => ({ ...prev, ...got })))
      .catch(() => missing.forEach((p) => requestedIcons.current.delete(p)))
  }, [processes, startup])

  useEffect(() => {
    if (!isActive) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setTab('processes')
        setTimeout(() => searchRef.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isActive])

  /* ---------------- 动作 ---------------- */

  const handleReleaseMemory = useCallback(async () => {
    if (releasing) return
    if (!hardware?.memoryReleaseSupported) {
      showToast('释放内存目前仅支持 macOS', 'default')
      return
    }
    const ok = await confirmAction({
      title: '执行系统级内存清理（purge）？',
      description: '仅回收可释放的文件缓存，不会结束任何应用；系统随后会按使用情况重新填充缓存。需要输入管理员密码。',
      confirmLabel: '继续清理',
    })
    if (!ok) return
    setReleasing(true)
    try {
      const result = await platform.native.memoryRelease()
      if (result) showToast(result.message, result.ok || result.cancelled ? 'default' : 'error')
      await fetchAll()
    } finally {
      setReleasing(false)
    }
  }, [releasing, hardware?.memoryReleaseSupported, fetchAll, showToast])

  const killGroup = useCallback(
    async (proc: LiveProcess) => {
      if (proc.isCurrentApp) return
      const ok = await confirmAction({
        title: `确定结束「${proc.displayName}」？`,
        description: `将终止 ${proc.pids.length} 个进程（PID: ${proc.pids.slice(0, 5).join(', ')}${proc.pids.length > 5 ? ' 等' : ''}）。`,
        confirmLabel: '结束进程',
        danger: true,
      })
      if (!ok) return
      let failed = 0
      let lastErr = ''
      for (const pid of proc.pids) {
        const res = await platform.native.systemKillProcess(pid)
        if (!res?.ok) {
          failed += 1
          lastErr = res?.error ?? '权限不足'
        }
      }
      if (failed === 0) showToast(`已终止「${proc.displayName}」，释放 ${formatBytes(proc.rssBytes)} 内存`, 'default')
      else showToast(`${failed} 个进程终止失败：${lastErr}`, 'error')
      if (selectedKey === proc.key) setSelectedKey(null)
      await fetchAll()
    },
    [fetchAll, selectedKey, showToast],
  )

  const toggleSuspend = useCallback(
    async (proc: LiveProcess) => {
      if (proc.isCurrentApp) return
      const action = proc.suspended ? 'resume' : 'suspend'
      const res = await platform.native.systemProcessSignal(proc.pids, action)
      if (res?.ok) showToast(`已${action === 'suspend' ? '挂起' : '恢复'}「${proc.displayName}」`, 'default')
      else showToast('操作失败：权限不足或进程已退出', 'error')
      await fetchAll()
    },
    [fetchAll, showToast],
  )

  const confirmSpawn = useCallback(async () => {
    const cmd = spawnCmd.trim()
    if (!cmd) return
    const res = await platform.native.systemSpawn(cmd)
    if (res?.ok) {
      showToast(res.pid ? `已启动「${cmd}」(PID: ${res.pid})` : `已启动「${cmd}」`, 'default')
      setSpawnOpen(false)
      setSpawnCmd('')
      setTimeout(() => void fetchAll(), 600)
    } else {
      showToast(`启动失败：${res?.error ?? '当前环境不支持'}`, 'error')
    }
  }, [spawnCmd, fetchAll, showToast])

  const toggleStartup = useCallback(
    async (item: StartupItem) => {
      const res = await platform.native.systemStartupToggle(item.id, !item.enabled)
      if (res?.ok) showToast(`已${item.enabled ? '禁用' : '启用'}启动项「${item.name}」`, 'default')
      else showToast(res?.error ?? '操作失败', 'error')
      await fetchStartup()
    },
    [fetchStartup, showToast],
  )

  /* ---------------- 派生数据 ---------------- */

  const counts = useMemo(
    () => ({
      all: processes.length,
      app: processes.filter((p) => p.category === 'app').length,
      bg: processes.filter((p) => p.category === 'background').length,
      high: processes.filter(isHighLoad).length,
    }),
    [processes],
  )

  const totalPidCount = useMemo(
    () => processes.reduce((s, p) => s + p.pids.length, 0),
    [processes],
  )

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = processes.filter((p) => {
      if (filter === 'app' && p.category !== 'app') return false
      if (filter === 'background' && p.category !== 'background') return false
      if (filter === 'high' && !isHighLoad(p)) return false
      if (!q) return true
      return p.displayName.toLowerCase().includes(q) || p.pids.some((pid) => String(pid).includes(q))
    })
    const dir = sortDesc ? -1 : 1
    return [...list].sort((a, b) => {
      switch (sortCol) {
        case 'name':
          return dir * a.displayName.localeCompare(b.displayName)
        case 'ram':
          return dir * (a.rssBytes - b.rssBytes)
        case 'count':
          return dir * (a.pids.length - b.pids.length)
        default:
          return dir * (a.cpu - b.cpu)
      }
    })
  }, [processes, filter, search, sortCol, sortDesc])

  const selected = processes.find((p) => p.key === selectedKey) ?? null
  const maxRss = useMemo(() => processes.reduce((m, p) => Math.max(m, p.rssBytes), 1), [processes])

  const totalBytes = hardware?.totalMemBytes ?? 0
  const usedBytes = hardware?.usedMemBytes ?? 0
  const ramPercent = hardware?.memUsagePercent ?? 0
  const cachedBytes = hardware?.cachedFilesBytes ?? 0
  const wiredBytes = hardware?.wiredBytes ?? 0
  const activeBytes = hardware?.appActiveBytes ?? 0
  const compressedBytes = hardware?.compressedBytes ?? 0
  const freeBytes = Math.max(0, totalBytes - wiredBytes - activeBytes - compressedBytes - cachedBytes)
  const hasBuckets = hardware?.wiredBytes != null
  const cpuTotal = live?.cpu.total ?? 0
  const cpuCoreCount = Math.max(1, live?.cpu.cores.length ?? hardware?.cpuCores ?? 1)
  const gpuUtil = live?.gpu.utilization
  const cpuLabel = hardware?.cpuModel ?? '检测中'

  const pressure = pressureMeta(hardware?.memoryPressureLevel, ramPercent)

  const disks: DiskVolume[] = useMemo(() => {
    if (volumes.length > 0) return volumes
    if (hardware?.diskTotalBytes != null) {
      return [
        {
          mount: '/',
          name: '系统磁盘',
          device: '',
          totalBytes: hardware.diskTotalBytes,
          usedBytes: hardware.diskUsedBytes ?? 0,
          freeBytes: hardware.diskFreeBytes ?? 0,
        },
      ]
    }
    return []
  }, [volumes, hardware])

  // 主卡片只显示主系统盘，避免把外接盘或虚拟盘容量错误相加
  const primaryDisk = disks.find((d) => d.mount === '/System/Volumes/Data' || d.mount === '/') ?? disks[0] ?? null
  const primaryDiskPct = primaryDisk && primaryDisk.totalBytes > 0 ? (primaryDisk.usedBytes / primaryDisk.totalBytes) * 100 : 0

  const setSort = (col: SortCol) => {
    if (sortCol === col) setSortDesc((d) => !d)
    else {
      setSortCol(col)
      setSortDesc(true)
    }
  }
  const sortMark = (col: SortCol) => (sortCol === col ? (sortDesc ? '▼' : '▲') : '')

  const tabOptions = [
    { value: 'processes' as const, label: `进程 ${counts.all}`, icon: Layers },
    { value: 'performance' as const, label: `硬件曲线`, icon: Activity },
    { value: 'storage' as const, label: `磁盘 ${disks.length}`, icon: HardDrive },
    { value: 'startup' as const, label: `启动项 ${startup.length}`, icon: Zap },
  ]

  const filterOptions = [
    { value: 'all' as const, label: `全部 ${counts.all}` },
    { value: 'app' as const, label: `应用 ${counts.app}` },
    { value: 'background' as const, label: `后台 ${counts.bg}` },
    { value: 'high' as const, label: `高占用 ${counts.high}` },
  ]

  return (
    <ToolShell
      icon={Activity}
      title="电脑监控"
      badge={
        <ToolBadge tone="brand">
          {hardware ? `${hardware.platformName} · ${hardware.arch.toUpperCase()}` : '检测中'}
        </ToolBadge>
      }
      actions={
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? '继续' : '暂停'}
          </Button>
          {hardware?.memoryReleaseSupported && (
            <Button
              size="sm"
              disabled={releasing}
              onClick={() => void handleReleaseMemory()}
            >
              <Sparkles size={13} />
              {releasing ? '清理中…' : '释放缓存'}
            </Button>
          )}
        </div>
      }
      scroll={false}
      contentClassName="p-0"
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-transparent">
        {/* 视图切换 + 简洁状态栏（透明底透出外层统一舞台，消除与顶部胶囊栏的上下色差） */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line-soft/70 bg-transparent px-4 py-2">
          <SpringSegmented
            value={tab}
            options={tabOptions}
            onChange={setTab}
            size="sm"
            motion="spring"
            ariaLabel="电脑监控视图切换"
          />
          <div className="hidden items-center gap-3.5 text-[11px] text-ink-muted md:flex">
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${paused ? 'bg-ochre' : 'bg-jade'}`} />
              <span>采样</span>
              <strong className="font-mono font-semibold text-ink tabular-nums">{(POLL_MS / 1000).toFixed(1)}s</strong>
            </span>
            <span>
              运行 <strong className="font-mono font-semibold text-ink tabular-nums">{hardware ? formatUptimeClock(hardware.uptimeSeconds) : '--'}</strong>
            </span>
            <span>
              进程 <strong className="font-mono font-semibold text-ink tabular-nums">{totalPidCount}</strong>
            </span>
          </div>
        </div>

        {/* 紧凑四卡遥测概览 */}
        <section className="shrink-0 px-4 pb-2.5 pt-3">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {/* CPU */}
            <button
              type="button"
              data-no-ripple
              onClick={() => setTab('performance')}
              className={`${CARD} flex flex-col p-3.5 text-left transition-colors hover:border-cobalt-line`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-2">
                  <Cpu size={13} className="text-cobalt" />CPU
                </span>
                <ToolBadge tone={cpuTotal >= 80 ? 'rose' : cpuTotal >= 55 ? 'amber' : 'emerald'}>
                  {cpuTotal >= 80 ? '高负载' : cpuTotal >= 55 ? '偏高' : '正常'}
                </ToolBadge>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-[24px] font-bold leading-none tracking-tight text-ink tabular-nums">
                  {cpuTotal.toFixed(1)}%
                </span>
                <span className="truncate font-mono text-[10.5px] text-faint">
                  {hardware?.cpuCores ?? '-'} 逻辑核
                </span>
              </div>
              <div className="mt-2.5 h-9 shrink-0">
                <Sparkline data={cpuHist} color={cpuTotal >= 80 ? 'var(--cf-danger)' : 'var(--cf-accent)'} />
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-line-soft pt-1.5 font-mono text-[10.5px] text-faint">
                <span className="truncate">{live && live.cpu.speedMhz > 0 ? `${(live.cpu.speedMhz / 1000).toFixed(2)} GHz` : '实时核心负载'}</span>
                <span className="shrink-0 tabular-nums text-ink-muted">{totalPidCount} 进程</span>
              </div>
            </button>

            {/* 内存 */}
            <button
              type="button"
              data-no-ripple
              onClick={() => setTab('performance')}
              className={`${CARD} flex flex-col p-3.5 text-left transition-colors hover:border-cobalt-line`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-2">
                  <Database size={13} className="text-jade" />内存
                </span>
                <ToolBadge tone={pressure.tone}>{pressure.label}</ToolBadge>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-[24px] font-bold leading-none tracking-tight text-ink tabular-nums">
                  {ramPercent.toFixed(1)}%
                </span>
                <span className="truncate font-mono text-[10.5px] text-faint tabular-nums">
                  {formatBytes(usedBytes)} / {formatBytes(totalBytes)}
                </span>
              </div>
              <div className="mt-2.5 h-9 shrink-0">
                <Sparkline data={ramHist} color={pressure.color} />
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-line-soft pt-1.5 font-mono text-[10.5px] text-faint tabular-nums">
                <span>Swap <strong className="text-ink-2">{formatBytes(hardware?.swapUsedBytes ?? 0)}</strong></span>
                <span>缓存 <strong className="text-ink-2">{formatBytes(cachedBytes)}</strong></span>
              </div>
            </button>

            {/* GPU */}
            <button
              type="button"
              data-no-ripple
              onClick={() => setTab('performance')}
              className={`${CARD} flex flex-col p-3.5 text-left transition-colors hover:border-cobalt-line`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-2">
                  <Flame size={13} className="text-plum" />GPU
                </span>
                <ToolBadge tone={gpuUtil != null ? 'brand' : 'amber'}>
                  {gpuUtil != null ? '运行中' : '不可用'}
                </ToolBadge>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-[24px] font-bold leading-none tracking-tight text-ink tabular-nums">
                  {gpuUtil != null ? `${gpuUtil.toFixed(1)}%` : '—'}
                </span>
                <span className="truncate font-mono text-[10.5px] text-faint tabular-nums">
                  {live?.gpu.memUsedBytes != null ? `共享 ${formatBytes(live.gpu.memUsedBytes)}` : '统一内存'}
                </span>
              </div>
              <div className="mt-2.5 h-9 shrink-0">
                <Sparkline data={gpuHist} color="var(--cf-plum)" />
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-line-soft pt-1.5 font-mono text-[10.5px] text-faint">
                <span className="truncate">{live?.gpu.model ?? '—'}</span>
                <span className="shrink-0">{live?.gpu.cores ? `${live.gpu.cores} 核` : ''}</span>
              </div>
            </button>

            {/* 主磁盘 */}
            <button
              type="button"
              data-no-ripple
              onClick={() => setTab('storage')}
              className={`${CARD} flex flex-col p-3.5 text-left transition-colors hover:border-cobalt-line`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink-2">
                  <HardDrive size={13} className="text-ochre" />磁盘
                </span>
                {primaryDisk?.smart && (
                  <ToolBadge tone={/verified/i.test(primaryDisk.smart) ? 'emerald' : 'amber'}>
                    SMART {/verified/i.test(primaryDisk.smart) ? '正常' : primaryDisk.smart}
                  </ToolBadge>
                )}
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-[24px] font-bold leading-none tracking-tight text-ink tabular-nums">
                  {primaryDisk ? formatBytes(primaryDisk.freeBytes) : '—'}
                </span>
                <span className="truncate font-mono text-[10.5px] text-faint">
                  {primaryDisk ? `可用 · ${disks.length} 卷` : '未知'}
                </span>
              </div>
              <div className="mt-2.5 flex h-9 shrink-0 flex-col justify-center gap-1.5">
                {primaryDisk ? (
                  <>
                    <div className="flex items-center justify-between font-mono text-[10.5px]">
                      <span className="truncate text-ink-2">{primaryDisk.name}</span>
                      <span className="shrink-0 tabular-nums text-faint">{primaryDiskPct.toFixed(0)}% 已用</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-wash-strong">
                      <div
                        className={`h-full rounded-full ${primaryDiskPct > 90 ? 'bg-danger' : primaryDiskPct > 78 ? 'bg-ochre' : 'bg-cobalt'}`}
                        style={{ width: `${Math.min(100, primaryDiskPct)}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <span className="text-[11px] text-faint">未读取到主磁盘卷</span>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-line-soft pt-1.5 font-mono text-[10.5px] text-faint tabular-nums">
                <span>读 <strong className="text-ink-2">{live?.diskIo ? formatRate(live.diskIo.readBps) : '—'}</strong></span>
                <span>写 <strong className="text-ink-2">{live?.diskIo ? formatRate(live.diskIo.writeBps) : '—'}</strong></span>
              </div>
            </button>
          </div>
        </section>

        {/* ============ 视图一：进程列表 ============ */}
        {tab === 'processes' && (
          <section className="flex min-h-0 flex-1 flex-col px-4 pb-3">
            <div className={`${CARD} flex min-h-0 flex-1 flex-col overflow-hidden`}>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-line-soft bg-sheet/80 px-3 py-2">
                <SpringSegmented
                  value={filter}
                  options={filterOptions}
                  onChange={setFilter}
                  size="sm"
                  motion="spring"
                  ariaLabel="筛选进程类型"
                />

                <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                  <div className="relative w-full max-w-[220px]">
                    <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                    <Input
                      ref={searchRef}
                      inputSize="sm"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索进程或 PID"
                      className="pl-7 pr-9"
                    />
                    <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-line-soft bg-wash px-1 font-mono text-[9.5px] text-faint sm:inline-block">
                      ⌘K
                    </kbd>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setSpawnOpen(true)}>
                    <Plus size={13} />
                    <span className="hidden md:inline">运行任务</span>
                  </Button>
                  <Button
                    size="sm"
                    variant={selected && !selected.isCurrentApp ? 'destructive' : 'secondary'}
                    disabled={!selected || selected.isCurrentApp}
                    onClick={() => selected && void killGroup(selected)}
                  >
                    <XCircle size={13} />
                    结束任务
                  </Button>
                </div>
              </div>

              {/* 表头 */}
              <div className="grid shrink-0 select-none grid-cols-12 gap-2 border-b border-line-soft bg-wash/55 px-4 py-2 text-[11px] font-semibold text-ink-muted">
                <button type="button" data-no-ripple onClick={() => setSort('name')} className="col-span-4 flex items-center gap-1 text-left hover:text-ink">
                  应用 / 进程 <span className="text-cobalt">{sortMark('name')}</span>
                </button>
                <div className="col-span-1 text-center">状态</div>
                <button type="button" data-no-ripple onClick={() => setSort('cpu')} className="col-span-2 flex items-center justify-end gap-1 hover:text-ink">
                  CPU (总核%) <span className="text-cobalt">{sortMark('cpu')}</span>
                </button>
                <button type="button" data-no-ripple onClick={() => setSort('ram')} className="col-span-3 flex items-center justify-end gap-1 hover:text-ink">
                  常驻内存 (RSS) <span className="text-cobalt">{sortMark('ram')}</span>
                </button>
                <button type="button" data-no-ripple onClick={() => setSort('count')} className="col-span-1 flex items-center justify-end gap-1 hover:text-ink">
                  进程 <span className="text-cobalt">{sortMark('count')}</span>
                </button>
                <div className="col-span-1 text-right">操作</div>
              </div>

              {visible.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-10">
                  <ToolEmpty icon={Search} title="未找到匹配的进程" hint="尝试更换关键词或切换筛选分类" />
                </div>
              ) : (
                <div className="min-h-0 flex-1">
                  <VirtualList
                    className="h-full text-[12px]"
                    items={visible}
                    rowHeight={46}
                    getRowKey={(p) => p.key}
                    renderRow={(p) => {
                      const isSel = p.key === selectedKey
                      const cpuNorm = p.cpu / cpuCoreCount
                      const hiCpu = cpuNorm >= 15 || p.cpu >= 80
                      const cpuW = Math.min(100, cpuNorm)
                      const ramW = Math.max(2, (p.rssBytes / maxRss) * 100)
                      return (
                        <div
                          onClick={() => setSelectedKey(isSel ? null : p.key)}
                          className={`group grid h-full cursor-pointer grid-cols-12 items-center gap-2 border-b border-line-soft/60 px-4 transition-colors ${
                            isSel ? 'bg-cobalt-wash/75' : p.isCurrentApp ? 'bg-cobalt-wash/25' : 'hover:bg-wash/60'
                          }`}
                        >
                          <div className="col-span-4 flex min-w-0 items-center gap-2.5">
                            <AppIcon src={icons[p.iconPath]} name={p.displayName} active={isSel} path={p.iconPath} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-medium text-ink">{p.displayName}</span>
                                {p.isCurrentApp && (
                                  <span className="shrink-0 rounded-[4px] bg-cobalt px-1.5 py-0.2 text-[9.5px] font-semibold text-sheet">
                                    本应用
                                  </span>
                                )}
                                {isHighLoad(p) && (
                                  <span className="shrink-0 rounded-[4px] bg-ochre-wash px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-ochre">
                                    高占用
                                  </span>
                                )}
                              </div>
                              <div className="truncate font-mono text-[10px] text-faint">
                                PID: {p.pids.slice(0, 3).join(', ')}{p.pids.length > 3 ? ` 等 ${p.pids.length} 个` : ''}
                              </div>
                            </div>
                          </div>

                          <div className="col-span-1 flex justify-center">
                            {p.suspended ? (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-wash-strong px-2 py-0.5 text-[10.5px] font-medium text-ink-muted">
                                <span className="h-1.5 w-1.5 rounded-full bg-faint" />挂起
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-jade-wash px-2 py-0.5 text-[10.5px] font-medium text-jade">
                                <span className="h-1.5 w-1.5 rounded-full bg-jade" />运行
                              </span>
                            )}
                          </div>

                          <div className="col-span-2 flex flex-col items-end justify-center">
                            <span className={`font-mono text-[11.5px] font-semibold tabular-nums ${hiCpu ? 'text-ochre' : 'text-ink'}`}>
                              {cpuNorm.toFixed(1)}%
                            </span>
                            <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-wash-strong">
                              <div className={`h-full rounded-full ${hiCpu ? 'bg-ochre' : 'bg-cobalt'}`} style={{ width: `${cpuW}%` }} />
                            </div>
                          </div>

                          <div className="col-span-3 flex flex-col items-end justify-center">
                            <span className="font-mono text-[11.5px] font-semibold tabular-nums text-ink">{formatBytes(p.rssBytes)}</span>
                            <div className="mt-1 h-1 w-24 overflow-hidden rounded-full bg-wash-strong">
                              <div className="h-full rounded-full bg-jade" style={{ width: `${ramW}%` }} />
                            </div>
                          </div>

                          <div className="col-span-1 text-right font-mono text-[11px] tabular-nums text-ink-muted">{p.pids.length}</div>

                          <div className="col-span-1 flex items-center justify-end gap-0.5">
                            {p.isCurrentApp ? (
                              <span className="text-[10.5px] text-faint">保护</span>
                            ) : (
                              <>
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void toggleSuspend(p)
                                  }}
                                  title={p.suspended ? '恢复运行' : '挂起进程'}
                                  aria-label={p.suspended ? '恢复运行' : '挂起进程'}
                                >
                                  {p.suspended ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
                                </Button>
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void killGroup(p)
                                  }}
                                  title="结束该应用的全部进程"
                                  aria-label="结束任务"
                                  className="hover:bg-danger-wash hover:text-danger"
                                >
                                  <X size={13} />
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    }}
                  />
                </div>
              )}

              <div className="flex shrink-0 items-center justify-between gap-4 border-t border-line-soft bg-wash/45 px-4 py-2 text-[11px] text-ink-muted">
                <span className="min-w-0 truncate">
                  {selected
                    ? `已选中：${selected.displayName}（${selected.pids.length} 个进程）· 常驻内存 ${formatBytes(selected.rssBytes)}`
                    : 'CPU 列已按逻辑核心数归一化（与整机 CPU 口径一致）；点击任意行可选中并结束'}
                </span>
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
                  共 <strong className="text-ink">{visible.length}</strong> 组
                </span>
              </div>
            </div>
          </section>
        )}

        {/* ============ 视图二：硬件详情曲线 ============ */}
        {tab === 'performance' && (
          <section className="flex min-h-0 flex-1 flex-col px-4 pb-3">
            <div className={`${CARD} flex min-h-0 flex-1 flex-col overflow-hidden`}>
              <div className="flex-1 min-h-0 overflow-y-auto p-4">
                <SplitPane
                  storageKey="sys-performance"
                  className="gap-4"
                  paneLabels={['CPU', '内存']}
                  left={
                    <div className="rounded-[14px] border border-line bg-sheet p-4">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                            <Cpu size={14} className="text-cobalt" />
                            处理器逐核负载（{live?.cpu.cores.length ?? 0} 核）
                          </h3>
                          <p className="mt-0.5 truncate text-[11px] text-ink-muted" title={cpuLabel}>{cpuLabel}</p>
                        </div>
                        <span className="rounded-[9px] bg-cobalt-wash px-2.5 py-1 font-mono text-[14px] font-bold text-cobalt tabular-nums">
                          {cpuTotal.toFixed(1)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {(live?.cpu.cores ?? []).map((c, i) => (
                          <div key={i} className="rounded-[10px] border border-line-soft bg-wash/45 p-2">
                            <div className="flex items-center justify-between font-mono text-[10.5px]">
                              <span className="text-faint">#{i}</span>
                              <span className="font-semibold text-ink tabular-nums">{c.toFixed(0)}%</span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-wash-strong">
                              <div className="h-full rounded-full bg-cobalt" style={{ width: `${c}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-3 h-24 rounded-[11px] border border-line-soft bg-wash/35 p-2">
                        <Sparkline data={cpuHist} color="var(--cf-accent)" />
                      </div>
                    </div>
                  }
                  right={
                    <div className="flex flex-col rounded-[14px] border border-line bg-sheet p-4">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                            <Database size={14} className="text-jade" />
                            物理内存构成（{formatBytes(totalBytes)}）
                          </h3>
                          <p className="mt-0.5 text-[11px] text-ink-muted">已采用 macOS 活动监视器口径（扣除 purgeable 可回收页）</p>
                        </div>
                        {hardware?.memoryReleaseSupported && (
                          <Button size="sm" disabled={releasing} onClick={() => void handleReleaseMemory()}>
                            <Sparkles size={13} />释放缓存
                          </Button>
                        )}
                      </div>
                      <div className="h-32 w-full rounded-[11px] border border-line-soft bg-wash/35 p-2.5">
                        <Sparkline data={ramHist} color={pressure.color} />
                      </div>
                      {hasBuckets ? (
                        <div className="mt-3 grid grid-cols-2 gap-2.5 font-mono text-[11px] sm:grid-cols-4">
                          {[
                            ['应用活跃', activeBytes, 'bg-cobalt', 'text-ink'],
                            ['可回收缓存', cachedBytes, 'bg-ochre', 'text-ochre'],
                            ['完全空闲', freeBytes, 'bg-jade', 'text-jade'],
                            ['压缩内存页', compressedBytes, 'bg-plum', 'text-plum'],
                          ].map(([label, v, dot, txt]) => (
                            <div key={label as string} className="rounded-[10px] border border-line-soft bg-wash/45 p-2.5">
                              <div className="flex items-center gap-1.5 text-[10.5px] text-ink-muted">
                                <span className={`h-2 w-2 rounded-full ${dot}`} />{label}
                              </div>
                              <div className={`mt-1 text-[13px] font-bold tabular-nums ${txt}`}>{formatBytes(v as number)}</div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-3 text-[11.5px] text-faint">当前平台不提供内存页桶细分</p>
                      )}
                      {hasBuckets && (
                        <p className="mt-2.5 font-mono text-[10.5px] text-faint">
                          联线（内核常驻，不可回收）：{formatBytes(wiredBytes)} · Swap：{formatBytes(hardware?.swapUsedBytes ?? 0)}
                        </p>
                      )}
                    </div>
                  }
                />
              </div>
            </div>
          </section>
        )}

        {/* ============ 视图三：磁盘与存储卷 ============ */}
        {tab === 'storage' && (
          <section className="flex min-h-0 flex-1 flex-col px-4 pb-3">
            <div className={`${CARD} flex min-h-0 flex-1 flex-col overflow-hidden`}>
              <div className="flex-1 min-h-0 overflow-y-auto p-4">
                {disks.length === 0 ? (
                  <ToolEmpty icon={HardDrive} title="未读取到磁盘卷" hint="当前环境不支持枚举已挂载存储卷" />
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                    {disks.map((d, i) => {
                      const pct = d.totalBytes > 0 ? (d.usedBytes / d.totalBytes) * 100 : 0
                      return (
                        <div key={d.mount} className="space-y-3 rounded-[14px] border border-line bg-sheet p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] ${i === 0 ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-2'}`}>
                                {i === 0 ? <HardDrive size={18} /> : <Server size={18} />}
                              </div>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <h3 className="truncate text-[13px] font-semibold text-ink">{d.name}</h3>
                                  {(d.protocol || d.solidState != null) && (
                                    <ToolBadge tone="emerald">
                                      {[d.solidState ? 'SSD' : d.solidState === false ? 'HDD' : null, d.protocol].filter(Boolean).join(' · ')}
                                    </ToolBadge>
                                  )}
                                </div>
                                <p className="mt-0.5 truncate font-mono text-[10.5px] text-faint" title={d.mount}>
                                  {[d.fileSystem, d.media, d.mount].filter(Boolean).join(' · ')}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 rounded-[7px] bg-wash px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-2 tabular-nums">
                              已用 {pct.toFixed(1)}%
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            <div className="h-2 w-full overflow-hidden rounded-full bg-wash-strong">
                              <div
                                className={`h-full rounded-full ${pct > 90 ? 'bg-danger' : pct > 78 ? 'bg-ochre' : 'bg-cobalt'}`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between font-mono text-[11px] text-ink-muted tabular-nums">
                              <span>总容量 <strong className="text-ink">{formatBytes(d.totalBytes)}</strong></span>
                              <span>已用 <strong className="text-ink">{formatBytes(d.usedBytes)}</strong></span>
                              <span>可用 <strong className="text-jade">{formatBytes(d.freeBytes)}</strong></span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ============ 视图四：开机启动项 ============ */}
        {tab === 'startup' && (
          <section className="flex min-h-0 flex-1 flex-col px-4 pb-3">
            <div className={`${CARD} flex min-h-0 flex-1 flex-col overflow-hidden`}>
              <div className="shrink-0 border-b border-line-soft px-4 py-3">
                <h3 className="text-[13px] font-semibold text-ink">开机自启应用与服务</h3>
                <p className="mt-0.5 text-[11px] text-ink-muted">禁用非必要登录项可加快登录并减少常驻内存占用。</p>
              </div>
              {startup.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-10">
                  <ToolEmpty
                    icon={Zap}
                    title={hardware?.platform === 'darwin' ? '暂无开机启动项' : '仅支持 macOS'}
                    hint="未发现登录项或用户级 LaunchAgent"
                  />
                </div>
              ) : (
                <div className="min-h-0 flex-1 divide-y divide-line-soft overflow-y-auto text-[12px]">
                  {startup.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-wash/55">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AppIcon src={icons[item.iconPath]} name={item.name} active={false} path={item.iconPath} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-ink">{item.name}</div>
                          <div className="truncate text-[10.5px] text-faint" title={item.path}>
                            {item.detail}{item.path ? ` · ${item.path}` : ''}
                          </div>
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant={item.enabled ? 'default' : 'outline'}
                        onClick={() => void toggleStartup(item)}
                      >
                        {item.enabled ? '已启用' : '已禁用'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {/* 运行新任务弹窗 */}
      {spawnOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-ink/25 p-4 backdrop-blur-[3px]"
          onClick={() => setSpawnOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-[18px] border border-line bg-sheet p-5 shadow-lift"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-cobalt-wash text-cobalt">
                  <Terminal size={14} />
                </span>
                <h3 className="text-[13.5px] font-semibold text-ink">运行新任务</h3>
              </div>
              <Button size="icon-xs" variant="ghost" onClick={() => setSpawnOpen(false)} aria-label="关闭">
                <X size={14} />
              </Button>
            </div>
            <p className="text-[11.5px] text-ink-muted">
              输入已安装的应用名（如 Safari）或命令行，将直接启动并出现在进程列表中。
            </p>
            <Input
              autoFocus
              value={spawnCmd}
              onChange={(e) => setSpawnCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void confirmSpawn()
              }}
              placeholder="Safari 或 python3 -m http.server 8000"
              className="font-mono"
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => setSpawnOpen(false)}>取消</Button>
              <Button size="sm" onClick={() => void confirmSpawn()}>立即启动</Button>
            </div>
          </div>
        </div>
      )}
    </ToolShell>
  )
}
