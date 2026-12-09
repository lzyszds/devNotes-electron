/*
 * 触感验证码输入框（源自 MotionLab Studio · tactile-otp）。
 *
 * 每输入一位数字触发弹簧弹跳（otpPop）并自动跳到下一格，支持整段粘贴与 Backspace 逐格回删。
 */
import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface TactileOtpInputProps {
  length?: number
  value: string
  onChange: (next: string) => void
  ariaLabel?: string
  className?: string
}

export default function TactileOtpInput({
  length = 6,
  value,
  onChange,
  ariaLabel = '验证码',
  className,
}: TactileOtpInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([])
  const chars = Array.from({ length }, (_, i) => value[i] ?? '')

  const focusAt = (idx: number) => {
    const target = Math.max(0, Math.min(length - 1, idx))
    refs.current[target]?.focus()
  }

  const updateAt = (idx: number, ch: string) => {
    const clean = ch.replace(/\D/g, '').slice(-1)
    const next = [...chars]
    next[idx] = clean
    onChange(next.join('').slice(0, length))
    if (clean && idx < length - 1) focusAt(idx + 1)
  }

  const handleKeyDown = (idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (chars[idx]) {
        const next = [...chars]
        next[idx] = ''
        onChange(next.join(''))
      } else if (idx > 0) {
        focusAt(idx - 1)
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault()
      focusAt(idx - 1)
    } else if (e.key === 'ArrowRight' && idx < length - 1) {
      e.preventDefault()
      focusAt(idx + 1)
    }
  }

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length)
    if (!digits) return
    onChange(digits)
    focusAt(Math.min(digits.length, length - 1))
  }

  return (
    <div role="group" aria-label={ariaLabel} className={cn('otp-row', className)}>
      {chars.map((ch, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el
          }}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={1}
          value={ch}
          data-filled={ch ? 'true' : 'false'}
          aria-label={`${ariaLabel}第 ${idx + 1} 位`}
          onChange={(e) => updateAt(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={handlePaste}
          className="otp-cell"
        />
      ))}
    </div>
  )
}
