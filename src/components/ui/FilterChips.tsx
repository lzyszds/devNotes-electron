/*
 * 弹簧勾选展开筛选标签（源自 MotionLab Studio · filter-chips）。
 *
 * 多选胶囊组：选中时左侧勾号沿 --spring 弹性展开占位、胶囊切高对比色；
 * 取消时平滑收起，支持键盘 Enter / Space 切换。
 */
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface FilterChipOption<T extends string = string> {
  value: T
  label: string
}

export interface FilterChipsProps<T extends string = string> {
  options: readonly FilterChipOption<T>[]
  value: readonly T[]
  onChange: (next: T[]) => void
  ariaLabel?: string
  className?: string
}

export default function FilterChips<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel = '筛选标签',
  className,
}: FilterChipsProps<T>) {
  const toggle = (item: T) => {
    const exists = value.includes(item)
    onChange(exists ? value.filter((v) => v !== item) : [...value, item])
  }

  return (
    <div role="group" aria-label={ariaLabel} className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {options.map((opt) => {
        const on = value.includes(opt.value)
        return (
          <button
            key={opt.value}
            type="button"
            data-no-ripple
            data-on={on ? 'true' : 'false'}
            aria-pressed={on}
            onClick={() => toggle(opt.value)}
            className="fc-chip"
          >
            <span className="fc-chk" aria-hidden="true">
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              >
                <path d="M5 13l4 4L19 7" />
              </svg>
            </span>
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}
