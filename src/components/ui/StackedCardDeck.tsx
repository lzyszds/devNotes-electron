/*
 * 磁吸卡匣 + 立体叠牌收纳舱（从局域网互传左侧设备列表收编）。
 *
 * - SpringCardDeck：固定每页 N 张卡的无滚动条翻页卡匣，支持滚轮节流切页、
 *   方向弹簧过渡与底部动态胶囊分页指示点。
 * - StackedCardPocket：默认折叠为 2~3 层立体错落叠牌的收纳舱，点击展开为
 *   浅底容器（含折叠标题行与可选右侧操作槽，如行内确认清理）。
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Layers } from 'lucide-react'

export interface SpringCardDeckProps<T> {
  items: readonly T[]
  /** 每页展示的卡片数量，默认 3 */
  pageSize?: number
  /** 单张卡片渲染函数 */
  renderItem: (item: T, index: number) => ReactNode
  /** 可选稳定 key 提取器；不传时回退为页内下标 */
  keyExtractor?: (item: T, index: number) => string | number
  /** 滚轮翻页节流冷却时间（ms），默认 210 */
  wheelCooldownMs?: number
  prevLabel?: string
  nextLabel?: string
  className?: string
}

export function SpringCardDeck<T>({
  items,
  pageSize = 3,
  renderItem,
  keyExtractor,
  wheelCooldownMs = 210,
  prevLabel = '上一页',
  nextLabel = '下一页',
  className = '',
}: SpringCardDeckProps<T>) {
  const reducedMotion = Boolean(useReducedMotion())
  const safeSize = Math.max(1, pageSize)
  const pageCount = Math.max(1, Math.ceil(items.length / safeSize))
  const [page, setPage] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const wheelLockRef = useRef(0)

  useEffect(() => {
    setPage((prev) => Math.min(prev, pageCount - 1))
  }, [pageCount])

  const goToPage = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(pageCount - 1, next))
      if (clamped === page) return
      setDir(clamped > page ? 1 : -1)
      setPage(clamped)
    },
    [page, pageCount],
  )

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (pageCount <= 1 || Math.abs(e.deltaY) < 8) return
    e.preventDefault()
    const now = Date.now()
    if (now - wheelLockRef.current < wheelCooldownMs) return
    wheelLockRef.current = now
    if (e.deltaY > 0) goToPage(page + 1)
    else goToPage(page - 1)
  }

  const start = page * safeSize
  const slice = items.slice(start, start + safeSize)

  return (
    <div onWheel={handleWheel} className={`flex flex-col gap-1.5 ${className}`.trim()}>
      <div className="relative overflow-hidden">
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.div
            key={page}
            custom={dir}
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: dir > 0 ? 18 : -18, scale: 0.97 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: dir > 0 ? -18 : 18, scale: 0.97 }
            }
            transition={
              reducedMotion
                ? { duration: 0.1 }
                : { type: 'spring', stiffness: 380, damping: 30, mass: 0.85 }
            }
            className="flex flex-col gap-1"
          >
            {slice.map((item, idx) => {
              const absIndex = start + idx
              const key = keyExtractor ? keyExtractor(item, absIndex) : absIndex
              return <Fragment key={key}>{renderItem(item, absIndex)}</Fragment>
            })}
          </motion.div>
        </AnimatePresence>
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-between px-1 pt-0.5">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => goToPage(page - 1)}
            aria-label={prevLabel}
            className="flex h-5 w-5 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-wash hover:text-ink disabled:opacity-30"
          >
            <ChevronLeft size={12} />
          </button>

          <div className="flex items-center gap-1" title="滚轮或点击切换页">
            {Array.from({ length: pageCount }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => goToPage(idx)}
                aria-label={`第 ${idx + 1} 页`}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  idx === page
                    ? 'w-4 bg-cobalt'
                    : 'w-1.5 bg-line-strong hover:bg-ink-muted/60'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            disabled={page >= pageCount - 1}
            onClick={() => goToPage(page + 1)}
            aria-label={nextLabel}
            className="flex h-5 w-5 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-wash hover:text-ink disabled:opacity-30"
          >
            <ChevronRight size={12} />
          </button>
        </div>
      )}
    </div>
  )
}

export interface StackedCardPocketProps {
  /** 收纳舱标题（如「离线历史」） */
  title: string
  /** 收纳条目总数；>=2 显示第二层叠牌，>=3 显示第三层叠牌 */
  count: number
  /** 收起态的副标题摘要（如前两项名称预览） */
  preview?: ReactNode
  /** 收起态左侧图标，默认 Layers */
  icon?: ReactNode
  /** 受控展开态 */
  open?: boolean
  /** 非受控初始展开态 */
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** 展开态标题行右侧操作槽（如 InlineConfirm 清理按钮） */
  action?: ReactNode
  /** 展开态内部内容，常配合 SpringCardDeck 使用 */
  children: ReactNode
  className?: string
}

export function StackedCardPocket({
  title,
  count,
  preview,
  icon,
  open,
  defaultOpen = false,
  onOpenChange,
  action,
  children,
  className = '',
}: StackedCardPocketProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const isOpen = open ?? innerOpen

  const setOpen = (next: boolean) => {
    if (open === undefined) setInnerOpen(next)
    onOpenChange?.(next)
  }

  return (
    <div className={`flex flex-col gap-1.5 ${className}`.trim()}>
      {!isOpen ? (
        <div className="relative pb-2.5">
          {count >= 3 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-3 bottom-0 h-5 rounded-[11px] border border-line-soft bg-wash/80 transition-transform duration-200 ease-[var(--flow)]"
            />
          )}
          {count >= 2 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-1.5 bottom-1 h-6 rounded-[12px] border border-line bg-sheet/80 shadow-[0_2px_6px_rgba(0,0,0,0.03)] transition-transform duration-200 ease-[var(--flow)]"
            />
          )}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="group/stack relative z-10 flex w-full items-center gap-2 rounded-[12px] border border-line bg-sheet px-2.5 py-2 text-left shadow-tile transition-all duration-200 ease-[var(--flow)] hover:-translate-y-0.5 hover:border-cobalt-line"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-wash text-ink-muted transition-colors group-hover/stack:bg-cobalt-wash group-hover/stack:text-cobalt">
              {icon ?? <Layers size={13} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-medium text-ink">{title}</span>
                <span className="rounded-full bg-wash px-1.5 py-0.2 font-mono text-[10px] font-semibold text-ink-muted tabular-nums">
                  {count}
                </span>
              </div>
              {preview ? (
                <p className="truncate text-[10.5px] text-ink-muted">{preview}</p>
              ) : null}
            </div>
            <ChevronDown
              size={13}
              className="shrink-0 text-ink-muted transition-transform duration-200 group-hover/stack:translate-y-0.5 group-hover/stack:text-cobalt"
            />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 rounded-[14px] border border-line-soft bg-wash/40 p-2">
          <div className="flex min-h-[32px] items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex h-7 items-center gap-1 text-[12px] font-semibold text-ink-muted transition-colors hover:text-ink"
            >
              <ChevronUp size={13} />
              <span>
                {title} ({count})
              </span>
            </button>
            {action}
          </div>
          {children}
        </div>
      )}
    </div>
  )
}

export default SpringCardDeck
