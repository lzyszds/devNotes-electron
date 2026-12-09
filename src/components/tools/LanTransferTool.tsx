import { platform } from '../../platform'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Check,
  Copy,
  FileWarning,
  FolderOpen,
  HelpCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  Smartphone,
  Tablet,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger, Switch, ToolNotice, ToolShell } from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'
import { copyText } from '../../utils/clipboard'

type FilterMode = 'all' | 'in' | 'out'

interface UnifiedEntry {
  key: string
  dir: 'in' | 'out'
  timestamp: number
  inbox?: LanInboxEntry
  outbox?: LanOutboxEntry
}

/** 危险操作原地二次确认：首次点击变为「确认？」红胶囊，2.2s 未确认自动复原 */
function ArmedTextButton({
  label,
  confirmLabel = '确认？',
  onConfirm,
}: {
  label: string
  confirmLabel?: string
  onConfirm: () => void
}) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  const handleClick = () => {
    if (!armed) {
      setArmed(true)
      timer.current = window.setTimeout(() => setArmed(false), 2200)
      return
    }
    if (timer.current !== null) window.clearTimeout(timer.current)
    setArmed(false)
    onConfirm()
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`h-7 rounded-[7px] text-[11.5px] font-medium inline-flex items-center justify-center transition-all duration-150 active:scale-95 ${armed
        ? 'px-2.5 bg-rose-600 text-white hover:bg-rose-700'
        : 'px-2.5 text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817] dark:hover:text-[#EFEFEC]'
        }`}
    >
      {armed ? confirmLabel : label}
    </button>
  )
}

/** 带物理滑动指示块的分段切换控件 */
function SlidingSegmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (next: T) => void
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null)

  const measure = useCallback(() => {
    const activeEl = btnRefs.current[value]
    if (!activeEl) return
    setIndicator({ left: activeEl.offsetLeft - 3, width: activeEl.offsetWidth })
  }, [value])

  useLayoutEffect(() => {
    measure()
  }, [measure, options])

  useEffect(() => {
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure])

  return (
    <div
      ref={trackRef}
      className="relative inline-flex p-[3px] rounded-[9px] bg-[#F2F2EE] dark:bg-[#252523] border border-[#EFEFEA] dark:border-[#242422] select-none"
    >
      {indicator && (
        <span
          className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-[6.5px] bg-white dark:bg-[#171716] shadow-[0_1px_3px_rgba(24,24,23,0.08)] transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            width: indicator.width,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el
            }}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`relative z-[1] h-[26px] px-3 rounded-[6.5px] text-[12px] whitespace-nowrap transition-colors ${active
              ? 'font-semibold text-[#181817] dark:text-[#EFEFEC]'
              : 'font-medium text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC]'
              }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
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

function getThumbToneClass(ext: string) {
  if (ext === 'PDF') return 'bg-[#FEF2F2] text-[#DC2626] dark:bg-red-950/50 dark:text-red-300'
  if (ext === 'ZIP' || ext === 'RAR' || ext === '7Z' || ext === 'TAR') {
    return 'bg-[#FFFBEB] text-[#D97706] dark:bg-amber-950/50 dark:text-amber-300'
  }
  return 'bg-[#F3F3EF] text-[#575652] dark:bg-[#272725] dark:text-[#B8B7B2]'
}

/** 单条记录缩略图：图片支持点击放大预览，其他类型以语义色徽章呈现 */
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
        onClick={onPreview}
        title="点击放大预览"
        className="group/thumb relative h-12 w-12 shrink-0 overflow-hidden rounded-[11px] border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F2F2EE] dark:bg-[#252523] cursor-zoom-in transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.06] hover:shadow-[0_6px_16px_rgba(24,24,23,0.14)]"
      >
        <img
          src={thumb}
          alt={name || '图片缩略图'}
          className="block h-full w-full object-cover"
          draggable={false}
        />
        <span className="absolute inset-0 flex items-center justify-center bg-[#181817]/45 text-[10.5px] font-semibold text-white opacity-0 transition-opacity duration-150 group-hover/thumb:opacity-100">
          预览
        </span>
      </button>
    )
  }

  return (
    <div
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[11px] font-mono text-[11px] font-bold tracking-tight ${kind === 'text'
        ? 'bg-[#F3F3EF] text-[#575652] dark:bg-[#272725] dark:text-[#B8B7B2]'
        : getThumbToneClass(ext)
        }`}
    >
      {kind === 'text' ? 'TXT' : ext || 'FILE'}
    </div>
  )
}

