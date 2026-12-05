import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { Check, Clock, Copy, History, Search, Trash2, X } from 'lucide-react'
import type { HistoryItem } from '../../../hooks/useToolHistory'
import { copyText } from '../../../utils/clipboard'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui'
import { useToast } from '../../ui/Toast'
import Tooltip from '../../ui/Tooltip'

export interface TranslateHistoryPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: HistoryItem<string>[]
  onPick: (item: HistoryItem<string>) => void
  onDelete: (id: string) => void
  onClear: () => void
  onItemContextMenu?: (e: MouseEvent, item: HistoryItem<string>) => void
}

/** 轻量相对时间，避免列表里逐条调用高开销的 Intl.DateTimeFormat */
function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 45_000) return '刚刚'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  const date = new Date(timestamp)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 去掉历史标题里多余的「翻译: 」前缀，只留清爽的语言方向 */
function cleanDirection(title?: string): string {
  if (!title) return ''
  return title.replace(/^翻译:\s*/, '')
}

/**
 * 翻译页专属轻量历史弹层。
 *
 * 为什么不用通用 ToolHistoryOverlay：
 * 1. 通用抽屉带全屏 backdrop-blur 遮罩 + 每条卡片挂 3 个 Tooltip 实例，
 *    Electron 下点开瞬间掉帧明显；
 * 2. 翻译历史以高频扫读 + 一键回填为主，从按钮正下方轻弹出的紧凑列表
 *    不遮暗主画布，一屏能看 6~7 条，整行单击即回填，体验更利落。
 */
const TranslateHistoryPopover = memo(function TranslateHistoryPopover({
  open,
  onOpenChange,
  items,
  onPick,
  onDelete,
  onClear,
  onItemContextMenu,
}: TranslateHistoryPopoverProps) {
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setConfirmClear(false)
      setCopiedId(null)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.data.toLowerCase().includes(q) ||
        (item.title ? item.title.toLowerCase().includes(q) : false),
    )
  }, [items, query])

  const handleCopy = useCallback(
    async (e: MouseEvent, item: HistoryItem<string>) => {
      e.stopPropagation()
      const ok = await copyText(item.data)
      if (!ok) {
        showToast('复制失败', 'error')
        return
      }
      setCopiedId(item.id)
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr))
      }, 1300)
    },
    [showToast],
  )

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip content="历史记录" disabled={open}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="历史记录"
            className={`h-8 w-8 rounded-full inline-flex items-center justify-center transition-colors ${
              open
                ? 'bg-notion-200 text-notion-ink dark:bg-[#2E2E2C] dark:text-[#ECECEB]'
                : 'text-notion-muted hover:text-notion-ink hover:bg-notion-150 dark:hover:text-[#ECECEB] dark:hover:bg-[#262625]'
            }`}
          >
            <History size={15} />
          </button>
        </PopoverTrigger>
      </Tooltip>

      <PopoverContent
        align="end"
        sideOffset={8}
        onOpenAutoFocus={(e) => {
          // 有历史时直接把焦点放到搜索框，键盘输入即可过滤；无历史时不抢焦点
          if (items.length > 0) {
            e.preventDefault()
            searchRef.current?.focus()
          }
        }}
        className="w-[360px] max-w-[calc(100vw-24px)] p-0 overflow-hidden rounded-2xl border border-notion-300 dark:border-[#2E2E2C] bg-white dark:bg-[#20201F] shadow-[0_14px_40px_rgba(25,25,24,0.12),0_2px_6px_rgba(25,25,24,0.05)]"
      >
        {/* 顶栏：搜索 + 数量 / 清空 */}
        <div className="px-3 py-2.5 border-b border-[#EFEFED] dark:border-[#2E2E2C] flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-notion-faint pointer-events-none"
            />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索最近翻译 (${items.length})`}
              className="w-full h-7 pl-7 pr-6 rounded-lg bg-notion-150 dark:bg-[#282827] text-[12px] text-notion-ink dark:text-[#ECECEB] placeholder:text-notion-faint outline-none focus:ring-2 focus:ring-cobalt/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清除搜索"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 h-4 w-4 rounded flex items-center justify-center text-notion-muted hover:text-notion-ink"
              >
                <X size={11} />
              </button>
            )}
          </div>

          {items.length > 0 &&
            (confirmClear ? (
              <div className="flex items-center gap-1 shrink-0 text-[11px] bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 px-2 py-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    onClear()
                    setConfirmClear(false)
                  }}
                  className="font-semibold hover:underline"
                >
                  确认清空
                </button>
                <span className="opacity-40">·</span>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-notion-muted hover:text-notion-ink dark:hover:text-[#ECECEB]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                title="清空全部历史"
                className="h-7 px-2 rounded-lg text-[11.5px] text-notion-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 transition-colors shrink-0"
              >
                <Trash2 size={12} />
                <span>清空</span>
              </button>
            ))}
        </div>

        {/* 紧凑列表：单击整行即回填，悬停浮现复制/删除 */}
        <div className="max-h-[380px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center text-notion-faint">
              <Clock size={18} className="mb-2 opacity-60" />
              <p className="text-[12px] text-notion-muted">暂无翻译历史</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-[12px] text-notion-muted">
              未找到与「{query}」匹配的记录
            </div>
          ) : (
            filtered.map((item) => {
              const direction = cleanDirection(item.title)
              const copied = copiedId === item.id
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onPick(item)}
                  onContextMenu={(e) => onItemContextMenu?.(e, item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onPick(item)
                    }
                  }}
                  className="group relative px-2.5 py-2 rounded-xl hover:bg-notion-150 dark:hover:bg-[#2A2A29] transition-colors cursor-pointer"
                >
                  <div className="text-[12.5px] leading-[1.5] text-notion-ink dark:text-[#ECECEB] line-clamp-2 break-words pr-12">
                    {item.data}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-notion-faint">
                    {direction && <span className="truncate">{direction}</span>}
                    {direction && <span>·</span>}
                    <span className="font-mono tabular-nums shrink-0">
                      {formatRelativeTime(item.timestamp)}
                    </span>
                  </div>

                  {/* 悬停轻操作：不用 Tooltip 实例，保持列表滚动与打开零卡顿 */}
                  <div className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      title={copied ? '已复制' : '复制原文'}
                      onClick={(e) => void handleCopy(e, item)}
                      className={`h-6 w-6 rounded-md inline-flex items-center justify-center transition-colors ${
                        copied
                          ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                          : 'text-notion-muted hover:text-notion-ink hover:bg-white dark:hover:text-[#ECECEB] dark:hover:bg-[#1B1B1A]'
                      }`}
                    >
                      {copied ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                    <button
                      type="button"
                      title="删除此条"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDelete(item.id)
                      }}
                      className="h-6 w-6 rounded-md inline-flex items-center justify-center text-notion-muted hover:text-rose-600 hover:bg-white dark:hover:bg-[#1B1B1A] transition-colors"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
})

export default TranslateHistoryPopover
