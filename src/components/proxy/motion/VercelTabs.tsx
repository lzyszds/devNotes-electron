/*
 * 双轨 Tab（设计稿的 Vercel Dual-Track Tabs）：悬停聚光块 + 弹簧下划线。
 *
 * 两条轨道各管各的：
 * - 下划线只跟「选中项」走，切 Tab 时用带过冲的弹簧滑过去；
 * - 聚光块只跟「指针悬停项」走，收敛缓动，离开整条 Tab 时淡出。
 *
 * 尺寸靠 offsetLeft / offsetWidth 实测：文案长短与字体回退都会改变宽度，
 * 窗口缩放、侧栏拖动时用 ResizeObserver 重测。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export interface VercelTabsProps<T extends string> {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  ariaLabel: string
}

interface Box {
  left: number
  width: number
}

export default function VercelTabs<T extends string>({ value, options, onChange, ariaLabel }: VercelTabsProps<T>) {
  const navRef = useRef<HTMLElement>(null)
  const [line, setLine] = useState<Box | null>(null)
  const [hover, setHover] = useState<Box | null>(null)
  // 首次挂载时不要从 0 滑过去，直接落位
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const measure = useCallback(() => {
    const btn = navRef.current?.querySelector<HTMLButtonElement>(`[data-vtab="${value}"]`)
    if (!btn) return
    // 下划线比按钮窄 16px（左右各让出 8px），和设计稿一致
    setLine({ left: btn.offsetLeft + 8, width: Math.max(0, btn.offsetWidth - 16) })
  }, [value])

  useLayoutEffect(() => {
    measure()
    const nav = navRef.current
    if (!nav) return
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [measure, options.length])

  return (
    <nav ref={navRef} className="relative inline-flex h-14 items-center gap-0.5" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
      <div
        aria-hidden
        className="pointer-events-none absolute left-0 top-[13px] h-[30px] rounded-lg bg-wash transition-[transform,width,opacity] duration-[260ms] ease-[var(--px-ease)]"
        style={
          hover
            ? { opacity: 1, width: hover.width, transform: `translateX(${hover.left}px)` }
            : { opacity: 0, width: 0 }
        }
      />
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-ink transition-[transform,width] duration-[420ms] ease-[var(--px-spring)]"
        style={
          line
            ? { width: line.width, transform: `translateX(${line.left}px)`, transition: mounted ? undefined : 'none' }
            : { opacity: 0 }
        }
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-vtab={option.value}
          aria-current={option.value === value ? 'page' : undefined}
          onMouseEnter={(event) => {
            const btn = event.currentTarget
            setHover({ left: btn.offsetLeft, width: btn.offsetWidth })
          }}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative z-[1] h-[30px] cursor-pointer whitespace-nowrap rounded-lg border-0 bg-transparent px-3 text-[13px] font-medium text-faint transition-colors hover:text-ink',
            option.value === value && 'font-semibold text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </nav>
  )
}
