/*
 * 动效面包屑导航（源自 MotionLab Studio · animated-crumb）。
 *
 * 新增层级从左侧轻模糊弹簧滑入，点击任意上级层级可回退；完整键盘可达。
 */
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface BreadcrumbItem {
  id: string
  label: string
}

export interface AnimatedBreadcrumbProps {
  items: readonly BreadcrumbItem[]
  onSelect: (index: number, item: BreadcrumbItem) => void
  ariaLabel?: string
  className?: string
}

export default function AnimatedBreadcrumb({
  items,
  onSelect,
  ariaLabel = '路径导航',
  className,
}: AnimatedBreadcrumbProps) {
  return (
    <nav aria-label={ariaLabel} className={cn('ab-nav', className)}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1
        return (
          <span key={item.id} className="ab-item">
            {idx > 0 && <ChevronRight size={13} className="text-faint" aria-hidden="true" />}
            <button
              type="button"
              data-no-ripple
              data-current={isLast ? 'true' : 'false'}
              aria-current={isLast ? 'page' : undefined}
              disabled={isLast}
              onClick={() => onSelect(idx, item)}
              className="ab-btn"
            >
              {item.label}
            </button>
          </span>
        )
      })}
    </nav>
  )
}
