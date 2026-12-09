/*
 * 环形字符计数输入框（源自 MotionLab Studio · pro-17-char-ring）。
 *
 * 把剩余字数与 SVG 环形进度直接嵌在输入框右端（而不是悬在外部），
 * 视觉上是一体化控件；接近上限切 --s-warn，达到/超出上限切 --s-danger，
 * 继续按键时触发容器横向阻尼抖动提醒。
 */
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface CharRingProps {
  /** 受控输入值；传入时渲染内置输入框的一体化形态 */
  value?: string
  /** 输入变更回调（与 value 搭配） */
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void
  /** 仅作纯指示器使用时的当前字数（不传 value 时生效） */
  current?: number
  max: number
  placeholder?: string
  disabled?: boolean
  className?: string
  ariaLabel?: string
}

const R = 9
const C = 2 * Math.PI * R

export default function CharRing({
  value,
  onChange,
  current,
  max,
  placeholder = '输入内容…',
  disabled = false,
  className,
  ariaLabel,
}: CharRingProps) {
  const isEmbedded = value !== undefined && onChange !== undefined
  const len = isEmbedded ? value.length : (current ?? 0)
  const safeMax = Math.max(1, max)
  const ratio = Math.min(1, len / safeMax)
  const remaining = safeMax - len
  const tone = remaining <= 0 ? 'danger' : ratio >= 0.75 ? 'warn' : 'info'

  const [shaking, setShaking] = useState(false)
  const shakeTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current)
    }
  }, [])

  const triggerShake = () => {
    setShaking(false)
    // 下一帧重挂 data-shake，确保连续超限按键每次都能重播阻尼抖动
    window.requestAnimationFrame(() => {
      setShaking(true)
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current)
      shakeTimerRef.current = window.setTimeout(() => setShaking(false), 360)
    })
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (len >= safeMax && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      triggerShake()
    }
  }

  const ringEl = (
    <span
      data-tone={tone}
      aria-label={ariaLabel ?? `已输入 ${len} / ${safeMax} 字`}
      className={cn('cr-wrap', !isEmbedded && className)}
    >
      <span className="cr-count">{remaining}</span>
      <svg className="cr-ring" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="cr-track" cx="12" cy="12" r={R} />
        <circle
          className="cr-arc"
          cx="12"
          cy="12"
          r={R}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - ratio)}
        />
      </svg>
    </span>
  )

  if (!isEmbedded) return ringEl

  return (
    <div
      data-tone={tone}
      data-shake={shaking ? 'true' : undefined}
      className={cn('cr-box', className)}
    >
      <input
        type="text"
        value={value}
        onChange={onChange}
        onKeyDown={handleKeyDown}
        maxLength={safeMax}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className="cr-input"
      />
      {ringEl}
    </div>
  )
}
