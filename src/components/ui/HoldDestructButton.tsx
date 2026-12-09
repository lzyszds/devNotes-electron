/*
 * 长按充能危险操作按钮（源自 MotionLab Studio · hold-destruct）。
 *
 * 按住鼠标 / 触摸 / 键盘 Space 或 Enter 时红色进度层沿 scaleX 充能，
 * 提前松手则平滑回退到 0，完整充能后触发 onConfirm 并显示完成反馈。
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface HoldDestructButtonProps {
  /** 初始文案，默认「长按清空缓存」 */
  label?: string
  /** 长按充能中的文案，默认「继续按住…」 */
  holdingLabel?: string
  /** 完成后的短暂提示，默认「已执行」 */
  doneLabel?: string
  /** 长按触发所需时长（ms），默认 950 */
  holdMs?: number
  disabled?: boolean
  onConfirm: () => void
  className?: string
}

type HoldPhase = 'idle' | 'holding' | 'done'

export default function HoldDestructButton({
  label = '长按清空缓存',
  holdingLabel = '继续按住…',
  doneLabel = '已执行',
  holdMs = 950,
  disabled = false,
  onConfirm,
  className,
}: HoldDestructButtonProps) {
  const [phase, setPhase] = useState<HoldPhase>('idle')
  const fillRef = useRef<HTMLDivElement>(null)
  const rafRef = useRef<number>(0)
  const resetTimerRef = useRef<number | null>(null)
  const holdingRef = useRef(false)

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current)
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current)
    }
  }, [])

  const setFill = (pct: number, smooth = false) => {
    const el = fillRef.current
    if (!el) return
    el.style.transition = smooth ? 'transform 260ms var(--ease)' : 'none'
    el.style.transform = `scaleX(${pct})`
  }

  const startHold = () => {
    if (disabled || phase === 'done' || holdingRef.current) return
    holdingRef.current = true
    setPhase('holding')
    const start = performance.now()

    const tick = (now: number) => {
      if (!holdingRef.current) return
      const pct = Math.min(1, (now - start) / holdMs)
      setFill(pct, false)
      if (pct >= 1) {
        holdingRef.current = false
        setPhase('done')
        onConfirm()
        resetTimerRef.current = window.setTimeout(() => {
          setPhase('idle')
          setFill(0, true)
          resetTimerRef.current = null
        }, 1200)
        return
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  const cancelHold = () => {
    if (!holdingRef.current) return
    holdingRef.current = false
    cancelAnimationFrame(rafRef.current)
    setPhase('idle')
    setFill(0, true)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.repeat) return
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      startHold()
    }
  }

  const handleKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      cancelHold()
    }
  }

  const text = phase === 'done' ? doneLabel : phase === 'holding' ? holdingLabel : label

  return (
    <button
      type="button"
      data-no-ripple
      data-phase={phase}
      disabled={disabled}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      className={cn('hd-btn', className)}
    >
      <div ref={fillRef} className="hd-fill" style={{ transform: 'scaleX(0)' }} />
      <span className="hd-tx">{text}</span>
    </button>
  )
}
