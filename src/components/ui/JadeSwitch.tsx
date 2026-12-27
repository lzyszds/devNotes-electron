/*
 * JadeSwitch —— 云宫翡翠弹簧开关。
 *
 * 视觉与交互对齐 docs/tiangong-reference.html：
 * - 激活态轨道点亮为 --tg-jade，滑块沿 --tg-spring（0.34, 1.48, 0.64, 1）弹性滑移；
 * - 提供 sm（36x20，适配紧凑行）与 md（42x22，默认，与常驻服务条对齐）两档尺寸。
 */
import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

export type JadeSwitchSize = 'sm' | 'md'

export interface JadeSwitchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  /** 当前是否开启 */
  checked: boolean
  /** 切换回调 */
  onChange: (checked: boolean) => void
  /** 尺寸档位：sm (36x20) / md (42x22，默认) */
  size?: JadeSwitchSize
  /** 无障碍标签（未在外部包裹 label 时必填） */
  ariaLabel?: string
}

const SIZE_SPECS: Record<
  JadeSwitchSize,
  { width: number; height: number; thumb: number; travel: number }
> = {
  sm: { width: 36, height: 20, thumb: 14, travel: 16 },
  md: { width: 42, height: 22, thumb: 16, travel: 20 },
}

export default function JadeSwitch({
  checked,
  onChange,
  size = 'md',
  disabled = false,
  ariaLabel,
  className,
  style,
  onClick,
  ...rest
}: JadeSwitchProps) {
  const spec = SIZE_SPECS[size]

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented && !disabled) {
          onChange(!checked)
        }
      }}
      className={cn('tg-jade-switch', className)}
      style={{
        width: spec.width,
        height: spec.height,
        ...style,
      }}
      {...rest}
    >
      <span
        aria-hidden
        className="tg-jade-switch-thumb"
        style={{
          width: spec.thumb,
          height: spec.thumb,
          transform: checked ? `translateX(${spec.travel}px)` : 'translateX(0px)',
        }}
      />
    </button>
  )
}
