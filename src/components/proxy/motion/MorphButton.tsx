/*
 * 变形三态按钮（设计稿的 Morphing Tri-State Button）：
 * idle → loading → done 三个形态共用一颗按钮，宽度和底色跟着状态跳。
 *
 * 三层内容叠在按钮里，非当前层朝上 / 朝下滑出并淡出模糊。
 * 「隐藏」用 opacity + pointer-events 而不是 display:none —— 后者会让过渡瞬间消失。
 */
import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export type MorphState = 'idle' | 'loading' | 'done'

export interface MorphButtonProps {
  state: MorphState
  /** 三种形态的内容各自独立的宽度，避免中途换宽时文字被裁 */
  idleWidth: number
  loadingWidth: number
  doneWidth: number
  idleClass?: string
  doneClass?: string
  idle: ReactNode
  done: ReactNode
  onClick: () => void
  disabled?: boolean
  ariaLabel: string
  /** done 态停留多久后自动回到 idle（毫秒）。0 表示由调用方控制 */
  autoResetMs?: number
  onReset?: () => void
}

function layerClass(layer: MorphState, current: MorphState): string {
  if (layer === current) return ''
  if (current === 'idle') return 'hide-dn'
  return layer === 'idle' ? 'hide-up' : 'hide-dn'
}

export default function MorphButton({
  state,
  idleWidth,
  loadingWidth,
  doneWidth,
  idleClass,
  doneClass,
  idle,
  done,
  onClick,
  disabled,
  ariaLabel,
}: MorphButtonProps) {
  const width = state === 'loading' ? loadingWidth : state === 'done' ? doneWidth : idleWidth
  const tone =
    state === 'done' ? doneClass ?? 'bg-jade text-white' : idleClass ?? 'bg-ink text-white'

  return (
    <button
      type="button"
      className={cn('px-morph', tone)}
      data-s={state}
      style={{ width }}
      onClick={onClick}
      disabled={disabled || state === 'loading'}
      aria-live="polite"
      aria-label={ariaLabel}
    >
      <span className={cn('px-morph-ly', layerClass('idle', state))}>{idle}</span>
      <span className={cn('px-morph-ly', layerClass('loading', state))}>
        <Loader2 size={14} className="px-spin" aria-hidden />
      </span>
      <span className={cn('px-morph-ly', layerClass('done', state))}>{done}</span>
    </button>
  )
}
