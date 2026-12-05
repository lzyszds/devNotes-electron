import { platform } from '../../platform'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  FileWarning,
  FolderOpen,
  RefreshCw,
  Send,
  UploadCloud,
} from 'lucide-react'
import { Switch, ToolNotice, ToolShell } from '../ui'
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

/** 列表单行（带原地复制反馈） */
function TransferRow({
  entry,
  thumb,
  fresh,
  onCopy,
  onReveal,
  onPreview,
  onDelete,
}: {
  entry: UnifiedEntry
  thumb: string | null | undefined
  fresh: boolean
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
        onPreview={isImage && thumb ? onPreview : undefined}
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
            className={`px-1.5 py-[1px] rounded-[5px] font-sans text-[10.5px] font-semibold ${entry.dir === 'in'
              ? 'bg-[#EEF4FF] text-[#3B5BDB] dark:bg-blue-950/50 dark:text-blue-300'
              : 'bg-[#F2F2EE] text-[#64635F] dark:bg-[#252523] dark:text-[#A1A09A]'
              }`}
          >
            {entry.dir === 'in' ? '来自手机' : '发给手机'}
          </span>
          {item.kind === 'file' ? (
            <span>{formatSize(item.size)}</span>
          ) : (
            <span>{item.text.length} 字</span>
          )}
          {entry.dir === 'in' && entry.inbox && (
            <>
              <span>·</span>
              <span>{formatTime(entry.inbox.receivedAt)}</span>
            </>
          )}
          {entry.dir === 'out' && (
            <>
              <span>·</span>
              <span className="font-sans">待手机获取</span>
            </>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {isImage && thumb && onPreview && (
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

export default function LanTransferTool() {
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
  const [draft, setDraft] = useState('')
  const [dragging, setDragging] = useState(false)
  const [urlCopied, setUrlCopied] = useState(false)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [qrZoomOpen, setQrZoomOpen] = useState(false)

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

  // Esc 关闭纯图 Lightbox 或放大二维码
  useEffect(() => {
    if (!lightboxSrc && !qrZoomOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxSrc(null)
        setQrZoomOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxSrc, qrZoomOpen])

  const regenerate = async () => {
    if (!api?.lanStop || !api.lanStart) return
    setStarting(true)
    try {
      await api.lanStop()
      setStatus(await api.lanStart())
      showToast('已生成新的二维码，旧码已失效')
    } catch {
      showToast('重新生成失败', 'error')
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
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return
          setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void addFiles(api?.filePathsFromFiles?.(Array.from(e.dataTransfer.files ?? [])) ?? [])
        }}
      >
        {/* 全局拖拽文件吸附遮罩 */}
        {dragging && (
          <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-[#181817]/40 dark:border-white/40 bg-white/85 dark:bg-[#171716]/85 backdrop-blur-xs flex flex-col items-center justify-center gap-2">
            <UploadCloud size={28} className="text-[#181817] dark:text-[#EFEFEC]" />
            <p className="text-[14px] font-semibold text-[#181817] dark:text-[#EFEFEC]">
              松手即可发送文件给手机
            </p>
          </div>
        )}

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
                    手机扫码即传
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
                    <Tooltip content="重新生成二维码">
                      <button
                        type="button"
                        onClick={() => void regenerate()}
                        disabled={starting}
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
                  {filter === 'out' ? '还没有发给手机的内容' : '还没有收到内容'}
                </p>
                <p className="mt-1 text-[11.5px] text-[#93928D]">
                  手机扫码即可上传图片、文件或文字；也可以在下方直接发给手机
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
                      entry.dir === 'in' && entry.inbox && thumbs[entry.inbox.id]
                        ? () => setLightboxSrc(thumbs[entry.inbox!.id]!)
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
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void sendText()
                }
              }}
              placeholder="输入文字按回车发给手机，或将任意文件拖入窗口…"
              className="flex-1 min-w-0 h-8 px-1 bg-transparent border-none outline-none text-[13.5px] text-[#181817] dark:text-[#EFEFEC] placeholder:text-[#93928D]"
            />
            <button
              type="button"
              onClick={() => void sendText()}
              disabled={!draft.trim()}
              className="h-8 px-3.5 rounded-lg bg-gradient-to-b from-[#272725] to-[#171716] dark:from-white dark:to-[#E7E7E3] text-white dark:text-[#171716] text-[12.5px] font-medium inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(24,24,23,0.16)] transition-transform active:scale-95 disabled:opacity-35 disabled:pointer-events-none shrink-0"
            >
              <Send size={12.5} />
              <span>发给手机</span>
            </button>
          </div>
        </div>

        {/* 极简纯图 Lightbox：走 Portal 挂到 body，确保全屏居中遮罩不被侧栏/transform 裁切 */}
        {lightboxSrc &&
          createPortal(
            <div
              onClick={() => setLightboxSrc(null)}
              className="fixed inset-0 z-[90] flex items-center justify-center bg-[#121211]/75 backdrop-blur-md p-8 cursor-zoom-out animate-in fade-in-0 duration-150"
            >
              <img
                src={lightboxSrc}
                alt="大图预览"
                onClick={(e) => e.stopPropagation()}
                className="max-w-[90vw] max-h-[84vh] rounded-xl shadow-[0_28px_72px_rgba(0,0,0,0.45)] cursor-default animate-in zoom-in-95 duration-200"
              />
            </div>,
            document.body,
          )}

        {/* 放大扫码窗：同样走 Portal 挂到 body 全屏居中 */}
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
