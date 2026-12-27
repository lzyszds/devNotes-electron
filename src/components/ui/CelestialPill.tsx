/*
 * CelestialPill —— 云宫双态胶囊标签。
 *
 * 用于状态徽章、节点角色标识、顶部轻操作与双态切换胶囊：
 * - 四档语义色调：jade（翡翠灵光）/ gold（鎏金点缀）/ danger（温和珊瑚红）/ neutral（幽墨中性）；
 * - active={true} 时切换为实心高对比态（对应双态切换胶囊的选中态）；
 * - 传入 onClick 时渲染为可交互 <button>，否则渲染为静态 <span>。
 */
import type { CSSProperties, MouseEventHandler, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type CelestialPillTone = 'jade' | 'gold' | 'neutral' | 'danger'
export type CelestialPillSize = 'xs' | 'sm'

export interface CelestialPillProps {
  /** 语义色调 */
  tone?: CelestialPillTone
  /** 双态激活标志：为 true 时呈实心主色态，用于选中/接管态 */
  active?: boolean
  /** 尺寸档位：xs (22px) / sm (28px) */
  size?: CelestialPillSize
  /** 是否在左侧显示翡翠/鎏金发光状态点 */
  dot?: boolean
  /** 禁用态（仅可交互时生效） */
  disabled?: boolean
  /** 点击事件；传入后渲染为 button */
  onClick?: MouseEventHandler<HTMLButtonElement>
  className?: string
  style?: CSSProperties
  title?: string
  children: ReactNode
}

function resolvePillStyle(tone: CelestialPillTone, active: boolean): CSSProperties {
  if (tone === 'jade') {
    return active
      ? {
          background: 'var(--tg-jade)',
          color: 'var(--tg-bg-base)',
          border: '1px solid var(--tg-jade)',
          boxShadow: '0 6px 18px -6px var(--tg-jade)',
        }
      : {
          background: 'var(--tg-jade-soft)',
          color: 'var(--tg-jade-ink)',
          border: '1px solid var(--tg-svc-border)',
        }
  }

  if (tone === 'gold') {
    return active
      ? {
          background: 'var(--tg-gold)',
          color: 'var(--tg-bg-base)',
          border: '1px solid var(--tg-gold)',
        }
      : {
          background: 'var(--tg-gold-soft)',
          color: 'var(--tg-gold)',
          border: '1px solid var(--tg-node-border)',
        }
  }

  if (tone === 'danger') {
    return active
      ? {
          background: 'var(--tg-danger)',
          color: '#ffffff',
          border: '1px solid var(--tg-danger)',
        }
      : {
          background: 'var(--tg-danger-soft)',
          color: 'var(--tg-danger)',
          border: '1px solid var(--tg-danger-border)',
        }
  }

  return active
    ? {
        background: 'var(--tg-node-bg)',
        color: 'var(--tg-ink)',
        border: '1px solid var(--tg-node-border)',
      }
    : {
        background: 'var(--tg-bar-bg)',
        color: 'var(--tg-ink-muted)',
        border: '1px solid var(--tg-bar-border)',
      }
}

function resolveDotColor(tone: CelestialPillTone, active: boolean): string {
  if (active) return 'currentColor'
  if (tone === 'jade') return 'var(--tg-jade)'
  if (tone === 'gold') return 'var(--tg-gold)'
  if (tone === 'danger') return 'var(--tg-danger)'
  return 'var(--tg-ink-subtle)'
}

export default function CelestialPill({
  tone = 'jade',
  active = false,
  size = 'xs',
  dot = false,
  disabled = false,
  onClick,
  className,
  style,
  title,
  children,
}: CelestialPillProps) {
  const baseClass = cn(
    'inline-flex items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap select-none transition-all duration-200 ease-[var(--tg-spring)]',
    size === 'xs' ? 'h-[22px] px-2.5 text-[11px]' : 'h-7 px-3 text-[11.5px]',
    onClick && !disabled && 'cursor-pointer active:scale-[0.96]',
    disabled && 'opacity-45 cursor-not-allowed',
    className,
  )

  const mergedStyle: CSSProperties = {
    ...resolvePillStyle(tone, active),
    ...style,
  }

  const dotColor = resolveDotColor(tone, active)
  const content = (
    <>
      {dot && (
        <span
          aria-hidden
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            background: dotColor,
            boxShadow: tone === 'jade' && !active ? '0 0 8px var(--tg-jade)' : undefined,
          }}
        />
      )}
      {children}
    </>
  )

  if (onClick) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-pressed={active}
        onClick={onClick}
        title={title}
        className={baseClass}
        style={mergedStyle}
      >
        {content}
      </button>
    )
  }

  return (
    <span title={title} className={baseClass} style={mergedStyle}>
      {content}
    </span>
  )
}
