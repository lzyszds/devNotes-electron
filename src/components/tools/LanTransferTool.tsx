import { platform } from '../../platform'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import QRCode from 'qrcode'
import { useReducedMotion } from 'framer-motion'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Check,
  Copy,
  FileWarning,
  HelpCircle,
  Info,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Plus,
  RefreshCw,
  Send,
  Smartphone,
  Tablet,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  BreathingEmptyState,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DragDropOverlay,
  InlineConfirm,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SpringSegmented,
  StatusShimmerPill,
  Switch,
  Textarea,
  ToolbarSearch,
  ToolNotice,
  ToolShell,
  type DragDropPhase,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'
import { copyText } from '../../utils/clipboard'
import MobileLanTransferTool from './MobileLanTransferTool'

type FilterMode = 'all' | 'in' | 'out'

interface UnifiedEntry {
  key: string
  dir: 'in' | 'out'
  timestamp: number
  inbox?: LanInboxEntry
  outbox?: LanOutboxEntry
}

interface EditingTextState {
  dir: 'in' | 'out'
  id: string
  meta: string
  draft: string
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function formatTime(ts: number) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function formatDateTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 按自然日归组，便于时间流快速扫读 */
function getDateGroup(ts: number): string {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000
  if (ts >= startOfToday) return '今天'
  if (ts >= startOfYesterday) return '昨天'
  return '更早'
}

/** 「刚刚 / 3 分钟前」：设备面板里的时间只表达先后，不必精确到秒 */
function formatRelative(ts: number) {
  const diff = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (diff < 10) return '刚刚'
  if (diff < 60) return `${diff} 秒前`
  if (diff < 3600) return `${Math.round(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.round(diff / 3600)} 小时前`
  return `${Math.round(diff / 86400)} 天前`
}

const DEVICE_LABEL: Record<LanDeviceKind, string> = {
  phone: '手机',
  tablet: '平板',
  desktop: '电脑',
  bot: '脚本',
  unknown: '未知设备',
}

/** 设备显示名：本机备注优先，其次才是对方自己填的名字 / 推断出来的型号 */
function peerLabel(peer: Pick<LanPeer, 'name' | 'alias'>): string {
  return peer.alias?.trim() || peer.name
}

function deviceIcon(kind: LanDeviceKind) {
  if (kind === 'phone') return Smartphone
  if (kind === 'tablet') return Tablet
  if (kind === 'desktop') return Monitor
  if (kind === 'bot') return Bot
  return HelpCircle
}

function getShortExt(name: string) {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  const ext = name.slice(dot + 1).toUpperCase()
  return ext.length <= 4 ? ext : ''
}

/** 拆分局域网地址，便于单行高亮协议、主机与口令段 */
function splitLanUrl(url: string) {
  const match = /^(https?:\/\/)([^/]+\/u\/)([^/?#]+)(.*)$/.exec(url)
  if (!match) return { scheme: '', middle: url, token: '', tail: '' }
  return { scheme: match[1], middle: match[2], token: match[3], tail: match[4] }
}

/** 文字条目迷你便签插画（统一采用全站靛蓝系色值） */
function TextNoteThumb() {
  return (
    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-[11px] border border-cobalt-line bg-cobalt-wash shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
      <svg viewBox="0 0 44 44" fill="none" className="block h-full w-full" aria-hidden="true">
        <rect width="44" height="44" fill="var(--cf-accent-wash)" />
        <circle cx="36" cy="9" r="10" fill="var(--cf-accent-light)" opacity="0.18" />
        <rect
          x="8"
          y="9"
          width="23"
          height="27"
          rx="4.5"
          transform="rotate(-7 8 9)"
          fill="var(--cf-accent)"
          opacity="0.14"
        />
        <path
          d="M12.5 9.5H26.5L32.5 15.5V31.5C32.5 33.433 30.933 35 29 35H12.5C10.567 35 9 33.433 9 31.5V13C9 11.067 10.567 9.5 12.5 9.5Z"
          fill="var(--cf-sheet)"
          stroke="var(--cf-accent-line)"
          strokeWidth="1"
        />
        <path
          d="M26.5 9.5V13.5C26.5 14.6046 27.3954 15.5 28.5 15.5H32.5L26.5 9.5Z"
          fill="var(--cf-accent-wash)"
        />
        <rect x="13" y="14.5" width="9.5" height="2.4" rx="1.2" fill="var(--cf-accent)" />
        <rect x="13" y="19.5" width="15" height="2" rx="1" fill="var(--cf-line-strong)" />
        <rect x="13" y="23.5" width="12.5" height="2" rx="1" fill="var(--cf-line-strong)" />
        <rect x="13" y="27.5" width="8.5" height="2" rx="1" fill="var(--cf-line)" />
        <circle cx="33" cy="32" r="6.5" fill="var(--cf-accent)" stroke="var(--cf-sheet)" strokeWidth="1.5" />
        <path d="M30.8 34.2L31.4 31.9L34.3 29L36 30.7L33.1 33.6L30.8 34.2Z" fill="#ffffff" />
      </svg>
    </div>
  )
}

/** 普通文件迷你插画：按常见后缀映射语义色 */
function FileThumb({ ext }: { ext: string }) {
  const tone =
    ext === 'PDF'
      ? { bg: 'var(--cf-danger-wash)', fg: 'var(--cf-danger)' }
      : ext === 'ZIP' || ext === 'RAR' || ext === '7Z' || ext === 'TAR'
        ? { bg: 'var(--cf-ochre-wash)', fg: 'var(--cf-ochre)' }
        : { bg: 'var(--cf-jade-wash)', fg: 'var(--cf-jade)' }

  return (
    <div
      className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[11px] border border-line"
      style={{ backgroundColor: tone.bg }}
    >
      <svg viewBox="0 0 44 44" fill="none" className="block h-full w-full" aria-hidden="true">
        <path
          d="M9 14C9 12.3431 10.3431 11 12 11H18.5L21 14H32C33.6569 14 35 15.3431 35 17V30C35 31.6569 33.6569 33 32 33H12C10.3431 33 9 31.6569 9 30V14Z"
          fill={tone.fg}
          opacity="0.82"
        />
        <rect x="11" y="17.5" width="22" height="13.5" rx="3" fill="var(--cf-sheet)" opacity="0.92" />
      </svg>
      <span
        className="pointer-events-none absolute bottom-[9px] font-mono text-[9px] font-bold tracking-tight"
        style={{ color: tone.fg }}
      >
        {ext || 'FILE'}
      </span>
    </div>
  )
}

/** 单条记录缩略图：图片支持点击放大预览，文字与文件以插画呈现 */
function EntryThumb({
  kind,
  name,
  mime,
  thumb,
  onPreview,
}: {
  kind: 'file' | 'text'
  name?: string
  mime?: string
  thumb?: string | null
  onPreview?: () => void
}) {
  const isImage = kind === 'file' && Boolean(mime?.startsWith('image/'))
  const ext = kind === 'file' && name ? getShortExt(name) : ''

  if (isImage && thumb) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onPreview?.()
        }}
        title="点击放大预览"
        className="group/thumb relative h-11 w-11 shrink-0 overflow-hidden rounded-[11px] border border-line bg-wash cursor-zoom-in transition-transform duration-200 ease-[var(--flow)] hover:scale-[1.05] hover:shadow-tile"
      >
        <img
          src={thumb}
          alt={name || '图片缩略图'}
          className="block h-full w-full object-cover"
          draggable={false}
        />
        <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-[10px] font-semibold text-white opacity-0 transition-opacity duration-150 group-hover/thumb:opacity-100">
          预览
        </span>
      </button>
    )
  }

  if (kind === 'text') return <TextNoteThumb />
  return <FileThumb ext={ext} />
}

