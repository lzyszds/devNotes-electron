import { platform } from '../../platform'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Check,
  ChevronRight,
  ClipboardList,
  ClipboardPaste,
  Copy,
  Eye,
  File,
  Paperclip,
  Pencil,
  QrCode,
  Search,
  Send,
  Trash2,
  Wifi,
  X,
} from 'lucide-react'
import Tooltip from '../ui/Tooltip'
import { confirmAction } from '../ui/ConfirmDialog'
import { LiquidDropzone } from '@/components/ui'
import { copyText } from '../../utils/clipboard'

/**
 * 剪贴板历史 + 快捷局域网互传面板。
 *
 * 与草稿纸共用分流入口（main.tsx 按 `?clipboard=1`），不挂 App 的 Provider。
 *
 * - 「剪贴板」页：选中一条 = 写进系统剪贴板 + 模拟 ⌘V；每条均支持一键互传到局域网。
 * - 「局域网互传」页：无需切到主窗口工具页，直接粘贴/输入文字、选文件或拖拽发送，并查看最近收发。
 */

type PanelTab = 'clipboard' | 'lan'

interface MiniLanFeedItem {
  key: string
  dir: 'in' | 'out'
  timestamp: number
  inbox?: LanInboxEntry
  outbox?: LanOutboxEntry
}

/** 列表里每条摘要显示多少字符，超出省略（不影响复制/粘贴/互传的完整内容） */
const PREVIEW_LENGTH = 200

/** 虚拟滚动的固定行高：条目 / 日期分组标题。高度统一才好按偏移算可视范围 */
const ENTRY_H = 44
const HEADER_H = 32
/** 可视区上下各多渲染几条，滚动时不露白边 */
const OVERSCAN = 6

function relativeTime(at: number): string {
  const diff = Date.now() - at
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/** 某天的唯一标识（本地时区），用于分组 */
function dayKey(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** 分组标题：今天 / 昨天 / M月D日 / YYYY年M月D日 */
function dayLabel(at: number): string {
  const d = new Date(at)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round((today - that) / 86_400_000)
  if (diffDays === 0) return '今天'
  if (diffDays === 1) return '昨天'
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** 按日期分组。先按时间倒序排序，否则同一天的条目若被其他日期隔开会拆成多个组 */
function groupByDate(
  entries: ClipboardEntry[]
): { key: string; label: string; entries: ClipboardEntry[] }[] {
  const sorted = [...entries].sort((a, b) => b.at - a.at)
  const groups: { key: string; label: string; entries: ClipboardEntry[] }[] = []
  for (const entry of sorted) {
    const key = dayKey(entry.at)
    const last = groups[groups.length - 1]
    if (last && last.key === key) {
      last.entries.push(entry)
    } else {
      groups.push({ key, label: dayLabel(entry.at), entries: [entry] })
    }
  }
  return groups
}

/**
 * 识别文本是不是颜色值，是则返回色块颜色与标签。
 */
function detectColor(text: string): { swatch: string; label: string } | null {
  const t = text.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(t)) return { swatch: t, label: 'HEX' }
  if (/^#[0-9a-fA-F]{8}$/.test(t)) return { swatch: t, label: 'HEXA' }
  if (/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(t)) return { swatch: t, label: 'RGB' }
  if (/^rgba\([^)]+\)$/.test(t)) return { swatch: t, label: 'RGBA' }
  if (/^hsl\([^)]+\)$/.test(t)) return { swatch: t, label: 'HSL' }
  return null
}

/** 底部快捷键提示的键帽 */
function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded border border-notion-300 bg-sheet text-[10px] font-medium text-notion-muted shadow-[0_1px_0_rgba(0,0,0,0.04)]">
      {children}
    </kbd>
  )
}

