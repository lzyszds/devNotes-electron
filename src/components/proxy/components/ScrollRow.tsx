/*
 * 横向滚动条带：给「一排放不下的策略组 / 分类」提供自然的多端交互。
 *
 * 支持三种翻动方式：
 * 1. 鼠标滚轮：指针悬停在条带内上下滚动时自动转成横向滚动（不抢外层页面滚动）；
 * 2. 鼠标拖拽：左键按住拖移 > 5px 即进入平移态，松手自动屏蔽误触的点击事件；
 * 3. 左右按钮 & 键盘（← → Home End）：作为显式提示与无障碍兜底，只在确实有溢出时出现。
 *
 * 边缘渐隐用 mask 而不是盖一层白底渐变 —— 条带底下是半透明玻璃，mask 与背景无关。
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

const FADE = 32
const DRAG_THRESHOLD = 5

interface EdgeState {
  start: boolean
  end: boolean
}

export default function ScrollRow({
  children,
  ariaLabel,
  className,
  scrollerClassName,
}: {
  children: ReactNode
  ariaLabel: string
  className?: string
  scrollerClassName?: string
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState<EdgeState>({ start: false, end: false })
  const [dragging, setDragging] = useState(false)

  // 拖拽状态放在 ref 里，避免每个 pointermove 触发重渲染
  const dragRef = useRef<{
    active: boolean
    moved: boolean
    pointerId: number
    startX: number
    startScrollLeft: number
  }>({ active: false, moved: false, pointerId: -1, startX: 0, startScrollLeft: 0 })

  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const start = el.scrollLeft > 1
    const end = max > 1 && el.scrollLeft < max - 1
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }))
  }, [])

  // 子节点一变（新增 / 删除分类）就重新量一次，状态未变时不重渲染
  useEffect(measure)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll', measure, { passive: true })

    // 鼠标纵向滚轮转横向滚动：只有容器真的存在横向溢出时才接管，避免干扰普通页面滚动
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      const next = el.scrollLeft + event.deltaY
      const atStart = el.scrollLeft <= 0 && event.deltaY < 0
      const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1 && event.deltaY > 0
      if (atStart || atEnd) return
      event.preventDefault()
      el.scrollLeft = next
    }
    el.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
      el.removeEventListener('wheel', onWheel)
    }
  }, [measure])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType === 'touch') return
    const el = scrollerRef.current
    if (!el || el.scrollWidth <= el.clientWidth + 1) return
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: el.scrollLeft,
    }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current
    const el = scrollerRef.current
    if (!state.active || !el) return
    const dx = event.clientX - state.startX
    if (!state.moved && Math.abs(dx) > DRAG_THRESHOLD) {
      state.moved = true
      setDragging(true)
      try {
        el.setPointerCapture(state.pointerId)
      } catch {
        // 某些合成事件下 capture 可能失败，不影响继续平移
      }
    }
    if (state.moved) {
      el.scrollLeft = state.startScrollLeft - dx
    }
  }

  const endDrag = () => {
    const state = dragRef.current
    if (!state.active) return
    state.active = false
    if (state.moved) {
      setDragging(false)
      // 保留 moved 标记到本轮 click 事件结束后再清，用于拦截拖拽松手产生的误点击
      window.setTimeout(() => {
        dragRef.current.moved = false
      }, 0)
    }
  }

  const scrollBy = (direction: -1 | 1) => {
    const el = scrollerRef.current
    if (!el) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    el.scrollBy({
      left: direction * Math.max(220, el.clientWidth * 0.7),
      behavior: reduced ? 'auto' : 'smooth',
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    const jump = event.key === 'Home' ? 'start' : event.key === 'End' ? 'end' : null
    if (!step && !jump) return
    const el = scrollerRef.current
    if (!el) return
    const items = [...el.querySelectorAll<HTMLElement>('[data-scroll-item]')]
    if (!items.length) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    if (current < 0) return
    event.preventDefault()
    const next = jump === 'start' ? 0 : jump === 'end' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, current + step))
    items[next]?.focus()
    items[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const hasOverflow = edges.start || edges.end
  const mask =
    edges.start && edges.end
      ? `linear-gradient(to right, transparent 0, #000 ${FADE}px, #000 calc(100% - ${FADE}px), transparent 100%)`
      : edges.start
        ? `linear-gradient(to right, transparent 0, #000 ${FADE}px)`
        : edges.end
          ? `linear-gradient(to right, #000 calc(100% - ${FADE}px), transparent 100%)`
          : undefined

  return (
    <div className={cn('relative flex min-w-0 items-center', className)}>
      {edges.start && (
        <button
          type="button"
          onClick={() => scrollBy(-1)}
          aria-label={`${ariaLabel}：向左滚动`}
          className="absolute left-0 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-line bg-sheet/95 text-ink-muted shadow-sm transition-colors hover:text-ink"
        >
          <ChevronLeft size={14} />
        </button>
      )}
      <div
        ref={scrollerRef}
        role="group"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(event) => {
          if (dragRef.current.moved) {
            event.preventDefault()
            event.stopPropagation()
            dragRef.current.moved = false
          }
        }}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className={cn(
          'scrollbar-hide flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain py-1 scroll-px-8',
          hasOverflow && !dragging && 'cursor-grab',
          dragging ? 'cursor-grabbing select-none' : 'snap-x snap-proximity',
          scrollerClassName,
        )}
      >
        {children}
      </div>
      {edges.end && (
        <button
          type="button"
          onClick={() => scrollBy(1)}
          aria-label={`${ariaLabel}：向右滚动`}
          className="absolute right-0 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-line bg-sheet/95 text-ink-muted shadow-sm transition-colors hover:text-ink"
        >
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  )
}