/** 设备面板里的一行「标签 + 值」；值为空就不占位 */
function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  if (!value) return null
  return (
    <div className="flex items-start gap-3 py-1">
      <dt className="w-[52px] shrink-0 text-[11.5px] text-[#93928D]">{label}</dt>
      <dd
        className={`min-w-0 flex-1 break-words text-[12px] leading-snug text-[#181817] dark:text-[#EFEFEC] ${mono ? 'font-mono text-[11.5px]' : ''
          }`}
      >
        {value}
      </dd>
    </div>
  )
}

/** 对端设备详情：点设备胶囊后弹出 */
function PeerDetail({ peer }: { peer: LanPeer }) {
  const Icon = deviceIcon(peer.kind)
  return (
    <div className="w-[320px] p-3">
      <div className="flex items-center gap-2.5 border-b border-[#EFEFEA] dark:border-[#242422] pb-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[#F3F3EF] text-[#181817] dark:bg-[#252523] dark:text-[#EFEFEC]">
          <Icon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
            {peer.name}
          </p>
          <p className="text-[11px] text-[#93928D]">
            {DEVICE_LABEL[peer.kind]} · {peer.named ? '对方填写' : '自动识别'}
          </p>
        </div>
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${peer.online ? 'bg-[#16A34A]' : 'bg-[#C9C8C3]'}`}
          title={peer.online ? '在线' : '离线'}
        />
      </div>
      <dl className="mt-2">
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
    </div>
  )
}

/** 已接入设备胶囊：在线点 + 图标 + 名字 + IP，点开看详情 */
function PeerChip({ peer }: { peer: LanPeer }) {
  const Icon = deviceIcon(peer.kind)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-full border border-[#E5E5DF] bg-white px-2 text-[12px] text-[#181817] transition-colors hover:border-[#C9C8C3] dark:border-[#2D2D2A] dark:bg-[#171716] dark:text-[#EFEFEC] dark:hover:border-[#3A3A37]"
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${peer.online ? 'bg-[#16A34A]' : 'bg-[#C9C8C3]'}`}
          />
          <Icon size={12.5} className="shrink-0 text-[#64635F] dark:text-[#A1A09A]" />
          <span className="truncate">{peer.name}</span>
          <span className="shrink-0 font-mono text-[11px] text-[#93928D]">{peer.ip}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <PeerDetail peer={peer} />
      </PopoverContent>
    </Popover>
  )
}

/* ------------------------------------------------------------------ *
 * 拖拽遮罩：armed（已锁定 / 蓄力）→ sending（吸收中）→ done / failed
 * ------------------------------------------------------------------ */

type DropPhase = 'idle' | 'armed' | 'sending' | 'done' | 'failed'

const DROP_TEXT: Record<Exclude<DropPhase, 'idle'>, { title: string; hint: string }> = {
  armed: { title: '松手即可发送', hint: '文件会出现在对方的「从电脑获取」里' },
  sending: { title: '正在发送…', hint: '加入发送列表' },
  done: { title: '已加入发送列表', hint: '对方刷新页面即可看到' },
  failed: { title: '发送失败', hint: '文件可能已被移动或删除' },
}

const DROP_RING_R = 30
const DROP_RING_C = 2 * Math.PI * DROP_RING_R

/**
 * 全窗口拖拽遮罩。
 *
 * 以前只有一块静态半透明板，拖进来和松手之间没有任何状态变化。这里把一次拖拽
 * 拆成四拍：进场淡入 + 蓄力环走满（暗示「已锁定，可以松手」）→ 松手后圆心「按下去」
 * 再弹开、图标换成转圈 → 成功打勾 / 失败红叉 + 左右抖一下 → 淡出。
 * 全部走 transform / opacity，弹簧用 framer-motion（尊重 prefers-reduced-motion）。
 */
