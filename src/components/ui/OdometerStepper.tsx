/*
 * 里程表步进计数器（源自 MotionLab Studio · odometer-stepper）。
 *
 * 数值增减时按方向上下模糊滑入（--spring），触碰 min / max 边界时整颗控件轻微水平碰撞抖动。
 */
import { useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface OdometerStepperProps {
  value: number
  onChange: (next: number) => void
  min?: number
  max?: number
  step?: number
  ariaLabel?: string
  className?: string
}

export default function OdometerStepper({
  value,
  onChange,
  min = 0,
  max = 99,
  step = 1,
  ariaLabel = '数值步进',
  className,
}: OdometerStepperProps) {
  const [dir, setDir] = useState<'up' | 'down' | null>(null)
  const [bump, setBump] = useState(false)
  const bumpTimer = useRef<number | null>(null)

  const triggerBump = () => {
    setBump(false)
    window.requestAnimationFrame(() => {
      setBump(true)
      if (bumpTimer.current !== null) window.clearTimeout(bumpTimer.current)
      bumpTimer.current = window.setTimeout(() => setBump(false), 320)
    })
  }

  const move = (delta: number) => {
    const next = value + delta
    if (next < min || next > max) {
      triggerBump()
      return
    }
    setDir(delta > 0 ? 'up' : 'down')
    onChange(next)
  }

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('os-wrap', bump && 'is-bump', className)}
    >
      <button
        type="button"
        data-no-ripple
        aria-label="减少"
        onClick={() => move(-step)}
        className="os-btn"
      >
        <Minus size={14} strokeWidth={2.4} />
      </button>
      <div className="os-vp" aria-live="polite">
        <span key={value} className="os-num" data-dir={dir ?? undefined}>
          {value}
        </span>
      </div>
      <button
        type="button"
        data-no-ripple
        aria-label="增加"
        onClick={() => move(step)}
        className="os-btn"
      >
        <Plus size={14} strokeWidth={2.4} />
      </button>
    </div>
  )
}
