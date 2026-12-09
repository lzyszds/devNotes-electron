/*
 * 触感星级评分（源自 MotionLab Studio · star-rating）。
 *
 * 悬停预览星级时当前星带弹簧放大微倾（scale 1.24 rotate -6deg），点击确认，支持键盘操作。
 */
import { useState } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface StarRatingProps {
  value: number
  onChange: (next: number) => void
  max?: number
  labels?: readonly string[]
  ariaLabel?: string
  className?: string
}

const DEFAULT_LABELS = ['点击打分', '需改进', '一般', '还不错', '很满意', '极佳体验']

export default function StarRating({
  value,
  onChange,
  max = 5,
  labels = DEFAULT_LABELS,
  ariaLabel = '星级评分',
  className,
}: StarRatingProps) {
  const [hovered, setHovered] = useState(0)
  const display = hovered || value

  return (
    <div className={cn('inline-flex items-center gap-2.5', className)}>
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        onMouseLeave={() => setHovered(0)}
        className="sr-row"
      >
        {Array.from({ length: max }, (_, i) => {
          const score = i + 1
          return (
            <button
              key={score}
              type="button"
              role="radio"
              data-no-ripple
              aria-checked={value === score}
              aria-label={`${score} 星`}
              data-lit={score <= display ? 'true' : 'false'}
              data-hov={hovered === score ? 'true' : 'false'}
              onMouseEnter={() => setHovered(score)}
              onFocus={() => setHovered(score)}
              onBlur={() => setHovered(0)}
              onClick={() => onChange(score)}
              className="sr-star"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
            </button>
          )
        })}
      </div>
      {labels[display] && (
        <span className="text-xs font-medium text-ink-muted">{labels[display]}</span>
      )}
    </div>
  )
}
