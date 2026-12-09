/*
 * 弹簧分段器：凹陷轨道 + 会「弹」到选中项的白色滑块（参考代理设计稿的 .seg-bar）。
 *
 * 和 ToolKit 的 Segmented 的区别：那个是纯按钮变色，零位移；这个有绝对定位滑块
 * 按 offsetLeft/offsetWidth 平移，位移用带过冲的弹簧曲线做过渡，切换时有弹感 ——
 * 「导入订阅」弹窗顶部、代理页顶栏的开关型 tab 都是这一颗。样式在 ./tactile.css。
 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { cn } from '@/lib/utils'
import './tactile.css'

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
  /** 无障碍名称：多点几个字的分段器没有可见的组标题 */
  ariaLabel: string
}

export default function SpringSegmented<T extends string>({
  value,
  options,
  onChange,
  className,
  ariaLabel,
}: SpringSegmentedProps<T>) {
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
    <div ref={barRef} className={cn('px-seg px-well', className)} role="tablist" aria-label={ariaLabel}>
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
            role="tab"
            aria-selected={option.value === value}
            data-seg={option.value}
            className={cn(option.value === value && 'is-on')}
            onClick={() => onChange(option.value)}
          >
            {Icon && <Icon size={13} className="mr-1 inline-block align-[-2px]" />}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
