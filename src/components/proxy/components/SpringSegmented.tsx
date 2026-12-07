/*
 * 弹簧分段器：轨道 + 会「弹」到选中项的白色滑块，一比一还原参考设计的 .seg-bar。
 *
 * 和 ToolKit 的 Segmented 区别：那个是纯按钮变色，这个有绝对定位滑块按 offsetLeft/offsetWidth
 * 平滑位移，位移用 --px-spring（带过冲）做过渡，切换时有弹感。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'

export interface SpringSegmentOption<T extends string> {
  value: T
  label: string
  icon?: ComponentType<{ size?: number | string; className?: string }>
}

export interface SpringSegmentedProps<T extends string> {
  value: T
  options: Array<SpringSegmentOption<T>>
  onChange: (value: T) => void
  className?: string
}

export default function SpringSegmented<T extends string>({ value, options, onChange, className }: SpringSegmentedProps<T>) {
  const barRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null)

  // 量选中项的几何，滑块跟过去；窗口尺寸变化时重算
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = () => {
      const btn = bar.querySelector<HTMLButtonElement>(`[data-seg="${value}"]`)
      if (!btn) return
      setPill({ left: btn.offsetLeft - 3, width: btn.offsetWidth })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [value, options.length])

  // 首次挂载时不要从 0 滑过去，直接落位
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  return (
    <div ref={barRef} className={cn('px-seg px-well', className)}>
      {pill && (
        <div
          className="px-seg-pill"
          style={{
            width: pill.width,
            transform: `translateX(${pill.left}px)`,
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
            data-seg={option.value}
            onClick={() => onChange(option.value)}
            aria-pressed={option.value === value}
            className={cn('inline-flex items-center gap-1.5', option.value === value && 'is-on')}
          >
            {Icon && <Icon size={14} />}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
