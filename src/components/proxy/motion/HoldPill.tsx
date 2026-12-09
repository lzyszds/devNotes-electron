/*
 * 长按药丸（设计稿的 Hold-to-Destruct Pill）：按住时红色从左往右灌满，灌满即触发。
 *
 * 用在「断开全部连接」：Clash API 的 DELETE /connections 不可逆，
 * 一下点空就会把正在跑的下载打断，所以要求按住约 0.6 秒确认意图。
 *
 * 进度写的是 fill 的 inline transform，不进 React state：每帧 setState 会把整页
 * 重渲一遍，60fps 下完全没必要。
 */
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export interface HoldPillProps {
  empty?: boolean
  onComplete: () => void
  label?: string
  doneLabel?: string
  emptyLabel?: string
}

const FILL_PER_FRAME = 0.028
const DRAIN_PER_FRAME = 0.06
const RESET_MS = 1500

export default function HoldPill({
  empty = false,
  onComplete,
  label = '长按断开全部',
  doneLabel = '已断开',
  emptyLabel = '暂无活跃连接',
}: HoldPillProps) {
  const [holding, setHolding] = useState(false)
  const [done, setDone] = useState(false)
  const fillRef = useRef<HTMLSpanElement>(null)
  const progressRef = useRef(0)
  const holdRef = useRef(false)
  const doneRef = useRef(false)
  const rafRef = useRef(0)
  const resetTimerRef = useRef<number | null>(null)
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current)
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current)
    },
    [],
  )

  const tick = () => {
    if (doneRef.current) return
    const next = holdRef.current
      ? Math.min(1, progressRef.current + FILL_PER_FRAME)
      : Math.max(0, progressRef.current - DRAIN_PER_FRAME)
    progressRef.current = next
    if (fillRef.current) fillRef.current.style.transform = `scaleX(${next})`

    if (next >= 1) {
      doneRef.current = true
      setHolding(false)
      setDone(true)
      onCompleteRef.current()
      resetTimerRef.current = window.setTimeout(() => {
        doneRef.current = false
        progressRef.current = 0
        if (fillRef.current) fillRef.current.style.transform = 'scaleX(0)'
        setDone(false)
      }, RESET_MS)
      return
    }
    if (holdRef.current || next > 0) rafRef.current = requestAnimationFrame(tick)
  }

  const start = () => {
    if (doneRef.current || empty) return
    holdRef.current = true
    setHolding(true)
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(tick)
  }

  const stop = () => {
    holdRef.current = false
    setHolding(false)
  }

  const text = done ? doneLabel : empty ? emptyLabel : label

  return (
    <button
      type="button"
      className={cn('px-hold', holding && 'is-hold', done && 'is-done', empty && !done && 'is-empty')}
      aria-label={text}
      aria-disabled={empty && !done}
      onPointerDown={(event) => {
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // 合成事件下 capture 可能失败，不影响继续按住
        }
        start()
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={(event) => {
        // 键盘没有「按住」语义：直接触发，省得键盘用户被挡在门外
        if ((event.key === 'Enter' || event.key === ' ') && !empty && !doneRef.current) {
          event.preventDefault()
          progressRef.current = 1
          tick()
        }
      }}
    >
      <span ref={fillRef} className="px-hold-fill" aria-hidden />
      <span className="px-hold-tx relative z-10">{text}</span>
    </button>
  )
}
