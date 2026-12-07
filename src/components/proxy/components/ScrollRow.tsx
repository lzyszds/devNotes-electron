/*
 * 横向滚动条带：给「一排放不下的分类」一个真正滚得动、也看得出的容器。
 *
 * 为什么需要它：地区筛选这类分类项数量随订阅变（几十个地区），窗口一窄右边
 * 就被裁掉。原来那行只写了 overflow-x-auto + 隐藏滚动条 —— 滚是能滚，但没有
 * 滚动条也没有任何边缘提示，鼠标用户根本不知道右边还有东西，等于「滚不了」。
 *
 * 这里补三件事：
 * 1. 左右滚动按钮：只在真的还有内容时出现，鼠标用户不必靠触控板横滑；
 * 2. 边缘渐隐：用 mask 而不是盖一层渐变 —— 条带底下是半透明玻璃，叠一层
 *    白色渐变会露出色差，mask 与背景无关；
 * 3. 键盘：← → Home End 在项之间移动焦点，焦点项自己滚进可视区。
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

const FADE = 32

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

  /*
   * 可滚范围要在三处更新：滚动时、容器尺寸变化时、内容增减时（筛选项会随订阅
   * 变化）。返回同一个对象当状态没变，否则每次测量都会触发一次重渲染。
   */
  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const start = el.scrollLeft > 1
    const end = max > 1 && el.scrollLeft < max - 1
    setEdges((current) => (current.start === start && current.end === end ? current : { start, end }))
  }, [])

  // 不带依赖数组：子节点一变（新增 / 删除分类）就重新量一次，量出来没变化不会重渲染
  useEffect(measure)

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [measure])

  const scrollBy = (direction: -1 | 1) => {
    const el = scrollerRef.current
    if (!el) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    el.scrollBy({
      left: direction * Math.max(200, el.clientWidth * 0.7),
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
    // 只在焦点已经落在这条带里时才接管方向键，否则会抢走页面其它地方的按键
    const current = items.indexOf(document.activeElement as HTMLElement)
    if (current < 0) return
    event.preventDefault()
    const next = jump === 'start' ? 0 : jump === 'end' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, current + step))
    items[next]?.focus()
    items[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  // 只在真的还有内容的那一侧渐隐；两侧都到头就完全不遮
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
          className="absolute left-0 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-notion-200 bg-white/95 text-notion-muted shadow-sm transition-colors hover:text-notion-ink"
        >
          <ChevronLeft size={14} />
        </button>
      )}
      <div
        ref={scrollerRef}
        role="group"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className={cn(
          // scroll-px：让对齐 / 聚焦的项停在渐隐带之外，不会被遮掉半截
          'scrollbar-hide flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overscroll-x-contain py-1 snap-x snap-proximity scroll-px-8',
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
          className="absolute right-0 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-notion-200 bg-white/95 text-notion-muted shadow-sm transition-colors hover:text-notion-ink"
        >
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  )
}
