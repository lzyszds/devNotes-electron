/*
 * 双端区间滑块 + 拖拽浮标（源自 MotionLab Studio · pro2-38-dual-range）。
 *
 * 左右两个手柄分别受控夹逼（默认保持 minGap 防重叠），拖拽或键盘聚焦时
 * 手柄弹簧放大并弹出数值浮标，松手后自动收起，保持轨道干净。
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface DualRangeSliderProps {
  min?: number
  max?: number
  step?: number
  minGap?: number
  value: [number, number]
  onChange: (value: [number, number]) => void
  formatLabel?: (v: number) => string
  showSummary?: boolean
  className?: string
}

export default function DualRangeSlider({
  min = 0,
  max = 100,
  step = 1,
  minGap = 10,
  value,
  onChange,
  formatLabel = (v) => String(v),
  showSummary = true,
  className,
}: DualRangeSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [draggingThumb, setDraggingThumb] = useState<'min' | 'max' | null>(null)

  const span = Math.max(1, max - min)
  const [low, high] = value
  const leftPct = ((low - min) / span) * 100
  const rightPct = ((high - min) / span) * 100

  const snapValue = (raw: number) => {
    const stepped = Math.round((raw - min) / step) * step + min
    return Math.max(min, Math.min(max, stepped))
  }

  const updateThumb = (which: 'min' | 'max', nextRaw: number) => {
    const snapped = snapValue(nextRaw)
    if (which === 'min') {
      onChange([Math.min(snapped, high - minGap), high])
    } else {
      onChange([low, Math.max(snapped, low + minGap)])
    }
  }

  const startDrag = (which: 'min' | 'max') => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    setDraggingThumb(which)
  }

  const moveDrag = (which: 'min' | 'max') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingThumb !== which || !trackRef.current) return
    const rect = trackRef.current.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    updateThumb(which, min + ratio * span)
  }

  const endDrag = () => setDraggingThumb(null)

  const handleKeyDown = (which: 'min' | 'max') => (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = which === 'min' ? low : high
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      updateThumb(which, cur - step)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      updateThumb(which, cur + step)
    }
  }

  return (
    <div className={cn('dr-root', className)}>
      <div className="dr-wrap">
        <div ref={trackRef} className="dr-track">
          <div
            className="dr-range"
            style={{ left: `${leftPct}%`, width: `${Math.max(0, rightPct - leftPct)}%` }}
          />
          <div
            role="slider"
            tabIndex={0}
            aria-label="区间最小值"
            aria-valuemin={min}
            aria-valuemax={high - minGap}
            aria-valuenow={low}
            data-drag={draggingThumb === 'min' ? 'true' : undefined}
            style={{ left: `${leftPct}%` }}
            onPointerDown={startDrag('min')}
            onPointerMove={moveDrag('min')}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={handleKeyDown('min')}
            className="dr-thumb"
          >
            <span className="dr-pop">{formatLabel(low)}</span>
          </div>
          <div
            role="slider"
            tabIndex={0}
            aria-label="区间最大值"
            aria-valuemin={low + minGap}
            aria-valuemax={max}
            aria-valuenow={high}
            data-drag={draggingThumb === 'max' ? 'true' : undefined}
            style={{ left: `${rightPct}%` }}
            onPointerDown={startDrag('max')}
            onPointerMove={moveDrag('max')}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={handleKeyDown('max')}
            className="dr-thumb"
          >
            <span className="dr-pop">{formatLabel(high)}</span>
          </div>
        </div>
      </div>
      {showSummary && (
        <span className="dr-summary">
          {formatLabel(low)} — {formatLabel(high)}
        </span>
      )}
    </div>
  )
}