function DropOverlay({ phase, count }: { phase: DropPhase; count: number }) {
  const reduced = useReducedMotion()
  const text = phase === 'idle' ? null : DROP_TEXT[phase]
  const spring = reduced ? { duration: 0.01 } : { type: 'spring' as const, stiffness: 320, damping: 24 }
  const quick = { duration: reduced ? 0.01 : 0.14 }

  return (
    <AnimatePresence>
      {phase !== 'idle' && text && (
        <motion.div
          key="lan-drop-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.01 : 0.18 }}
          className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#181817]/35 bg-white/85 backdrop-blur-xs dark:border-white/35 dark:bg-[#171716]/85"
        >
          <motion.div
            initial={{ scale: 0.9, y: 6 }}
            animate={{
              scale: 1,
              y: 0,
              x: phase === 'failed' && !reduced ? [0, -9, 9, -5, 5, 0] : 0,
            }}
            exit={{ scale: 0.96, y: 4 }}
            transition={spring}
            className="relative flex h-[76px] w-[76px] items-center justify-center"
          >
            {/* 蓄力环：从 0 走到满，之后一直保持「锁定」 */}
            <svg
              viewBox="0 0 76 76"
              aria-hidden="true"
              className="absolute inset-0 h-full w-full -rotate-90 text-[#181817] dark:text-[#EFEFEC]"
            >
              <circle
                cx="38"
                cy="38"
                r={DROP_RING_R}
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.14"
                strokeWidth="3"
              />
              <motion.circle
                cx="38"
                cy="38"
                r={DROP_RING_R}
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={DROP_RING_C}
                initial={{ strokeDashoffset: DROP_RING_C }}
                animate={{ strokeDashoffset: 0 }}
                transition={{ duration: reduced ? 0.01 : 0.55, ease: [0.22, 1, 0.36, 1] }}
              />
            </svg>
            {/* 圆心：锁定时往里收（按压感），松手后弹回原尺寸 */}
            <motion.span
              animate={{ scale: phase === 'armed' ? 0.92 : 1 }}
              transition={spring}
              className={`flex h-12 w-12 items-center justify-center rounded-full ${phase === 'failed'
                ? 'bg-rose-600 text-white'
                : phase === 'done'
                  ? 'bg-[#15803D] text-white'
                  : 'bg-[#181817] text-white dark:bg-[#EFEFEC] dark:text-[#171716]'
                }`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={phase}
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.6 }}
                  transition={quick}
                >
                  {phase === 'sending' ? (
                    <Loader2 size={20} className="animate-spin" />
                  ) : phase === 'done' ? (
                    <Check size={20} strokeWidth={2.5} />
                  ) : phase === 'failed' ? (
                    <AlertCircle size={20} />
                  ) : (
                    <UploadCloud size={20} />
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.span>
          </motion.div>

          <div className="text-center">
            <p className="text-[14px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
              {text.title}
              {phase === 'armed' && count > 1 ? `（${count} 个文件）` : ''}
            </p>
            <p className="mt-0.5 text-[12px] text-[#64635F] dark:text-[#A1A09A]">{text.hint}</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** 列表单行（带原地复制反馈） */
function TransferRow({
  entry,
  thumb,
  fresh,
  peerName,
  onCopy,
  onReveal,
  onPreview,
  onDelete,
}: {
  entry: UnifiedEntry
  thumb: string | null | undefined
  fresh: boolean
  /** 收件条目的来源设备名；老数据没有 peerId 时为空 */
  peerName?: string
  onCopy?: () => Promise<boolean>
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

  return (
    <div
      className={`flex items-center gap-3.5 px-2.5 py-3 mb-1 rounded-xl border transition-colors duration-150 ${fresh
        ? 'bg-[#ECFDF5] border-[#BBF7D0] dark:bg-emerald-950/30 dark:border-emerald-800/40'
        : 'border-transparent hover:bg-[#F8F8F6] dark:hover:bg-[#1E1E1C] hover:border-[#EFEFEA] dark:hover:border-[#242422]'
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
        {item.kind === 'file' ? (
          <p className="truncate text-[13.5px] font-medium text-[#181817] dark:text-[#EFEFEC] leading-snug">
            {item.name}
          </p>
        ) : (
          <p className="line-clamp-2 break-words text-[13.5px] font-medium text-[#181817] dark:text-[#EFEFEC] leading-[1.5]">
            {item.text}
          </p>
        )}

        <div className="mt-1 flex items-center gap-2 font-mono text-[11.5px] text-[#64635F] dark:text-[#A1A09A] tabular-nums">
          <span
            className={`max-w-[160px] truncate px-1.5 py-[1px] rounded-[5px] font-sans text-[10.5px] font-semibold ${entry.dir === 'in'
              // 发送方向用强调色。dark: 变体全仓已删（切工具页永不命中），这里一并去掉，不再换成别的冷色
              ? 'bg-cobalt-wash text-cobalt-deep'
              : 'bg-[#F2F2EE] text-[#64635F] dark:bg-[#252523] dark:text-[#A1A09A]'
              }`}
          >
            {entry.dir === 'in' ? `来自 ${peerName ?? '未知设备'}` : '已发出'}
          </span>
          {item.kind === 'file' ? (
            <span>{formatSize(item.size)}</span>
          ) : (
            <span>{item.text.length} 字</span>
          )}
          <span>·</span>
          <span>{formatTime(entry.dir === 'in' ? entry.inbox!.receivedAt : entry.outbox!.addedAt)}</span>
          {entry.dir === 'out' && (
            <>
              <span>·</span>
              <span className="font-sans">等待设备获取</span>
            </>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isImage && onPreview && (
          <button
            type="button"
            onClick={onPreview}
            className="h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817] dark:hover:text-[#EFEFEC] transition-colors active:scale-95"
          >
            预览
          </button>
        )}
        {entry.dir === 'in' && item.kind === 'file' && onReveal && (
          <Tooltip content="在文件夹中显示">
            <button
              type="button"
              onClick={onReveal}
              className="h-7 px-2 rounded-[7px] text-[11.5px] font-medium text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817] dark:hover:text-[#EFEFEC] inline-flex items-center gap-1 transition-colors active:scale-95"
            >
              <FolderOpen size={13} />
              <span className="hidden sm:inline">目录</span>
            </button>
          </Tooltip>
        )}
        {onCopy && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={`h-7 px-2.5 rounded-[7px] text-[11.5px] font-medium inline-flex items-center gap-1 transition-all active:scale-95 ${copied
              ? 'bg-[#ECFDF5] text-[#15803D] dark:bg-emerald-950/50 dark:text-emerald-400'
              : 'text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817] dark:hover:text-[#EFEFEC]'
              }`}
          >
            {copied ? <Check size={12} strokeWidth={2.5} /> : null}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        )}
        <ArmedTextButton
          label={entry.dir === 'in' ? '删除' : '撤回'}
          onConfirm={onDelete}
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

/**
 * 原图查看器。
 *
 * 以前预览直接拿 160px 缩略图放大到 90vw，糊是必然的，也没有任何缩放手段。
 * 这里改成原图（见主进程 readInboxImage）+ 自己管缩放：
 * - 舞台用原生 <dialog> showModal()：遮罩、焦点锁定、Esc、关闭后焦点归位都交给浏览器；
 * - 缩放只改 transform，滚轮 / 捏合以光标（或两指中点）为不动点；
 * - 「1:1」= 原始像素（naturalWidth / 适应宽度），双击在「适应」与「1:1」之间切；
 * - 滚轮监听必须自己挂 { passive: false }：React 的 onWheel 在根上是 passive 的，
 *   preventDefault 会被浏览器无视，页面会跟着一起滚。
 */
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
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [stage, setStage] = useState({ w: 0, h: 0 })
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const [smooth, setSmooth] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  // 手势状态放 ref：pointermove 每帧都读，写进 state 会把整棵树重渲染一遍
  const viewRef = useRef(view)
  viewRef.current = view
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const pinch = useRef<{ dist: number; scale: number } | null>(null)
  const moved = useRef(false)

  /* 舞台尺寸：窗口缩放 / 全屏切换都要重新算「适应」 */
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /* showModal 提供模态语义；卸载时顺手退出全屏，避免全屏元素被摘掉后卡住 */
  useEffect(() => {
    const node = dialogRef.current
    if (!node) return
    if (!node.open) node.showModal()
    return () => {
      if (node.open) node.close()
      if (document.fullscreenElement) void document.exitFullscreen()
    }
  }, [])

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  /** 适应窗口的显示尺寸：比窗口小就按原始像素，比窗口大才等比缩到能看全 */
  const fit = useMemo(() => {
    if (!natural.w || !natural.h || !stage.w || !stage.h) return { w: 0, h: 0, ratio: 1 }
    const ratio = Math.min(stage.w / natural.w, stage.h / natural.h, 1)
    return { w: natural.w * ratio, h: natural.h * ratio, ratio }
  }, [natural, stage])
  /** scale = 1 时的显示尺寸放大多少倍就是原始像素 */
  const oneToOne = fit.ratio > 0 ? 1 / fit.ratio : 1
  const maxScale = Math.min(12, Math.max(4, oneToOne * 1.5))

  const clampOffset = useCallback(
    (next: { x: number; y: number }, scale: number) => {
      // 图比舞台小的时候没有可拖的余量，强制归中，避免把图拖跑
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
        // 以 anchor（相对舞台中心）为不动点：同一个图上像素缩放前后落在同一屏幕位置
        const raw = { x: ax - (ax - prev.x) * ratio, y: ay - (ay - prev.y) * ratio }
        return { scale, ...clampOffset(raw, scale) }
      })
    },
    [maxScale, clampOffset],
  )
  const zoomRef = useRef(zoomTo)
  zoomRef.current = zoomTo

  /* 滚轮缩放：自己挂非 passive 监听（原因见组件注释） */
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
      // 触控板捏合带 ctrlKey 且 deltaY 很小；鼠标滚轮一格约 100，行模式再放大一点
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
      /*
       * 确认是拖拽之后才捕获指针：pointerdown 就捕获的话，浏览器会把 click /
       * dblclick 的 target 一并改成舞台，双击缩放就再也收不到了。
       */
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    current.x = event.clientX
    current.y = event.clientY
    // 没放大时不让拖：否则误触会把图拖走，用户以为图丢了
    if (viewRef.current.scale <= 1) return
    setView((prev) => ({ ...prev, ...clampOffset({ x: prev.x + dx, y: prev.y + dy }, prev.scale) }))
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    if (drag.current?.id === event.pointerId) drag.current = null
  }

  /** 点舞台空白处关闭；刚拖完松手的那一下不算点击 */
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
      onClose={onClose}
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
            className={`max-w-none rounded-lg shadow-[0_28px_72px_rgba(0,0,0,0.45)] will-change-transform ${natural.w ? 'opacity-100' : 'opacity-0'
              } ${view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          />
        )}

        {/* 右上角工具条：缩小 / 百分比 / 放大 / 1:1 / 全屏 / 关闭 */}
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

        {/* 左下角：文件名 + 原始像素尺寸；被降采样过时明说 */}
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
  const api = platform.native
  const available = !!api?.lanStart
  const { showToast } = useToast()

  const [filter, setFilter] = useState<FilterMode>('all')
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
  const [dropPhase, setDropPhase] = useState<DropPhase>('idle')
  const [dropCount, setDropCount] = useState(0)
  const [urlCopied, setUrlCopied] = useState(false)
  const [viewer, setViewer] = useState<ViewerState | null>(null)
  const [qrZoomOpen, setQrZoomOpen] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  // 拖拽进出计数：子元素之间移动会连着触发 enter/leave，只看最后一个 leave 会提前收遮罩
  const dragDepth = useRef(0)
  const dropTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (dropTimer.current !== null) window.clearTimeout(dropTimer.current)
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
    // 老版本主进程没有这个接口：可选链短路后不能直接 .then
    const pending = api?.lanPeers?.()
    if (!pending) return
    pending.then((list) => setPeers(list)).catch(() => { })
  }, [api])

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
      // 新内容可能来自一台刚连上的设备，立刻把设备列表补上（否则要等下一轮轮询）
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

  /*
   * 对端设备列表：工具可见时每 3s 刷一次。
   *
   * 落地页自己每 2s 轮询一次 /state，所以设备一连上、名字一改，这里最多 3s 就跟上；
   * 收到新内容的那一刻还会额外补刷一次（见上面的 onLanInboxReceived）。
   */
  useEffect(() => {
    if (!available || !isActive) return
    refreshPeers()
    const timer = window.setInterval(refreshPeers, 3000)
    return () => window.clearInterval(timer)
  }, [available, isActive, refreshPeers])

  /*
   * 进入页面自动聚焦底部输入框。
   *
   * 工具是 Keep-Alive 的（切走只 display:none，不卸载），autoFocus 属性只在首次挂载
   * 那一刻生效，所以这里跟着 isActive 走：切回来也能直接打字。
   * 有弹层（预览 / 扫码窗）开着时不抢焦点，否则会把焦点从弹层里拽出来。
   */
  useEffect(() => {
    if (!isActive || viewer || qrZoomOpen) return
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [isActive, viewer, qrZoomOpen])

  useEffect(() => {
    if (!freshId) return
    const timer = window.setTimeout(() => setFreshId(null), 1300)
    return () => window.clearTimeout(timer)
  }, [freshId])

  useEffect(() => {
    api?.lanSetAutoCopy?.(autoCopy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCopy, available])

  useEffect(() => {
    if (!status.url) return setQr('')
    let cancelled = false
    QRCode.toDataURL(status.url, {
      width: 392,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#181817', light: '#FFFFFF' },
    })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(''))
    return () => {
      cancelled = true
    }
  }, [status.url])

  /*
   * 图片缩略图按需取一次。
   *
   * 以前对整箱图片一次性并发 IPC：主进程每张都要 nativeImage 解码原图再缩放，
   * 收件箱满（上限 200 条）时会瞬间解码上百张 → 主进程峰值几百 MB。
   * 这里改成同一时刻最多 3 个在途（和笔记/图片工具的并发口径一致），
   * 同时顺手把已经从收件箱淘汰的 id 从 thumbs 里剔掉 —— 否则列表裁了、
   * 缩略图 dataUrl 还留在 state 里常驻。
   */
  useEffect(() => {
    if (!api?.lanInboxThumb) return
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

  // Esc 关闭放大的二维码（原图预览走原生 <dialog>，Esc 由浏览器自己处理）
  useEffect(() => {
    if (!qrZoomOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQrZoomOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [qrZoomOpen])

  /*
   * 换配对令牌。
   *
   * 主进程只换 URL 里的令牌、不重启服务，端口和已连上的设备都不受影响；
   * 老版本主进程没有这个接口时退回「停服务再开」，效果一样（旧码失效）。
   */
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
      showToast('已更换配对地址，旧地址立即失效')
    } catch {
      showToast('更换失败', 'error')
    } finally {
      setStarting(false)
    }
  }

  const handleCopyUrl = async () => {
    if (!status.url) return
    const ok = await copyText(status.url)
    if (!ok) return
    setUrlCopied(true)
    window.setTimeout(() => setUrlCopied(false), 1400)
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

  /** 拖拽松手：先亮「吸收中」，等主进程把文件登记进发件箱再给成功 / 失败反馈 */
  const handleDrop = async (paths: string[]) => {
    if (dropTimer.current !== null) window.clearTimeout(dropTimer.current)
    setDropCount(paths.length)
    if (paths.length === 0) {
      setDropPhase('failed')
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

  /**
   * 打开原图预览。
   *
   * 缩略图只有 160px，放大看必然糊；预览改成按需向主进程要原图（见 readInboxImage）。
   * 老版本主进程没有该接口时退回缩略图，至少还能看。
   */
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
      // 期间用户可能已经关掉预览或切到另一张：只更新还是同一张的那一个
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

  // 合并收发为统一时间线，供「全部 / 收到 / 发出」丝滑筛选
  const entries = useMemo<UnifiedEntry[]>(() => {
    const inItems: UnifiedEntry[] = inbox.map((item) => ({
      key: `in:${item.id}`,
      dir: 'in',
      timestamp: item.receivedAt,
      inbox: item,
    }))
    const outItems: UnifiedEntry[] = outbox.map((item, index) => ({
      key: `out:${item.id}`,
      dir: 'out',
      // outbox 服务端列表已按最新在前排序，用递减时间保持顺序
      timestamp: Date.now() - index,
      outbox: item,
    }))
    if (filter === 'in') return inItems
    if (filter === 'out') return outItems
    return [...inItems, ...outItems].sort((a, b) => b.timestamp - a.timestamp)
  }, [inbox, outbox, filter])

  // FLIP 物理位移播放：保留条目平滑滑向新位置，新出现条目轻盈淡入（无卷帘裁切感、零 X 轴滚动条）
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

  // 收件条目上的 peerId → 设备名；老数据没有 peerId 时界面显示「未知设备」
  const peerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const peer of peers) map.set(peer.id, peer.name)
    return map
  }, [peers])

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
      <ToolShell icon={ArrowUpFromLine} title="局域网互传" showHeader={false}>
        <div className="p-6 max-w-xl mx-auto">
          <ToolNotice tone="info" icon={FileWarning}>
            局域网互传需要运行在 devNotes 桌面版中。
          </ToolNotice>
        </div>
      </ToolShell>
    )
  }

  return (
    <ToolShell icon={ArrowUpFromLine} title="局域网互传" scroll={false} showHeader={false}>
      <div
        className="relative flex-1 min-h-0 flex flex-col items-center bg-white/45 dark:bg-[#17171645] overflow-hidden"
        onDragEnter={(e) => {
          // 只认文件拖拽：拖文字 / 链接进来不该弹遮罩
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
          // 与 onDragEnter 对称：非文件拖拽没有计数，别把文件拖拽的深度减掉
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
        {/* 全局拖拽遮罩：锁定 → 吸收 → 成功 / 失败 */}
        <DropOverlay phase={dropPhase} count={dropCount} />

        <div className="w-full max-w-[840px] h-full flex flex-col px-5 md:px-7 pt-5 pb-5 min-h-0">
          {/* 1. 顶部柔和暖灰扫码连接横幅 */}
          <header className="flex flex-wrap items-center justify-between gap-4 py-2">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={() => qr && setQrZoomOpen(true)}
                disabled={!qr}
                title={qr ? '点击放大二维码' : '等待服务开启'}
                className="h-18 w-18 p-1.5 rounded-[11px] bg-white border border-[#E2E2DC] shadow-[0_2px_6px_rgba(24,24,23,0.06)] shrink-0 flex items-center justify-center transition-transform duration-200 hover:scale-105 disabled:opacity-60 disabled:cursor-default"
              >
                {qr ? (
                  <img
                    src={qr}
                    alt="局域网互传连接二维码"
                    className="block h-full w-full"
                    draggable={false}
                  />
                ) : (
                  <span className="text-[10px] text-[#93928D] text-center leading-tight">
                    {starting ? '启动中' : '未连接'}
                  </span>
                )}
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
                    扫码即传
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 h-5 px-2 rounded-full text-[11px] font-semibold border ${status.running
                      ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#15803D] dark:bg-emerald-950/50 dark:border-emerald-800/40 dark:text-emerald-400'
                      : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/40 dark:text-amber-300'
                      }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${status.running ? 'bg-[#16A34A]' : 'bg-amber-500'
                        }`}
                    />
                    <span>{status.running ? '服务在线' : '未开启'}</span>
                  </span>
                </div>

                {status.url ? (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className={`h-6 px-2 rounded-md border font-mono text-[11.5px] inline-flex items-center gap-1.5 transition-colors max-w-[260px] ${urlCopied
                        ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#15803D] dark:bg-emerald-950/50 dark:border-emerald-800/40 dark:text-emerald-400'
                        : 'bg-white dark:bg-[#171716] border-[#E5E5DF] dark:border-[#2D2D2A] text-[#64635F] dark:text-[#A1A09A] hover:text-[#181817] dark:hover:text-[#EFEFEC]'
                        }`}
                    >
                      <span className="truncate">{status.url}</span>
                      {urlCopied ? <Check size={11} /> : <Copy size={11} className="shrink-0 opacity-70" />}
                    </button>
                    <Tooltip content="更换配对地址（旧地址立即失效）">
                      <button
                        type="button"
                        onClick={() => void regenerate()}
                        disabled={starting}
                        aria-label="更换配对地址"
                        className="h-6 w-6 rounded-md inline-flex items-center justify-center text-[#64635F] dark:text-[#A1A09A] hover:bg-[#EAEAE4] dark:hover:bg-[#2E2E2B] hover:text-[#181817] dark:hover:text-[#EFEFEC] transition-colors"
                      >
                        <RefreshCw size={12} className={starting ? 'animate-spin' : ''} />
                      </button>
                    </Tooltip>
                  </div>
                ) : (
                  <p className="mt-1 text-[11.5px] text-[#93928D]">
                    请确认电脑已连接 Wi‑Fi
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0">
              <Switch
                checked={autoCopy}
                onChange={setAutoCopy}
                label={
                  <span className="text-[12.5px] font-medium text-[#64635F] dark:text-[#A1A09A]">
                    收到自动复制
                  </span>
                }
              />
            </div>
          </header>

          {/* 1.5 已接入的设备：名字 / IP / 系统 / 浏览器，点胶囊看详情 */}
          <div className="flex flex-wrap items-center gap-1.5 pt-3 shrink-0">
            <span className="mr-1 text-[11.5px] text-[#93928D]">
              {peers.length > 0 ? `已接入 ${peers.length} 台设备` : '还没有设备扫码'}
            </span>
            {peers.map((peer) => (
              <PeerChip key={peer.id} peer={peer} />
            ))}
          </div>

          {/* 2. 中间滑动分段筛选条 */}
          <div className="flex items-center justify-between gap-3 pt-4 pb-3 border-b border-[#EFEFEA] dark:border-[#242422] shrink-0">
            <SlidingSegmented
              value={filter}
              options={filterOptions}
              onChange={(next) => {
                captureRects()
                setFilter(next)
              }}
            />

            {entries.length > 0 && (
              <ArmedTextButton label="清空记录" confirmLabel="确定清空？" onConfirm={clearCurrent} />
            )}
          </div>

          {/* 3. 无外框单列传输流（零 X 轴滚动条 + FLIP 物理位移） */}
          <div
            ref={listRef}
            className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-2 [scrollbar-gutter:stable]"
          >
            {entries.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6 text-[#93928D]">
                <ArrowDownToLine size={20} className="mb-2.5 opacity-60" />
                <p className="text-[13px] font-medium text-[#64635F] dark:text-[#A1A09A]">
                  {filter === 'out' ? '还没有发出的内容' : '还没有收到内容'}
                </p>
                <p className="mt-1 text-[11.5px] text-[#93928D]">
                  对方扫码即可上传图片、文件或文字；也可以在下方直接发送
                </p>
              </div>
            ) : (
              entries.map((entry) => (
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
                    peerName={
                      entry.inbox?.peerId ? peerNameById.get(entry.inbox.peerId) : undefined
                    }
                    onCopy={
                      entry.dir === 'in' && entry.inbox
                        ? () => copyInbox(entry.inbox!)
                        : entry.outbox && entry.outbox.kind === 'text'
                          ? () => {
                            const txt = entry.outbox!.kind === 'text' ? entry.outbox!.text : ''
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
              ))
            )}
          </div>

          {/* 4. 底部扎实贴底发送栏 */}
          <div className="mt-2.5 flex items-center gap-2 p-2 rounded-[14px] border border-[#E5E5DF] dark:border-[#2D2D2A] bg-[#F8F8F6] dark:bg-[#1E1E1C] focus-within:border-[#181817] dark:focus-within:border-[#EFEFEC] focus-within:bg-white dark:focus-within:bg-[#171716] transition-colors shrink-0">
            <button
              type="button"
              onClick={async () => {
                if (!api?.lanOutboxPick) return
                captureRects()
                setOutbox(await api.lanOutboxPick())
              }}
              className="h-8 px-3 rounded-lg bg-white dark:bg-[#252523] border border-[#E5E5DF] dark:border-[#2D2D2A] text-[12px] font-medium text-[#181817] dark:text-[#EFEFEC] hover:bg-[#F2F2EE] dark:hover:bg-[#2E2E2B] transition-colors active:scale-95 shrink-0"
            >
              选文件
            </button>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void sendText()
                }
              }}
              placeholder="输入文字按回车发送，或将任意文件拖入窗口…"
              className="flex-1 min-w-0 h-8 px-1 bg-transparent border-none outline-none text-[13.5px] text-[#181817] dark:text-[#EFEFEC] placeholder:text-[#93928D]"
            />
            <button
              type="button"
              onClick={() => void sendText()}
              disabled={!draft.trim()}
              className="h-8 px-3.5 rounded-lg bg-gradient-to-b from-[#272725] to-[#171716] dark:from-white dark:to-[#E7E7E3] text-white dark:text-[#171716] text-[12.5px] font-medium inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(24,24,23,0.16)] transition-transform active:scale-95 disabled:opacity-35 disabled:pointer-events-none shrink-0"
            >
              <Send size={12.5} />
              <span>发送</span>
            </button>
          </div>
        </div>

        {/* 原图预览：原生 <dialog> 进 top layer，不需要 Portal */}
        {viewer && <ImageViewer viewer={viewer} onClose={() => setViewer(null)} />}

        {/* 放大扫码窗：走 Portal 挂到 body 全屏居中 */}
        {qrZoomOpen &&
          qr &&
          createPortal(
            <div
              onClick={() => setQrZoomOpen(false)}
              className="fixed inset-0 z-[90] flex items-center justify-center bg-[#121211]/60 backdrop-blur-sm p-8 cursor-pointer animate-in fade-in-0 duration-150"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="p-5 rounded-2xl bg-white shadow-[0_28px_72px_rgba(0,0,0,0.35)] flex flex-col items-center gap-3 cursor-default animate-in zoom-in-95 duration-200"
              >
                <img src={qr} alt="局域网扫码连接" className="w-[240px] h-[240px] block" />
                {status.url && (
                  <span className="font-mono text-[12px] text-[#64635F]">{status.url}</span>
                )}
              </div>
            </div>,
            document.body,
          )}
      </div>
    </ToolShell>
  )
}
