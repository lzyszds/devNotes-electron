/*
 * 3D 惯性滚轮选择器（源自 MotionLab Studio · curated-11-inertia-wheel）。
 *
 * 通过透视景深 + preserve-3d 沿圆柱面排布选项，支持指针拖拽抛投惯性、
 * 滚轮微调以及键盘上下方向键切换，松手后按弹簧阻尼吸附到最近整格。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface InertiaWheelOption {
  value: string
  label: string
}

export interface InertiaWheelProps {
  options: Array<string | InertiaWheelOption>
  value?: string
  onChange?: (value: string) => void
  className?: string
  ariaLabel?: string
}

export default function InertiaWheel({
  options,
  value,
  onChange,
  className,
  ariaLabel = '3D 惯性滚轮',
}: InertiaWheelProps) {
  const normalized = useMemo<InertiaWheelOption[]>(
    () => options.map((opt) => (typeof opt === 'string' ? { value: opt, label: opt } : opt)),
    [options],
  )

  const initialIdx = useMemo(() => {
    if (!value) return Math.min(Math.floor(normalized.length / 2), Math.max(0, normalized.length - 1))
    const found = normalized.findIndex((o) => o.value === value)
    return found === -1 ? 0 : found
  }, [normalized, value])

  const [pos, setPos] = useState(initialIdx)
  const posRef = useRef(initialIdx)
  const velRef = useRef(0)
  const draggingRef = useRef(false)
  const lastYRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const vpRef = useRef<HTMLDivElement | null>(null)

  const commitIndex = useCallback(
    (idx: number) => {
      const target = normalized[idx]
      if (target && target.value !== value) {
        onChange?.(target.value)
      }
    },
    [normalized, onChange, value],
  )

  // 外部受控 value 变化时同步滚轮位置
  useEffect(() => {
    if (value === undefined || draggingRef.current) return
    const idx = normalized.findIndex((o) => o.value === value)
    if (idx !== -1 && Math.round(posRef.current) !== idx) {
      posRef.current = idx
      velRef.current = 0
      setPos(idx)
    }
  }, [normalized, value])

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  const startLoop = useCallback(() => {
    stopLoop()
    const step = () => {
      if (!draggingRef.current) {
        posRef.current += velRef.current
        velRef.current *= 0.9
        const maxIdx = Math.max(0, normalized.length - 1)
        const target = Math.max(0, Math.min(maxIdx, Math.round(posRef.current)))
        posRef.current += (target - posRef.current) * 0.16

        if (Math.abs(velRef.current) < 0.002 && Math.abs(target - posRef.current) < 0.004) {
          posRef.current = target
          velRef.current = 0
          setPos(target)
          commitIndex(target)
          rafRef.current = null
          return
        }
      }
      setPos(posRef.current)
      rafRef.current = window.requestAnimationFrame(step)
    }
    rafRef.current = window.requestAnimationFrame(step)
  }, [commitIndex, normalized.length, stopLoop])

  useEffect(() => stopLoop, [stopLoop])

  // 非被动 wheel 监听，避免滚动滚轮时同时带跑外层页面
  useEffect(() => {
    const vp = vpRef.current
    if (!vp) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      velRef.current += Math.sign(e.deltaY) * 0.18
      startLoop()
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [startLoop])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const maxIdx = Math.max(0, normalized.length - 1)
    const cur = Math.max(0, Math.min(maxIdx, Math.round(posRef.current)))
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      const next = Math.min(maxIdx, cur + 1)
      posRef.current = next
      velRef.current = 0
      setPos(next)
      commitIndex(next)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const next = Math.max(0, cur - 1)
      posRef.current = next
      velRef.current = 0
      setPos(next)
      commitIndex(next)
    }
  }

  return (
    <div
      ref={vpRef}
      role="listbox"
      tabIndex={0}
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        draggingRef.current = true
        lastYRef.current = e.clientY
        velRef.current = 0
        startLoop()
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return
        const dy = e.clientY - lastYRef.current
        lastYRef.current = e.clientY
        const delta = -dy / 28
        const maxIdx = Math.max(0, normalized.length - 1)
        posRef.current = Math.max(-0.6, Math.min(maxIdx + 0.6, posRef.current + delta))
        velRef.current = delta * 0.85
      }}
      onPointerUp={() => {
        draggingRef.current = false
      }}
      onPointerCancel={() => {
        draggingRef.current = false
      }}
      className={cn('iw-vp', className)}
    >
      <div className="iw-hl" aria-hidden="true" />
      <div className="iw-ring">
        {normalized.map((item, i) => {
          const diff = i - pos
          const ang = diff * 26
          const rad = (ang * Math.PI) / 180
          const y = Math.sin(rad) * 58
          const z = (Math.cos(rad) - 1) * 58
          const opacity = Math.max(0, 1 - Math.abs(diff) * 0.34)
          const selected = Math.round(pos) === i
          return (
            <div
              key={item.value}
              role="option"
              aria-selected={selected}
              onClick={() => {
                posRef.current = i
                velRef.current = 0
                setPos(i)
                commitIndex(i)
              }}
              style={{
                transform: `translate3d(0, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateX(${(-ang).toFixed(1)}deg)`,
                opacity: Number(opacity.toFixed(2)),
              }}
              className="iw-item"
            >
              {item.label}
            </div>
          )
        })}
      </div>
    </div>
  )
}