/** 设备面板里的一行「标签 + 值」；值为空就不占位 */
function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  if (!value) return null
  return (
    <div className="flex items-start gap-3 py-1">
      <dt className="w-[52px] shrink-0 text-[11.5px] text-ink-muted">{label}</dt>
      <dd
        className={`min-w-0 flex-1 break-words text-[12px] leading-snug text-ink ${
          mono ? 'font-mono text-[11.5px]' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  )
}

/** 对端设备详情：点设备右侧信息图标后弹出。备注名与移除都收在这里，行内只留一颗信息图标 */
function PeerDetail({
  peer,
  onRename,
  onRemove,
}: {
  peer: LanPeer
  onRename: (alias: string) => void
  onRemove: () => void
}) {
  const Icon = deviceIcon(peer.kind)
  const saved = peer.alias ?? ''
  const [alias, setAlias] = useState(saved)
  // 设备列表每 3 秒整体刷新一遍，只有备注真的变了才把输入框拉回已保存的值
  useEffect(() => setAlias(saved), [saved, peer.id])

  const commit = () => {
    const next = alias.trim()
    if (next !== saved) onRename(next)
  }

  return (
    <div className="w-[310px] p-3">
      <div className="flex items-center gap-2.5 border-b border-line-soft pb-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-cobalt-wash text-cobalt">
          <Icon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-ink">{peerLabel(peer)}</p>
          <p className="text-[11px] text-ink-muted">
            {DEVICE_LABEL[peer.kind]} · {peer.named ? '对方填写' : '自动识别'}
          </p>
        </div>
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${peer.online ? 'bg-jade' : 'bg-line-strong'}`}
          title={peer.online ? '在线' : '离线'}
        />
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <Input
          value={alias}
          maxLength={40}
          placeholder={`备注名（默认：${peer.name}）`}
          aria-label="设备备注名"
          onChange={(e) => setAlias(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            // 中文输入法用回车上屏候选词，这一下不能当成保存
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            commit()
          }}
        />
        <Button
          size="xs"
          variant="outline"
          className="shrink-0"
          disabled={alias.trim() === saved}
          onClick={commit}
        >
          保存
        </Button>
      </div>

      <dl className="mt-2">
        <DetailRow label="原名" value={peer.alias ? peer.name : ''} />
        <DetailRow label="系统" value={peer.os} />
        <DetailRow label="浏览器" value={peer.browser} />
        <DetailRow label="机型" value={peer.model} />
        <DetailRow label="IP" value={peer.ip} mono />
        <DetailRow label="屏幕" value={peer.screen} mono />
        <DetailRow label="语言" value={peer.language} />
        <DetailRow label="首次接入" value={formatDateTime(peer.firstSeen)} />
        <DetailRow label="最近活动" value={formatRelative(peer.lastSeen)} />
        <DetailRow
          label="往来"
          value={`请求 ${peer.requests} · 传来 ${peer.uploads} · 取走 ${peer.downloads}`}
        />
        <DetailRow label="UA" value={peer.ua} mono />
      </dl>

      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line-soft pt-2.5">
        <span className="text-[11px] text-ink-muted">移除后仍在线的设备会重新出现</span>
        <InlineConfirm
          label="移除"
          confirmLabel="确认移除"
          confirmedLabel="已移除"
          onConfirm={onRemove}
          className="shrink-0 !h-7 !rounded-[8px] !shadow-none [&_.ic-trigger]:!px-2.5 [&_.ic-trigger]:!text-[11.5px] [&_.ic-trigger]:!font-medium [&_.ic-armed-group]:!p-0.5 [&_.ic-confirm-btn]:!h-[22px] [&_.ic-confirm-btn]:!rounded-[6px] [&_.ic-confirm-btn]:!px-2 [&_.ic-confirm-btn]:!text-[11px] [&_.ic-cancel-btn]:!h-[22px] [&_.ic-cancel-btn]:!rounded-[6px] [&_.ic-cancel-btn]:!px-2 [&_.ic-cancel-btn]:!text-[11px] [&_.ic-confirmed-body]:!px-2.5 [&_.ic-confirmed-body]:!text-[11.5px]"
        />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * 设备列表刻度尺滚动
 * ------------------------------------------------------------------ */

interface RulerRow {
  key: string
  top: number
  height: number
}

interface RulerMetrics {
  /** 每行在内容坐标系里的位置（px），顺序与 DOM 一致 */
  rows: RulerRow[]
  scrollTop: number
  /** 可视高度 / 内容总高（px） */
  viewport: number
  content: number
}

const EMPTY_RULER: RulerMetrics = { rows: [], scrollTop: 0, viewport: 0, content: 0 }

/**
 * 量测设备列表的滚动几何。行位置只在列表内容或容器尺寸变化时重量一次，
 * 滚动过程中只更新 scrollTop —— 每个滚动帧都去 querySelectorAll 整张列表没必要。
 *
 * 列表能滚动时给末尾补一段留白，让最后一台设备也能对齐到列表顶部：
 * 否则滚到底时顶部那行必然被切掉半截，刻度对不齐。
 */
function useDeviceRuler(
  scrollerRef: RefObject<HTMLDivElement | null>,
  version: string,
  reducedMotion: boolean,
): RulerMetrics {
  const [metrics, setMetrics] = useState<RulerMetrics>(EMPTY_RULER)

  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-ruler-row]')).map((row) => ({
      key: row.dataset.rulerRow ?? '',
      top: row.offsetTop,
      height: row.offsetHeight,
    }))
    const last = rows[rows.length - 1]
    const viewport = el.clientHeight
    const pad = last && last.top + last.height > viewport ? viewport - last.height : 0
    if (el.style.paddingBottom !== `${pad}px`) el.style.paddingBottom = `${pad}px`
    setMetrics({ rows, scrollTop: el.scrollTop, viewport, content: el.scrollHeight })
  }, [scrollerRef])

  useLayoutEffect(() => {
    measure()
  }, [measure, version])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => measure())
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollerRef, measure])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        setMetrics((prev) => ({ ...prev, scrollTop: el.scrollTop }))
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [scrollerRef])

  /*
   * 滚动停下来后把顶部对齐到最近的设备行。CSS 的 proximity 吸附只在离吸附点够近时才生效，
   * 滚轮或拖动滑块停下时仍可能停在半行上，这里补一次，保证每次停靠都落在整行上。
   */
  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const settle = () => {
      const tops = Array.from(el.querySelectorAll<HTMLElement>('[data-ruler-row]')).map((row) => row.offsetTop)
      if (tops.length === 0) return
      const current = el.scrollTop
      const nearest = tops.reduce((best, top) => (Math.abs(top - current) < Math.abs(best - current) ? top : best))
      if (Math.abs(nearest - current) < 1) return
      el.scrollTo({ top: nearest, behavior: reducedMotion ? 'auto' : 'smooth' })
    }
    el.addEventListener('scrollend', settle)
    return () => el.removeEventListener('scrollend', settle)
  }, [scrollerRef, reducedMotion])

  return metrics
}

interface RulerItem {
  key: string
  online: boolean
  selected: boolean
}

/**
 * 设备列表右侧的刻度尺：左边每一格对应一行（在线为翡翠色、当前筛选的设备为靛蓝），
 * 右边滑块按真实滚动比例显示可视窗口的位置。点某一格直接把那台设备顶到列表顶部，
 * 拖滑块就是滚动，聚焦后上下键逐台移动。
 *
 * 为什么自己画而不进 @/components/ui：原生滚动条在这张列表上被隐藏（太粗、样式不统一），
 * 而刻度要知道「一格 = 一台设备」这种业务语义，是本模块专用的小部件。
 */
