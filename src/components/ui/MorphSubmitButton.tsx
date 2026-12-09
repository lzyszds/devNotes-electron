/*
 * 三态物理变形提交按钮（源自 MotionLab Studio · morph-submit）。
 *
 * idle（胶囊文案）-> loading（收缩为 42px 圆形加载环）-> done（弹性展开为翡翠绿勾号确认）-> idle。
 * 既支持传入异步 onSubmit 自动管理三态，也支持外部受控 status。
 */
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export type MorphSubmitState = 'idle' | 'loading' | 'done'

export interface MorphSubmitButtonProps {
  /** 初始文案，默认「保存更改」 */
  idleLabel?: string
  /** 完成文案，默认「已保存」 */
  doneLabel?: string
  /** 受控状态；不传时由点击 onSubmit 自动驱动 */
  status?: MorphSubmitState
  /** 非受控模式下加载演示最短时长（ms），默认 900 */
  minLoadingMs?: number
  /** 完成态停留时长（ms），默认 1400 */
  doneDurationMs?: number
  disabled?: boolean
  onSubmit?: () => void | Promise<void>
  className?: string
}

export default function MorphSubmitButton({
  idleLabel = '保存更改',
  doneLabel = '已保存',
  status: controlledStatus,
  minLoadingMs = 900,
  doneDurationMs = 1400,
  disabled = false,
  onSubmit,
  className,
}: MorphSubmitButtonProps) {
  const [innerState, setInnerState] = useState<MorphSubmitState>('idle')
  const timerRef = useRef<number | null>(null)
  const state = controlledStatus ?? innerState

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const handleClick = async () => {
    if (disabled || state !== 'idle') return
    if (controlledStatus !== undefined) {
      await onSubmit?.()
      return
    }
    setInnerState('loading')
    const start = performance.now()
    try {
      await onSubmit?.()
      const elapsed = performance.now() - start
      const wait = Math.max(0, minLoadingMs - elapsed)
      timerRef.current = window.setTimeout(() => {
        setInnerState('done')
        timerRef.current = window.setTimeout(() => {
          setInnerState('idle')
          timerRef.current = null
        }, doneDurationMs)
      }, wait)
    } catch {
      setInnerState('idle')
    }
  }

  const posOf = (layer: MorphSubmitState): 'center' | 'up' | 'down' => {
    if (layer === state) return 'center'
    if (state === 'idle') return 'down'
    return layer === 'idle' ? 'up' : 'down'
  }

  return (
    <button
      type="button"
      data-no-ripple
      data-state={state}
      disabled={disabled || state === 'loading'}
      aria-busy={state === 'loading'}
      onClick={() => void handleClick()}
      className={cn('ms-btn', className)}
    >
      <span className="ms-layer" data-pos={posOf('idle')} aria-hidden={state !== 'idle'}>
        {idleLabel}
      </span>
      <span className="ms-layer" data-pos={posOf('loading')} aria-hidden={state !== 'loading'}>
        <span className="ms-spin" />
      </span>
      <span className="ms-layer" data-pos={posOf('done')} aria-hidden={state !== 'done'}>
        <svg
          className="ms-check"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
        <span>{doneLabel}</span>
      </span>
    </button>
  )
}
