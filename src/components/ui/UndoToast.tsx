/*
 * 悬停暂停倒计时的撤销提示（源自 MotionLab Studio · undo-toast）。
 *
 * 底部倒计时条走 requestAnimationFrame + scaleX（零布局回流），
 * 鼠标悬停或键盘聚焦内部撤销按钮时自动暂停倒计时，移出后无缝续跑。
 */
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface UndoToastProps {
  open: boolean
  message: string
  undoLabel?: string
  /** 倒计时总时长（ms），默认 3200 */
  durationMs?: number
  onUndo: () => void
  onClose: () => void
  className?: string
}

export default function UndoToast({
  open,
  message,
  undoLabel = '撤销',
  durationMs = 3200,
  onUndo,
  onClose,
  className,
}: UndoToastProps) {
  const barRef = useRef<HTMLDivElement>(null)
  const pausedRef = useRef(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (!open) return
    let raf = 0
    let remain = durationMs
    let last = performance.now()

    const tick = (now: number) => {
      if (!pausedRef.current) {
        remain -= now - last
        const pct = Math.max(0, remain / durationMs)
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${pct})`
        }
        if (remain <= 0) {
          onClose()
          return
        }
      }
      last = now
      raf = requestAnimationFrame(tick)
    }

    if (barRef.current) barRef.current.style.transform = 'scaleX(1)'
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [open, durationMs, onClose])

  const setPause = (next: boolean) => {
    pausedRef.current = next
    setPaused(next)
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-open={open ? 'true' : 'false'}
      data-paused={paused ? 'true' : 'false'}
      onMouseEnter={() => setPause(true)}
      onMouseLeave={() => setPause(false)}
      onFocus={() => setPause(true)}
      onBlur={() => setPause(false)}
      className={cn('ut-toast', className)}
    >
      <span className="ut-msg">{message}</span>
      <button
        type="button"
        data-no-ripple
        tabIndex={open ? 0 : -1}
        onClick={() => {
          onUndo()
          onClose()
        }}
        className="ut-undo"
      >
        {undoLabel}
      </button>
      <div ref={barRef} className="ut-bar" />
    </div>
  )
}