function DeviceRuler({
  scrollerRef,
  scrollerId,
  metrics,
  items,
  reducedMotion,
}: {
  scrollerRef: RefObject<HTMLDivElement | null>
  scrollerId: string
  metrics: RulerMetrics
  items: RulerItem[]
  reducedMotion: boolean
}) {
  const railRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ startY: number; startScrollTop: number } | null>(null)
  const { rows, scrollTop, viewport, content } = metrics

  const scrollToTop = useCallback(
    (top: number) => {
      scrollerRef.current?.scrollTo({ top, behavior: reducedMotion ? 'auto' : 'smooth' })
    },
    [scrollerRef, reducedMotion],
  )

  /**
   * 离内容坐标最近的那一行（按行中线算）。刻度就画在行中线上，按「中线在落点之上」来判会
   * 因为取整把点击落到上一行；键盘上下键同理，停靠位置正好是行顶时必须算成当前行。
   */
  const nearestRow = useCallback(
    (contentY: number) => {
      let index = 0
      let best = Infinity
      for (let i = 0; i < rows.length; i++) {
        const distance = Math.abs(rows[i].top + rows[i].height / 2 - contentY)
        if (distance < best) {
          best = distance
          index = i
        }
      }
      return index
    },
    [rows],
  )

  /** 顶部边缘所在的那一行：刻度尺的上下键以它为基准逐台移动 */
  const topRow = nearestRow(scrollTop + 1)

  const handleRailPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rail = railRef.current
    if (!rail || content <= 0) return
    const rect = rail.getBoundingClientRect()
    const contentY = ((e.clientY - rect.top) / rect.height) * content
    const row = rows[nearestRow(contentY)]
    if (row) scrollToTop(row.top)
  }

  const handleThumbPointerDown = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const el = scrollerRef.current
    if (!el) return
    // 抓住滑块只是拖动，不能再触发轨道上的「跳到这一格」
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { startY: e.clientY, startScrollTop: el.scrollTop }
  }

  const handleThumbPointerMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current
    const el = scrollerRef.current
    const rail = railRef.current
    if (!drag || !el || !rail) return
    el.scrollTop = drag.startScrollTop + ((e.clientY - drag.startY) / rail.clientHeight) * content
  }

  const handleThumbPointerUp = (e: ReactPointerEvent<HTMLSpanElement>) => {
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const max = content - viewport
    let target: number | null = null
    if (e.key === 'ArrowDown') target = rows[Math.min(rows.length - 1, topRow + 1)]?.top ?? null
    else if (e.key === 'ArrowUp') target = rows[Math.max(0, topRow - 1)]?.top ?? null
    else if (e.key === 'PageDown') target = rows[nearestRow(scrollTop + viewport + 1)]?.top ?? null
    else if (e.key === 'PageUp') target = rows[nearestRow(Math.max(0, scrollTop - viewport) + 1)]?.top ?? null
    else if (e.key === 'Home') target = rows[0]?.top ?? null
    else if (e.key === 'End') target = rows[rows.length - 1]?.top ?? null
    if (target === null) return
    e.preventDefault()
    scrollToTop(Math.max(0, Math.min(max, target)))
  }

  // 列表没溢出时不需要刻度尺：此时没有任何一行在视口之外
  if (rows.length === 0 || content <= viewport + 1) return null

  return (
    <div
      ref={railRef}
      role="scrollbar"
      tabIndex={0}
      aria-controls={scrollerId}
      aria-orientation="vertical"
      aria-label="设备列表滚动位置"
      aria-valuemin={0}
      aria-valuemax={Math.round(content - viewport)}
      aria-valuenow={Math.round(scrollTop)}
      onPointerDown={handleRailPointerDown}
      onKeyDown={handleKeyDown}
      className="relative w-3.5 shrink-0 cursor-pointer select-none touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30"
    >
      {rows.map((row, i) => {
        const item = items[i]
        return (
          <span
            key={row.key}
            aria-hidden="true"
            style={{ top: `${((row.top + row.height / 2) / content) * 100}%` }}
            className={`pointer-events-none absolute left-0 h-0.5 -translate-y-1/2 rounded-full transition-[width,background-color] duration-150 ${
              item?.selected ? 'w-2 bg-cobalt' : item?.online ? 'w-1.5 bg-jade' : 'w-1 bg-faint/55'
            }`}
          />
        )
      })}
      {/* 滑块轨道：末尾那段没有刻度的留白也是可滚动的范围，画出来才看得出滑块还能往下走 */}
      <span aria-hidden="true" className="pointer-events-none absolute right-[2px] top-0 bottom-0 w-0.5 rounded-full bg-line-strong" />
      <span
        aria-hidden="true"
        onPointerDown={handleThumbPointerDown}
        onPointerMove={handleThumbPointerMove}
        onPointerUp={handleThumbPointerUp}
        onPointerCancel={handleThumbPointerUp}
        style={{ top: `${(scrollTop / content) * 100}%`, height: `${(viewport / content) * 100}%` }}
        className="absolute right-0 w-1.5 cursor-grab rounded-full bg-cobalt transition-colors duration-150 hover:bg-cobalt-deep active:cursor-grabbing"
      />
    </div>
  )
}

