/*
 * 带意图延迟的模糊预览浮卡（源自 MotionLab Studio · pro-23-intent-hover）。
 *
 * 指针快速掠过触发器时不立刻弹出（默认 180ms 意图延迟），
 * 确认悬停或键盘聚焦后以弹簧缩放 + 去模糊展开，移开后留 120ms 缓冲方便指针移入浮卡。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface IntentHoverCardProps {
  trigger: ReactNode
  children: ReactNode
  openDelay?: number
  closeDelay?: number
  side?: 'top' | 'bottom'
  className?: string
  cardClassName?: string
}

export default function IntentHoverCard({
  trigger,
  children,
  openDelay = 180,
  closeDelay = 120,
  side = 'top',
  className,
  cardClassName,
}: IntentHoverCardProps) {
  const [open, setOpen] = useState(false)
  const timerRef = useRef<number | null>(null)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => clearTimer, [])

  const scheduleOpen = () => {
    clearTimer()
    timerRef.current = window.setTimeout(() => setOpen(true), openDelay)
  }

  const scheduleClose = () => {
    clearTimer()
    timerRef.current = window.setTimeout(() => setOpen(false), closeDelay)
  }

  return (
    <div
      data-open={open ? 'true' : 'false'}
      data-side={side}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onFocus={() => {
        clearTimer()
        setOpen(true)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          scheduleClose()
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          clearTimer()
          setOpen(false)
        }
      }}
      className={cn('ih-wrap', className)}
    >
      <div className="ih-trigger">{trigger}</div>
      <div role="tooltip" className={cn('ih-card', cardClassName)}>
        {children}
      </div>
    </div>
  )
}