export default function ClipboardPanel() {
  const [activeTab, setActiveTab] = useState<PanelTab>('clipboard')
  const [entries, setEntries] = useState<ClipboardEntry[]>([])
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  /** 刚注入成功的那条，给个原地反馈 */
  const [justSent, setJustSent] = useState<string | null>(null)
  /** 刚一键互传成功的那条，给个原地反馈 */
  const [lanSentId, setLanSentId] = useState<string | null>(null)
  /** 正在一键互传中的条目 id */
  const [lanSendingId, setLanSendingId] = useState<string | null>(null)
  /** 上次粘贴失败的原因，持续显示到下次成功 */
  const [failedReason, setFailedReason] = useState<string | null>(null)
  /** 底部轻量状态提示（一键互传成功/失败、粘贴发送等） */
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  /** 折叠的日期组。首次加载后默认折叠非今天，用户可手动折叠/展开任意组（含今天） */
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(() => new Set())
  /** 右键菜单状态（独立窗口不挂 App ContextMenuProvider，自带轻量浮层） */
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; entry: ClipboardEntry } | null>(null)
  /** 图片高清预览 URL（dnclip://image/<imageId> 或旧格式 imageDataUrl） */
  const [previewImgSrc, setPreviewImgSrc] = useState<string | null>(null)
  /** 图片缩略图 hover 放大预览浮层 */
  const [hoverImg, setHoverImg] = useState<{ src: string; left: number; top: number } | null>(null)
  const hoverImgTimerRef = useRef<number | null>(null)
  /** 文字条目编辑弹窗 */
  const [editingEntry, setEditingEntry] = useState<{ id: string; text: string } | null>(null)
  const [editingSaving, setEditingSaving] = useState(false)
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)

  /* ---------------- 局域网互传状态 ---------------- */
  const [lanStatus, setLanStatus] = useState<LanStatus>({ running: false, url: null })
  const [lanStarting, setLanStarting] = useState(false)
  const [lanPeers, setLanPeers] = useState<LanPeer[]>([])
  const [lanInbox, setLanInbox] = useState<LanInboxEntry[]>([])
  const [lanOutbox, setLanOutbox] = useState<LanOutboxEntry[]>([])
  const [lanDraft, setLanDraft] = useState('')
  const [lanQr, setLanQr] = useState('')
  const [qrOpen, setQrOpen] = useState(false)
  const [urlCopied, setUrlCopied] = useState(false)
  const [copiedFeedKey, setCopiedFeedKey] = useState<string | null>(null)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [dragPointer, setDragPointer] = useState<{ x: number; y: number } | null>(null)
  /** 松手后保持浮层挂载直到 LiquidDropzone 播完吸收涟漪与绿勾动画 */
  const [dropzoneBusy, setDropzoneBusy] = useState(false)

  const searchRef = useRef<HTMLInputElement>(null)
  const lanComposerRef = useRef<HTMLTextAreaElement>(null)
  const dragDepthRef = useRef(0)
  const bannerTimerRef = useRef<number | null>(null)
  const lanSentTimerRef = useRef<number | null>(null)
  const urlCopyTimerRef = useRef<number | null>(null)
  const feedCopyTimerRef = useRef<number | null>(null)
  const reducedMotion = Boolean(useReducedMotion())
  const api = platform.native

  const flashBanner = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setBanner({ tone, text })
    if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current)
    bannerTimerRef.current = window.setTimeout(() => setBanner(null), 2000)
  }, [])

  useEffect(
    () => () => {
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current)
      if (lanSentTimerRef.current !== null) window.clearTimeout(lanSentTimerRef.current)
      if (urlCopyTimerRef.current !== null) window.clearTimeout(urlCopyTimerRef.current)
      if (feedCopyTimerRef.current !== null) window.clearTimeout(feedCopyTimerRef.current)
      if (hoverImgTimerRef.current !== null) window.clearTimeout(hoverImgTimerRef.current)
    },
    [],
  )

  /* ---------------- 剪贴板数据 ---------------- */

  useEffect(() => {
    let alive = true
    let receivedUpdate = false
    const off = api?.onClipboardChanged?.((list) => {
      receivedUpdate = true
      setEntries(list)
    })
    void api?.clipboardList?.().then((list) => {
      if (alive && !receivedUpdate && list) setEntries(list)
    })
    const syncOnShow = () => {
      if (document.visibilityState !== 'visible') {
        if (hoverImgTimerRef.current !== null) window.clearTimeout(hoverImgTimerRef.current)
        hoverImgTimerRef.current = null
        setHoverImg(null)
        return
      }
      void api?.lanStatus?.().then((st) => {
        if (alive && st) setLanStatus(st)
      })
      void api?.lanPeers?.().then((ps) => {
        if (alive && ps) setLanPeers(ps)
      })
    }
    window.addEventListener('focus', syncOnShow)
    document.addEventListener('visibilitychange', syncOnShow)
    return () => {
      alive = false
      window.removeEventListener('focus', syncOnShow)
      document.removeEventListener('visibilitychange', syncOnShow)
      off?.()
    }
  }, [api])

  /* ---------------- 局域网互传数据与订阅 ---------------- */

  useEffect(() => {
    let alive = true
    void api?.lanStatus?.().then((st) => {
      if (alive && st) setLanStatus(st)
    })
    void api?.lanPeers?.().then((ps) => {
      if (alive && ps) setLanPeers(ps)
    })
    void api?.lanInboxList?.().then((list) => {
      if (alive && list) setLanInbox(list)
    })
    void api?.lanOutboxList?.().then((list) => {
      if (alive && list) setLanOutbox(list)
    })

    const offInbox = api?.onLanInboxReceived?.((entry) => {
      if (!alive) return
      setLanInbox((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)])
      void api?.lanPeers?.().then((ps) => {
        if (alive && ps) setLanPeers(ps)
      })
    })
    const offOutbox = api?.onLanOutboxChanged?.((list) => {
      if (!alive) return
      setLanOutbox(list)
    })
    return () => {
      alive = false
      offInbox?.()
      offOutbox?.()
    }
  }, [api])

  // 切到「局域网互传」页时自动确保服务在线、同步列表并轮询在线设备
  useEffect(() => {
    if (activeTab !== 'lan') {
      setQrOpen(false)
      setDraggingFiles(false)
      return
    }
    let alive = true
    const initLan = async () => {
      const current = await api?.lanStatus?.()
      if (!alive) return
      if (current?.running) {
        setLanStatus(current)
      } else if (api?.lanStart) {
        setLanStarting(true)
        try {
          const started = await api.lanStart()
          if (alive) setLanStatus(started)
        } catch {
          if (alive) flashBanner('无法开启局域网服务', 'err')
        } finally {
          if (alive) setLanStarting(false)
        }
      }
      const [ps, inboxList, outboxList] = await Promise.all([
        api?.lanPeers?.(),
        api?.lanInboxList?.(),
        api?.lanOutboxList?.(),
      ])
      if (!alive) return
      if (ps) setLanPeers(ps)
      if (inboxList) setLanInbox(inboxList)
      if (outboxList) setLanOutbox(outboxList)
    }
    void initLan()

    const timer = window.setInterval(() => {
      if (document.hidden) return
      void api?.lanPeers?.().then((ps) => {
        if (alive && ps) setLanPeers(ps)
      })
    }, 3000)

    const raf = window.requestAnimationFrame(() => lanComposerRef.current?.focus())
    return () => {
      alive = false
      window.clearInterval(timer)
      window.cancelAnimationFrame(raf)
    }
  }, [activeTab, api, flashBanner])

  // 切回剪贴板页时聚焦搜索框
  useEffect(() => {
    if (activeTab === 'clipboard') {
      const raf = window.requestAnimationFrame(() => searchRef.current?.focus())
      return () => window.cancelAnimationFrame(raf)
    }
  }, [activeTab])

  // 生成局域网连接二维码
  useEffect(() => {
    if (!lanStatus.url) {
      setLanQr('')
      return
    }
    let cancelled = false
    QRCode.toDataURL(lanStatus.url, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#191918', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setLanQr(url)
      })
      .catch(() => {
        if (!cancelled) setLanQr('')
      })
    return () => {
      cancelled = true
    }
  }, [lanStatus.url])

  const onlinePeerCount = useMemo(() => lanPeers.filter((p) => p.online).length, [lanPeers])

  const lanFeed = useMemo<MiniLanFeedItem[]>(() => {
    const inItems: MiniLanFeedItem[] = lanInbox.map((item) => ({
      key: `in:${item.id}`,
      dir: 'in',
      timestamp: item.receivedAt,
      inbox: item,
    }))
    const outItems: MiniLanFeedItem[] = lanOutbox.map((item) => ({
      key: `out:${item.id}`,
      dir: 'out',
      timestamp: item.addedAt,
      outbox: item,
    }))
    return [...inItems, ...outItems].sort((a, b) => b.timestamp - a.timestamp)
  }, [lanInbox, lanOutbox])

  /* ---------------- 剪贴板筛选与虚拟滚动 ---------------- */

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return entries
    return entries.filter(
      (entry) => entry.type === 'text' && (entry.text ?? '').toLowerCase().includes(needle)
    )
  }, [entries, query])

  const grouped = useMemo(() => groupByDate(filtered), [filtered])
  const todayKey = dayKey(Date.now())
  const isExpanded = (key: string) => query.trim() !== '' || !collapsedDays.has(key)

  const initializedRef = useRef(false)
  useEffect(() => {
    if (initializedRef.current || entries.length === 0) return
    initializedRef.current = true
    setCollapsedDays(new Set(grouped.filter((g) => g.key !== todayKey).map((g) => g.key)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries.length])

  const visibleEntries = useMemo(
    () => grouped.filter((g) => isExpanded(g.key)).flatMap((g) => g.entries),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [grouped, collapsedDays, todayKey]
  )

  type RenderItem =
    | { kind: 'header'; key: string; label: string; count: number }
    | { kind: 'entry'; entry: ClipboardEntry; index: number; headerIndex: number }
  const renderItems = useMemo<RenderItem[]>(() => {
    const items: RenderItem[] = []
    let index = 0
    for (const g of grouped) {
      const headerIndex = items.length
      items.push({ kind: 'header', key: g.key, label: g.label, count: g.entries.length })
      if (isExpanded(g.key)) {
        for (const entry of g.entries) {
          items.push({ kind: 'entry', entry, index, headerIndex })
          index++
        }
      }
    }
    return items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouped, collapsedDays, todayKey])

  const toggleGroup = (key: string) => {
    setCollapsedDays((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportH, setViewportH] = useState(0)

  useLayoutEffect(() => {
    if (activeTab !== 'clipboard') return
    const el = scrollRef.current
    if (!el) return
    const measure = () => setViewportH(el.clientHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [activeTab])

  const itemHeights = useMemo(
    () => renderItems.map((item) => (item.kind === 'header' ? HEADER_H : ENTRY_H)),
    [renderItems]
  )
  const itemOffsets = useMemo(() => {
    const offsets: number[] = []
    let acc = 0
    for (const h of itemHeights) {
      offsets.push(acc)
      acc += h
    }
    return offsets
  }, [itemHeights])
  const totalHeight = itemHeights.reduce((a, b) => a + b, 0)

  const rangeStart = useMemo(() => {
    let lo = 0
    let hi = renderItems.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (itemOffsets[mid] + itemHeights[mid] <= scrollTop) lo = mid + 1
      else hi = mid
    }
    return Math.max(0, lo - OVERSCAN)
  }, [renderItems, itemOffsets, itemHeights, scrollTop])

  const rangeEnd = useMemo(() => {
    const bottom = scrollTop + viewportH
    let lo = 0
    let hi = renderItems.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (itemOffsets[mid] < bottom) lo = mid + 1
      else hi = mid
    }
    return Math.min(renderItems.length, lo + OVERSCAN)
  }, [renderItems.length, itemOffsets, viewportH, scrollTop])

  const rows = renderItems.slice(rangeStart, rangeEnd)
  // 只补当前组的吸顶标题，不能把组首到可视区之间的上千行也挂上。
  let topPad = itemOffsets[rangeStart] ?? 0
  const firstRow = rows[0]
  if (firstRow?.kind === 'entry') {
    rows.unshift(renderItems[firstRow.headerIndex])
    topPad -= HEADER_H
  }
  const bottomPad = totalHeight - (itemOffsets[rangeEnd - 1] ?? 0) - (itemHeights[rangeEnd - 1] ?? 0)

  useEffect(() => {
    setActiveIndex((prev) =>
      prev >= visibleEntries.length ? Math.max(0, visibleEntries.length - 1) : prev
    )
  }, [visibleEntries.length])

  /* ---------------- 剪贴板动作 ---------------- */

  const pick = async (entry: ClipboardEntry) => {
    const result =
      entry.type === 'image'
        ? await api?.clipboardPasteImage?.(entry.id)
        : await api?.clipboardPaste?.({
            type: entry.type,
            text: entry.text,
            filePath: entry.filePath,
          })
    if (!result?.ok) {
      setFailedReason(result?.reason ?? 'failed')
      return
    }
    setFailedReason(null)
    setJustSent(entry.id)
  }

  const copyEntry = async (entry: ClipboardEntry) => {
    if (entry.type === 'image') {
      if (entry.imageId) {
        await api?.clipboardCopyImageById?.(entry.id)
      } else {
        await api?.clipboardCopyImage?.(entry.imageDataUrl ?? '')
      }
      flashBanner('已复制到剪贴板')
    } else if (entry.type === 'file') {
      if (api?.clipboardCopyFile) {
        const res = await api.clipboardCopyFile(entry.filePath ?? '')
        if (!res?.ok) {
          flashBanner(res?.error || '文件复制失败', 'err')
          return
        }
        flashBanner('已复制文件到剪贴板')
      } else {
        await copyText(entry.filePath ?? '')
        flashBanner('已复制文件路径')
      }
    } else {
      await copyText(entry.text ?? '')
      flashBanner('已复制到剪贴板')
    }
  }

  /** 一键将单条剪贴板内容（文字/图片/文件）发送到局域网互传 */
  const sendEntryToLan = async (entry: ClipboardEntry, e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (!api?.clipboardSendToLan || lanSendingId === entry.id) return
    setLanSendingId(entry.id)
    try {
      const res = await api.clipboardSendToLan(entry.id)
      if (!res?.ok) {
        flashBanner(res?.error || '互传发送失败', 'err')
        return
      }
      if (res.status) setLanStatus(res.status)
      if (res.outbox) setLanOutbox(res.outbox)
      setLanSentId(entry.id)
      if (lanSentTimerRef.current !== null) window.clearTimeout(lanSentTimerRef.current)
      lanSentTimerRef.current = window.setTimeout(() => setLanSentId(null), 1500)
      flashBanner('已发送到局域网互传')
    } catch {
      flashBanner('互传发送失败', 'err')
    } finally {
      setLanSendingId(null)
    }
  }

  const openImagePreview = (entry: ClipboardEntry) => {
    if (entry.type !== 'image') return
    const src = entry.imageId ? `dnclip://image/${entry.imageId}` : entry.imageDataUrl
    if (src) setPreviewImgSrc(src)
  }

  const clearHoverImg = useCallback(() => {
    if (hoverImgTimerRef.current !== null) {
      window.clearTimeout(hoverImgTimerRef.current)
      hoverImgTimerRef.current = null
    }
    setHoverImg(null)
  }, [])

  const scheduleHoverImg = (entry: ClipboardEntry, el: HTMLImageElement) => {
    if (entry.type !== 'image') return
    const src = entry.imageId ? `dnclip://image/${entry.imageId}` : entry.imageDataUrl
    if (!src) return
    if (hoverImgTimerRef.current !== null) window.clearTimeout(hoverImgTimerRef.current)
    const rect = el.getBoundingClientRect()
    const popW = 280
    const popH = 220
    const gap = 10
    const left =
      rect.right + gap + popW <= window.innerWidth - 8
        ? rect.right + gap
        : Math.max(8, rect.left - gap - popW)
    const top = Math.max(8, Math.min(rect.top - 12, window.innerHeight - popH - 8))
    hoverImgTimerRef.current = window.setTimeout(() => {
      hoverImgTimerRef.current = null
      setHoverImg({ src, left, top })
    }, 120)
  }

  const openTextEditor = (entry: ClipboardEntry, e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (entry.type !== 'text') return
    clearHoverImg()
    setEditingEntry({ id: entry.id, text: entry.text ?? '' })
  }

  const saveEditedText = async (alsoCopy = false) => {
    if (!editingEntry || editingSaving) return
    setEditingSaving(true)
    try {
      const next = await api?.clipboardUpdate?.(editingEntry.id, editingEntry.text)
      if (next) setEntries(next)
      if (alsoCopy) {
        await copyText(editingEntry.text)
        flashBanner('已保存并复制到剪贴板')
      } else {
        flashBanner('已保存修改')
      }
      setEditingEntry(null)
    } catch {
      flashBanner('保存失败，请重试', 'err')
    } finally {
      setEditingSaving(false)
    }
  }

  useEffect(() => {
    if (!editingEntry) return
    const raf = window.requestAnimationFrame(() => {
      const el = editTextareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
    return () => window.cancelAnimationFrame(raf)
  }, [editingEntry])

  const openEntryContextMenu = (e: React.MouseEvent, entry: ClipboardEntry) => {
    e.preventDefault()
    e.stopPropagation()
    const menuW = 168
    const menuH = entry.type === 'image' ? 184 : 148
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8)
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8)
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), entry })
  }

  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
    }
  }, [ctxMenu])

  const remove = async (id: string, event?: React.MouseEvent) => {
    event?.stopPropagation()
    const list = await api?.clipboardRemove?.(id)
    if (list) setEntries(list)
  }

  const clearAll = async () => {
    const ok = await confirmAction({
      title: `清空全部 ${entries.length} 条剪贴板历史？`,
      description: '清空后本机剪贴板历史将无法恢复。',
      confirmLabel: '确认清空',
      danger: true,
    })
    if (!ok) return
    const list = await api?.clipboardClear?.()
    if (list) setEntries(list)
  }

  /* ---------------- 局域网互传动作 ---------------- */

  const sendLanDraft = async () => {
    const value = lanDraft.trim()
    if (!value || !api?.lanOutboxAddText) return
    const next = await api.lanOutboxAddText(value)
    setLanOutbox(next)
    setLanDraft('')
    flashBanner('已发送到局域网')
  }

  const pasteAndSendToLan = async () => {
    if (!api?.lanOutboxAddText) return
    const text = (await api?.clipboardRead?.())?.trim()
    if (!text) {
      flashBanner('当前系统剪贴板没有可发送的文字', 'err')
      return
    }
    const next = await api.lanOutboxAddText(text)
    setLanOutbox(next)
    flashBanner('已粘贴并发送到局域网')
  }

  const pickFilesToLan = async () => {
    if (!api?.lanOutboxPick) return
    const before = lanOutbox.length
    const next = await api.lanOutboxPick()
    setLanOutbox(next)
    if (next.length > before) flashBanner(`已添加 ${next.length - before} 个文件到局域网`)
  }

  const hasDraggedFiles = (dt: DataTransfer | null | undefined) =>
    Boolean(dt && Array.from(dt.types ?? []).includes('Files'))

  const resetFileDrag = useCallback(() => {
    dragDepthRef.current = 0
    setDraggingFiles(false)
    setDragPointer(null)
  }, [])

  // 拖拽中途取消或窗口失焦时兜底清理遮罩，防止 dragenter/dragleave 失配残留
  useEffect(() => {
    window.addEventListener('dragend', resetFileDrag)
    window.addEventListener('blur', resetFileDrag)
    return () => {
      window.removeEventListener('dragend', resetFileDrag)
      window.removeEventListener('blur', resetFileDrag)
    }
  }, [resetFileDrag])

  const dropFilesToLan = async (files: File[]) => {
    if (!api?.lanOutboxAddFiles) return
    const paths = api.filePathsFromFiles?.(files) ?? []
    if (paths.length === 0) {
      flashBanner('未能读取拖入文件的本地路径', 'err')
      return
    }
    const beforeIds = new Set(lanOutbox.map((item) => item.id))
    const next = await api.lanOutboxAddFiles(paths)
    setLanOutbox(next)
    const added = next.filter((item) => !beforeIds.has(item.id)).length
    if (added > 0) {
      flashBanner(`已发送 ${added} 个文件到局域网`)
    } else {
      flashBanner('暂不支持直接发送文件夹，请压缩后再拖入', 'err')
    }
  }

  const copyLanUrl = async () => {
    if (!lanStatus.url) return
    const ok = await copyText(lanStatus.url)
    if (!ok) return
    setUrlCopied(true)
    if (urlCopyTimerRef.current !== null) window.clearTimeout(urlCopyTimerRef.current)
    urlCopyTimerRef.current = window.setTimeout(() => setUrlCopied(false), 1400)
    flashBanner('已复制局域网访问地址')
  }

  const copyFeedItem = async (item: MiniLanFeedItem) => {
    let ok = false
    if (item.dir === 'in' && item.inbox) {
      ok = Boolean(await api?.lanInboxCopy?.(item.inbox.id))
    } else if (item.outbox?.kind === 'text') {
      ok = await copyText(item.outbox.text)
    }
    if (!ok) {
      flashBanner('该条目暂不支持复制', 'err')
      return
    }
    setCopiedFeedKey(item.key)
    if (feedCopyTimerRef.current !== null) window.clearTimeout(feedCopyTimerRef.current)
    feedCopyTimerRef.current = window.setTimeout(() => setCopiedFeedKey(null), 1300)
  }

  const deleteFeedItem = async (item: MiniLanFeedItem) => {
    if (item.dir === 'in' && item.inbox) {
      if (await api?.lanInboxDelete?.(item.inbox.id)) {
        setLanInbox((prev) => prev.filter((x) => x.id !== item.inbox!.id))
      }
    } else if (item.outbox && api?.lanOutboxRemove) {
      setLanOutbox(await api.lanOutboxRemove(item.outbox.id))
    }
  }

  /* ---------------- 键盘 ---------------- */

  const groupKeyByEntry = useMemo(() => {
    const map = new Map<string, string>()
    grouped.forEach((g) => g.entries.forEach((entry) => map.set(entry.id, g.key)))
    return map
  }, [grouped])

  const collapseGroup = (key: string) => {
    const idx = visibleEntries.findIndex((entry) => groupKeyByEntry.get(entry.id) === key)
    setCollapsedDays((prev) => new Set(prev).add(key))
    setActiveIndex(Math.max(0, idx - 1))
  }

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (event: KeyboardEvent) => {
    // ⌘1 / ⌘2 (或 Ctrl+1 / Ctrl+2) 快速切换「剪贴板 / 局域网互传」
    if ((event.metaKey || event.ctrlKey) && event.key === '1') {
      event.preventDefault()
      setActiveTab('clipboard')
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key === '2') {
      event.preventDefault()
      setActiveTab('lan')
      return
    }

    if (event.key === 'Escape') {
      if (editingEntry) {
        event.preventDefault()
        setEditingEntry(null)
      } else if (previewImgSrc) {
        event.preventDefault()
        setPreviewImgSrc(null)
      } else if (ctxMenu) {
        event.preventDefault()
        setCtxMenu(null)
      } else if (qrOpen) {
        event.preventDefault()
        setQrOpen(false)
      } else {
        void api?.clipboardClose?.()
      }
      return
    }

    // 编辑弹窗打开、局域网互传页或在 textarea 中输入时，不接管方向键/回车/删除
    if (editingEntry) return
    if (activeTab !== 'clipboard') return
    if (document.activeElement?.tagName === 'TEXTAREA') return

    const inSearch = document.activeElement === searchRef.current
    const current = visibleEntries[activeIndex]
    const searching = query.trim() !== ''

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => Math.min(prev + 1, visibleEntries.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => Math.max(prev - 1, 0))
    } else if (event.key === 'ArrowRight' && !inSearch) {
      event.preventDefault()
      const key = current && groupKeyByEntry.get(current.id)
      if (key && !searching && collapsedDays.has(key)) toggleGroup(key)
    } else if (event.key === 'ArrowLeft' && !inSearch) {
      event.preventDefault()
      const key = current && groupKeyByEntry.get(current.id)
      if (key && !searching) collapseGroup(key)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (current) void pick(current)
    } else if ((event.key === 'Backspace' || event.key === 'Delete') && !inSearch) {
      event.preventDefault()
      if (current) {
        void api?.clipboardRemove?.(current.id).then((list) => {
          if (list) setEntries(list)
        })
      }
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandlerRef.current(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (activeTab !== 'clipboard') return
    const el = scrollRef.current
    if (!el) return
    const rIdx = renderItems.findIndex((item) => item.kind === 'entry' && item.index === activeIndex)
    if (rIdx < 0) return
    const top = itemOffsets[rIdx]
    const bottom = top + itemHeights[rIdx]
    if (top < el.scrollTop) el.scrollTop = Math.max(0, top - HEADER_H)
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, activeTab])

  return (
    <div
      className="h-screen w-screen bg-transparent"
      onDragEnter={(e) => {
        if (!hasDraggedFiles(e.dataTransfer)) return
        e.preventDefault()
        dragDepthRef.current += 1
        setDraggingFiles(true)
        setDragPointer({ x: e.clientX, y: e.clientY })
        // 在剪贴板页拖入外部文件时自动切到局域网互传，省去先手动切换再拖的步骤
        if (activeTab !== 'lan') setActiveTab('lan')
      }}
      onDragOver={(e) => {
        if (!hasDraggedFiles(e.dataTransfer)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        if (!draggingFiles) setDraggingFiles(true)
        setDragPointer({ x: e.clientX, y: e.clientY })
        if (activeTab !== 'lan') setActiveTab('lan')
      }}
      onDragLeave={(e) => {
        if (!hasDraggedFiles(e.dataTransfer)) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        const leftViewport =
          e.clientX <= 0 ||
          e.clientY <= 0 ||
          e.clientX >= window.innerWidth ||
          e.clientY >= window.innerHeight
        if (dragDepthRef.current === 0 || leftViewport) {
          resetFileDrag()
        }
      }}
      onDrop={(e) => {
        if (!hasDraggedFiles(e.dataTransfer)) return
        e.preventDefault()
        resetFileDrag()
        if (activeTab !== 'lan') setActiveTab('lan')
        void dropFilesToLan(Array.from(e.dataTransfer.files ?? []))
      }}
    >
      <div className="flex flex-col h-full bg-sheet text-notion-ink overflow-hidden">
        {/* 标题条：整条可拖动 + 液态胶囊分页切换 */}
        <header className="drag-region flex items-center gap-2 pl-3.5 pr-2.5 h-12 shrink-0 border-b border-notion-200/70">
          <div
            role="tablist"
            aria-label="面板切换"
            className="no-drag relative inline-flex items-center p-[3px] rounded-full bg-notion-150 border border-notion-300/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'clipboard'}
              onClick={() => setActiveTab('clipboard')}
              className={`relative z-10 inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-full text-[12px] font-medium transition-colors ${
                activeTab === 'clipboard' ? 'text-notion-ink' : 'text-notion-muted hover:text-notion-ink'
              }`}
            >
              {activeTab === 'clipboard' && (
                <motion.span
                  layoutId="clip-panel-tab-pill"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 34 }
                  }
                  className="absolute inset-0 -z-10 rounded-full bg-sheet shadow-[0_1px_3px_rgba(0,0,0,0.08)] border border-black/[0.04]"
                />
              )}
              <span>剪贴板</span>
              <span className="text-[10px] font-mono tabular-nums text-notion-muted">
                {entries.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lan'}
              onClick={() => setActiveTab('lan')}
              className={`relative z-10 inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-full text-[12px] font-medium transition-colors ${
                activeTab === 'lan' ? 'text-notion-ink' : 'text-notion-muted hover:text-notion-ink'
              }`}
            >
              {activeTab === 'lan' && (
                <motion.span
                  layoutId="clip-panel-tab-pill"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 34 }
                  }
                  className="absolute inset-0 -z-10 rounded-full bg-sheet shadow-[0_1px_3px_rgba(0,0,0,0.08)] border border-black/[0.04]"
                />
              )}
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  lanStatus.running ? 'bg-emerald-500' : 'bg-notion-faint'
                }`}
              />
              <span>局域网互传</span>
              {onlinePeerCount > 0 && (
                <span className="text-[10px] font-mono tabular-nums px-1 rounded-full bg-emerald-50 text-emerald-700">
                  {onlinePeerCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex-1" />

          <div className="no-drag flex items-center gap-1">
            {activeTab === 'clipboard' && (
              <Tooltip content="清空全部" placement="left">
                <button
                  onClick={() => void clearAll()}
                  disabled={!entries.length}
                  className="inline-flex items-center justify-center h-6 w-6 rounded-md text-notion-muted hover:bg-notion-150 hover:text-notion-ink disabled:opacity-40 disabled:pointer-events-none transition-colors"
                >
                  <Trash2 size={13} />
                </button>
              </Tooltip>
            )}
            <button
              onClick={() => void api?.clipboardClose?.()}
              title="关闭 (Esc)"
              className="inline-flex items-center justify-center h-6 w-6 rounded-md text-notion-muted hover:bg-notion-150 hover:text-notion-ink transition-colors"
            >
              <X size={13} />
            </button>
          </div>
        </header>

        {activeTab === 'clipboard' ? (
          <>
            {/* 搜索：聚焦仅柔和切换底色，不加黑框与外环 */}
            <div className="px-4 pt-3 pb-2.5 shrink-0">
              <div className="flex items-center gap-2.5 h-9 px-3 rounded-[7px] border border-notion-300 bg-notion-50 transition-colors focus-within:bg-sheet">
                <Search size={14} className="text-notion-muted shrink-0" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setActiveIndex(0)
                  }}
                  placeholder="搜索历史内容 (支持色值、文本、图片)…"
                  className="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-notion-ink placeholder:text-notion-faint"
                />
              </div>
            </div>

            {/* 列表：按日期分组，旧分组默认收起；虚拟滚动只渲染可视区 */}
            <div
              ref={scrollRef}
              onScroll={(e) => {
                setScrollTop(e.currentTarget.scrollTop)
                if (ctxMenu) setCtxMenu(null)
                if (hoverImg || hoverImgTimerRef.current !== null) clearHoverImg()
              }}
              className="flex-1 min-h-0 overflow-y-auto px-3 pb-3"
            >
              {grouped.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6">
                  <ClipboardList size={22} className="text-notion-faint" />
                  <p className="text-[11px] text-notion-muted">
                    {entries.length === 0 ? '还没有记录，复制点什么试试' : '没有匹配的内容'}
                  </p>
                </div>
              ) : (
                <div style={{ paddingTop: topPad, paddingBottom: bottomPad }}>
                  {rows.map((item) => {
                    if (item.kind === 'header') {
                      const expanded = isExpanded(item.key)
                      return (
                        <button
                          key={`h-${item.key}`}
                          type="button"
                          onClick={() => toggleGroup(item.key)}
                          style={{ height: HEADER_H }}
                          className="sticky top-0 z-10 flex w-full items-center gap-1.5 px-2 rounded-md bg-notion-50 text-notion-muted hover:bg-notion-150 transition-colors text-left"
                        >
                          <ChevronRight
                            size={13}
                            className={`shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`}
                          />
                          <span className="text-[11px] font-semibold">{item.label}</span>
                          <span className="text-[10px] text-notion-faint">{item.count} 条</span>
                        </button>
                      )
                    }

                    const { entry, index } = item
                    const active = index === activeIndex
                    const sent = justSent === entry.id
                    const lanSent = lanSentId === entry.id
                    const lanSending = lanSendingId === entry.id
                    const color = entry.type === 'text' ? detectColor(entry.text ?? '') : null

                    return (
                      <div
                        key={entry.id}
                        onMouseMove={() => setActiveIndex(index)}
                        onClick={() => void pick(entry)}
                        onContextMenu={(e) => openEntryContextMenu(e, entry)}
                        style={{ height: ENTRY_H }}
                        className={`group flex items-center gap-2.5 px-2.5 rounded-[8px] cursor-pointer transition-colors ${
                          active ? 'bg-notion-200' : 'hover:bg-notion-150'
                        }`}
                      >
                        <span
                          className={`w-[18px] h-[18px] rounded text-[11px] font-semibold flex items-center justify-center shrink-0 transition-colors ${
                            active
                              ? 'bg-notion-char text-white'
                              : 'bg-notion-150 border border-notion-300 text-notion-muted'
                          }`}
                        >
                          {index + 1}
                        </span>

                        <div className="flex-1 min-w-0 flex items-center gap-2">
                          {entry.type === 'image' ? (
                            <img
                              src={
                                entry.imageId
                                  ? `dnclip://thumb/${entry.imageId}`
                                  : entry.imageDataUrl
                              }
                              onError={(e) => {
                                const img = e.currentTarget
                                if (entry.imageId && img.dataset.fallback !== '1') {
                                  img.dataset.fallback = '1'
                                  img.src = `dnclip://image/${entry.imageId}`
                                }
                              }}
                              onMouseEnter={(e) => scheduleHoverImg(entry, e.currentTarget)}
                              onMouseLeave={clearHoverImg}
                              alt="图片"
                              className="w-9 h-9 rounded-md object-cover border border-notion-300 shrink-0 transition-transform duration-150 hover:scale-105"
                            />
                          ) : entry.type === 'file' ? (
                            <span className="w-8 h-8 rounded-md bg-notion-150 text-notion-muted flex items-center justify-center shrink-0">
                              <File size={16} />
                            </span>
                          ) : color ? (
                            <span
                              className="w-3.5 h-3.5 rounded border border-black/10 shrink-0"
                              style={{ backgroundColor: color.swatch }}
                            />
                          ) : null}

                          <span
                            title={
                              entry.type === 'text'
                                ? (entry.text ?? '').length > 1500
                                  ? `${(entry.text ?? '').slice(0, 1500)}…`
                                  : entry.text ?? ''
                                : entry.type === 'file'
                                  ? entry.filePath ?? ''
                                  : undefined
                            }
                            className="truncate text-[13px] text-notion-ink"
                          >
                            {entry.type === 'image'
                              ? '图片'
                              : entry.type === 'file'
                                ? (entry.filePath ?? '').split('/').pop() || '文件'
                                : (entry.text ?? '').slice(0, PREVIEW_LENGTH)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {entry.type === 'image' ? (
                            <span className="text-[10px] bg-notion-150 border border-notion-300 text-notion-ink px-1.5 py-0.5 rounded font-medium">
                              图片
                            </span>
                          ) : entry.type === 'file' ? (
                            <span className="text-[10px] bg-notion-150 border border-notion-300 text-notion-muted px-1.5 py-0.5 rounded font-medium">
                              文件
                            </span>
                          ) : color ? (
                            <span className="text-[10px] bg-notion-150 border border-notion-300 text-notion-muted px-1.5 py-0.5 rounded font-medium">
                              {color.label}
                            </span>
                          ) : entry.truncated ? (
                            <span className="text-[10px] text-amber-600 shrink-0">已截断</span>
                          ) : null}

                          <span className="text-[11px] text-notion-muted tabular-nums shrink-0">
                            {relativeTime(entry.at)}
                          </span>

                          {lanSent ? (
                            <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-0.5 shrink-0 px-1">
                              <Check size={10} /> 已互传
                            </span>
                          ) : sent ? (
                            <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-0.5 shrink-0 px-1">
                              <Check size={10} /> 已填入
                            </span>
                          ) : (
                            <div className="flex items-center gap-0.5">
                              {entry.type === 'text' && (
                                <Tooltip content="编辑文字" placement="left">
                                  <button
                                    type="button"
                                    onClick={(e) => openTextEditor(entry, e)}
                                    className="inline-flex items-center justify-center h-5 w-5 rounded text-notion-muted hover:text-notion-ink hover:bg-notion-150 transition-colors"
                                  >
                                    <Pencil size={11} />
                                  </button>
                                </Tooltip>
                              )}
                              <Tooltip content="一键局域网互传" placement="left">
                                <button
                                  type="button"
                                  disabled={lanSending}
                                  onClick={(e) => void sendEntryToLan(entry, e)}
                                  className="inline-flex items-center justify-center h-5 w-5 rounded text-notion-muted hover:text-cobalt hover:bg-cobalt-wash disabled:opacity-40 transition-colors"
                                >
                                  <Send size={11} />
                                </button>
                              </Tooltip>
                              <Tooltip content="复制到剪贴板" placement="left">
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation()
                                    await copyEntry(entry)
                                  }}
                                  className="inline-flex items-center justify-center h-5 w-5 rounded text-notion-muted hover:text-notion-ink hover:bg-notion-150 transition-colors"
                                >
                                  <Copy size={11} />
                                </button>
                              </Tooltip>
                              <Tooltip content="删除这条" placement="left">
                                <button
                                  type="button"
                                  onClick={(e) => void remove(entry.id, e)}
                                  className="inline-flex items-center justify-center h-5 w-5 rounded text-notion-muted hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </Tooltip>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          /* ---------------- 局域网互传快捷发送页 ---------------- */
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* 顶部连接状态条 */}
            <div className="shrink-0 px-3.5 pt-2.5 pb-2">
              <div className="flex items-center gap-2 rounded-[10px] border border-notion-300/90 bg-notion-50 px-2.5 py-1.5">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    lanStatus.running
                      ? 'bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.16)]'
                      : 'bg-amber-400'
                  }`}
                />
                <span className="text-[11.5px] font-medium text-notion-ink shrink-0">
                  {lanStarting
                    ? '启动中…'
                    : lanStatus.running
                      ? onlinePeerCount > 0
                        ? `${onlinePeerCount} 台在线`
                        : '服务在线'
                      : '未连接'}
                </span>

                {lanStatus.url && (
                  <button
                    type="button"
                    onClick={() => void copyLanUrl()}
                    title={`${lanStatus.url}（点击复制）`}
                    className="min-w-0 flex-1 flex items-center gap-1 px-2 py-0.5 rounded-md bg-sheet border border-notion-300/80 hover:border-cobalt-line text-left transition-colors"
                  >
                    <code className="truncate font-mono text-[10.5px] text-notion-muted flex-1">
                      {lanStatus.url.replace(/^https?:\/\//, '')}
                    </code>
                    {urlCopied ? (
                      <Check size={11} className="text-emerald-600 shrink-0" />
                    ) : (
                      <Copy size={11} className="text-notion-faint shrink-0" />
                    )}
                  </button>
                )}

                <Tooltip content={qrOpen ? '收起二维码' : '手机扫码连接'} placement="left">
                  <button
                    type="button"
                    disabled={!lanQr}
                    onClick={() => setQrOpen((v) => !v)}
                    className={`inline-flex items-center justify-center h-6 w-6 rounded-md border transition-colors shrink-0 disabled:opacity-40 ${
                      qrOpen
                        ? 'border-cobalt-line bg-cobalt-wash text-cobalt'
                        : 'border-notion-300 bg-sheet text-notion-muted hover:text-notion-ink'
                    }`}
                  >
                    <QrCode size={13} />
                  </button>
                </Tooltip>
              </div>

              {/* 展开式扫码浮层 */}
              <AnimatePresence initial={false}>
                {qrOpen && lanQr && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2 flex items-center gap-3 rounded-[11px] border border-notion-300 bg-sheet p-2.5 shadow-[0_6px_20px_rgba(0,0,0,0.06)]">
                      <img
                        src={lanQr}
                        alt="局域网扫码连接"
                        className="w-[88px] h-[88px] rounded-lg border border-notion-200 shrink-0"
                        draggable={false}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-semibold text-notion-ink">同局域网扫码即传</p>
                        <p className="mt-0.5 text-[11px] text-notion-muted leading-relaxed">
                          手机或其他设备打开链接即可双向收发文字、图片和文件。
                        </p>
                        {lanStatus.url && (
                          <button
                            type="button"
                            onClick={() => void copyLanUrl()}
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-cobalt hover:underline"
                          >
                            {urlCopied ? <Check size={11} /> : <Copy size={11} />}
                            <span>{urlCopied ? '已复制链接' : '复制完整链接'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 快捷发送框 */}
            <div className="shrink-0 px-3.5 pb-2.5">
              <div className="rounded-[11px] border border-notion-300 bg-notion-50 p-2.5 transition-colors focus-within:bg-sheet">
                <textarea
                  ref={lanComposerRef}
                  rows={3}
                  value={lanDraft}
                  onChange={(e) => setLanDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void sendLanDraft()
                    }
                  }}
                  placeholder="输入文字发送给局域网设备，或将文件拖入窗口…"
                  className="block w-full resize-none bg-transparent text-[12.5px] leading-[1.55] text-notion-ink placeholder:text-notion-faint outline-none"
                />

                <div className="mt-2 pt-2 border-t border-notion-200/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void pasteAndSendToLan()}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-[7px] border border-notion-300 bg-sheet text-[11.5px] font-medium text-notion-ink hover:bg-notion-150 transition-colors"
                    >
                      <ClipboardPaste size={12} className="text-notion-muted" />
                      <span>粘贴并发送</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void pickFilesToLan()}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-[7px] border border-notion-300 bg-sheet text-[11.5px] font-medium text-notion-ink hover:bg-notion-150 transition-colors"
                    >
                      <Paperclip size={12} className="text-notion-muted" />
                      <span>添加文件</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!lanDraft.trim()}
                    onClick={() => void sendLanDraft()}
                    className="inline-flex items-center gap-1 h-7 px-3 rounded-[7px] bg-notion-char text-white text-[11.5px] font-medium hover:opacity-90 disabled:opacity-35 disabled:pointer-events-none transition-opacity"
                  >
                    <span>发送</span>
                    <Send size={11} />
                  </button>
                </div>
              </div>
            </div>

            {/* 最近收发记录 */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden px-3.5 pb-2">
              <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-semibold text-notion-muted shrink-0">
                <span>最近互传</span>
                <span className="font-mono font-normal text-notion-faint">{lanFeed.length} 条</span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
                {lanFeed.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 h-full text-center px-4 py-6">
                    <Wifi size={20} className="text-notion-faint" />
                    <p className="text-[11.5px] text-notion-muted">还没有互传记录</p>
                    <p className="text-[10.5px] text-notion-faint">
                      可在上方直接发送，或在「剪贴板」页点击每条右侧的发送图标
                    </p>
                  </div>
                ) : (
                  lanFeed.map((item) => {
                    const data = item.dir === 'in' ? item.inbox! : item.outbox!
                    const copied = copiedFeedKey === item.key
                    return (
                      <div
                        key={item.key}
                        className="group flex items-center gap-2 rounded-[8px] border border-transparent bg-notion-50/70 hover:bg-notion-150/80 hover:border-notion-300/70 px-2.5 py-2 transition-colors"
                      >
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            item.dir === 'in'
                              ? 'bg-cobalt-wash text-cobalt'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {item.dir === 'in' ? '收到' : '发出'}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] text-notion-ink leading-snug">
                            {data.kind === 'file' ? data.name : data.text}
                          </p>
                          <p className="text-[10.5px] text-notion-faint tabular-nums">
                            {data.kind === 'file' ? formatSize(data.size) : `${data.text.length} 字`} ·{' '}
                            {relativeTime(item.timestamp)}
                          </p>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                          {(item.dir === 'in' || data.kind !== 'file') && (
                            <Tooltip content={copied ? '已复制' : '复制'} placement="left">
                              <button
                                type="button"
                                onClick={() => void copyFeedItem(item)}
                                className="inline-flex items-center justify-center h-6 w-6 rounded text-notion-muted hover:text-notion-ink hover:bg-sheet transition-colors"
                              >
                                {copied ? (
                                  <Check size={11.5} className="text-emerald-600" />
                                ) : (
                                  <Copy size={11.5} />
                                )}
                              </button>
                            </Tooltip>
                          )}
                          <Tooltip content={item.dir === 'in' ? '删除' : '撤回'} placement="left">
                            <button
                              type="button"
                              onClick={() => void deleteFeedItem(item)}
                              className="inline-flex items-center justify-center h-6 w-6 rounded text-notion-muted hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            >
                              <Trash2 size={11.5} />
                            </button>
                          </Tooltip>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>

            {/* 液态吸附变形边框拖拽浮层（复用 LiquidDropzone，松手后播完吸收与完成动效再收起） */}
            <AnimatePresence>
              {(draggingFiles || dropzoneBusy) && (
                <motion.div
                  key="lan-liquid-drop-overlay"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  className="absolute inset-0 z-20 flex items-center justify-center p-3 bg-sheet/78 backdrop-blur-sm"
                >
                  <LiquidDropzone
                    fill
                    multiple
                    externalActive={draggingFiles}
                    externalPointer={dragPointer}
                    title="拖入文件发送到局域网"
                    hint="支持多文件 · 松手即传"
                    lockedTitle="松手发送到局域网"
                    lockedHint="已锁定 · 支持多文件直传"
                    absorbingLabel="正在发送"
                    doneLabel="已发送到局域网"
                    doneDurationMs={850}
                    onFiles={async (files) => {
                      resetFileDrag()
                      setDropzoneBusy(true)
                      await dropFilesToLan(files)
                    }}
                    onDone={() => {
                      setDropzoneBusy(false)
                    }}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* 底栏：粘贴失败/操作提示 或 快捷键说明，固定高度不跳动 */}
        <footer className="shrink-0 px-4 py-2 border-t border-notion-300 bg-notion-50 flex items-center justify-between gap-3 min-h-[37px]">
          {banner ? (
            <div className="flex items-center gap-1.5 min-w-0 text-[11.5px]">
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  banner.tone === 'ok' ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
              />
              <span
                className={`truncate font-medium ${
                  banner.tone === 'ok' ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {banner.text}
              </span>
            </div>
          ) : activeTab === 'clipboard' && failedReason ? (
            <div className="flex items-center gap-2 min-w-0 text-[11px]">
              <span className="font-semibold text-amber-600 shrink-0">未自动粘贴</span>
              <span className="text-notion-muted truncate">
                {failedReason === 'no-permission'
                  ? '已复制。需要「辅助功能」权限：见系统提示，授权后按 ↵ 重试'
                  : failedReason === 'no-module'
                    ? '已复制。当前版本缺少自动粘贴组件，请按 ⌘V 手动粘贴'
                    : '自动粘贴失败，请重试；若内容已复制，可切回目标应用按 ⌘V'}
              </span>
              {failedReason === 'no-permission' && (
                <button
                  onClick={() => void api?.clipboardOpenAccessibility?.()}
                  className="shrink-0 rounded px-1.5 py-0.5 font-medium text-notion-ink bg-notion-150 hover:bg-notion-200"
                >
                  打开设置
                </button>
              )}
            </div>
          ) : activeTab === 'clipboard' ? (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">导航</span>
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">粘贴</span>
              </span>
              <span className="flex items-center gap-1">
                <Kbd>⌘2</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">互传</span>
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">发送</span>
              </span>
              <span className="flex items-center gap-1">
                <Kbd>⇧↵</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">换行</span>
              </span>
              <span className="flex items-center gap-1">
                <Kbd>⌘1</Kbd>
                <span className="text-[11px] text-notion-muted ml-0.5">剪贴板</span>
              </span>
            </div>
          )}
          <span className="flex items-center gap-1 shrink-0">
            <Kbd>Esc</Kbd>
            <span className="text-[11px] text-notion-muted ml-0.5">退出</span>
          </span>
        </footer>
      </div>

      {/* 右键菜单：图片预览 + 一键局域网互传 + 复制 + 删除 */}
      {ctxMenu &&
        createPortal(
          <div
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[85] w-[164px] rounded-xl border border-notion-300 bg-sheet/95 backdrop-blur-md p-1 shadow-[0_12px_32px_rgba(25,25,24,0.14)] animate-in fade-in-0 zoom-in-95 duration-100"
          >
            {ctxMenu.entry.type === 'image' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = ctxMenu.entry
                    setCtxMenu(null)
                    openImagePreview(target)
                  }}
                  className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] font-medium text-notion-ink hover:bg-notion-150 transition-colors"
                >
                  <Eye size={13} className="text-notion-muted" />
                  <span>预览图片</span>
                </button>
                <div className="h-px bg-[#EFEFED] my-1 mx-1" />
              </>
            ) : ctxMenu.entry.type === 'text' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = ctxMenu.entry
                    setCtxMenu(null)
                    openTextEditor(target)
                  }}
                  className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] font-medium text-notion-ink hover:bg-notion-150 transition-colors"
                >
                  <Pencil size={13} className="text-notion-muted" />
                  <span>编辑文字</span>
                </button>
                <div className="h-px bg-[#EFEFED] my-1 mx-1" />
              </>
            ) : null}
            <button
              type="button"
              onClick={() => {
                const target = ctxMenu.entry
                setCtxMenu(null)
                void sendEntryToLan(target)
              }}
              className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] font-medium text-cobalt hover:bg-cobalt-wash transition-colors"
            >
              <Send size={13} />
              <span>一键局域网互传</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = ctxMenu.entry
                setCtxMenu(null)
                void copyEntry(target)
              }}
              className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] text-notion-ink hover:bg-notion-150 transition-colors"
            >
              <Copy size={13} className="text-notion-muted" />
              <span>{ctxMenu.entry.type === 'file' ? '复制文件' : '复制到剪贴板'}</span>
            </button>
            {ctxMenu.entry.type === 'file' && ctxMenu.entry.filePath && (
              <button
                type="button"
                onClick={() => {
                  const p = ctxMenu.entry.filePath ?? ''
                  setCtxMenu(null)
                  void copyText(p).then(() => flashBanner('已复制文件路径'))
                }}
                className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] text-notion-ink hover:bg-notion-150 transition-colors"
              >
                <File size={13} className="text-notion-muted" />
                <span>复制文件路径</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const id = ctxMenu.entry.id
                setCtxMenu(null)
                void remove(id)
              }}
              className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-[12px] text-rose-600 hover:bg-rose-50 transition-colors"
            >
              <Trash2 size={13} />
              <span>删除</span>
            </button>
          </div>,
          document.body,
        )}

      {/* 图片封面 hover 放大悬浮窗：走 portal 避免被虚拟滚动容器裁切 */}
      {hoverImg &&
        !previewImgSrc &&
        !editingEntry &&
        createPortal(
          <div
            style={{ left: hoverImg.left, top: hoverImg.top }}
            className="pointer-events-none fixed z-[88] w-[280px] max-h-[220px] rounded-xl border border-notion-300 bg-sheet/95 p-1.5 shadow-[0_14px_38px_rgba(25,25,24,0.18)] backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-120 flex items-center justify-center"
          >
            <img
              src={hoverImg.src}
              alt="图片放大预览"
              className="max-w-full max-h-[206px] rounded-lg object-contain"
            />
          </div>,
          document.body,
        )}

      {/* 文字编辑弹窗：Esc 关闭，⌘/Ctrl+Enter 保存 */}
      {editingEntry &&
        createPortal(
          <div
            onClick={() => setEditingEntry(null)}
            className="fixed inset-0 z-[94] flex items-center justify-center bg-[#121211]/45 backdrop-blur-[2px] p-4 animate-in fade-in-0 duration-120"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[460px] rounded-xl border border-notion-300 bg-sheet shadow-[0_20px_50px_rgba(25,25,24,0.22)] overflow-hidden animate-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-notion-200 bg-notion-50">
                <div className="flex items-center gap-2">
                  <Pencil size={13} className="text-notion-muted" />
                  <span className="text-[12.5px] font-semibold text-notion-ink">编辑剪贴板内容</span>
                  <span className="text-[10.5px] text-notion-faint tabular-nums">
                    {editingEntry.text.length} 字
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  aria-label="关闭编辑弹窗"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-notion-muted hover:text-notion-ink hover:bg-notion-150 transition-colors"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="p-3">
                <textarea
                  ref={editTextareaRef}
                  rows={8}
                  value={editingEntry.text}
                  onChange={(e) =>
                    setEditingEntry((prev) => (prev ? { ...prev, text: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      void saveEditedText(false)
                    }
                  }}
                  placeholder="输入内容…"
                  className="w-full resize-none rounded-lg border border-notion-300 bg-notion-50 px-3 py-2 text-[12.5px] leading-relaxed text-notion-ink outline-none transition-colors focus:bg-sheet"
                />
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-notion-200 bg-notion-50">
                <span className="text-[10.5px] text-notion-faint">⌘/Ctrl + Enter 快速保存</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingEntry(null)}
                    className="h-7 px-2.5 rounded-md border border-notion-300 bg-sheet text-[11.5px] font-medium text-notion-ink hover:bg-notion-150 transition-colors"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={editingSaving}
                    onClick={() => void saveEditedText(true)}
                    className="h-7 px-2.5 rounded-md border border-notion-300 bg-sheet text-[11.5px] font-medium text-notion-ink hover:bg-notion-150 disabled:opacity-50 transition-colors"
                  >
                    保存并复制
                  </button>
                  <button
                    type="button"
                    disabled={editingSaving}
                    onClick={() => void saveEditedText(false)}
                    className="h-7 px-3 rounded-md bg-notion-char text-[11.5px] font-medium text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    保存
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* 极简纯图 Lightbox 预览：点击空白或按 Esc 收起（不关闭剪贴板面板） */}
      {previewImgSrc &&
        createPortal(
          <div
            onClick={() => setPreviewImgSrc(null)}
            className="fixed inset-0 z-[95] flex items-center justify-center bg-[#121211]/75 backdrop-blur-md p-6 cursor-zoom-out animate-in fade-in-0 duration-150"
          >
            <img
              src={previewImgSrc}
              alt="图片预览"
              onClick={(e) => e.stopPropagation()}
              className="max-w-[92vw] max-h-[86vh] rounded-xl shadow-[0_24px_64px_rgba(0,0,0,0.45)] cursor-default object-contain animate-in zoom-in-95 duration-200"
            />
          </div>,
          document.body,
        )}
    </div>
  )
}