/** 列表单行：点击文字可编辑，点击图片可预览，右侧提供原地复制与行内确认删除 */
function TransferRow({
  entry,
  thumb,
  fresh,
  peerName,
  onCopy,
  onEdit,
  onReveal,
  onPreview,
  onDelete,
}: {
  entry: UnifiedEntry
  thumb: string | null | undefined
  fresh: boolean
  peerName?: string
  onCopy?: () => Promise<boolean>
  onEdit?: () => void
  onReveal?: () => void
  onPreview?: () => void
  onDelete: () => void
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const handleCopy = async () => {
    if (!onCopy) return
    const ok = await onCopy()
    if (!ok) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    setCopied(true)
    timerRef.current = window.setTimeout(() => setCopied(false), 1300)
  }

  const item = entry.dir === 'in' ? entry.inbox! : entry.outbox!
  const isImage =
    entry.dir === 'in' && item.kind === 'file' && 'mime' in item && item.mime.startsWith('image/')
  const isText = item.kind === 'text'
  const edited = isText && Boolean(item.edited)

  const handleRowClick = () => {
    if (isText && onEdit) onEdit()
    else if (isImage && onPreview) onPreview()
  }

  return (
    <div
      onClick={handleRowClick}
      className={`group relative flex items-center gap-3 rounded-[14px] border px-2.5 py-2.5 transition-colors duration-150 ${
        isText || isImage ? 'cursor-pointer' : ''
      } ${
        fresh
          ? 'border-jade/30 bg-jade-wash/80'
          : 'border-transparent hover:border-line hover:bg-sheet'
      }`}
    >
      <EntryThumb
        kind={item.kind}
        name={item.kind === 'file' ? item.name : undefined}
        mime={entry.dir === 'in' && item.kind === 'file' && 'mime' in item ? item.mime : undefined}
        thumb={thumb}
        onPreview={isImage ? onPreview : undefined}
      />

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-ink leading-snug">
          {item.kind === 'file' ? item.name : item.text}
        </p>

        <div className="mt-1 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[11.5px] text-ink-muted tabular-nums">
          <span
            className={`shrink-0 rounded-[5px] px-1.5 py-[1px] text-[10px] font-semibold ${
              entry.dir === 'in'
                ? 'bg-cobalt-wash text-cobalt-deep'
                : 'bg-jade-wash text-jade'
            }`}
          >
            {entry.dir === 'in' ? '收到' : '发出'}
          </span>
          <span className="min-w-0 truncate font-medium text-ink-2">
            {entry.dir === 'in' ? `来自 ${peerName ?? '未知设备'}` : '发往 全部设备'}
          </span>
          <span className="shrink-0">·</span>
          <span className="shrink-0 font-mono text-[11px]">
            {item.kind === 'file' ? formatSize(item.size) : `${item.text.length} 字`}
          </span>
          <span className="shrink-0">·</span>
          <span className="shrink-0 font-mono text-[11px]">
            {formatTime(entry.dir === 'in' ? entry.inbox!.receivedAt : entry.outbox!.addedAt)}
          </span>
          {edited && (
            <>
              <span className="shrink-0">·</span>
              <span className="shrink-0 text-[10.5px] text-ink-muted">已编辑</span>
            </>
          )}
        </div>
      </div>

      {/*
        操作按钮组采用右端悬浮浮层（平时隐藏不挤占正文宽度，悬停/聚焦/二次确认态时平滑浮现），
        所有按钮统一为 28px 高、8px 圆角、11.5px 纯文字，避免图标混搭与高矮不一。
      */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="pointer-events-none absolute inset-y-1 right-1.5 flex items-center gap-1 rounded-[10px] bg-gradient-to-l from-sheet via-sheet/95 to-transparent pl-7 pr-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-[[data-phase='armed']]:pointer-events-auto has-[[data-phase='armed']]:opacity-100"
      >
        {isText && onEdit && (
          <Button
            variant="outline"
            size="xs"
            onClick={onEdit}
            className="h-7 rounded-[8px] bg-sheet px-2.5 text-[11.5px] font-medium shadow-none"
          >
            编辑
          </Button>
        )}
        {isImage && onPreview && (
          <Button
            variant="outline"
            size="xs"
            onClick={onPreview}
            className="h-7 rounded-[8px] bg-sheet px-2.5 text-[11.5px] font-medium shadow-none"
          >
            预览
          </Button>
        )}
        {entry.dir === 'in' && item.kind === 'file' && onReveal && (
          <Tooltip content="在文件夹中显示">
            <Button
              variant="outline"
              size="xs"
              onClick={onReveal}
              className="h-7 rounded-[8px] bg-sheet px-2.5 text-[11.5px] font-medium shadow-none"
            >
              目录
            </Button>
          </Tooltip>
        )}
        {onCopy && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => void handleCopy()}
            className={
              copied
                ? 'h-7 rounded-[8px] border-jade/30 bg-jade-wash px-2.5 text-[11.5px] font-medium text-jade shadow-none hover:bg-jade-wash hover:text-jade'
                : 'h-7 rounded-[8px] bg-sheet px-2.5 text-[11.5px] font-medium shadow-none'
            }
          >
            {copied ? '已复制' : '复制'}
          </Button>
        )}
        <InlineConfirm
          label={entry.dir === 'in' ? '删除' : '撤回'}
          confirmLabel={entry.dir === 'in' ? '确认删除' : '确认撤回'}
          icon={null}
          onConfirm={onDelete}
          className="!h-7 !rounded-[8px] !shadow-none [&_.ic-trigger]:!px-2.5 [&_.ic-trigger]:!text-[11.5px] [&_.ic-trigger]:!font-medium [&_.ic-armed-group]:!p-0.5 [&_.ic-confirm-btn]:!h-[22px] [&_.ic-confirm-btn]:!rounded-[6px] [&_.ic-confirm-btn]:!px-2 [&_.ic-confirm-btn]:!text-[11px] [&_.ic-cancel-btn]:!h-[22px] [&_.ic-cancel-btn]:!rounded-[6px] [&_.ic-cancel-btn]:!px-2 [&_.ic-cancel-btn]:!text-[11px] [&_.ic-confirmed-body]:!px-2.5 [&_.ic-confirmed-body]:!text-[11.5px]"
        />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * 原图预览：滚轮 / 双击 / 捏合缩放、拖拽平移、全屏、Esc 关闭
 * ------------------------------------------------------------------ */

interface ViewerState {
  id: string
  name: string
  src: string
  loading: boolean
  downscaled: boolean
}

function ImageViewer({
  viewer,
  onClose,
}: {
  viewer: ViewerState
  onClose: () => void
}) {
  const reduced = useReducedMotion()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const [smooth, setSmooth] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  const viewRef = useRef(view)
  viewRef.current = view
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const pinch = useRef<{ dist: number; scale: number } | null>(null)
  const moved = useRef(false)

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /*
   * 用 showModal() 进入 top layer，Esc 交由 onCancel 统一回传 onClose。
   * 注意不能直接把 onClose 绑到原生 <dialog onClose>：React StrictMode 下
   * 首次挂载会立刻跑一遍 cleanup 调用 node.close()，触发的异步 close 事件
   * 会把刚打开的预览窗瞬间关掉。
   */
  useEffect(() => {
    const node = dialogRef.current
    if (!node) return
    if (!node.open) node.showModal()
    return () => {
      if (node.open) node.close()
      if (document.fullscreenElement) void document.exitFullscreen()
    }
  }, [])

  // 兜底：dataUrl 命中缓存同步解码完成时，确保 natural 尺寸立即就绪不卡在 opacity-0
  useEffect(() => {
    const img = imgRef.current
    if (!img || viewer.loading || !viewer.src) return
    if (img.complete && img.naturalWidth > 0) {
      setNatural({ w: img.naturalWidth, h: img.naturalHeight })
    }
  }, [viewer.loading, viewer.src])

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const fit = useMemo(() => {
    if (!natural.w || !natural.h || !stage.w || !stage.h) return { w: 0, h: 0, ratio: 1 }
    const ratio = Math.min(stage.w / natural.w, stage.h / natural.h, 1)
    return { w: natural.w * ratio, h: natural.h * ratio, ratio }
  }, [natural, stage])
  const oneToOne = fit.ratio > 0 ? 1 / fit.ratio : 1
  const maxScale = Math.min(12, Math.max(4, oneToOne * 1.5))

  const clampOffset = useCallback(
    (next: { x: number; y: number }, scale: number) => {
      const maxX = Math.max(0, (fit.w * scale - stage.w) / 2)
      const maxY = Math.max(0, (fit.h * scale - stage.h) / 2)
      return {
        x: Math.min(maxX, Math.max(-maxX, next.x)),
        y: Math.min(maxY, Math.max(-maxY, next.y)),
      }
    },
    [fit, stage],
  )

  const zoomTo = useCallback(
    (target: number, anchor?: { x: number; y: number }) => {
      setView((prev) => {
        const scale = Math.min(maxScale, Math.max(1, target))
        const ratio = scale / prev.scale
        const ax = anchor?.x ?? 0
        const ay = anchor?.y ?? 0
        const raw = { x: ax - (ax - prev.x) * ratio, y: ay - (ay - prev.y) * ratio }
        return { scale, ...clampOffset(raw, scale) }
      })
    },
    [maxScale, clampOffset],
  )
  const zoomRef = useRef(zoomTo)
  zoomRef.current = zoomTo

  useEffect(() => {
    const el = stageRef.current
    if (!el || viewer.loading) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const anchor = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      }
      const step = event.deltaMode === 1 ? 0.05 : 0.0016
      setSmooth(false)
      zoomRef.current(viewRef.current.scale * Math.exp(-event.deltaY * step), anchor)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [viewer.loading])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    moved.current = false
    setSmooth(false)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), scale: viewRef.current.scale }
      drag.current = null
      return
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      const rect = event.currentTarget.getBoundingClientRect()
      const anchor = {
        x: (a.x + b.x) / 2 - rect.left - rect.width / 2,
        y: (a.y + b.y) / 2 - rect.top - rect.height / 2,
      }
      moved.current = true
      zoomRef.current(pinch.current.scale * (dist / pinch.current.dist), anchor)
      return
    }
    const current = drag.current
    if (!current || current.id !== event.pointerId) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      moved.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    current.x = event.clientX
    current.y = event.clientY
    if (viewRef.current.scale <= 1) return
    setView((prev) => ({ ...prev, ...clampOffset({ x: prev.x + dx, y: prev.y + dy }, prev.scale) }))
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (drag.current?.id === event.pointerId) drag.current = null
  }

  const handleStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (moved.current) return
    if (event.target !== event.currentTarget) return
    onClose()
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLImageElement>) => {
    const rect = stageRef.current?.getBoundingClientRect()
    const anchor = rect
      ? { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 }
      : undefined
    setSmooth(!reduced)
    if (viewRef.current.scale > 1.02) zoomRef.current(1)
    else zoomRef.current(Math.max(1, oneToOne), anchor)
  }

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen()
      return
    }
    void dialogRef.current?.requestFullscreen?.().catch(() => { })
  }

  const toolButton =
    'flex h-7 w-7 items-center justify-center rounded-lg text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40'

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      aria-label={viewer.name || '图片预览'}
      className="fixed inset-0 m-0 h-screen max-h-none w-screen max-w-none overflow-hidden border-0 bg-transparent p-0 backdrop:bg-[#121211]/80 backdrop:backdrop-blur-md"
    >
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClick={handleStageClick}
        className="relative flex h-full w-full items-center justify-center overflow-hidden select-none touch-none"
      >
        {viewer.loading ? (
          <div className="flex flex-col items-center gap-2 text-white/80">
            <Loader2 size={26} className="animate-spin" />
            <p className="text-[12px]">正在载入原图…</p>
          </div>
        ) : (
          <img
            ref={imgRef}
            src={viewer.src}
            alt={viewer.name || '图片预览'}
            draggable={false}
            onLoad={(event) =>
              setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
            }
            onDoubleClick={handleDoubleClick}
            style={{
              width: fit.w || undefined,
              height: fit.h || undefined,
              transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
              transition: smooth && !reduced ? 'transform 220ms cubic-bezier(0.22,1,0.36,1)' : 'none',
            }}
            className={`max-w-none rounded-lg shadow-[0_28px_72px_rgba(0,0,0,0.45)] will-change-transform ${
              natural.w ? 'opacity-100' : 'opacity-0'
            } ${view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          />
        )}

        <div
          onClick={(event) => event.stopPropagation()}
          className="absolute right-3 top-3 z-10 flex items-center gap-0.5 rounded-xl bg-[#121211]/70 p-1 backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => {
              setSmooth(!reduced)
              zoomTo(view.scale / 1.25)
            }}
            disabled={viewer.loading || view.scale <= 1}
            aria-label="缩小"
            title="缩小"
            className={toolButton}
          >
            <ZoomOut size={15} />
          </button>
          <span className="min-w-[46px] text-center font-mono text-[11.5px] text-white tabular-nums">
            {Math.round(view.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => {
              setSmooth(!reduced)
              zoomTo(view.scale * 1.25)
            }}
            disabled={viewer.loading || view.scale >= maxScale}
            aria-label="放大"
            title="放大"
            className={toolButton}
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            onClick={() => {
              setSmooth(!reduced)
              zoomTo(view.scale > 1.02 ? 1 : Math.max(1, oneToOne))
            }}
            disabled={viewer.loading}
            title="原始像素 / 适应窗口"
            className="h-7 rounded-lg px-2 text-[11.5px] font-medium text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40"
          >
            {view.scale > 1.02 ? '适应' : '1:1'}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? '退出全屏' : '全屏'}
            title={fullscreen ? '退出全屏' : '全屏'}
            className={toolButton}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button type="button" onClick={onClose} aria-label="关闭预览" title="关闭（Esc）" className={toolButton}>
            <X size={15} />
          </button>
        </div>

        {!viewer.loading && natural.w > 0 && (
          <div className="pointer-events-none absolute bottom-3 left-3 max-w-[70vw] rounded-xl bg-[#121211]/70 px-3 py-1.5 text-[11.5px] text-white/85 backdrop-blur-md">
            <p className="truncate font-medium">{viewer.name}</p>
            <p className="font-mono text-[11px] text-white/65">
              {natural.w} × {natural.h}
              {viewer.downscaled ? ' · 已按 4096px 预览' : ' · 滚轮 / 双击缩放，拖拽平移'}
            </p>
          </div>
        )}
      </div>
    </dialog>
  )
}

export default function LanTransferTool({ isActive = true }: { isActive?: boolean }) {
  if (platform.kind !== 'electron') {
    return <MobileLanTransferTool />
  }
  return <DesktopLanTransferTool isActive={isActive} />
}

function DesktopLanTransferTool({ isActive = true }: { isActive?: boolean }) {
  const api = platform.native
  const available = platform.kind === 'electron' && Boolean(api?.lanStart)
  const { showToast } = useToast()

  const [filter, setFilter] = useState<FilterMode>('all')
  const [selectedPeerId, setSelectedPeerId] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<LanStatus>({ running: false, url: null })
  const [qr, setQr] = useState('')
  const [starting, setStarting] = useState(false)
  const [autoCopy, setAutoCopy] = useState(true)
  const [inbox, setInbox] = useState<LanInboxEntry[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string | null | undefined>>({})
  const [freshId, setFreshId] = useState<string | null>(null)
  const [outbox, setOutbox] = useState<LanOutboxEntry[]>([])
  const [peers, setPeers] = useState<LanPeer[]>([])
  const [draft, setDraft] = useState('')
  const [dropPhase, setDropPhase] = useState<DragDropPhase>('idle')
  const [dropCount, setDropCount] = useState(0)
  const [viewer, setViewer] = useState<ViewerState | null>(null)
  const [qrZoomOpen, setQrZoomOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editingText, setEditingText] = useState<EditingTextState | null>(null)
  const [urlCopied, setUrlCopied] = useState(false)

  const composerRef = useRef<HTMLTextAreaElement>(null)
  const dragDepth = useRef(0)
  const dropTimer = useRef<number | null>(null)
  const urlCopyTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (dropTimer.current !== null) window.clearTimeout(dropTimer.current)
      if (urlCopyTimer.current !== null) window.clearTimeout(urlCopyTimer.current)
    },
    [],
  )

  // FLIP 物理位移动画用的位置快照
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map())

  const captureRects = useCallback(() => {
    const map = new Map<string, DOMRect>()
    itemRefs.current.forEach((el, key) => {
      map.set(key, el.getBoundingClientRect())
    })
    prevRectsRef.current = map
  }, [])

  const refreshPeers = useCallback(() => {
    const pending = api?.lanPeers?.()
    if (!pending) return
    pending.then((list) => setPeers(list)).catch(() => { })
  }, [api])

  const renamePeer = useCallback(
    async (id: string, alias: string) => {
      const next = await api?.lanPeerRename?.(id, alias)
      if (next) setPeers(next)
    },
    [api],
  )

  const removePeer = useCallback(
    async (id: string) => {
      const next = await api?.lanPeerRemove?.(id)
      if (!next) return
      setPeers(next)
      // 正筛着这台设备时把它移除，收件流要退回「全部设备」，否则会停在空列表上
      setSelectedPeerId((prev) => (prev === id ? 'all' : prev))
    },
    [api],
  )

  const deviceListRef = useRef<HTMLDivElement>(null)
  const deviceListId = useId()
  const reducedMotion = Boolean(useReducedMotion())
  // 只有设备增删才会改变行的几何；在线状态与选中项变化不影响量测
  const rulerVersion = useMemo(() => peers.map((peer) => peer.id).join(','), [peers])
  const rulerMetrics = useDeviceRuler(deviceListRef, rulerVersion, reducedMotion)
  const rulerItems = useMemo<RulerItem[]>(
    () => [
      { key: 'all', online: false, selected: selectedPeerId === 'all' },
      ...peers.map((peer) => ({ key: peer.id, online: peer.online, selected: selectedPeerId === peer.id })),
    ],
    [peers, selectedPeerId],
  )

  // 进入工具就开启服务，离开就停止；发出去的列表只属于这一次会话
  useEffect(() => {
    if (!available || !api) return
    let alive = true
    setStarting(true)
    api
      .lanStart!()
      .then((next) => alive && setStatus(next))
      .catch(() => alive && showToast('无法开启局域网服务', 'error'))
      .finally(() => alive && setStarting(false))
    api.lanInboxList?.().then((list) => alive && setInbox(list)).catch(() => { })
    api.lanOutboxList?.().then((list) => alive && setOutbox(list)).catch(() => { })
    const off = api.onLanInboxReceived?.((entry) => {
      if (!alive) return
      captureRects()
      setInbox((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)])
      setFreshId(`in:${entry.id}`)
      refreshPeers()
      showToast('收到一条新内容')
    })
    return () => {
      alive = false
      off?.()
      void api.lanStop?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available])

  useEffect(() => {
    if (!available || !isActive) return
    refreshPeers()
    const timer = window.setInterval(refreshPeers, 3000)
    return () => window.clearInterval(timer)
  }, [available, isActive, refreshPeers])

  useEffect(() => {
    if (!isActive || viewer || qrZoomOpen || editOpen) return
    const frame = window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [isActive, viewer, qrZoomOpen, editOpen])

  useEffect(() => {
    if (!freshId) return
    const timer = window.setTimeout(() => setFreshId(null), 1300)
    return () => window.clearTimeout(timer)
  }, [freshId])

  useEffect(() => {
    if (!available) return
    api?.lanSetAutoCopy?.(autoCopy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCopy, available])

  // 多行发送框随输入自动伸缩高度
  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`
  }, [draft])

  useEffect(() => {
    if (!status.url) return setQr('')
    let cancelled = false
    QRCode.toDataURL(status.url, {
      width: 392,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#11151C', light: '#FFFFFF' },
    })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(''))
    return () => {
      cancelled = true
    }
  }, [status.url])

  /* 图片缩略图按需并发取（同时最多 3 个在途） */
  useEffect(() => {
    if (!available || !api?.lanInboxThumb) return
    const liveIds = new Set(inbox.map((entry) => entry.id))
    let cancelled = false
    setThumbs((prev) => {
      const next: Record<string, string | null | undefined> = {}
      for (const id of Object.keys(prev)) if (liveIds.has(id)) next[id] = prev[id]
      return next
    })

    const requested = new Set(Object.keys(thumbs))
    const pending = inbox.filter(
      (entry) => entry.kind === 'file' && entry.mime.startsWith('image/') && !requested.has(entry.id),
    )
    if (pending.length === 0) return
    const CONCURRENCY = 3
    let cursor = 0
    const worker = async () => {
      while (!cancelled && cursor < pending.length) {
        const entry = pending[cursor++]
        setThumbs((prev) => ({ ...prev, [entry.id]: undefined }))
        try {
          const url = await api!.lanInboxThumb!(entry.id)
          if (!cancelled) setThumbs((prev) => ({ ...prev, [entry.id]: url }))
        } catch {
          if (!cancelled) setThumbs((prev) => ({ ...prev, [entry.id]: null }))
        }
      }
    }
    for (let i = 0; i < Math.min(CONCURRENCY, pending.length); i++) void worker()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox])

  const copyLanUrl = async () => {
    if (!status.url) return
    const ok = await copyText(status.url)
    if (!ok) {
      showToast('复制地址失败', 'error')
      return
    }
    setUrlCopied(true)
    if (urlCopyTimer.current !== null) window.clearTimeout(urlCopyTimer.current)
    urlCopyTimer.current = window.setTimeout(() => setUrlCopied(false), 1500)
    showToast('已复制完整局域网地址')
  }

  const regenerate = async () => {
    setStarting(true)
    try {
      if (api?.lanRotateToken) {
        setStatus(await api.lanRotateToken())
      } else if (api?.lanStop && api.lanStart) {
        await api.lanStop()
        setStatus(await api.lanStart())
      } else {
        return
      }
      showToast('已刷新访问口令，旧地址立即失效')
    } catch {
      showToast('刷新失败', 'error')
    } finally {
      setStarting(false)
    }
  }

  const copyInbox = async (entry: LanInboxEntry) => {
    const ok = await api?.lanInboxCopy?.(entry.id)
    if (!ok) {
      showToast('这条内容无法复制', 'error')
      return false
    }
    return true
  }

  const deleteInbox = async (id: string) => {
    if (await api?.lanInboxDelete?.(id)) {
      captureRects()
      setInbox((prev) => prev.filter((item) => item.id !== id))
      setThumbs((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
  }

  const removeOutbox = async (id: string) => {
    if (!api?.lanOutboxRemove) return
    captureRects()
    setOutbox(await api.lanOutboxRemove(id))
  }

  const addFiles = async (paths: string[]) => {
    if (paths.length === 0 || !api?.lanOutboxAddFiles) return
    captureRects()
    setOutbox(await api.lanOutboxAddFiles(paths))
  }

  const handleDrop = async (paths: string[]) => {
    if (dropTimer.current !== null) window.clearTimeout(dropTimer.current)
    setDropCount(paths.length)
    if (paths.length === 0) {
      setDropPhase('failed')
      showToast('未能读取拖入文件的本地路径，请从文件管理器拖入文件', 'error')
      dropTimer.current = window.setTimeout(() => setDropPhase('idle'), 1200)
      return
    }
    setDropPhase('sending')
    try {
      await addFiles(paths)
      setDropPhase('done')
    } catch {
      setDropPhase('failed')
    }
    dropTimer.current = window.setTimeout(() => setDropPhase('idle'), 1100)
  }

  const openPreview = async (entry: LanInboxEntry) => {
    if (entry.kind !== 'file') return
    const name = entry.name
    if (!api?.lanInboxImage) {
      const thumb = thumbs[entry.id]
      if (thumb) setViewer({ id: entry.id, name, src: thumb, loading: false, downscaled: false })
      return
    }
    setViewer({ id: entry.id, name, src: '', loading: true, downscaled: false })
    try {
      const payload = await api.lanInboxImage(entry.id)
      if (!payload) {
        setViewer(null)
        showToast('这张图片无法预览', 'error')
        return
      }
      setViewer((prev) =>
        prev && prev.id === entry.id
          ? { ...prev, src: payload.dataUrl, loading: false, downscaled: payload.downscaled }
          : prev,
      )
    } catch {
      setViewer(null)
      showToast('读取原图失败', 'error')
    }
  }

  const openTextEditor = (entry: UnifiedEntry) => {
    if (entry.dir === 'in' && entry.inbox?.kind === 'text') {
      setEditingText({
        dir: 'in',
        id: entry.inbox.id,
        meta: `来自 ${inboxPeerLabel(entry.inbox)} · ${formatDateTime(entry.inbox.receivedAt)}`,
        draft: entry.inbox.text,
      })
      setEditOpen(true)
      return
    }
    if (entry.dir === 'out' && entry.outbox?.kind === 'text') {
      setEditingText({
        dir: 'out',
        id: entry.outbox.id,
        meta: `发往 全部设备 · ${formatDateTime(entry.outbox.addedAt)}`,
        draft: entry.outbox.text,
      })
      setEditOpen(true)
    }
  }

  const saveTextEdit = async () => {
    if (!editingText) return
    const value = editingText.draft.trim()
    if (!value) {
      showToast('文字内容不能为空', 'error')
      return
    }
    if (editingText.dir === 'in') {
      const updated = await api?.lanInboxUpdateText?.(editingText.id, value)
      setInbox((prev) =>
        prev.map((item) =>
          item.id === editingText.id && item.kind === 'text'
            ? updated ?? { ...item, text: value, edited: true }
            : item,
        ),
      )
    } else {
      const nextList = await api?.lanOutboxUpdateText?.(editingText.id, value)
      if (nextList) {
        setOutbox(nextList)
      } else {
        setOutbox((prev) =>
          prev.map((item) =>
            item.id === editingText.id && item.kind === 'text'
              ? { ...item, text: value, edited: true }
              : item,
          ),
        )
      }
    }
    setEditOpen(false)
    showToast('文字内容已保存')
  }

  const sendText = async () => {
    const value = draft.trim()
    if (!value || !api?.lanOutboxAddText) return
    captureRects()
    setOutbox(await api.lanOutboxAddText(value))
    setDraft('')
  }

  const clearCurrent = () => {
    captureRects()
    if (filter === 'all' || filter === 'in') {
      void api?.lanInboxClear?.()
      setInbox([])
      setThumbs({})
    }
    if (filter === 'all' || filter === 'out') {
      void api?.lanOutboxClear?.()
      setOutbox([])
    }
  }

  // 收件条目上的 peerId -> 设备显示名（备注优先）；设备已被移除时退回条目上的名字快照
  const peerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const peer of peers) map.set(peer.id, peerLabel(peer))
    return map
  }, [peers])

  const inboxPeerLabel = useCallback(
    (entry: LanInboxEntry) =>
      (entry.peerId ? peerNameById.get(entry.peerId) : undefined) ?? entry.peerName ?? '未知设备',
    [peerNameById],
  )

  // 每台设备的收件条数，用于左栏设备列表徽章
  const peerEntryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of inbox) {
      if (!item.peerId) continue
      counts.set(item.peerId, (counts.get(item.peerId) ?? 0) + 1)
    }
    return counts
  }, [inbox])

  // 合并收发并按方向、设备、关键词筛选
  const entries = useMemo<UnifiedEntry[]>(() => {
    const inItems: UnifiedEntry[] = inbox.map((item) => ({
      key: `in:${item.id}`,
      dir: 'in',
      timestamp: item.receivedAt,
      inbox: item,
    }))
    const outItems: UnifiedEntry[] = outbox.map((item) => ({
      key: `out:${item.id}`,
      dir: 'out',
      timestamp: item.addedAt,
      outbox: item,
    }))

    let merged: UnifiedEntry[]
    if (filter === 'in') merged = inItems
    else if (filter === 'out') merged = outItems
    else merged = [...inItems, ...outItems].sort((a, b) => b.timestamp - a.timestamp)

    const kw = query.trim().toLowerCase()
    return merged.filter((entry) => {
      if (selectedPeerId !== 'all') {
        if (entry.dir !== 'in' || entry.inbox?.peerId !== selectedPeerId) return false
      }
      if (kw) {
        const item = entry.dir === 'in' ? entry.inbox! : entry.outbox!
        const peerName = entry.dir === 'in' && entry.inbox ? inboxPeerLabel(entry.inbox) : ''
        const hay = `${item.kind === 'text' ? item.text : item.name} ${peerName}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      return true
    })
  }, [inbox, outbox, filter, selectedPeerId, query, inboxPeerLabel])

  // 按「今天 / 昨天 / 更早」归组
  const groupedEntries = useMemo(() => {
    const groups: { label: string; items: UnifiedEntry[] }[] = []
    for (const entry of entries) {
      const label = getDateGroup(entry.timestamp)
      const last = groups[groups.length - 1]
      if (last && last.label === label) last.items.push(entry)
      else groups.push({ label, items: [entry] })
    }
    return groups
  }, [entries])

  // FLIP 物理位移播放
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current
    if (prevRects.size === 0) return

    let enterOrder = 0
    entries.forEach((entry) => {
      const el = itemRefs.current.get(entry.key)
      if (!el) return
      const prev = prevRects.get(entry.key)
      if (prev) {
        const next = el.getBoundingClientRect()
        const dy = prev.top - next.top
        if (Math.abs(dy) > 0.5) {
          el.style.transition = 'none'
          el.style.transform = `translateY(${dy}px)`
          void el.getBoundingClientRect()
          el.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)'
          el.style.transform = 'translateY(0)'
          const cleanup = () => {
            el.style.transition = ''
            el.style.transform = ''
          }
          el.addEventListener('transitionend', cleanup, { once: true })
        }
      } else {
        el.animate(
          [
            { opacity: 0, transform: 'translateY(8px) scale(0.98)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
          {
            duration: 260,
            delay: Math.min(enterOrder++ * 25, 100),
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          },
        )
      }
    })
    prevRectsRef.current = new Map()
  }, [entries])

  const onlinePeerCount = useMemo(() => peers.filter((p) => p.online).length, [peers])
  const parsedUrl = useMemo(() => (status.url ? splitLanUrl(status.url) : null), [status.url])

  const filterOptions = useMemo(
    () => [
      { value: 'all' as const, label: `全部 ${inbox.length + outbox.length}` },
      { value: 'in' as const, label: `收到 ${inbox.length}` },
      { value: 'out' as const, label: `发出 ${outbox.length}` },
    ],
    [inbox.length, outbox.length],
  )

  if (!available) {
    return (
      <ToolShell icon={ArrowUpFromLine} title="局域网互传">
        <div className="p-6 max-w-xl mx-auto">
          <ToolNotice tone="info" icon={FileWarning}>
            局域网互传需要运行在 devNotes 桌面版中。
          </ToolNotice>
        </div>
      </ToolShell>
    )
  }

  return (
    <ToolShell
      icon={ArrowUpFromLine}
      title="局域网互传"
      scroll={false}
      badge={
        <StatusShimmerPill
          text={status.running ? '服务在线' : starting ? '启动中' : '未开启'}
          color={status.running ? 'var(--cf-jade)' : 'var(--cf-ochre)'}
          busy={starting}
        />
      }
    >
      <div
        className="relative flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden"
        onDragEnter={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return
          e.preventDefault()
          dragDepth.current += 1
          if (dropPhase === 'idle' || dropPhase === 'done' || dropPhase === 'failed') {
            setDropCount(e.dataTransfer.items?.length ?? 0)
            setDropPhase('armed')
          }
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0 && dropPhase === 'armed') setDropPhase('idle')
        }}
        onDrop={(e) => {
          e.preventDefault()
          dragDepth.current = 0
          void handleDrop(api?.filePathsFromFiles?.(Array.from(e.dataTransfer.files ?? [])) ?? [])
        }}
      >
        <DragDropOverlay phase={dropPhase} count={dropCount} />

        {/*
          独立双栏悬浮胶囊布局：按自身容器宽度（@container）而非视口断点响应，
          左侧工具二级列表展开时（~760-850px）收紧左栏到 252px 给传输流留足宽度，
          收起工具列表或大屏时（>=960px）展开到 292px。
        */}
        <div className="@container flex-1 min-h-0 w-full overflow-hidden">
          <div className="mx-auto grid h-full w-full max-w-[1220px] grid-cols-1 gap-3.5 overflow-y-auto px-3.5 py-3 @[680px]:grid-cols-[252px_minmax(0,1fr)] @[680px]:overflow-hidden @[960px]:grid-cols-[292px_minmax(0,1fr)] @[960px]:gap-4 @[960px]:px-5">
            {/* 左栏悬浮胶囊 */}
            <aside className="flex min-h-0 flex-col gap-3 rounded-[20px] border border-line bg-sheet/92 p-3.5 shadow-float @[680px]:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {/* 1. 扫码即传卡片 */}
              <button
                type="button"
                onClick={() => qr && setQrZoomOpen(true)}
                disabled={!qr}
                title={qr ? '点击放大二维码' : '等待服务开启'}
                className="group/qr flex w-full items-center gap-2.5 rounded-[14px] border border-line bg-sheet p-2.5 text-left transition-all duration-200 ease-[var(--ease)] hover:-translate-y-0.5 hover:border-cobalt-line hover:shadow-tile disabled:cursor-default disabled:hover:translate-y-0"
              >
                <div className="relative flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-[10px] border border-line bg-white p-1">
                  {qr ? (
                    <img
                      src={qr}
                      alt="局域网互传连接二维码"
                      className="block h-full w-full"
                      draggable={false}
                    />
                  ) : (
                    <span className="text-center text-[10px] leading-tight text-ink-muted">
                      {starting ? '启动中' : '未连接'}
                    </span>
                  )}
                  {qr && (
                    <span className="absolute -bottom-1 -right-1 flex h-4.5 w-4.5 items-center justify-center rounded-[6px] bg-ink text-white opacity-0 scale-90 transition-all duration-200 group-hover/qr:opacity-100 group-hover/qr:scale-100">
                      <Maximize2 size={9} />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[13px] font-semibold text-ink">扫码即传</h2>
                  <p className="mt-0.5 text-[11px] leading-[1.45] text-ink-muted">
                    同局域网扫码互传图片、文件与文字
                  </p>
                </div>
              </button>

              {/* 2. 单行局域网地址卡片：不换行、不截断、隐藏粗糙滚动条、点击即复制 */}
              <div className="flex flex-col gap-2 rounded-[14px] border border-cobalt-line bg-cobalt-wash/55 p-2.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-ink-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-cobalt shadow-[0_0_0_3px_rgba(59,91,217,0.16)]" />
                    局域网地址
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={!status.url}
                      onClick={() => void copyLanUrl()}
                      className="h-6 bg-sheet px-1.5 text-[11px]"
                    >
                      {urlCopied ? <Check size={10.5} className="text-jade" /> : <Copy size={10.5} />}
                      <span>{urlCopied ? '已复制' : '复制'}</span>
                    </Button>
                    <Tooltip content="刷新随机口令（旧地址立即失效）">
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={starting}
                        onClick={() => void regenerate()}
                        className="h-6 bg-sheet px-1.5 text-[11px]"
                      >
                        <RefreshCw size={10.5} className={starting ? 'animate-spin' : ''} />
                        <span>刷新</span>
                      </Button>
                    </Tooltip>
                  </div>
                </div>

                {status.url && parsedUrl ? (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => void copyLanUrl()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void copyLanUrl()
                      }
                    }}
                    title={`${status.url}（点击复制）`}
                    className="w-full cursor-pointer overflow-x-auto rounded-[9px] border border-line bg-sheet px-2.5 py-1.5 shadow-well transition-colors hover:border-cobalt-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    <code className="block whitespace-nowrap font-mono text-[10.8px] font-medium tracking-tight text-ink select-all">
                      <span className="text-ink-muted font-normal">{parsedUrl.scheme}</span>
                      <span>{parsedUrl.middle}</span>
                      <span className="font-semibold text-cobalt">{parsedUrl.token}</span>
                      <span>{parsedUrl.tail}</span>
                    </code>
                  </div>
                ) : (
                  <p className="rounded-[9px] border border-line bg-sheet/80 px-2.5 py-1.5 text-[11px] text-ink-muted">
                    请确认电脑已连接 Wi-Fi
                  </p>
                )}
              </div>

              {/* 3. 已接入设备筛选列表 */}
              <div className="flex min-h-0 flex-1 flex-col gap-1.5">
                <div className="flex items-center justify-between px-1 text-[11px] font-semibold text-ink-muted">
                  <span>已接入设备</span>
                  <span>{peers.length > 0 ? `${peers.length} 台` : '暂无'}</span>
                </div>

                <div className="flex min-h-0 flex-1 gap-1">
                  {/* 整行吸附：proximity 让手势滚动保持顺滑，停靠时再由 scrollend 对齐到整行 */}
                  <div
                    id={deviceListId}
                    ref={deviceListRef}
                    role="region"
                    aria-label="已接入设备"
                    tabIndex={0}
                    className="relative flex min-w-0 flex-1 flex-col gap-1 snap-y snap-proximity overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-cobalt/30 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {/* 全部设备选项 */}
                    <button
                      type="button"
                      data-ruler-row="all"
                      onClick={() => {
                        captureRects()
                        setSelectedPeerId('all')
                      }}
                      className={`flex w-full snap-start items-center gap-2 rounded-[11px] border px-2 py-1.5 text-left transition-all duration-150 ${
                        selectedPeerId === 'all'
                          ? 'border-cobalt-line bg-sheet shadow-tile'
                          : 'border-transparent hover:bg-wash/80'
                      }`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] ${
                          selectedPeerId === 'all'
                            ? 'bg-cobalt-wash text-cobalt'
                            : 'bg-wash text-ink-muted'
                        }`}
                      >
                        <LayoutGrid size={13} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] font-medium text-ink">全部设备</p>
                        <p className="truncate font-mono text-[10px] text-ink-muted">
                          {onlinePeerCount > 0
                            ? `${onlinePeerCount} 台在线`
                            : peers.length > 0
                              ? `共 ${peers.length} 台设备`
                              : '等待扫码连接'}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                          selectedPeerId === 'all'
                            ? 'bg-cobalt-wash text-cobalt'
                            : 'bg-wash text-ink-muted'
                        }`}
                      >
                        {inbox.length + outbox.length}
                      </span>
                    </button>

                    {peers.map((peer) => {
                      const Icon = deviceIcon(peer.kind)
                      const active = selectedPeerId === peer.id
                      const count = peerEntryCounts.get(peer.id) ?? 0
                      return (
                        <div
                          key={peer.id}
                          data-ruler-row={peer.id}
                          className={`group/dev flex snap-start items-center gap-0.5 rounded-[11px] border pr-1 transition-all duration-150 ${
                            active
                              ? 'border-cobalt-line bg-sheet shadow-tile'
                              : 'border-transparent hover:bg-wash/80'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              captureRects()
                              setSelectedPeerId(active ? 'all' : peer.id)
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                          >
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] ${
                                active ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted'
                              }`}
                            >
                              <Icon size={13} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-[12px] font-medium text-ink">
                                  {peerLabel(peer)}
                                </span>
                                {peer.online && (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-jade"
                                    title="在线"
                                  />
                                )}
                              </div>
                              <p className="truncate font-mono text-[10px] text-ink-muted">
                                {peer.ip}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                active ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted'
                              }`}
                            >
                              {count}
                            </span>
                          </button>

                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                aria-label={`查看 ${peerLabel(peer)} 设备详情`}
                                title="设备详情"
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] text-ink-muted opacity-55 transition-opacity hover:bg-wash-strong hover:text-ink hover:opacity-100"
                              >
                                <Info size={12} />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent align="start" side="right" className="w-auto p-0">
                              <PeerDetail
                                peer={peer}
                                onRename={(alias) => void renamePeer(peer.id, alias)}
                                onRemove={() => void removePeer(peer.id)}
                              />
                            </PopoverContent>
                          </Popover>
                        </div>
                      )
                    })}
                  </div>
                  <DeviceRuler
                    scrollerRef={deviceListRef}
                    scrollerId={deviceListId}
                    metrics={rulerMetrics}
                    items={rulerItems}
                    reducedMotion={reducedMotion}
                  />
                </div>
              </div>

              {/* 4. 底部固定设置行：收到自动复制 */}
              <div className="mt-auto flex shrink-0 items-center justify-between gap-2 rounded-[11px] border border-line bg-wash/75 px-2.5 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-medium text-ink">收到自动复制</p>
                  <p className="truncate text-[10.5px] text-ink-muted">新内容自动写入剪贴板</p>
                </div>
                <Switch checked={autoCopy} onChange={setAutoCopy} ariaLabel="收到自动复制" />
              </div>
            </aside>

            {/* 右栏悬浮胶囊：筛选条 + 传输流 + 两层发送区 */}
            <main className="@container/stream flex min-h-[460px] flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/92 shadow-float @[680px]:min-h-0">
              {/* 顶部工具栏：单行紧凑不折行 */}
              <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3.5 py-2.5">
                <SpringSegmented
                  value={filter}
                  options={filterOptions}
                  motion="liquid"
                  size="sm"
                  ariaLabel="筛选传输记录"
                  className="shrink-0"
                  onChange={(next) => {
                    captureRects()
                    setFilter(next)
                  }}
                />

                <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
                  <ToolbarSearch
                    value={query}
                    onChange={setQuery}
                    placeholder="搜索文字或文件名…"
                    ariaLabel="搜索互传记录"
                    className="min-w-[110px] max-w-[210px] flex-1"
                  />
                  {entries.length > 0 && (
                    <InlineConfirm
                      label="清空"
                      confirmLabel="确认清空"
                      onConfirm={clearCurrent}
                      className="shrink-0 !h-8 [&_.ic-trigger]:!px-3 [&_.ic-trigger]:!text-[12px] [&_.ic-confirm-btn]:!h-6 [&_.ic-cancel-btn]:!h-6"
                    />
                  )}
                </div>
              </div>

              {/* 按日期分组的无外框传输流 */}
              <div
                ref={listRef}
                className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-2 [scrollbar-gutter:stable]"
              >
                {entries.length === 0 ? (
                  <div className="flex h-full min-h-[260px] items-center justify-center py-4">
                    <BreathingEmptyState
                      icon={ArrowDownToLine}
                      title={
                        query.trim() || selectedPeerId !== 'all'
                          ? '没有匹配的互传记录'
                          : filter === 'out'
                            ? '还没有发出的内容'
                            : '还没有收到内容'
                      }
                      hint={
                        query.trim() || selectedPeerId !== 'all'
                          ? '试试清空搜索词或切换回「全部设备」'
                          : '对方扫码即可上传图片、文件或文字；也可以在下方直接发送'
                      }
                      className="border-0 bg-transparent shadow-none"
                    />
                  </div>
                ) : (
                  groupedEntries.map((group) => (
                    <div key={group.label} className="mb-2">
                      <div className="px-2 pb-1 pt-2 text-[11px] font-semibold tracking-wide text-ink-muted">
                        {group.label}
                      </div>
                      <div className="flex flex-col gap-0.5">
                        {group.items.map((entry) => (
                          <div
                            key={entry.key}
                            ref={(el) => {
                              if (el) itemRefs.current.set(entry.key, el)
                              else itemRefs.current.delete(entry.key)
                            }}
                          >
                            <TransferRow
                              entry={entry}
                              thumb={entry.inbox ? thumbs[entry.inbox.id] : undefined}
                              fresh={freshId === entry.key}
                              peerName={entry.inbox ? inboxPeerLabel(entry.inbox) : undefined}
                              onEdit={
                                (entry.dir === 'in' && entry.inbox?.kind === 'text') ||
                                (entry.dir === 'out' && entry.outbox?.kind === 'text')
                                  ? () => openTextEditor(entry)
                                  : undefined
                              }
                              onCopy={
                                entry.dir === 'in' && entry.inbox
                                  ? () => copyInbox(entry.inbox!)
                                  : entry.outbox && entry.outbox.kind === 'text'
                                    ? () => {
                                        const txt =
                                          entry.outbox!.kind === 'text' ? entry.outbox!.text : ''
                                        return copyText(txt)
                                      }
                                    : undefined
                              }
                              onReveal={
                                entry.dir === 'in' && entry.inbox
                                  ? () => void api?.lanInboxReveal?.(entry.inbox!.id)
                                  : undefined
                              }
                              onPreview={
                                entry.dir === 'in' && entry.inbox
                                  ? () => void openPreview(entry.inbox!)
                                  : undefined
                              }
                              onDelete={() => {
                                if (entry.dir === 'in' && entry.inbox) void deleteInbox(entry.inbox.id)
                                else if (entry.outbox) void removeOutbox(entry.outbox.id)
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* 底部两层现代发送区：提示语按流容器宽按需显示，绝不折行 */}
              <div className="shrink-0 border-t border-line-soft bg-wash/45 px-3.5 py-2.5">
                <div className="rounded-[15px] border border-line-strong bg-sheet px-3 pb-2 pt-2.5 shadow-tile transition-all duration-200 focus-within:border-cobalt focus-within:ring-2 focus-within:ring-cobalt/15">
                  <textarea
                    ref={composerRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        void sendText()
                      }
                    }}
                    placeholder="输入文字发送给已连接设备，或将任意文件拖入窗口…"
                    className="block max-h-[112px] min-h-[24px] w-full resize-none border-0 bg-transparent px-0.5 text-[13.5px] leading-[1.55] text-ink placeholder:text-faint focus:outline-none"
                  />
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-line-soft pt-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        className="shrink-0 whitespace-nowrap"
                        onClick={async () => {
                          if (!api?.lanOutboxPick) return
                          captureRects()
                          setOutbox(await api.lanOutboxPick())
                        }}
                      >
                        <Plus size={12.5} />
                        <span>添加文件</span>
                      </Button>
                      <span className="hidden whitespace-nowrap text-[11px] text-ink-muted @[560px]/stream:inline">
                        支持拖拽图片或文件
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="hidden whitespace-nowrap text-[11px] text-ink-muted @[640px]/stream:inline">
                        Enter 发送 · Shift+Enter 换行
                      </span>
                      <Button
                        variant="default"
                        size="xs"
                        onClick={() => void sendText()}
                        disabled={!draft.trim()}
                        className="shrink-0 whitespace-nowrap px-3"
                      >
                        <span>发送</span>
                        <Send size={12} />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </main>
          </div>
        </div>

        {/* 原图预览 */}
        {viewer && <ImageViewer viewer={viewer} onClose={() => setViewer(null)} />}

        {/* 文字编辑弹窗：开关态与数据分离，退场动画期间保留副标题与正文内容避免高度塌陷跳动 */}
        <Dialog open={editOpen} onOpenChange={setEditOpen}>
          <DialogContent className="max-w-[540px] border-line bg-glass-strong p-0 overflow-hidden">
            <div className="border-b border-line-soft px-5 py-3.5">
              <DialogTitle className="text-[14.5px] font-semibold text-ink">
                编辑文字内容
              </DialogTitle>
              <p className="mt-0.5 min-h-[17px] text-[11.5px] text-ink-muted">
                {editingText?.meta ?? ''}
              </p>
            </div>
            <div className="px-5 py-4">
              <Textarea
                value={editingText?.draft ?? ''}
                onChange={(e) =>
                  setEditingText((prev) => (prev ? { ...prev, draft: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void saveTextEdit()
                  }
                }}
                rows={8}
                className="min-h-[200px] text-[13.5px] leading-[1.65]"
                placeholder="输入文字内容…"
              />
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line-soft bg-wash/60 px-5 py-3">
              <span className="font-mono text-[11.5px] text-ink-muted tabular-nums">
                {editingText?.draft.length ?? 0} 字 · Cmd/Ctrl + Enter 保存
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    if (!editingText) return
                    const ok = await copyText(editingText.draft)
                    if (ok) showToast('已复制全文')
                  }}
                >
                  复制全文
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!editingText?.draft.trim()}
                  onClick={() => void saveTextEdit()}
                >
                  保存修改
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 放大扫码窗 */}
        <Dialog open={qrZoomOpen && Boolean(qr)} onOpenChange={setQrZoomOpen}>
          <DialogContent className="w-auto max-w-[380px] border-line bg-glass-strong p-5">
            <DialogTitle className="text-center text-sm font-semibold text-ink">
              手机扫码连接
            </DialogTitle>
            {qr && (
              <div className="mt-3 flex flex-col items-center gap-3">
                <div className="rounded-[14px] border border-line bg-white p-3 shadow-tile">
                  <img src={qr} alt="局域网扫码连接" className="block h-[220px] w-[220px]" />
                </div>
                {status.url && (
                  <button
                    type="button"
                    onClick={() => void copyLanUrl()}
                    title="点击复制完整地址"
                    className="w-full max-w-[320px] overflow-x-auto whitespace-nowrap rounded-[10px] border border-cobalt-line bg-cobalt-wash/70 px-3 py-2 text-center font-mono text-[11.5px] font-medium text-ink transition-colors hover:bg-cobalt-wash"
                  >
                    {status.url}
                  </button>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ToolShell>
  )
}
