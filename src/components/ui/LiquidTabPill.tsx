/*
 * 液态 Tab 药丸（设计稿的 Liquid Tab Pill）：滑块像橡皮筋一样先拉伸再回弹。
 *
 * 从代理页收编到公共件：圆角胶囊轨道 + 浮起白色药丸滑块，药丸里可放图标与两行小字。
 * 切项时把滑块先摆到「横向拉长 1.18、纵向压扁 0.88」，140ms 后再放回 1:1。
 * 只在「值真的变了」时拉伸：窗口缩放导致的重测不该触发弹跳。
 *
 * 样式在 ./LiquidTabPill.css（已从 .proxy-v2 作用域解出，任何页面都能用）。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'
import './LiquidTabPill.css'

export interface LiquidTabOption<T extends string> {
  value: T
  label: string
  icon?: ComponentType<{ size?: number | string; className?: string }>
  /** 药丸下方的一行小字（如该组已选节点），比塞进药丸文字里更好读 */
  hint?: string
}

export interface LiquidTabPillProps<T extends string> {
  value: T
  options: Array<LiquidTabOption<T>>
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
}

interface PillBox {
  left: number
  width: number
  stretch: boolean
}

const STRETCH_MS = 140

export default function LiquidTabPill<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: LiquidTabPillProps<T>) {
  const hasHint = options.some((option) => option.hint)
  const barRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<PillBox | null>(null)
  const [mounted, setMounted] = useState(false)
  const stretchTimer = useRef<number | null>(null)
  const prevValueRef = useRef(value)

  useEffect(() => setMounted(true), [])

  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const changed = prevValueRef.current !== value
    prevValueRef.current = value

    const measure = () => {
      const btn = bar.querySelector<HTMLButtonElement>(`[data-liq="${value}"]`)
      if (!btn) return
      const left = btn.offsetLeft - 3
      const width = btn.offsetWidth
      if (stretchTimer.current !== null) window.clearTimeout(stretchTimer.current)
      setPill({ left, width, stretch: changed })
      if (changed) {
        stretchTimer.current = window.setTimeout(() => {
          setPill((current) => (current ? { ...current, stretch: false } : current))
        }, STRETCH_MS)
      }
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => {
      observer.disconnect()
      if (stretchTimer.current !== null) window.clearTimeout(stretchTimer.current)
    }
  }, [value, options])

  return (
    <div ref={barRef} className={cn('px-liq', hasHint && 'has-hint', className)} role="group" aria-label={ariaLabel}>
      {pill && (
        <div
          className={cn('px-liq-pill', hasHint && 'has-hint')}
          style={{
            width: pill.width,
            transform: pill.stretch
              ? `translateX(${pill.left}px) scaleX(1.18) scaleY(0.88)`
              : `translateX(${pill.left}px) scaleX(1) scaleY(1)`,
            transition: mounted ? undefined : 'none',
          }}
        />
      )}
      {options.map((option) => {
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            data-liq={option.value}
            aria-pressed={option.value === value}
            className={cn(option.value === value && 'is-on')}
            onClick={() => onChange(option.value)}
          >
            {Icon && <Icon size={13} />}
            <span className="flex flex-col items-start leading-none">
              <span>{option.label}</span>
              {option.hint && <span className="mt-0.5 text-[9.5px] font-medium opacity-60">{option.hint}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
