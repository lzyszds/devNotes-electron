/*
 * 物理钟摆通知铃铛（源自 MotionLab Studio · bell-alert）。
 *
 * 未读数增加时铃铛沿顶部支点钟摆晃动，角标带弹簧缩放；归零时角标平滑缩隐。
 */
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface BellAlertButtonProps {
  count: number
  onClick?: () => void
  ariaLabel?: string
  className?: string
}

export default function BellAlertButton({
  count,
  onClick,
  ariaLabel = '通知提醒',
  className,
}: BellAlertButtonProps) {
  const prevRef = useRef(count)
  const [ringing, setRinging] = useState(false)

  useEffect(() => {
    if (count > prevRef.current) {
      setRinging(false)
      const raf = window.requestAnimationFrame(() => setRinging(true))
      const timer = window.setTimeout(() => setRinging(false), 680)
      prevRef.current = count
      return () => {
        window.cancelAnimationFrame(raf)
        window.clearTimeout(timer)
      }
    }
    prevRef.current = count
  }, [count])

  return (
    <button
      type="button"
      data-no-ripple
      aria-label={`${ariaLabel}（${count} 条未读）`}
      onClick={onClick}
      className={cn('ba-btn', className)}
    >
      <svg
        className={cn('ba-bell h-5 w-5', ringing && 'is-ring')}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      <span className="ba-badge" data-zero={count <= 0 ? 'true' : 'false'}>
        {count > 99 ? '99+' : count}
      </span>
    </button>
  )
}
