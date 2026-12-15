/*
 * 统一分段 / 标签切换器（SpringSegmented / Segmented / Tabs 统一入口）。
 *
 * 支持两种物理动效模式（motion）：
 * 1. spring（默认 · 弹簧滑移）：共享白片沿轨道用 --spring 带轻微过冲平滑滑到目标项；
 * 2. liquid（液态粘滞）：切换时滑块先向目标项粘滞拉长并略微收窄高度（桥接新旧两项），
 *    再沿 --spring 弹性收束落位，呈现液滴牵引手感。
 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './tactile.css'

export interface SpringSegmentOption<T extends string> {
  value: T
  label: ReactNode
  icon?: ComponentType<{ size?: number | string; className?: string }>
}

export type SegmentMotion = 'spring' | 'liquid'

export interface SpringSegmentedProps<T extends string> {
  value: T
  options: readonly SpringSegmentOption<T>[]
  onChange: (value: T) => void
  /** 动效模式：spring 弹簧滑移（默认）| liquid 液态粘滞 */
  motion?: SegmentMotion
  /** 尺寸档：md 标准（h-7）| sm 紧凑工具栏（h-6） */
  size?: 'sm' | 'md'
  className?: string
  /** 无障碍名称 */
  ariaLabel?: string
}

interface PillRect {
  left: number
  width: number
}

interface LiquidState {
  rect: PillRect
  stretching: boolean
}

export default function SpringSegmented<T extends string>({
  value,
  options,
  onChange,
  motion = 'spring',
  size = 'md',
  className,
  ariaLabel = '切换选项',
}: SpringSegmentedProps<T>) {
  const barRef = useRef<HTMLDivElement>(null)
  const prevRectRef = useRef<PillRect | null>(null)
  const timerRef = useRef<number | null>(null)

  const [state, setState] = useState<LiquidState | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  // 量测选中项几何；liquid 模式下先拉长桥接新旧两项，再收束到目标项
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return

    const readTarget = (): PillRect | null => {
      const btn = bar.querySelector<HTMLButtonElement>(`[data-seg="${value}"]`)
      if (!btn) return null
      return { left: btn.offsetLeft - 2, width: btn.offsetWidth }
    }

    const sync = (animateLiquid: boolean) => {
      const next = readTarget()
      if (!next) return

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }

      const prev = prevRectRef.current
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

      if (
        animateLiquid &&
        motion === 'liquid' &&
        mounted &&
        !prefersReduced &&
        prev &&
        (prev.left !== next.left || prev.width !== next.width)
      ) {
        // 第一拍：液态粘滞拉长，跨越旧项与新项之间的区间并略微压扁（scaleY 0.82）
        const bridgeLeft = Math.min(prev.left, next.left)
        const bridgeRight = Math.max(prev.left + prev.width, next.left + next.width)
        const bridgeWidth = bridgeRight - bridgeLeft

        setState({ rect: { left: bridgeLeft, width: bridgeWidth }, stretching: true })

        // 第二拍：尾部弹性收束落位到目标项
        timerRef.current = window.setTimeout(() => {
          setState({ rect: next, stretching: false })
          timerRef.current = null
        }, 125)
      } else {
        setState({ rect: next, stretching: false })
      }

      prevRectRef.current = next
    }

    sync(true)

    const observer = new ResizeObserver(() => sync(false))
    observer.observe(bar)
    const onResize = () => sync(false)
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, options.length, motion])

  const pillStyle: CSSProperties | undefined = state
    ? {
        width: state.rect.width,
        transform: state.stretching
          ? `translateX(${state.rect.left}px) scaleY(0.82)`
          : `translateX(${state.rect.left}px) scaleY(1)`,
        transition: !mounted
          ? 'none'
          : state.stretching
            ? 'transform 125ms var(--ease), width 125ms var(--ease)'
            : motion === 'liquid'
              ? 'transform 380ms var(--spring), width 380ms var(--spring)'
              : undefined,
      }
    : undefined

  return (
    <div
      ref={barRef}
      className={cn('px-seg px-well', size === 'sm' && 'is-sm', className)}
      role="tablist"
      aria-label={ariaLabel}
    >
      {state && <div className="px-seg-pill" style={pillStyle} />}
      {options.map((option) => {
        const Icon = option.icon
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            data-no-ripple
            role="tab"
            aria-selected={active}
            data-seg={option.value}
            className={cn(active && 'is-on')}
            onClick={() => onChange(option.value)}
          >
            {Icon && (
              <Icon
                size={size === 'sm' ? 12 : 13}
                className={cn('mr-1 inline-block align-[-2px]', active && 'text-cobalt')}
              />
            )}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
